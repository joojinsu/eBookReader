import JSZip from 'jszip';
import type { Book, Chapter, Paragraph, TocEntry } from '../types/ebook';

const COVER_TONES = ['#284438', '#253348', '#4A3933', '#3D3B4E', '#3A4A3E', '#523C2E'];

function pickCoverTone(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return COVER_TONES[hash % COVER_TONES.length];
}

function cleanFileTitle(filename: string): string {
  return filename.replace(/\.(epub|txt|md|markdown)$/i, '').replace(/[_-]+/g, ' ').trim() || '제목 없는 책';
}

function makeParagraphs(rawBlocks: string[], prefix: string): Paragraph[] {
  return rawBlocks
    .map((block) => block.replace(/\s+/g, ' ').trim())
    .filter((text) => text.length > 0)
    .map((text, idx) => ({
      id: `${prefix}-p-${idx + 1}`,
      text,
      type: 'body' as const,
    }));
}

/**
 * Strips HTML tags and decodes common HTML entities cleanly into paragraph blocks.
 * Works both in browser and Node.js test environments without DOMParser dependency.
 */
export function extractParagraphsFromXhtml(xhtml: string, chapterId: string): {
  heading: string | null;
  paragraphs: Paragraph[];
} {
  const withoutScripts = xhtml
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<head[\s\S]*?<\/head>/gi, '');

  const decodeEntities = (input: string): string =>
    input
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));

  const headingMatch = withoutScripts.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i);
  const heading = headingMatch
    ? decodeEntities(headingMatch[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim() || null
    : null;

  const blocks: Paragraph[] = [];
  const blockRegex = /<(p|blockquote|h2|h3|h4|li|div)[^>]*>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = blockRegex.exec(withoutScripts)) !== null) {
    const tag = match[1].toLowerCase();
    const inner = match[2];
    // Skip wrapper divs that contain nested paragraphs
    if (tag === 'div' && /<(p|div|h[1-6]|blockquote)\b/i.test(inner)) {
      continue;
    }
    const text = decodeEntities(inner.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim();

    if (!text) continue;
    if (heading && idx === 0 && text === heading && (tag === 'h2' || tag === 'h3')) {
      continue;
    }

    idx += 1;
    blocks.push({
      id: `${chapterId}-p-${idx}`,
      text,
      type:
        tag === 'blockquote'
          ? 'quote'
          : tag === 'h2' || tag === 'h3' || tag === 'h4'
            ? 'subheading'
            : 'body',
    });
  }

  if (blocks.length === 0) {
    const fallbackText = decodeEntities(
      withoutScripts.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '\n')
    );
    const lines = fallbackText
      .split(/\n{2,}|\r\n\r\n/)
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    return {
      heading,
      paragraphs: makeParagraphs(lines, chapterId),
    };
  }

  return { heading, paragraphs: blocks };
}

/**
 * Parses a plain text (.txt) document into structured chapters.
 */
