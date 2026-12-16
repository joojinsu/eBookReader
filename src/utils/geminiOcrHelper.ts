import type { Book, Chapter, Paragraph, TocEntry } from '../types/ebook';
import { cleanKoreanPdfText, type PdfTextFragment } from './pdfTextLayout';

export const ALLOWED_OCR_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export const MAX_OCR_IMAGE_BASE64_LENGTH = 8 * 1024 * 1024; // ~6MB raw image

export interface GeminiPageParagraph {
  type?: 'heading' | 'body' | 'quote' | string;
  text: string;
}

export interface GeminiPageOcrPayload {
  heading?: string;
  paragraphs?: GeminiPageParagraph[];
}

export interface GeminiTocRawEntry {
  title: string;
  level?: number;
  printedPage?: number | null;
  isFrontmatter?: boolean;
  isPartHeader?: boolean;
}

export interface GeminiTocPayload {
  entries?: GeminiTocRawEntry[];
  hasContinuation?: boolean;
}

/**
 * Validates incoming OCR image payloads on the server before calling Gemini.
 */
export function validateOcrImagePayload(
  imageBase64: unknown,
  mimeType: unknown
): { ok: true; base64: string; mimeType: string } | { ok: false; error: string } {
  if (typeof mimeType !== 'string' || !ALLOWED_OCR_MIME_TYPES.has(mimeType)) {
    return {
      ok: false,
      error: '지원하지 않는 이미지 형식입니다. (JPEG, PNG, WebP만 허용)',
    };
  }
  if (typeof imageBase64 !== 'string' || imageBase64.trim().length < 32) {
    return { ok: false, error: '유효한 페이지 이미지 데이터가 필요합니다.' };
  }
  const stripped = imageBase64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '').trim();
  if (stripped.length > MAX_OCR_IMAGE_BASE64_LENGTH) {
    return { ok: false, error: '이미지 크기가 허용 한도(6MB)를 초과했습니다.' };
  }
  if (!/^[A-Za-z0-9+/=\s]+$/.test(stripped)) {
    return { ok: false, error: '이미지 인코딩 형식이 올바르지 않습니다.' };
  }
  return { ok: true, base64: stripped.replace(/\s+/g, ''), mimeType };
}

function isLikelyPageOcrPayload(parsed: unknown): boolean {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  const obj = parsed as Record<string, unknown>;
  return Array.isArray(obj.paragraphs) || typeof obj.heading === 'string';
}

function extractFirstBalancedJsonObject(rawText: string): string | null {
  const trimmed = (rawText || '').trim();
  if (!trimmed) return null;

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    const inside = fenceMatch[1].trim();
    if (inside.startsWith('{') && inside.endsWith('}')) {
      try {
        const parsed = JSON.parse(inside);
        if (isLikelyPageOcrPayload(parsed)) {
          return inside;
        }
      } catch {
        // Fall through to balanced scan
      }
    }
  }

  for (let start = 0; start < trimmed.length; start++) {
    if (trimmed[start] !== '{') continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let end = start; end < trimmed.length; end++) {
      const ch = trimmed[end];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          const candidate = trimmed.slice(start, end + 1);
          try {
            const parsed = JSON.parse(candidate);
            if (isLikelyPageOcrPayload(parsed)) {
              return candidate;
            }
          } catch {
            // Try next opening brace
          }
          break;
        }
      }
    }
  }
  return null;
}

function recoverTruncatedOcrJson(rawText: string): GeminiPageOcrPayload | null {
  if (!rawText.includes('"paragraphs"') && !rawText.includes('"text"')) {
    return null;
  }

  let heading = '';
  const headingMatch = rawText.match(/"heading"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (headingMatch) {
    try {
      heading = JSON.parse(`"${headingMatch[1]}"`) as string;
    } catch {
      heading = headingMatch[1];
    }
  }

  const paragraphs: GeminiPageParagraph[] = [];
  const itemRegex =
    /\{\s*"type"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*"text"\s*:\s*"((?:[^"\\]|\\.)*)"\s*\}|\{\s*"text"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*"type"\s*:\s*"((?:[^"\\]|\\.)*)"\s*\}/g;

  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(rawText)) !== null) {
    const rawType = match[1] ?? match[4] ?? 'body';
    const rawItemText = match[2] ?? match[3] ?? '';
    let decodedText = rawItemText;
    try {
      decodedText = JSON.parse(`"${rawItemText}"`) as string;
    } catch {
      // Keep raw string if escape decode fails
    }
    if (decodedText.trim()) {
      paragraphs.push({ type: rawType, text: decodedText });
    }
  }

  if (paragraphs.length === 0 && !heading.trim()) {
    return null;
  }
  return { heading, paragraphs };
}

