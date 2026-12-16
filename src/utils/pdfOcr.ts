import type { Book, Chapter, Paragraph, TocEntry } from '../types/ebook';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { createPdfDocumentParams, pdfjsLib } from './pdfParser';
import {
  EMPTY_PDF_PAGE_PLACEHOLDER,
  assessTextNoise,
  cleanKoreanPdfText,
  inferPdfTocFromPages,
  isLowQualityToc,
  joinLineTokensWithSpacing,
  parsePrintedTocFromPages,
  type PdfTextFragment,
} from './pdfTextLayout';
import {
  cleanRasterWatermarkPixels,
  createWatermarkFilterContext,
  preprocessOcrImageData,
} from './pdfWatermark';
import {
  buildBatchOcrTargetPages,
  calibrateGeminiTocEntries,
  getOcrCompletedPageIndices,
  getRemainingOcrPageIndices,
  mergeOcrCompletedPageIndices,
  parseGeminiPageOcrJson,
  type GeminiTocRawEntry,
} from './geminiOcrHelper';

export {
  buildBatchOcrTargetPages,
  getOcrCompletedPageIndices,
  getRemainingOcrPageIndices,
  mergeOcrCompletedPageIndices,
  preprocessOcrImageData,
};

export type OcrLanguage = 'kor+eng' | 'kor' | 'eng';
export type ServerOcrProvider = 'gemini' | 'antigravity';
export type OcrEngine = ServerOcrProvider | 'local';

export interface OcrServerStatus {
  geminiAvailable: boolean;
  antigravityAvailable: boolean;
  model?: string;
  antigravityModel?: string | null;
}

export interface OcrProgressUpdate {
  completedPages: number;
  totalPages: number;
  currentPageNumber: number;
  pageProgress: number; // 0..1
  stageLabel: string;
}

export interface OcrPageResult {
  pageIndex: number;
  paragraphs: Paragraph[];
  fragments: PdfTextFragment[];
  extractedCharCount: number;
}

export interface RunPdfOcrOptions {
  pdfBuffer: ArrayBuffer;
  pageIndices: number[];
  language: OcrLanguage;
  chapterIds: string[];
  engine?: OcrEngine;
  signal?: AbortSignal;
  onProgress?: (update: OcrProgressUpdate) => void;
  onPageResult?: (result: OcrPageResult) => void;
  onPageChecked?: (pageIndex: number) => void;
  onPageError?: (pageNumber: number, errorMessage: string) => void;
}

export interface RunGeminiTocOptions {
  pdfBuffer: ArrayBuffer;
  tocPageIndices: number[];
  chapters: Chapter[];
  provider?: ServerOcrProvider;
  signal?: AbortSignal;
  onProgress?: (update: OcrProgressUpdate) => void;
}

export interface GeminiTocExtractionResult {
  entries: TocEntry[];
  offset: number;
  scannedPageNumbers: number[];
}

export interface OcrWordBox {
  text: string;
  confidence?: number;
  bbox?: { x0: number; y0: number; x1: number; y1: number };
}

export interface OcrLineBox {
  text?: string;
  confidence?: number;
  bbox?: { x0: number; y0: number; x1: number; y1: number };
  words?: OcrWordBox[];
}

export interface OcrBlockBox {
  paragraphs?: { lines?: OcrLineBox[] }[];
}

/**
 * Pure helper converting OCR plain text into clean Paragraph entries
 * and synthetic PdfTextFragment lines for downstream TOC inference.
 */
export function buildOcrPageContent(
  rawText: string,
  chapterId: string
): { paragraphs: Paragraph[]; fragments: PdfTextFragment[]; extractedCharCount: number } {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawBlocks = normalized
    .split(/\n{2,}/)
    .map((block) =>
      cleanKoreanPdfText(
        block
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean)
          .join(' ')
      )
    )
    .filter((block) => block.length > 0);

  const paragraphs: Paragraph[] = rawBlocks.map((text, idx) => ({
    id: `${chapterId}-ocr-${idx + 1}`,
    text,
    type: 'body',
  }));

  const rawLines = normalized
    .split('\n')
    .map((line) => cleanKoreanPdfText(line))
    .filter((line) => line.length > 0);

  const fragments: PdfTextFragment[] = rawLines.map((line, idx) => ({
    str: line,
    x: 40,
    y: Math.max(40, 760 - idx * 16),
    height: idx === 0 && line.length <= 45 ? 16 : 12,
    hasEOL: true,
  }));

  const extractedCharCount = paragraphs
    .map((p) => p.text.replace(/\s+/g, ''))
    .join('').length;

  return { paragraphs, fragments, extractedCharCount };
}

