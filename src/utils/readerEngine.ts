import type {
  Book,
  Highlight,
  LibraryFilter,
  LibrarySort,
  Paragraph,
  ReadingProgress,
  TocEntry,
} from '../types/ebook';

/**
 * Returns a book's extracted hierarchical TOC if available, or derives one
 * cleanly from its chapters and subheading paragraphs.
 */
export function getBookToc(book: Book): TocEntry[] {
  if (book.toc && book.toc.length > 0) {
    return book.toc;
  }

  const entries: TocEntry[] = [];
  book.chapters.forEach((chapter, chapterIndex) => {
    entries.push({
      id: `toc-${chapter.id}`,
      title: chapter.title,
      chapterIndex,
      pageNumber: book.format === 'PDF' ? chapterIndex + 1 : undefined,
      level: 0,
    });

    chapter.paragraphs.forEach((p) => {
      if (p.type === 'subheading' && p.text.trim().length > 0) {
        entries.push({
          id: `toc-${p.id}`,
          title: p.text.trim(),
          chapterIndex,
          paragraphId: p.id,
          pageNumber: book.format === 'PDF' ? chapterIndex + 1 : undefined,
          level: 1,
        });
      }
    });
  });

  return entries;
}

export interface TextSegment {
  text: string;
  start: number;
  end: number;
  highlight?: Highlight;
}

export interface ChapterPage {
  pageIndex: number;
  paragraphs: Paragraph[];
}

export interface SearchMatch {
  bookId: string;
  chapterIndex: number;
  chapterId: string;
  chapterTitle: string;
  paragraphId: string;
  pageIndex: number;
  chapterTotalPages: number;
  snippet: string;
  matchIndex: number;
}

export interface SearchTextPart {
  text: string;
  isMatch: boolean;
  startOffset: number;
}

/**
 * Splits text into matched and non-matched parts for a search query.
 */
export function splitTextBySearchQuery(
  text: string,
  rawQuery: string,
  caseSensitive = false
): SearchTextPart[] {
  const query = rawQuery.trim();
  if (!text || !query) {
    return text ? [{ text, isMatch: false, startOffset: 0 }] : [];
  }

  const haystack = caseSensitive ? text : text.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  const parts: SearchTextPart[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    const idx = haystack.indexOf(needle, cursor);
    if (idx === -1) {
      parts.push({ text: text.slice(cursor), isMatch: false, startOffset: cursor });
      break;
    }
    if (idx > cursor) {
      parts.push({ text: text.slice(cursor, idx), isMatch: false, startOffset: cursor });
    }
    parts.push({ text: text.slice(idx, idx + query.length), isMatch: true, startOffset: idx });
    cursor = idx + query.length;
  }

  return parts;
}

/**
 * Splits a paragraph's text into non-overlapping segments mapped to Highlights.
 * Handles adjacent, nested, and overlapping highlight ranges deterministically.
 */
export function segmentParagraphWithHighlights(
  text: string,
  highlights: Highlight[]
): TextSegment[] {
  if (!text) return [];
  if (!highlights.length) {
    return [{ text, start: 0, end: text.length }];
  }

  const valid = highlights
    .map((h) => ({
      ...h,
      startOffset: Math.max(0, Math.min(text.length, h.startOffset)),
      endOffset: Math.max(0, Math.min(text.length, h.endOffset)),
    }))
    .filter((h) => h.endOffset > h.startOffset)
    .sort((a, b) => a.startOffset - b.startOffset || b.updatedAt - a.updatedAt);

  if (!valid.length) {
    return [{ text, start: 0, end: text.length }];
  }

  // Collect all unique boundary positions
  const points = new Set<number>([0, text.length]);
  for (const h of valid) {
    points.add(h.startOffset);
    points.add(h.endOffset);
  }
  const sortedPoints = Array.from(points).sort((a, b) => a - b);

  const segments: TextSegment[] = [];
  for (let i = 0; i < sortedPoints.length - 1; i++) {
    const start = sortedPoints[i];
    const end = sortedPoints[i + 1];
    if (end <= start) continue;

    // Pick the most recently updated highlight covering this atomic slice
    const covering = valid
      .filter((h) => h.startOffset <= start && h.endOffset >= end)
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];

    const segText = text.slice(start, end);
    const prev = segments[segments.length - 1];
    if (prev && prev.highlight?.id === covering?.id) {
      prev.text += segText;
      prev.end = end;
    } else {
      segments.push({
        text: segText,
        start,
        end,
        highlight: covering,
      });
    }
  }

  return segments;
}