const OCR_PARAGRAPH_ID_RE = /-(?:ai|ocr)-\d+$/;

/**
 * Returns the sorted, in-bounds 0-based page indices that have already been OCR-processed.
 * When `book.ocrCompletedPageIndices` is explicitly set (including `[]` after a user chooses
 * "새로하기"), it is treated as the authoritative source of truth. Otherwise, falls back to
 * detecting chapters whose paragraphs were produced by prior AI/local OCR runs.
 */
export function getOcrCompletedPageIndices(
  book: Pick<Book, 'chapters' | 'ocrCompletedPageIndices'>
): number[] {
  const totalPages = book.chapters.length;
  if (totalPages <= 0) return [];

  if (Array.isArray(book.ocrCompletedPageIndices)) {
    return Array.from(
      new Set(
        book.ocrCompletedPageIndices.filter(
          (idx) => Number.isInteger(idx) && idx >= 0 && idx < totalPages
        )
      )
    ).sort((a, b) => a - b);
  }

  const inferred: number[] = [];
  book.chapters.forEach((ch, idx) => {
    if (ch.paragraphs.some((p) => OCR_PARAGRAPH_ID_RE.test(p.id))) {
      inferred.push(idx);
    }
  });
  return inferred;
}

/**
 * Returns the sorted 0-based page indices that have not yet been OCR-processed.
 */
export function getRemainingOcrPageIndices(
  book: Pick<Book, 'chapters' | 'ocrCompletedPageIndices'>
): number[] {
  const totalPages = book.chapters.length;
  if (totalPages <= 0) return [];
  const doneSet = new Set(getOcrCompletedPageIndices(book));
  const remaining: number[] = [];
  for (let i = 0; i < totalPages; i++) {
    if (!doneSet.has(i)) {
      remaining.push(i);
    }
  }
  return remaining;
}

/**
 * Merges newly completed OCR page indices into an existing sorted set within `[0..totalPages-1]`.
 */
export function mergeOcrCompletedPageIndices(
  existing: number[],
  newlyCompleted: number[],
  totalPages: number
): number[] {
  if (totalPages <= 0) return [];
  return Array.from(
    new Set(
      [...existing, ...newlyCompleted].filter(
        (idx) => Number.isInteger(idx) && idx >= 0 && idx < totalPages
      )
    )
  ).sort((a, b) => a - b);
}

/**
 * Computes the exact page indices for batch OCR.
 *
 * - `scope: 'all'` (default): selects every page (`0 .. totalPages - 1`) without artificial caps.
 * - `scope: 'resume'`: selects only uncompleted pages not in `completedPageIndices`.
 * - `scope: 'from-current'`: selects consecutive pages from `currentPageIndex` to the end.
 */
export function buildBatchOcrTargetPages(params: {
  totalPages: number;
  currentPageIndex: number;
  engine: 'gemini' | 'antigravity' | 'local';
  scope?: 'all' | 'resume' | 'from-current';
  completedPageIndices?: number[] | null;
  scannedNeedsOcrIndices?: number[] | null;
}): number[] {
  const { totalPages, currentPageIndex, scope = 'all', completedPageIndices } = params;
  if (totalPages <= 0) return [];

  if (scope === 'resume') {
    const doneSet = new Set(
      (completedPageIndices ?? []).filter(
        (idx) => Number.isInteger(idx) && idx >= 0 && idx < totalPages
      )
    );
    const remaining: number[] = [];
    for (let i = 0; i < totalPages; i++) {
      if (!doneSet.has(i)) {
        remaining.push(i);
      }
    }
    return remaining;
  }

  if (scope === 'from-current') {
    const safeStart = Math.max(0, Math.min(totalPages - 1, Math.floor(currentPageIndex)));
    return Array.from({ length: totalPages - safeStart }, (_, i) => safeStart + i);
  }

  return Array.from({ length: totalPages }, (_, i) => i);
}

/**
 * Converts structured Gemini Vision page OCR JSON into Reader Paragraph[]
 * and synthetic PdfTextFragment[] for downstream TOC/search integration.
 */