/**
 * Pure helper reconstructing paragraphs and positioned PdfTextFragments from Tesseract
 * word bounding boxes. Geometrically repairs Korean syllable spacing (using actual pixel
 * horizontal gaps) and filters out ultra-low-confidence stray Hanja/symbol noise.
 */
export function buildOcrPageContentFromBlocks(
  blocks: OcrBlockBox[] | null | undefined,
  fallbackRawText: string,
  chapterId: string,
  canvasHeight = 1600,
  scale = 2.0
): { paragraphs: Paragraph[]; fragments: PdfTextFragment[]; extractedCharCount: number } {
  if (!blocks || blocks.length === 0) {
    return buildOcrPageContent(fallbackRawText, chapterId);
  }

  const paragraphs: Paragraph[] = [];
  const fragments: PdfTextFragment[] = [];
  const invScale = 1 / Math.max(0.5, scale);

  for (const block of blocks) {
    for (const para of block.paragraphs ?? []) {
      const paraLineTexts: string[] = [];

      for (const line of para.lines ?? []) {
        const words = (line.words ?? []).filter((w) => {
          const t = (w.text || '').trim();
          if (!t) return false;
          const conf = typeof w.confidence === 'number' ? w.confidence : 80;
          // Drop low-confidence stray CJK/symbol noise that Tesseract hallucinates on graphics/boxes
          if (conf < 32 && /^[\u4E00-\u9FFF|{}[\]【】_=\\^~`$]+$/.test(t)) {
            return false;
          }
          if (conf < 18 && t.length <= 2) {
            return false;
          }
          return true;
        });

        let lineText = '';
        let lineX = 40;
        let lineY = Math.max(40, 760 - fragments.length * 16);
        let lineHeight = 12;

        if (words.length > 0 && words.every((w) => w.bbox)) {
          const tokens = words.map((w) => {
            const box = w.bbox!;
            const h = Math.max(6, (box.y1 - box.y0) * invScale);
            const width = Math.max(2, (box.x1 - box.x0) * invScale);
            return {
              x: box.x0 * invScale,
              y: (canvasHeight - box.y1) * invScale,
              height: h,
              width,
              text: w.text.trim(),
              leadingSpace: false,
              trailingSpace: false,
            };
          });
          lineText = cleanKoreanPdfText(joinLineTokensWithSpacing(tokens));
          lineX = tokens[0].x;
          lineY = tokens[0].y;
          lineHeight = Math.max(...tokens.map((t) => t.height));
        } else if (line.text) {
          lineText = cleanKoreanPdfText(line.text);
          if (line.bbox) {
            lineX = line.bbox.x0 * invScale;
            lineY = (canvasHeight - line.bbox.y1) * invScale;
            lineHeight = Math.max(8, (line.bbox.y1 - line.bbox.y0) * invScale);
          }
        }

        if (!lineText) continue;
        // Skip pure low-confidence noise lines (e.g., garbled decorative graphics)
        const lineConf = typeof line.confidence === 'number' ? line.confidence : 80;
        if (lineConf < 35 && assessTextNoise(lineText).isGarbled) {
          continue;
        }

        paraLineTexts.push(lineText);
        fragments.push({
          str: lineText,
          x: lineX,
          y: lineY,
          height: Math.max(8, Math.min(36, lineHeight)),
          hasEOL: true,
        });
      }

      if (paraLineTexts.length > 0) {
        const joined = cleanKoreanPdfText(paraLineTexts.join(' '));
        if (joined) {
          paragraphs.push({
            id: `${chapterId}-ocr-${paragraphs.length + 1}`,
            text: joined,
            type: 'body',
          });
        }
      }
    }
  }

  if (paragraphs.length === 0) {
    return buildOcrPageContent(fallbackRawText, chapterId);
  }

  const extractedCharCount = paragraphs
    .map((p) => p.text.replace(/\s+/g, ''))
    .join('').length;

  return { paragraphs, fragments, extractedCharCount };
}

/**
 * Pure helper merging OCR results into an existing Book.
 * Updates each recognized page's paragraphs and refreshes TOC automatically
 * whenever the book previously had a generic or garbled/low-quality TOC.
 */
export function applyOcrResultsToBook(
  book: Book,
  results: OcrPageResult[],
  options?: {
    forceRefreshToc?: boolean;
    skipTocRefresh?: boolean;
    checkedPageIndices?: number[];
    resetCompletedPages?: boolean;
  }
): Book {
  const newlyCompleted = [
    ...results.map((r) => r.pageIndex),
    ...(options?.checkedPageIndices ?? []),
  ];
  if (results.length === 0 && newlyCompleted.length === 0 && !options?.resetCompletedPages) {
    return book;
  }

  const byIndex = new Map<number, OcrPageResult>();
  for (const r of results) {
    byIndex.set(r.pageIndex, r);
  }

  const nextChapters: Chapter[] = book.chapters.map((ch, idx) => {
    const ocr = byIndex.get(idx);
    if (!ocr || ocr.paragraphs.length === 0) return ch;
    return {
      ...ch,
      paragraphs: ocr.paragraphs,
    };
  });

  const baseCompleted = options?.resetCompletedPages ? [] : getOcrCompletedPageIndices(book);
  const nextCompletedPageIndices = mergeOcrCompletedPageIndices(
    baseCompleted,
    newlyCompleted,
    nextChapters.length
  );

  let nextToc = book.toc;
  if (!options?.skipTocRefresh && (options?.forceRefreshToc || isLowQualityToc(book.toc))) {
    const allPagesFragments: PdfTextFragment[][] = nextChapters.map((ch, idx) => {
      const ocr = byIndex.get(idx);
      if (ocr && ocr.fragments.length > 0) return ocr.fragments;
      const meaningful = ch.paragraphs.filter(
        (p) => !p.id.endsWith('-p-empty') && p.text.trim() !== EMPTY_PDF_PAGE_PLACEHOLDER
      );
      return meaningful.map((p, pIdx) => ({
        str: p.text,
        x: 40,
        y: Math.max(40, 760 - pIdx * 18),
        height: 12,
        hasEOL: true,
      }));
    });

    const printed = parsePrintedTocFromPages(allPagesFragments);
    const inferred =
      printed.entries.length >= 2
        ? printed.entries
        : inferPdfTocFromPages(allPagesFragments, printed.tocPageIndices);

    if (inferred.length > 0) {
      nextToc = inferred;
      for (const entry of inferred) {
        const ch = nextChapters[entry.chapterIndex];
        if (ch && ch.title === `${entry.chapterIndex + 1}페이지` && entry.level === 0) {
          ch.title = entry.title;
        }
      }
    }
  }

  return {
    ...book,
    chapters: nextChapters,
    toc: nextToc,
    ocrCompletedPageIndices: nextCompletedPageIndices,
  };
}

/**
 * Checks which server-side AI OCR providers (Gemini API and/or local Antigravity CLI)
 * are available. Returns both false gracefully in offline/standalone static builds.
 */
export async function checkOcrServerStatus(signal?: AbortSignal): Promise<OcrServerStatus> {
  if (typeof fetch === 'undefined') {
    return { geminiAvailable: false, antigravityAvailable: false };
  }
  try {
    const res = await fetch('/api/ocr/status', { method: 'GET', signal });
    if (!res.ok) {
      return { geminiAvailable: false, antigravityAvailable: false };
    }
    const data = (await res.json()) as Partial<OcrServerStatus>;
    return {
      geminiAvailable: Boolean(data.geminiAvailable),
      antigravityAvailable: Boolean(data.antigravityAvailable),
      model: typeof data.model === 'string' ? data.model : undefined,
      antigravityModel:
        typeof data.antigravityModel === 'string' ? data.antigravityModel : null,
    };
  } catch {
    return { geminiAvailable: false, antigravityAvailable: false };
  }
}

export async function checkGeminiOcrAvailability(signal?: AbortSignal): Promise<boolean> {
  const status = await checkOcrServerStatus(signal);
  return status.geminiAvailable;
}

function waitWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Renders a single PDF page to a clean full-color JPEG (watermarks gently removed with
 * 2D ink-halo protection so Korean & English typography stays razor-sharp for Vision OCR).
 */
async function renderPdfPageForGemini(
  pdf: PDFDocumentProxy,
  pageNum: number
): Promise<{ base64: string; mimeType: 'image/jpeg' }> {
  const page = await pdf.getPage(pageNum);
  const baseVp = page.getViewport({ scale: 1 });
  const maxDim = Math.max(baseVp.width, baseVp.height, 1);
  const scale = Math.min(2.2, 2000 / maxDim);
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    try {
      page.cleanup();
    } catch {
      // Ignore cleanup errors
    }
    throw new Error('캔버스 컨텍스트를 생성할 수 없습니다.');
  }

  try {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const filteredCtx = createWatermarkFilterContext(ctx, {
      mode: 'standard',
      viewportScale: scale,
    });

    await page.render({
      canvasContext: filteredCtx,
      viewport,
      canvas: null,
    }).promise;

    try {
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      if (cleanRasterWatermarkPixels(imageData.data, 'standard', canvas.width, canvas.height) > 0) {
        ctx.putImageData(imageData, 0, 0);
      }
    } catch {
      // Proceed with rendered image if readback fails
    }

    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
    return { base64, mimeType: 'image/jpeg' };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    try {
      page.cleanup();
    } catch {
      // Ignore cleanup errors
    }
  }
}

async function requestServerPageOcrWithRetry(params: {
  provider: ServerOcrProvider;
  providerLabel: string;
  imageBase64: string;
  mimeType: string;
  language: OcrLanguage;
  pageNumber: number;
  signal?: AbortSignal;
}): Promise<{ rawText: string }> {
  const { provider, providerLabel, imageBase64, mimeType, language, pageNumber, signal } = params;
  const maxAttempts = provider === 'gemini' ? 3 : 2;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    try {
      const response = await fetch('/api/ocr/page', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          imageBase64,
          mimeType,
          language,
          pageNumber,
        }),
        signal,
      });

      const payload = (await response.json().catch(() => ({}))) as {
        rawText?: string;
        error?: string;
      };

      if (response.ok) {
        return { rawText: payload.rawText ?? '' };
      }

      const errorMessage =
        payload.error || `${providerLabel} OCR 요청 실패 (HTTP ${response.status})`;
      const err = Object.assign(new Error(errorMessage), {
        statusCode: response.status,
      });

      // Fatal auth/config errors must fail immediately without retrying
      const isFatalConfigError =
        response.status === 400 ||
        response.status === 401 ||
        response.status === 403 ||
        (response.status === 503 &&
          (errorMessage.includes('설정되지') || errorMessage.includes('찾을 수 없습니다')));
      if (isFatalConfigError) {
        throw Object.assign(err, { fatal: true });
      }

      const isRetryable =
        response.status === 429 ||
        response.status === 500 ||
        response.status === 502 ||
        response.status === 503 ||
        response.status === 504;
      if (!isRetryable || attempt >= maxAttempts) {
        throw err;
      }

      lastError = err;
      const delayMs = response.status === 429 ? 2000 * attempt : 900 * attempt;
      await waitWithAbort(delayMs, signal);
    } catch (err) {
      if (signal?.aborted || (err as { name?: string })?.name === 'AbortError') {
        throw err;
      }
      if ((err as { fatal?: boolean })?.fatal || attempt >= maxAttempts) {
        throw err;
      }
      lastError = err instanceof Error ? err : new Error(String(err));
      await waitWithAbort(900 * attempt, signal);
    }
  }

  throw lastError ?? new Error(`${providerLabel} OCR 요청에 실패했습니다.`);
}

/**
 * Runs high-accuracy Korean + English OCR via explicitly selected server-side provider
 * (`gemini` API or local `antigravity` CLI) at `/api/ocr/page`.
 * Streams completed pages via `onPageResult` and retries transient 429/5xx errors so
 * multi-page batches match single-page OCR quality without losing completed progress.
 */
export async function runGeminiPdfOcrOnPages({
  pdfBuffer,
  pageIndices,
  language,
  chapterIds,
  provider = 'gemini',
  signal,
  onProgress,
  onPageResult,
  onPageChecked,
  onPageError,
}: Omit<RunPdfOcrOptions, 'engine'> & { provider?: ServerOcrProvider }): Promise<OcrPageResult[]> {
  if (pageIndices.length === 0) return [];
  if (typeof document === 'undefined') {
    throw new Error('브라우저 환경에서만 OCR을 실행할 수 있습니다.');
  }

  const providerLabel = provider === 'antigravity' ? 'Antigravity CLI' : 'Gemini API';
  const uniqueSortedPages = Array.from(new Set(pageIndices)).sort((a, b) => a - b);
  const totalPages = uniqueSortedPages.length;

  onProgress?.({
    completedPages: 0,
    totalPages,
    currentPageNumber: uniqueSortedPages[0] + 1,
    pageProgress: 0.05,
    stageLabel: `${providerLabel} OCR을 준비하는 중…`,
  });

  const dataCopy = new Uint8Array(pdfBuffer.slice(0));
  const loadingTask = pdfjsLib.getDocument(createPdfDocumentParams(dataCopy));
  const pdf = await loadingTask.promise;

  const results: OcrPageResult[] = [];
  let completedPages = 0;
  let firstError: Error | null = null;

  try {
    for (let i = 0; i < uniqueSortedPages.length; i++) {
      if (signal?.aborted) break;

      // Gentle inter-page pacing for multi-page Gemini batches to avoid burst RPM 429s
      if (i > 0 && provider === 'gemini' && totalPages > 1) {
        await waitWithAbort(320, signal);
        if (signal?.aborted) break;
      }

      const pageIndex = uniqueSortedPages[i];
      const pageNum = pageIndex + 1;
      if (pageNum < 1 || pageNum > pdf.numPages) continue;

      onProgress?.({
        completedPages,
        totalPages,
        currentPageNumber: pageNum,
        pageProgress: 0.2,
        stageLabel: `${pageNum}페이지 이미지 준비 중… (${i + 1}/${totalPages})`,
      });

      const rendered = await renderPdfPageForGemini(pdf, pageNum);
      if (signal?.aborted) break;

      onProgress?.({
        completedPages,
        totalPages,
        currentPageNumber: pageNum,
        pageProgress: 0.55,
        stageLabel: `${pageNum}페이지 ${providerLabel} 문자 인식 중… (${i + 1}/${totalPages})`,
      });

      try {
        const { rawText } = await requestServerPageOcrWithRetry({
          provider,
          providerLabel,
          imageBase64: rendered.base64,
          mimeType: rendered.mimeType,
          language,
          pageNumber: pageNum,
          signal,
        });

        const chapterId = chapterIds[pageIndex] ?? `pdf-page-${pageNum}`;
        const built = parseGeminiPageOcrJson(rawText, chapterId);
        if (built.extractedCharCount > 0) {
          const pageResult: OcrPageResult = {
            pageIndex,
            paragraphs: built.paragraphs,
            fragments: built.fragments,
            extractedCharCount: built.extractedCharCount,
          };
          results.push(pageResult);
          onPageResult?.(pageResult);
        } else {
          onPageChecked?.(pageIndex);
        }
      } catch (err) {
        if (signal?.aborted || (err as { name?: string })?.name === 'AbortError') {
          break;
        }
        const errorObj = err instanceof Error ? err : new Error(String(err));
        if (!firstError) firstError = errorObj;

        // Fatal auth/config error or single-page run: surface error immediately
        if ((err as { fatal?: boolean })?.fatal || totalPages === 1) {
          throw errorObj;
        }
        onPageError?.(pageNum, errorObj.message);
      }

      completedPages = i + 1;
      onProgress?.({
        completedPages,
        totalPages,
        currentPageNumber: pageNum,
        pageProgress: 1,
        stageLabel: `${completedPages} / ${totalPages}페이지 AI 인식 완료`,
      });
    }
  } finally {
    try {
      await loadingTask.destroy();
    } catch {
      // Ignore pdfjs cleanup error
    }
  }

  if (results.length === 0 && firstError && !signal?.aborted) {
    throw firstError;
  }

  return results;
}

/**
 * Extracts a clean hierarchical Table of Contents (PART / CHAPTER / 1.1) from 1..6 printed TOC pages
 * using the explicitly chosen server-side provider (`gemini` or `antigravity`) at `/api/ocr/toc`.
 */
export async function runGeminiTocExtraction({
  pdfBuffer,
  tocPageIndices,
  chapters,
  provider = 'gemini',
  signal,
  onProgress,
}: RunGeminiTocOptions): Promise<GeminiTocExtractionResult> {
  if (typeof document === 'undefined') {
    throw new Error('브라우저 환경에서만 목차 추출을 실행할 수 있습니다.');
  }

  const providerLabel = provider === 'antigravity' ? 'Antigravity CLI' : 'Gemini API';
  const uniquePages = Array.from(new Set(tocPageIndices))
    .filter((idx) => idx >= 0 && idx < chapters.length)
    .sort((a, b) => a - b)
    .slice(0, 6);

  if (uniquePages.length === 0) {
    return { entries: [], offset: 0, scannedPageNumbers: [] };
  }

  const totalPages = uniquePages.length;
  onProgress?.({
    completedPages: 0,
    totalPages,
    currentPageNumber: uniquePages[0] + 1,
    pageProgress: 0.1,
    stageLabel: `목차 ${uniquePages[0] + 1}~${uniquePages[uniquePages.length - 1] + 1}페이지 이미지 준비 중…`,
  });

  const dataCopy = new Uint8Array(pdfBuffer.slice(0));
  const loadingTask = pdfjsLib.getDocument(createPdfDocumentParams(dataCopy));
  const pdf = await loadingTask.promise;

  try {
    const pagesPayload: Array<{ pageNumber: number; imageBase64: string; mimeType: string }> = [];

    for (let i = 0; i < uniquePages.length; i++) {
      if (signal?.aborted) {
        return { entries: [], offset: 0, scannedPageNumbers: [] };
      }
      const pageNum = uniquePages[i] + 1;
      if (pageNum < 1 || pageNum > pdf.numPages) continue;
      const rendered = await renderPdfPageForGemini(pdf, pageNum);
      pagesPayload.push({
        pageNumber: pageNum,
        imageBase64: rendered.base64,
        mimeType: rendered.mimeType,
      });
      onProgress?.({
        completedPages: i + 1,
        totalPages,
        currentPageNumber: pageNum,
        pageProgress: 0.45,
        stageLabel: `목차 페이지 준비 완료 (${i + 1}/${totalPages})`,
      });
    }

    if (pagesPayload.length === 0 || signal?.aborted) {
      return { entries: [], offset: 0, scannedPageNumbers: [] };
    }

    onProgress?.({
      completedPages: totalPages,
      totalPages,
      currentPageNumber: pagesPayload[0].pageNumber,
      pageProgress: 0.75,
      stageLabel: `${providerLabel}로 목차 계층을 분석하는 중…`,
    });

    const response = await fetch('/api/ocr/toc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider,
        pages: pagesPayload,
        totalPages: chapters.length,
      }),
      signal,
    });

    const payload = (await response.json().catch(() => ({}))) as {
      entries?: GeminiTocRawEntry[];
      error?: string;
    };

    if (!response.ok) {
      throw new Error(payload.error || `${providerLabel} 목차 추출 실패 (HTTP ${response.status})`);
    }

    const calibrated = calibrateGeminiTocEntries(
      Array.isArray(payload.entries) ? payload.entries : [],
      chapters.length,
      uniquePages,
      chapters
    );

    return {
      entries: calibrated.entries,
      offset: calibrated.offset,
      scannedPageNumbers: pagesPayload.map((p) => p.pageNumber),
    };
  } finally {
    try {
      await loadingTask.destroy();
    } catch {
      // Ignore pdfjs cleanup error
    }
  }
}

/**
 * Runs OCR on selected pages of a PDF ArrayBuffer using the explicitly chosen engine:
 * - 'gemini': server-side Gemini Vision API
 * - 'antigravity': local Antigravity CLI (`agy`)
 * - 'local': client-side Tesseract.js offline OCR
 */
export async function runPdfOcrOnPages({
  pdfBuffer,
  pageIndices,
  language,
  chapterIds,
  engine = 'local',
  signal,
  onProgress,
  onPageResult,
  onPageChecked,
  onPageError,
}: RunPdfOcrOptions): Promise<OcrPageResult[]> {
  if (engine === 'gemini' || engine === 'antigravity') {
    return runGeminiPdfOcrOnPages({
      pdfBuffer,
      pageIndices,
      language,
      chapterIds,
      provider: engine,
      signal,
      onProgress,
      onPageResult,
      onPageChecked,
      onPageError,
    });
  }

  if (pageIndices.length === 0) return [];
  if (typeof document === 'undefined') {
    throw new Error('브라우저 환경에서만 OCR을 실행할 수 있습니다.');
  }

  const uniqueSortedPages = Array.from(new Set(pageIndices)).sort((a, b) => a - b);
  const totalPages = uniqueSortedPages.length;

  onProgress?.({
    completedPages: 0,
    totalPages,
    currentPageNumber: uniqueSortedPages[0] + 1,
    pageProgress: 0,
    stageLabel: 'OCR 엔진을 준비하는 중…',
  });

  const dataCopy = new Uint8Array(pdfBuffer.slice(0));
  const loadingTask = pdfjsLib.getDocument(createPdfDocumentParams(dataCopy));
  const pdf = await loadingTask.promise;

  let activePageNumber = uniqueSortedPages[0] + 1;
  let completedPages = 0;

  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker(language, 1, {
    logger: (msg: { status?: string; progress?: number }) => {
      if (signal?.aborted) return;
      const pct = typeof msg.progress === 'number' ? msg.progress : 0;
      const label =
        msg.status === 'recognizing text'
          ? `${activePageNumber}페이지 문자 인식 중… (${Math.round(pct * 100)}%)`
          : msg.status === 'loading language traineddata'
            ? '언어 모델 데이터를 불러오는 중…'
            : 'OCR 엔진 초기화 중…';
      onProgress?.({
        completedPages,
        totalPages,
        currentPageNumber: activePageNumber,
        pageProgress: pct,
        stageLabel: label,
      });
    },
  });

  const results: OcrPageResult[] = [];

  try {
    try {
      await worker.setParameters({
        preserve_interword_spaces: '1',
        user_defined_dpi: '300',
      });
    } catch {
      // Optional Tesseract tuning parameters
    }

    for (let i = 0; i < uniqueSortedPages.length; i++) {
      if (signal?.aborted) break;

      const pageIndex = uniqueSortedPages[i];
      const pageNum = pageIndex + 1;
      if (pageNum < 1 || pageNum > pdf.numPages) continue;

      activePageNumber = pageNum;
      onProgress?.({
        completedPages,
        totalPages,
        currentPageNumber: pageNum,
        pageProgress: 0.05,
        stageLabel: `${pageNum}페이지 고화질 전처리 중…`,
      });

      const page = await pdf.getPage(pageNum);
      const baseVp = page.getViewport({ scale: 1 });
      const maxDim = Math.max(baseVp.width, baseVp.height, 1);
      const scale = Math.min(2.6, 2600 / maxDim);
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) continue;

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Strip vector/diagonal watermarks (e.g. buyer ID stamps) before OCR
      const filteredCtx = createWatermarkFilterContext(ctx, {
        mode: 'standard',
        viewportScale: scale,
      });

      await page.render({
        canvasContext: filteredCtx,
        viewport,
        canvas: null,
      }).promise;

      // Strip raster watermarks / tinted paper background & boost colored Korean headings
      try {
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        preprocessOcrImageData(imageData.data);
        ctx.putImageData(imageData, 0, 0);
      } catch {
        // Proceed with raw rendered canvas if pixel readback fails
      }

      if (signal?.aborted) break;

      const recognition = await worker.recognize(canvas, {}, { text: true, blocks: true });
      const chapterId = chapterIds[pageIndex] ?? `pdf-page-${pageNum}`;
      const blocks = (recognition.data as { blocks?: OcrBlockBox[] | null }).blocks;
      const built = buildOcrPageContentFromBlocks(
        blocks,
        recognition.data.text || '',
        chapterId,
        canvas.height,
        scale
      );

      if (built.extractedCharCount > 0) {
        const pageResult: OcrPageResult = {
          pageIndex,
          paragraphs: built.paragraphs,
          fragments: built.fragments,
          extractedCharCount: built.extractedCharCount,
        };
        results.push(pageResult);
        onPageResult?.(pageResult);
      } else {
        onPageChecked?.(pageIndex);
      }

      // Release canvas bitmap memory immediately
      canvas.width = 0;
      canvas.height = 0;
      try {
        page.cleanup();
      } catch {
        // Ignore cleanup errors
      }

      completedPages = i + 1;
      onProgress?.({
        completedPages,
        totalPages,
        currentPageNumber: pageNum,
        pageProgress: 1,
        stageLabel: `${completedPages} / ${totalPages}페이지 인식 완료`,
      });
    }
  } finally {
    try {
      await worker.terminate();
    } catch {
      // Ignore worker cleanup error
    }
    try {
      await loadingTask.destroy();
    } catch {
      // Ignore pdfjs cleanup error
    }
  }

  return results;
}
