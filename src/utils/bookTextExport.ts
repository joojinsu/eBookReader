import type { Book, Chapter, Paragraph } from '../types/ebook';
import { EMPTY_PDF_PAGE_PLACEHOLDER } from './pdfTextLayout';

export type TextExportFormat = 'txt' | 'md';

export interface PageTextExportResult {
  content: string;
  charCount: number;
  filename: string;
  hasText: boolean;
}

export interface FullBookTextExportResult {
  content: string;
  charCount: number;
  exportedSectionCount: number;
  totalSectionCount: number;
  skippedEmptyCount: number;
  filename: string;
  hasText: boolean;
}

/**
 * Produces a cross-platform safe filename stem (Windows/macOS/Linux safe).
 */
export function sanitizeExportFilename(raw: string, fallback = 'ebook'): string {
  const cleaned = String(raw || '')
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');
  return (cleaned || fallback).slice(0, 80);
}

/**
 * Filters out empty lines and internal PDF unscanned-page placeholder strings.
 */
export function filterMeaningfulParagraphs(paragraphs: Paragraph[]): Paragraph[] {
  return paragraphs.filter((p) => {
    if (!p || typeof p.text !== 'string') return false;
    if (p.id.endsWith('-p-empty')) return false;
    const trimmed = p.text.trim();
    if (!trimmed || trimmed === EMPTY_PDF_PAGE_PLACEHOLDER) return false;
    return true;
  });
}

function formatParagraphLine(paragraph: Paragraph, format: TextExportFormat): string {
  const text = paragraph.text.trim();
  if (format === 'md') {
    if (paragraph.type === 'subheading') return `### ${text}`;
    if (paragraph.type === 'quote') {
      return text
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
    }
    return text;
  }
  return text;
}

function countNonWhitespaceChars(paragraphs: Paragraph[]): number {
  return paragraphs.reduce((sum, p) => sum + p.text.replace(/\s+/g, '').length, 0);
}

/**
 * Formats the currently viewed page (or chapter in scroll mode) as clean UTF-8 text or Markdown.
 */
export function formatCurrentPageText(
  book: Book,
  chapter: Chapter,
  paragraphs: Paragraph[],
  options: {
    format: TextExportFormat;
    pageLabel: string;
    fileSuffix?: string;
  }
): PageTextExportResult {
  const { format, pageLabel, fileSuffix } = options;
  const meaningful = filterMeaningfulParagraphs(paragraphs);
  const charCount = countNonWhitespaceChars(meaningful);
  const safeTitle = sanitizeExportFilename(book.title, 'ebook');
  const safeSuffix = sanitizeExportFilename(fileSuffix || pageLabel, 'page');
  const filename = `${safeTitle}_${safeSuffix}.${format}`;

  if (meaningful.length === 0) {
    return {
      content: '',
      charCount: 0,
      filename,
      hasText: false,
    };
  }

  const body = meaningful.map((p) => formatParagraphLine(p, format)).join('\n\n');

  const content =
    format === 'md'
      ? [
          `# ${book.title}`,
          book.author ? `> 저자: ${book.author} · ${pageLabel}` : `> ${pageLabel}`,
          '',
          `## ${chapter.title}`,
          '',
          body,
          '',
        ].join('\n')
      : [
          book.title,
          book.author ? `저자: ${book.author}` : '',
          `위치: ${pageLabel}`,
          '========================================',
          '',
          body,
          '',
        ]
          .filter((line, idx) => idx !== 1 || line.length > 0)
          .join('\n');

  return {
    content,
    charCount,
    filename,
    hasText: true,
  };
}

/**
 * Formats an entire book (all chapters/pages with extracted text) as clean UTF-8 text or Markdown.
 */
export function formatFullBookText(
  book: Book,
  options: { format: TextExportFormat }
): FullBookTextExportResult {
  const { format } = options;
  const safeTitle = sanitizeExportFilename(book.title, 'ebook');
  const filename = `${safeTitle}_전체.${format}`;

  const sections: string[] = [];
  let charCount = 0;
  let exportedSectionCount = 0;
  let skippedEmptyCount = 0;

  for (const ch of book.chapters) {
    const meaningful = filterMeaningfulParagraphs(ch.paragraphs);
    if (meaningful.length === 0) {
      skippedEmptyCount += 1;
      continue;
    }

    exportedSectionCount += 1;
    charCount += countNonWhitespaceChars(meaningful);
    const body = meaningful.map((p) => formatParagraphLine(p, format)).join('\n\n');

    if (format === 'md') {
      sections.push(`## ${ch.title}\n\n${body}`);
    } else {
      sections.push(`[${ch.title}]\n\n${body}`);
    }
  }

  if (sections.length === 0) {
    return {
      content: '',
      charCount: 0,
      exportedSectionCount: 0,
      totalSectionCount: book.chapters.length,
      skippedEmptyCount,
      filename,
      hasText: false,
    };
  }

  const isPdf = book.format === 'PDF';
  const unitLabel = isPdf ? '페이지' : '장';
  const metaSummary =
    skippedEmptyCount > 0
      ? `추출된 텍스트: ${exportedSectionCount}/${book.chapters.length}${unitLabel}`
      : `총 ${book.chapters.length}${unitLabel}`;

  const content =
    format === 'md'
      ? [
          `# ${book.title}`,
          book.author ? `> 저자: ${book.author} · ${metaSummary}` : `> ${metaSummary}`,
          '',
          sections.join('\n\n---\n\n'),
          '',
        ].join('\n')
      : [
          book.title,
          book.author ? `저자: ${book.author}` : '',
          metaSummary,
          '========================================',
          '',
          sections.join('\n\n----------------------------------------\n\n'),
          '',
        ]
          .filter((line, idx) => idx !== 1 || line.length > 0)
          .join('\n');

  return {
    content,
    charCount,
    exportedSectionCount,
    totalSectionCount: book.chapters.length,
    skippedEmptyCount,
    filename,
    hasText: true,
  };
}

/**
 * Downloads a UTF-8 text or Markdown file to the user's device.
 * Prepends UTF-8 BOM for `.txt` files so Windows Notepad renders Korean cleanly.
 */
export function downloadTextFile(
  filename: string,
  content: string,
  format: TextExportFormat
): void {
  if (typeof document === 'undefined' || typeof Blob === 'undefined') return;
  const mime =
    format === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';
  const payload = format === 'txt' ? `\uFEFF${content}` : content;
  const blob = new Blob([payload], { type: mime });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);

  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}