export function parseGeminiPageOcrJson(
  rawText: string,
  chapterId: string
): {
  paragraphs: Paragraph[];
  fragments: PdfTextFragment[];
  extractedCharCount: number;
} {
  let payload: GeminiPageOcrPayload | null = null;

  const trimmed = (rawText || '').trim();
  if (trimmed) {
    const extracted = extractFirstBalancedJsonObject(trimmed);
    if (extracted) {
      try {
        payload = JSON.parse(extracted) as GeminiPageOcrPayload;
      } catch {
        payload = null;
      }
    }
    if (!payload) {
      payload = recoverTruncatedOcrJson(trimmed);
    }
  }

  const paragraphs: Paragraph[] = [];
  const fragments: PdfTextFragment[] = [];

  if (payload && Array.isArray(payload.paragraphs) && payload.paragraphs.length > 0) {
    const headingText = typeof payload.heading === 'string' ? cleanKoreanPdfText(payload.heading) : '';
    const normalizedHeading = normalizeMatchText(headingText);
    const headingAlreadyPresent =
      Boolean(normalizedHeading) &&
      payload.paragraphs.some(
        (item) =>
          typeof item?.text === 'string' &&
          normalizeMatchText(cleanKoreanPdfText(item.text)) === normalizedHeading
      );

    if (headingText && !headingAlreadyPresent) {
      paragraphs.push({
        id: `${chapterId}-ai-0`,
        text: headingText,
        type: 'subheading',
      });
      fragments.push({
        str: headingText,
        x: 40,
        y: 760,
        height: 18,
        hasEOL: true,
      });
    }

    payload.paragraphs.forEach((item, idx) => {
      const text = typeof item?.text === 'string' ? cleanKoreanPdfText(item.text) : '';
      if (!text) return;
      const pType: Paragraph['type'] =
        item.type === 'heading' || item.type === 'subheading'
          ? 'subheading'
          : item.type === 'quote'
            ? 'quote'
            : 'body';
      paragraphs.push({
        id: `${chapterId}-ai-${idx + 1}`,
        text,
        type: pType,
      });
      fragments.push({
        str: text,
        x: 40,
        y: Math.max(40, 740 - fragments.length * 18),
        height: pType === 'subheading' ? 16 : 12,
        hasEOL: true,
      });
    });
  } else if (trimmed && !trimmed.startsWith('{') && !trimmed.startsWith('```')) {
    // Graceful fallback if Gemini returned plain text lines (never dump raw JSON syntax)
    const blocks = trimmed
      .replace(/\r\n/g, '\n')
      .split(/\n{2,}/)
      .map((b) => cleanKoreanPdfText(b.replace(/\n+/g, ' ')))
      .filter(Boolean);

    blocks.forEach((text, idx) => {
      paragraphs.push({
        id: `${chapterId}-ai-${idx + 1}`,
        text,
        type: idx === 0 && text.length <= 50 ? 'subheading' : 'body',
      });
      fragments.push({
        str: text,
        x: 40,
        y: Math.max(40, 760 - idx * 18),
        height: idx === 0 && text.length <= 50 ? 16 : 12,
        hasEOL: true,
      });
    });
  }

  const extractedCharCount = paragraphs
    .map((p) => p.text.replace(/\s+/g, ''))
    .join('').length;

  return { paragraphs, fragments, extractedCharCount };
}

function normalizeMatchText(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\s·….,:;!?()[\]{}"'`\-–—]/g, '')
    .trim();
}

/**
 * Estimates printed-to-PDF page offset (pdfPage = printedPage + offset) using:
 * 1. Text anchor matching against already-extracted chapter text when available.
 * 2. Fallback heuristic placing the first printed body page right after the last scanned TOC page.
 */