/**
 * Deterministically paginates a chapter's paragraphs into readable pages
 * based on a target character budget adjusted for font size and line height.
 */
export function paginateChapter(
  paragraphs: Paragraph[],
  charsPerPage = 720
): ChapterPage[] {
  if (!paragraphs.length) {
    return [{ pageIndex: 0, paragraphs: [] }];
  }

  const safeBudget = Math.max(240, charsPerPage);
  const pages: ChapterPage[] = [];
  let current: Paragraph[] = [];
  let currentChars = 0;

  for (const p of paragraphs) {
    const weight = p.text.length + (p.type === 'subheading' ? 80 : 50);
    if (current.length > 0 && currentChars + weight > safeBudget) {
      pages.push({ pageIndex: pages.length, paragraphs: current });
      current = [p];
      currentChars = weight;
    } else {
      current.push(p);
      currentChars += weight;
    }
  }

  if (current.length > 0) {
    pages.push({ pageIndex: pages.length, paragraphs: current });
  }

  return pages;
}

/**
 * Computes character budget per page based on typography settings.
 */
export function computeCharsPerPage(fontSize: number, lineHeight: number): number {
  const base = 760;
  const fontScale = (18 / Math.max(12, fontSize)) ** 1.35;
  const lineScale = 1.85 / Math.max(1.3, lineHeight);
  return Math.round(Math.max(260, Math.min(1300, base * fontScale * lineScale)));
}

/**
 * Counts total characters in a book across all chapters.
 */
export function getBookCharCount(book: Book): number {
  let total = 0;
  for (const ch of book.chapters) {
    for (const p of ch.paragraphs) {
      total += p.text.length;
    }
  }
  return total;
}

/**
 * Estimates reading time in minutes (Korean literary average ~500 chars/min).
 */
export function estimateReadingMinutes(charCount: number): number {
  if (charCount <= 0) return 1;
  return Math.max(1, Math.ceil(charCount / 500));
}

/**
 * Calculates overall reading progress percentage (0..100) and remaining minutes.
 */
export function calculateBookProgress(
  book: Book,
  chapterIndex: number,
  chapterRatio: number
): { percent: number; remainingMinutes: number } {
  const totalChars = getBookCharCount(book);
  if (totalChars === 0 || book.chapters.length === 0) {
    return { percent: 0, remainingMinutes: 1 };
  }

  const clampedChapter = Math.max(0, Math.min(book.chapters.length - 1, chapterIndex));
  const clampedRatio = Math.max(0, Math.min(1, chapterRatio));

  let readChars = 0;
  for (let i = 0; i < clampedChapter; i++) {
    for (const p of book.chapters[i].paragraphs) {
      readChars += p.text.length;
    }
  }

  const currentChapterChars = book.chapters[clampedChapter].paragraphs.reduce(
    (sum, p) => sum + p.text.length,
    0
  );
  readChars += currentChapterChars * clampedRatio;

  const percent = Math.min(100, Math.max(0, Math.round((readChars / totalChars) * 100)));
  const remainingChars = Math.max(0, totalChars - readChars);
  const remainingMinutes = remainingChars === 0 ? 0 : estimateReadingMinutes(remainingChars);

  return { percent, remainingMinutes };
}

/**
 * Performs case-insensitive full-text search across all chapters of a book,
 * computing the exact page number for each match given charsPerPage.
 */