export function parsePlainTextBook(filename: string, rawText: string): Book {
  const title = cleanFileTitle(filename);
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    throw new Error('파일 내용이 비어 있습니다.');
  }

  const lines = normalized.split('\n');
  const chapterHeadingPattern =
    /^(제\s*\d+\s*[장편부화절]|chapter\s+\d+|part\s+\d+|\d+\.\s+\S+|#{1,2}\s+\S+)/i;

  const rawChapters: { title: string; blocks: string[] }[] = [];
  let currentTitle = '1장. 본문';
  let currentBlocks: string[] = [];
  let buffer: string[] = [];

  const flushBuffer = () => {
    const joined = buffer.join(' ').trim();
    if (joined) currentBlocks.push(joined);
    buffer = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushBuffer();
      continue;
    }
    if (chapterHeadingPattern.test(trimmed) && trimmed.length <= 64) {
      flushBuffer();
      if (currentBlocks.length > 0) {
        rawChapters.push({ title: currentTitle, blocks: currentBlocks });
      }
      currentTitle = trimmed.replace(/^#{1,2}\s+/, '').trim();
      currentBlocks = [];
    } else {
      buffer.push(trimmed);
    }
  }
  flushBuffer();
  if (currentBlocks.length > 0) {
    rawChapters.push({ title: currentTitle, blocks: currentBlocks });
  }

  const bookId = `imported-txt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  // If only one huge chapter was produced, chunk into manageable chapters (~18 paragraphs each)
  let chapters: Chapter[];
  if (rawChapters.length === 1 && rawChapters[0].blocks.length > 24) {
    const allBlocks = rawChapters[0].blocks;
    const chunkSize = 16;
    chapters = [];
    for (let i = 0; i < allBlocks.length; i += chunkSize) {
      const chIndex = chapters.length + 1;
      const chId = `${bookId}-ch-${chIndex}`;
      chapters.push({
        id: chId,
        title: `${chIndex}장`,
        paragraphs: makeParagraphs(allBlocks.slice(i, i + chunkSize), chId),
      });
    }
  } else {
    chapters = rawChapters.map((ch, idx) => {
      const chId = `${bookId}-ch-${idx + 1}`;
      return {
        id: chId,
        title: ch.title,
        paragraphs: makeParagraphs(ch.blocks, chId),
      };
    });
  }

  return {
    id: bookId,
    title,
    author: '가져온 문서',
    category: '내 서재',
    year: String(new Date().getFullYear()),
    description: `${filename} 파일에서 불러온 전자책입니다.`,
    coverTone: pickCoverTone(title),
    source: 'imported',
    format: 'TXT',
    addedAt: Date.now(),
    chapters,
  };
}

/**
 * Parses a Markdown (.md) document into structured chapters split on H1/H2 headings.
 */
export function parseMarkdownBook(filename: string, rawMarkdown: string): Book {
  const normalized = rawMarkdown.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    throw new Error('마크다운 파일 내용이 비어 있습니다.');
  }

  const bookId = `imported-md-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const lines = normalized.split('\n');

  let bookTitle = cleanFileTitle(filename);
  const chapters: Chapter[] = [];
  let currentTitle = '서문';
  let currentParagraphs: Paragraph[] = [];
  let buffer: string[] = [];

  const stripInlineMd = (text: string) =>
    text
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/(\*\*|__)(.*?)\1/g, '$2')
      .replace(/(\*|_)(.*?)\1/g, '$2')
      .replace(/`([^`]+)`/g, '$1')
      .trim();

  const flushParagraph = (type: Paragraph['type'] = 'body') => {
    const joined = stripInlineMd(buffer.join(' '));
    if (joined) {
      const chIdx = chapters.length + 1;
      currentParagraphs.push({
        id: `${bookId}-ch-${chIdx}-p-${currentParagraphs.length + 1}`,
        text: joined,
        type,
      });
    }
    buffer = [];
  };

  const commitChapter = () => {
    flushParagraph();
    if (currentParagraphs.length > 0) {
      const chIdx = chapters.length + 1;
      chapters.push({
        id: `${bookId}-ch-${chIdx}`,
        title: currentTitle,
        paragraphs: currentParagraphs,
      });
      currentParagraphs = [];
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushParagraph();
      continue;
    }

    if (/^#\s+/.test(trimmed)) {
      const headingText = stripInlineMd(trimmed.replace(/^#\s+/, ''));
      if (chapters.length === 0 && currentParagraphs.length === 0 && buffer.length === 0) {
        bookTitle = headingText || bookTitle;
        currentTitle = headingText || currentTitle;
      } else {
        commitChapter();
        currentTitle = headingText || `제 ${chapters.length + 1}장`;
      }
      continue;
    }

    if (/^##\s+/.test(trimmed)) {
      commitChapter();
      currentTitle = stripInlineMd(trimmed.replace(/^##\s+/, '')) || `제 ${chapters.length + 1}장`;
      continue;
    }

    if (/^###\s+/.test(trimmed)) {
      flushParagraph();
      const chIdx = chapters.length + 1;
      currentParagraphs.push({
        id: `${bookId}-ch-${chIdx}-p-${currentParagraphs.length + 1}`,
        text: stripInlineMd(trimmed.replace(/^###\s+/, '')),
        type: 'subheading',
      });
      continue;
    }

    if (/^>\s?/.test(trimmed)) {
      flushParagraph();
      const chIdx = chapters.length + 1;
      currentParagraphs.push({
        id: `${bookId}-ch-${chIdx}-p-${currentParagraphs.length + 1}`,
        text: stripInlineMd(trimmed.replace(/^>\s?/, '')),
        type: 'quote',
      });
      continue;
    }

    buffer.push(trimmed);
  }
  commitChapter();

  if (chapters.length === 0) {
    throw new Error('읽을 수 있는 본문 문단을 찾지 못했습니다.');
  }

  const toc: TocEntry[] = [];
  chapters.forEach((ch, chIdx) => {
    toc.push({
      id: `md-toc-${ch.id}`,
      title: ch.title,
      chapterIndex: chIdx,
      level: 0,
    });
    ch.paragraphs.forEach((p) => {
      if (p.type === 'subheading') {
        toc.push({
          id: `md-toc-${p.id}`,
          title: p.text,
          chapterIndex: chIdx,
          paragraphId: p.id,
          level: 1,
        });
      }
    });
  });

  return {
    id: bookId,
    title: bookTitle,
    author: '가져온 마크다운',
    category: '내 서재',
    year: String(new Date().getFullYear()),
    description: `${filename} 마크다운 파일에서 불러온 전자책입니다.`,
    coverTone: pickCoverTone(bookTitle),
    source: 'imported',
    format: 'MD',
    addedAt: Date.now(),
    chapters,
    toc,
  };
}

function resolveRelativePath(baseDir: string, relativePath: string): string {
  const combined = baseDir ? `${baseDir}/${relativePath}` : relativePath;
  const parts = combined.split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.join('/');
}

function stripXmlText(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses EPUB 2 NCX (<navMap><navPoint>...</navPoint></navMap>) preserving nesting level.
 */
export function parseEpubNcxToc(
  ncxXml: string,
  ncxDir: string,
  pathToChapterIndex: Map<string, number>
): TocEntry[] {
  const entries: TocEntry[] = [];
  const tokenRegex = /<navPoint\b[^>]*>|<\/navPoint>|<text[^>]*>([\s\S]*?)<\/text>|<content\b[^>]*src=["']([^"']+)["'][^>]*\/?>/gi;
  const stack: { title: string; chapterIndex: number | null; level: number }[] = [];
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(ncxXml)) !== null) {
    const token = match[0];
    if (/^<navPoint\b/i.test(token)) {
      stack.push({ title: '', chapterIndex: null, level: Math.min(2, stack.length) });
    } else if (/^<\/navPoint>/i.test(token)) {
      stack.pop();
    } else if (match[1] !== undefined && stack.length > 0) {
      const top = stack[stack.length - 1];
      if (!top.title) {
        top.title = stripXmlText(match[1]);
      }
    } else if (match[2] !== undefined && stack.length > 0) {
      const top = stack[stack.length - 1];
      if (top.chapterIndex === null) {
        const cleanSrc = decodeURIComponent(match[2].split('#')[0]);
        const resolved = resolveRelativePath(ncxDir, cleanSrc);
        const chapterIndex =
          pathToChapterIndex.get(resolved) ?? pathToChapterIndex.get(cleanSrc) ?? null;
        top.chapterIndex = chapterIndex;
        if (top.title && chapterIndex !== null) {
          entries.push({
            id: `epub-ncx-toc-${entries.length + 1}`,
            title: top.title,
            chapterIndex,
            level: top.level,
          });
        }
      }
    }
  }

  return entries;
}

/**
 * Parses EPUB 3 Navigation Document (<nav epub:type="toc"><ol>...</ol></nav>).
 */
export function parseEpubNavToc(
  navXhtml: string,
  navDir: string,
  pathToChapterIndex: Map<string, number>
): TocEntry[] {
  const tocNavMatch = navXhtml.match(
    /<nav\b[^>]*(?:epub:type|role)=["'][^"']*toc[^"']*["'][^>]*>([\s\S]*?)<\/nav>/i
  );
  const section = tocNavMatch ? tocNavMatch[1] : navXhtml;
  const entries: TocEntry[] = [];
  const tokenRegex = /<ol\b[^>]*>|<\/ol>|<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let depth = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(section)) !== null) {
    const token = match[0];
    if (/^<ol\b/i.test(token)) {
      depth += 1;
    } else if (/^<\/ol>/i.test(token)) {
      depth = Math.max(0, depth - 1);
    } else if (match[1] !== undefined && match[2] !== undefined) {
      const title = stripXmlText(match[2]);
      const cleanHref = decodeURIComponent(match[1].split('#')[0]);
      const resolved = resolveRelativePath(navDir, cleanHref);
      const chapterIndex =
        pathToChapterIndex.get(resolved) ?? pathToChapterIndex.get(cleanHref);
      if (title && chapterIndex !== undefined) {
        entries.push({
          id: `epub-nav-toc-${entries.length + 1}`,
          title,
          chapterIndex,
          level: Math.min(2, Math.max(0, depth - 1)),
        });
      }
    }
  }

  return entries;
}

/**
 * Parses a standard .epub archive (ArrayBuffer or Uint8Array) using JSZip,
 * automatically extracting embedded EPUB 3 NAV or EPUB 2 NCX TOC hierarchy.
 */
export async function parseEpubArchive(
  filename: string,
  data: ArrayBuffer | Uint8Array
): Promise<Book> {
  const zip = await JSZip.loadAsync(data);
  const containerFile = zip.file('META-INF/container.xml');
  if (!containerFile) {
    throw new Error('올바른 EPUB 파일이 아닙니다 (container.xml 누락).');
  }

  const containerXml = await containerFile.async('text');
  const rootfileMatch = containerXml.match(/full-path=["']([^"']+)["']/i);
  if (!rootfileMatch) {
    throw new Error('EPUB 패키지 경로(OPF)를 찾지 못했습니다.');
  }

  const opfPath = rootfileMatch[1];
  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : '';
  const opfFile = zip.file(opfPath);
  if (!opfFile) {
    throw new Error('EPUB 메타데이터 파일(OPF)을 열 수 없습니다.');
  }

  const opfXml = await opfFile.async('text');
  const extractTag = (tag: string): string | null => {
    const m = opfXml.match(new RegExp(`<(?:dc:)?${tag}[^>]*>([\\s\\S]*?)<\\/(?:dc:)?${tag}>`, 'i'));
    return m ? m[1].replace(/<[^>]+>/g, '').trim() : null;
  };

  const title = extractTag('title') || cleanFileTitle(filename);
  const author = extractTag('creator') || '작자 미상';
  const description =
    extractTag('description') || `${filename} EPUB 전자책에서 불러온 도서입니다.`;

  // Build manifest map: id -> { href, mediaType, properties }
  const manifest = new Map<string, { href: string; mediaType: string; properties: string }>();
  const itemRegex = /<item\s+([^>]+?)\/?\s*>/gi;
  let itemMatch: RegExpExecArray | null;
  while ((itemMatch = itemRegex.exec(opfXml)) !== null) {
    const attrs = itemMatch[1];
    const id = attrs.match(/id=["']([^"']+)["']/i)?.[1];
    const href = attrs.match(/href=["']([^"']+)["']/i)?.[1];
    const mediaType = attrs.match(/media-type=["']([^"']+)["']/i)?.[1] ?? '';
    const properties = attrs.match(/properties=["']([^"']+)["']/i)?.[1] ?? '';
    if (id && href) {
      manifest.set(id, { href: decodeURIComponent(href), mediaType, properties });
    }
  }

  // Extract spine order
  const spineIds: string[] = [];
  const spineRegex = /<itemref\s+[^>]*idref=["']([^"']+)["'][^>]*>/gi;
  let spineMatch: RegExpExecArray | null;
  while ((spineMatch = spineRegex.exec(opfXml)) !== null) {
    spineIds.push(spineMatch[1]);
  }

  // Attempt to extract cover image as data URL
  let coverUrl: string | undefined;
  const coverMetaId = opfXml.match(/<meta[^>]*name=["']cover["'][^>]*content=["']([^"']+)["']/i)?.[1];
  let coverEntry = coverMetaId ? manifest.get(coverMetaId) : undefined;
  if (!coverEntry) {
    for (const entry of manifest.values()) {
      if (entry.properties.includes('cover-image') || (/cover/i.test(entry.href) && entry.mediaType.startsWith('image/'))) {
        coverEntry = entry;
        break;
      }
    }
  }
  if (coverEntry && coverEntry.mediaType.startsWith('image/')) {
    const coverPath = resolveRelativePath(opfDir, coverEntry.href);
    const coverFile = zip.file(coverPath);
    if (coverFile) {
      const base64 = await coverFile.async('base64');
      coverUrl = `data:${coverEntry.mediaType};base64,${base64}`;
    }
  }

  const bookId = `imported-epub-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const chapters: Chapter[] = [];
  const pathToChapterIndex = new Map<string, number>();

  for (const idref of spineIds) {
    const entry = manifest.get(idref);
    if (!entry) continue;
    if (!entry.mediaType.includes('html') && !/\.x?html?$/i.test(entry.href)) continue;

    const fullPath = resolveRelativePath(opfDir, entry.href);
    const chapterFile = zip.file(fullPath);
    if (!chapterFile) continue;

    const xhtml = await chapterFile.async('text');
    const chIndex = chapters.length;
    const chId = `${bookId}-ch-${chIndex + 1}`;
    const { heading, paragraphs } = extractParagraphsFromXhtml(xhtml, chId);
    if (paragraphs.length === 0) continue;

    pathToChapterIndex.set(fullPath, chIndex);
    pathToChapterIndex.set(entry.href, chIndex);

    chapters.push({
      id: chId,
      title: heading || `제 ${chIndex + 1}장`,
      paragraphs,
    });
  }

  if (chapters.length === 0) {
    throw new Error('EPUB 내부에서 읽을 수 있는 본문 챕터를 찾지 못했습니다.');
  }

  // Extract hierarchical TOC from EPUB 3 Nav or EPUB 2 NCX
  let extractedToc: TocEntry[] = [];
  for (const entry of manifest.values()) {
    if (entry.properties.split(/\s+/).includes('nav')) {
      const navPath = resolveRelativePath(opfDir, entry.href);
      const navFile = zip.file(navPath);
      if (navFile) {
        const navXhtml = await navFile.async('text');
        const navDir = navPath.includes('/') ? navPath.slice(0, navPath.lastIndexOf('/')) : '';
        extractedToc = parseEpubNavToc(navXhtml, navDir, pathToChapterIndex);
        if (extractedToc.length > 0) break;
      }
    }
  }

  if (extractedToc.length === 0) {
    const spineTocId = opfXml.match(/<spine[^>]*toc=["']([^"']+)["']/i)?.[1];
    let ncxEntry = spineTocId ? manifest.get(spineTocId) : undefined;
    if (!ncxEntry) {
      for (const entry of manifest.values()) {
        if (entry.mediaType === 'application/x-dtbncx+xml' || /\.ncx$/i.test(entry.href)) {
          ncxEntry = entry;
          break;
        }
      }
    }
    if (ncxEntry) {
      const ncxPath = resolveRelativePath(opfDir, ncxEntry.href);
      const ncxFile = zip.file(ncxPath);
      if (ncxFile) {
        const ncxXml = await ncxFile.async('text');
        const ncxDir = ncxPath.includes('/') ? ncxPath.slice(0, ncxPath.lastIndexOf('/')) : '';
        extractedToc = parseEpubNcxToc(ncxXml, ncxDir, pathToChapterIndex);
      }
    }
  }

  // Update generic chapter titles with extracted TOC titles
  for (const tocItem of extractedToc) {
    const ch = chapters[tocItem.chapterIndex];
    if (ch && /^제 \d+장$/.test(ch.title) && tocItem.level === 0) {
      ch.title = tocItem.title;
    }
  }

  const finalToc: TocEntry[] =
    extractedToc.length > 0
      ? extractedToc
      : chapters.map((ch, idx) => ({
          id: `epub-toc-ch-${idx + 1}`,
          title: ch.title,
          chapterIndex: idx,
          level: 0,
        }));

  return {
    id: bookId,
    title,
    author,
    category: 'EPUB 도서',
    year: String(new Date().getFullYear()),
    description,
    coverUrl,
    coverTone: pickCoverTone(title),
    source: 'imported',
    format: 'EPUB',
    addedAt: Date.now(),
    chapters,
    toc: finalToc,
  };
}

export interface ImportedEbookResult {
  book: Book;
  pdfBuffer?: ArrayBuffer;
}

/**
 * Unified file importer supporting .pdf, .epub, .txt, and .md files.
 */
export async function importEbookFile(file: File): Promise<ImportedEbookResult> {
  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.pdf')) {
    const buffer = await file.arrayBuffer();
    const { parsePdfFile } = await import('./pdfParser');
    const book = await parsePdfFile(file.name, buffer);
    return { book, pdfBuffer: buffer };
  }
  if (lowerName.endsWith('.epub')) {
    const buffer = await file.arrayBuffer();
    const book = await parseEpubArchive(file.name, buffer);
    return { book };
  }
  if (lowerName.endsWith('.md') || lowerName.endsWith('.markdown')) {
    const text = await file.text();
    const book = parseMarkdownBook(file.name, text);
    return { book };
  }
  if (lowerName.endsWith('.txt')) {
    const text = await file.text();
    const book = parsePlainTextBook(file.name, text);
    return { book };
  }
  throw new Error('지원하지 않는 파일 형식입니다. PDF, EPUB, TXT, 또는 MD 파일을 선택해 주세요.');
}