export function calibrateGeminiTocEntries(
  rawEntries: GeminiTocRawEntry[],
  totalPages: number,
  tocPageIndices: number[],
  chapters?: Chapter[]
): { entries: TocEntry[]; offset: number } {
  if (!Array.isArray(rawEntries) || rawEntries.length === 0 || totalPages <= 0) {
    return { entries: [], offset: 0 };
  }

  // Clean and normalize raw entries, dropping Roman frontmatter rows without Arabic page numbers
  const cleaned = rawEntries
    .map((item) => {
      const title = cleanKoreanPdfText(String(item.title ?? ''))
        .replace(/\s+\d{1,4}$/, '')
        .trim();
      const printedPage =
        typeof item.printedPage === 'number' &&
        Number.isFinite(item.printedPage) &&
        item.printedPage >= 1 &&
        item.printedPage <= totalPages + 200
          ? Math.round(item.printedPage)
          : null;
      const isPart =
        Boolean(item.isPartHeader) ||
        /^(PART|부)\s*[0-9IVX]+/i.test(title) ||
        /^제\s*\d+\s*부/.test(title);
      const isChapter =
        /^(CHAPTER|CHAP\.?|장)\s*\d+/i.test(title) || /^제\s*\d+\s*(장|편)/.test(title);
      const isSubsection = /^\d+\.\d+/.test(title);

      let level: 0 | 1 | 2 = 0;
      if (isPart || isChapter) {
        level = 0;
      } else if (isSubsection) {
        level = /^\d+\.\d+\.\d+/.test(title) ? 2 : 1;
      } else if (typeof item.level === 'number') {
        level = item.level >= 2 ? 2 : item.level === 1 ? 1 : 0;
      }

      return {
        title,
        level,
        printedPage,
        isFrontmatter: Boolean(item.isFrontmatter),
        isPart,
      };
    })
    .filter((e) => e.title.length >= 2 && !e.isFrontmatter);

  if (cleaned.length === 0) {
    return { entries: [], offset: 0 };
  }

  // Fill missing printedPage on PART headers from the next numbered chapter entry
  for (let i = 0; i < cleaned.length; i++) {
    if (cleaned[i].printedPage === null) {
      for (let j = i + 1; j < cleaned.length; j++) {
        if (cleaned[j].printedPage !== null) {
          cleaned[i].printedPage = cleaned[j].printedPage;
          break;
        }
      }
    }
  }

  const withPages = cleaned.filter(
    (e): e is typeof e & { printedPage: number } => e.printedPage !== null
  );
  if (withPages.length === 0) {
    return { entries: [], offset: 0 };
  }

  const lastTocPageNum =
    tocPageIndices.length > 0 ? Math.max(...tocPageIndices) + 1 : 1;

  // Try voting on exact offset by matching entry titles against existing chapter text
  const offsetVotes = new Map<number, number>();
  if (chapters && chapters.length > 0) {
    const pageTexts = chapters.map((ch) =>
      normalizeMatchText(ch.paragraphs.slice(0, 6).map((p) => p.text).join(' '))
    );

    for (const item of withPages.slice(0, 24)) {
      const strippedTitle = item.title
        .replace(/^(PART|CHAPTER|CHAP\.?)\s*\d+\s*/i, '')
        .replace(/^\d+(?:\.\d+)*\s+/, '')
        .trim();
      const needle = normalizeMatchText(strippedTitle || item.title);
      if (needle.length < 4) continue;

      const minPdfPage = Math.max(1, item.printedPage - 15);
      const maxPdfPage = Math.min(totalPages, item.printedPage + 90);
      for (let pdfPage = minPdfPage; pdfPage <= maxPdfPage; pdfPage++) {
        if (tocPageIndices.includes(pdfPage - 1)) continue;
        if (pageTexts[pdfPage - 1]?.includes(needle.slice(0, 12))) {
          const offset = pdfPage - item.printedPage;
          offsetVotes.set(offset, (offsetVotes.get(offset) ?? 0) + 1);
          break;
        }
      }
    }
  }

  let bestOffset = 0;
  let bestVotes = 0;
  for (const [offset, votes] of offsetVotes.entries()) {
    if (votes > bestVotes) {
      bestVotes = votes;
      bestOffset = offset;
    }
  }

  // Fallback offset if book text is scanned/empty and yielded no text-anchor votes:
  // If the first body entry's printedPage <= lastTocPageNum, shift so it lands right after TOC.
  if (bestVotes < 2) {
    const firstPrinted = Math.min(...withPages.map((e) => e.printedPage));
    if (firstPrinted <= lastTocPageNum && lastTocPageNum + 1 <= totalPages) {
      // Reserve a small natural gap if TOC ends on an odd/even page
      const candidateOffset = lastTocPageNum + 1 - firstPrinted;
      const maxPrinted = Math.max(...withPages.map((e) => e.printedPage));
      bestOffset =
        maxPrinted + candidateOffset <= totalPages
          ? candidateOffset
          : Math.max(0, totalPages - maxPrinted);
    } else {
      bestOffset = 0;
    }
  }

  const seen = new Set<string>();
  const entries: TocEntry[] = [];
  for (const item of withPages) {
    const pdfPage = Math.max(1, Math.min(totalPages, item.printedPage + bestOffset));
    const chapterIndex = pdfPage - 1;
    const dedupeKey = `${chapterIndex}:${item.title.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    entries.push({
      id: `ai-toc-${entries.length + 1}-p${pdfPage}`,
      title: item.title,
      chapterIndex,
      level: item.level,
    });
  }

  return { entries, offset: bestOffset };
}