export function searchBookContent(
  book: Book,
  rawQuery: string,
  charsPerPage = 720,
  caseSensitive = false
): SearchMatch[] {
  const query = rawQuery.trim();
  if (!query) return [];

  const needle = caseSensitive ? query : query.toLowerCase();
  const matches: SearchMatch[] = [];

  book.chapters.forEach((chapter, chapterIndex) => {
    const chapterPages = paginateChapter(chapter.paragraphs, charsPerPage);
    const paragraphToPage = new Map<string, number>();
    chapterPages.forEach((pg) => {
      pg.paragraphs.forEach((p) => {
        paragraphToPage.set(p.id, pg.pageIndex);
      });
    });

    chapter.paragraphs.forEach((paragraph) => {
      const haystack = caseSensitive ? paragraph.text : paragraph.text.toLowerCase();
      let searchPos = 0;

      while (searchPos < haystack.length) {
        const foundIndex = haystack.indexOf(needle, searchPos);
        if (foundIndex === -1) break;

        const snippetStart = Math.max(0, foundIndex - 28);
        const snippetEnd = Math.min(paragraph.text.length, foundIndex + query.length + 42);
        const prefix = snippetStart > 0 ? '…' : '';
        const suffix = snippetEnd < paragraph.text.length ? '…' : '';
        const snippet = `${prefix}${paragraph.text.slice(snippetStart, snippetEnd)}${suffix}`;

        matches.push({
          bookId: book.id,
          chapterIndex,
          chapterId: chapter.id,
          chapterTitle: chapter.title,
          paragraphId: paragraph.id,
          pageIndex: paragraphToPage.get(paragraph.id) ?? 0,
          chapterTotalPages: Math.max(1, chapterPages.length),
          snippet,
          matchIndex: foundIndex,
        });

        searchPos = foundIndex + needle.length;
      }
    });
  });

  return matches;
}

/**
 * Filters and sorts books for the library shelf view.
 */
export function filterAndSortBooks(
  books: Book[],
  progressMap: Record<string, ReadingProgress>,
  filter: Exclude<LibraryFilter, 'highlights'>,
  searchQuery: string,
  sortBy: LibrarySort,
  favoriteBookIds: string[] = []
): Book[] {
  const query = searchQuery.trim().toLowerCase();
  const favoriteSet = filter === 'favorites' ? new Set(favoriteBookIds) : null;

  const filtered = books.filter((book) => {
    if (query) {
      const matchesMeta =
        book.title.toLowerCase().includes(query) ||
        book.author.toLowerCase().includes(query) ||
        book.category.toLowerCase().includes(query);
      if (!matchesMeta) return false;
    }

    if (filter === 'favorites') {
      return favoriteSet ? favoriteSet.has(book.id) : false;
    }

    const progress = progressMap[book.id]?.percent ?? 0;
    if (filter === 'reading') {
      return progress > 0 && progress < 100;
    }
    if (filter === 'completed') {
      return progress >= 100;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    if (sortBy === 'title') {
      return a.title.localeCompare(b.title, 'ko');
    }
    if (sortBy === 'progress') {
      const pa = progressMap[a.id]?.percent ?? 0;
      const pb = progressMap[b.id]?.percent ?? 0;
      return pb - pa || a.title.localeCompare(b.title, 'ko');
    }
    // recent
    const la = progressMap[a.id]?.lastReadAt ?? a.addedAt;
    const lb = progressMap[b.id]?.lastReadAt ?? b.addedAt;
    return lb - la;
  });
}

/**
 * Extracts a clean first sentence from a paragraph for quick keyboard/mobile highlight.
 */
export function getFirstSentenceRange(text: string): { start: number; end: number; text: string } {
  const trimmed = text.trim();
  if (!trimmed) return { start: 0, end: 0, text: '' };
  const startOffset = text.indexOf(trimmed);
  const sentenceMatch = trimmed.match(/^.+?[.!?。…](?:\s|$)/);
  const sentence = sentenceMatch ? sentenceMatch[0].trim() : trimmed.slice(0, Math.min(trimmed.length, 68));
  return {
    start: startOffset,
    end: startOffset + sentence.length,
    text: sentence,
  };
}
