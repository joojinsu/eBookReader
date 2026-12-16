import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Book, Chapter, TocEntry } from '../types/ebook';
import {
  EMPTY_PDF_PAGE_PLACEHOLDER,
  groupPdfTextItemsIntoParagraphs,
  inferPdfTocFromPages,
  parsePrintedTocFromPages,
  type PdfTextFragment,
} from './pdfTextLayout';
import {
  cleanRasterWatermarkPixels,
  createWatermarkFilterContext,
  filterPdfWatermarkFragments,
} from './pdfWatermark';

function resolvePdfWorkerSrc(url: string): string {
  if (typeof window !== 'undefined' && url.startsWith('data:')) {
    const commaIdx = url.indexOf(',');
    if (commaIdx !== -1) {
      const meta = url.slice(0, commaIdx);
      const raw = url.slice(commaIdx + 1);
      const decoded = meta.includes(';base64') ? atob(raw) : decodeURIComponent(raw);
      return URL.createObjectURL(new Blob([decoded], { type: 'text/javascript' }));
    }
  }
  return url;
}

pdfjsLib.GlobalWorkerOptions.workerSrc = resolvePdfWorkerSrc(pdfWorkerUrl);

export { pdfjsLib };

/**
 * Builds shared pdfjs-dist document parameters with bundled CMap & Standard Font assets
 * for reliable Korean/CJK CID-font decoding, while gracefully omitting relative fetches
 * under file:// standalone HTML execution to avoid CORS errors.
 */
export function createPdfDocumentParams(data: Uint8Array) {
  const canFetchLocalAssets =
    typeof window !== 'undefined' &&
    window.location.protocol !== 'file:' &&
    window.location.protocol !== 'about:';

  if (canFetchLocalAssets) {
    const baseHref = window.location.href;
    return {
      data,
      cMapUrl: new URL('./pdfjs/cmaps/', baseHref).href,
      cMapPacked: true,
      standardFontDataUrl: new URL('./pdfjs/standard_fonts/', baseHref).href,
      useSystemFonts: true,
    };
  }

  return {
    data,
    useSystemFonts: true,
  };
}

const PDF_COVER_TONES = ['#284438', '#253348', '#4A3933', '#3D3B4E', '#3A4A3E'];

function pickTone(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return PDF_COVER_TONES[hash % PDF_COVER_TONES.length];
}

function cleanPdfTitle(filename: string): string {
  return filename.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim() || '제목 없는 PDF';
}

interface PdfOutlineNode {
  title: string;
  dest: string | unknown[] | null;
  items?: PdfOutlineNode[];
}

async function resolveOutlinePageIndex(
  pdf: PDFDocumentProxy,
  dest: string | unknown[] | null
): Promise<number | null> {
  if (!dest) return null;
  try {
    const resolvedDest = typeof dest === 'string' ? await pdf.getDestination(dest) : dest;
    if (!Array.isArray(resolvedDest) || resolvedDest.length === 0) return null;
    const ref = resolvedDest[0];
    if (typeof ref === 'number') {
      return Math.max(0, Math.min(pdf.numPages - 1, ref));
    }
    if (ref && typeof ref === 'object') {
      const idx = await pdf.getPageIndex(ref as Parameters<PDFDocumentProxy['getPageIndex']>[0]);
      return Math.max(0, Math.min(pdf.numPages - 1, idx));
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Extracts embedded PDF outline/bookmark tree.
 * Parent nodes without a direct `dest` inherit their first resolvable descendant's page
 * instead of being silently dropped.
 */
async function extractPdfOutlineToc(pdf: PDFDocumentProxy): Promise<TocEntry[]> {
  try {
    const outline = (await pdf.getOutline()) as PdfOutlineNode[] | null;
    if (!outline || outline.length === 0) return [];

    const entries: TocEntry[] = [];

    const walk = async (nodes: PdfOutlineNode[], level: number): Promise<number | null> => {
      let firstResolvedInBranch: number | null = null;

      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const title = (node.title || '').replace(/\s+/g, ' ').trim();
        const directPageIdx = await resolveOutlinePageIndex(pdf, node.dest);

        const placeholderIndex = entries.length;
        if (title) {
          entries.push({
            id: `pdf-outline-${placeholderIndex + 1}`,
            title,
            chapterIndex: directPageIdx ?? 0,
            pageNumber: (directPageIdx ?? 0) + 1,
            level: Math.min(2, level),
          });
        }

        let childFirstPage: number | null = null;
        if (node.items && node.items.length > 0) {
          childFirstPage = await walk(node.items, level + 1);
        }

        const resolvedPage = directPageIdx ?? childFirstPage;
        if (title) {
          if (resolvedPage !== null) {
            entries[placeholderIndex].chapterIndex = resolvedPage;
            entries[placeholderIndex].pageNumber = resolvedPage + 1;
            if (firstResolvedInBranch === null) {
              firstResolvedInBranch = resolvedPage;
            }
          } else {
            // Remove entries that could not resolve directly or through any descendant
            entries.splice(placeholderIndex, 1);
          }
        } else if (resolvedPage !== null && firstResolvedInBranch === null) {
          firstResolvedInBranch = resolvedPage;
        }
      }

      return firstResolvedInBranch;
    };

    await walk(outline, 0);
    return entries;
  } catch {
    return [];
  }
}

/**
 * Parses a client-side PDF ArrayBuffer into a Book with CMap/Standard-Font support,
 * gap-aware Korean text extraction, 2-column reading order, printed TOC page detection,
 * embedded PDF outline parsing, and Page 1 cover thumbnail.
 */
export async function parsePdfFile(
  filename: string,
  buffer: ArrayBuffer
): Promise<Book> {
  const dataCopy = new Uint8Array(buffer.slice(0));
  const loadingTask = pdfjsLib.getDocument(createPdfDocumentParams(dataCopy));
  const pdf = await loadingTask.promise;

  if (pdf.numPages === 0) {
    await loadingTask.destroy();
    throw new Error('PDF 파일에 페이지가 없습니다.');
  }

  let metaTitle = '';
  let metaAuthor = '';
  try {
    const meta = await pdf.getMetadata();
    const info = meta.info as Record<string, unknown> | undefined;
    if (typeof info?.Title === 'string' && info.Title.trim()) {
      metaTitle = info.Title.trim();
    }
    if (typeof info?.Author === 'string' && info.Author.trim()) {
      metaAuthor = info.Author.trim();
    }
  } catch {
    // Metadata is optional
  }

  const title = metaTitle || cleanPdfTitle(filename);
  const author = metaAuthor || 'PDF 문서';
  const bookId = `imported-pdf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  // 1. Render first page as cover thumbnail
  let coverUrl: string | undefined;
  if (typeof document !== 'undefined') {
    try {
      const firstPage = await pdf.getPage(1);
      const baseViewport = firstPage.getViewport({ scale: 1 });
      const targetWidth = 420;
      const scale = Math.min(2, targetWidth / Math.max(1, baseViewport.width));
      const viewport = firstPage.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const filteredCtx = createWatermarkFilterContext(ctx, {
          mode: 'standard',
          viewportScale: scale,
        });
        await firstPage.render({ canvasContext: filteredCtx, viewport, canvas: null }).promise;
        try {
          const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          if (cleanRasterWatermarkPixels(imgData.data, 'standard', canvas.width, canvas.height) > 0) {
            ctx.putImageData(imgData, 0, 0);
          }
        } catch {
          // Ignore tainted canvas readback errors
        }
        coverUrl = canvas.toDataURL('image/jpeg', 0.84);
      }
    } catch {
      // Fallback to typographic cover if rendering fails
    }
  }

  // 2. Extract embedded PDF outline first
  const embeddedToc = await extractPdfOutlineToc(pdf);

  // 3. Extract text content per page (preserving width & affine transform for spacing/column/watermark)
  const rawPagesFragments: PdfTextFragment[][] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();
    const fragments: PdfTextFragment[] = [];

    for (const rawItem of textContent.items) {
      if ('str' in rawItem) {
        const transform = Array.isArray(rawItem.transform) ? rawItem.transform : [1, 0, 0, 1, 0, 0];
        const a = Number(transform[0] ?? 1);
        const b = Number(transform[1] ?? 0);
        const c = Number(transform[2] ?? 0);
        const d = Number(transform[3] ?? 1);
        const fontHeight = Math.abs(
          Number(rawItem.height || Math.hypot(c, d) || Math.hypot(a, b) || 12)
        );
        const width = Math.abs(Number((rawItem as { width?: number }).width || 0));
        fragments.push({
          str: rawItem.str,
          x: Number(transform[4] ?? 0),
          y: Number(transform[5] ?? 0),
          height: fontHeight,
          width: width > 0 ? width : undefined,
          hasEOL: Boolean(rawItem.hasEOL),
          a,
          b,
          c,
          d,
        });
      }
    }

    rawPagesFragments.push(fragments);
  }

  // Filter rotated / keyword / repeated watermark text before grouping paragraphs and inferring TOC
  const { cleanedPages: pagesFragments } = filterPdfWatermarkFragments(rawPagesFragments);

  const chapters: Chapter[] = pagesFragments.map((fragments, idx) => {
    const pageNum = idx + 1;
    const chId = `${bookId}-page-${pageNum}`;
    const paragraphs = groupPdfTextItemsIntoParagraphs(fragments, chId);

    return {
      id: chId,
      title: `${pageNum}페이지`,
      subtitle: pageNum === 1 ? `${title} · 총 ${pdf.numPages}페이지` : undefined,
      paragraphs:
        paragraphs.length > 0
          ? paragraphs
          : [
              {
                id: `${chId}-p-empty`,
                text: EMPTY_PDF_PAGE_PLACEHOLDER,
                type: 'body',
              },
            ],
    };
  });

  // 4. Hierarchical TOC priority:
  //    (1) Embedded PDF outline -> (2) Printed TOC page auto-parsing -> (3) Typography/pattern inference -> (4) Page fallback
  const printedToc = parsePrintedTocFromPages(pagesFragments);
  let selectedToc: TocEntry[] = [];

  if (embeddedToc.length >= 2 || (embeddedToc.length === 1 && pdf.numPages <= 3)) {
    selectedToc = embeddedToc;
  } else if (printedToc.entries.length >= 2) {
    selectedToc = printedToc.entries;
  } else {
    const headingToc = inferPdfTocFromPages(pagesFragments, printedToc.tocPageIndices);
    if (headingToc.length > 0) {
      selectedToc = headingToc;
    } else if (embeddedToc.length > 0) {
      selectedToc = embeddedToc;
    }
  }

  // Enrich page chapter titles with the primary TOC heading for each page
  for (const entry of selectedToc) {
    const ch = chapters[entry.chapterIndex];
    if (ch && ch.title === `${entry.chapterIndex + 1}페이지` && entry.level === 0) {
      ch.title = entry.title;
    }
  }

  const finalToc: TocEntry[] =
    selectedToc.length > 0
      ? selectedToc
      : chapters.map((ch, idx) => ({
          id: `pdf-toc-page-${idx + 1}`,
          title: ch.title,
          chapterIndex: idx,
          pageNumber: idx + 1,
          level: 0,
        }));

  await loadingTask.destroy();

  return {
    id: bookId,
    title,
    author,
    category: 'PDF 도서',
    year: String(new Date().getFullYear()),
    description: `${filename} PDF 문서 (${pdf.numPages}페이지 · 목차 ${finalToc.length}개 항목). 원본 PDF 보기와 텍스트 리플로우·하이라이트·검색·OCR을 지원합니다.`,
    coverUrl,
    coverTone: pickTone(title),
    source: 'imported',
    format: 'PDF',
    pdfPageCount: pdf.numPages,
    addedAt: Date.now(),
    chapters,
    toc: finalToc,
  };
}
