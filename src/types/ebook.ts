export type ReaderTheme = 'light' | 'paper' | 'sepia' | 'dark';

export type ReaderFontFamily = 'batang' | 'dodum' | 'classic';

export type ReaderColumnWidth = 'narrow' | 'medium' | 'wide';

export type ReaderTextAlign = 'left' | 'justify';

export type ReaderLayoutMode = 'scroll' | 'paginated';

export type HighlightColor = 'amber' | 'sage' | 'sky' | 'rose';

export type AnnotationStyle = 'highlight' | 'underline' | 'important';

export interface PdfHighlightRect {
  left: number; // 0..1 relative to PDF page width
  top: number; // 0..1 relative to PDF page height
  width: number; // 0..1
  height: number; // 0..1
}

export type LibraryFilter = 'all' | 'favorites' | 'reading' | 'completed' | 'highlights';

export type LibrarySort = 'recent' | 'title' | 'progress';

export interface BookFolder {
  id: string;
  name: string;
  createdAt: number;
}

export interface Paragraph {
  id: string;
  text: string;
  type?: 'body' | 'quote' | 'poem' | 'subheading';
}

export interface Chapter {
  id: string;
  title: string;
  subtitle?: string;
  paragraphs: Paragraph[];
}

export interface TocEntry {
  id: string;
  title: string;
  chapterIndex: number;
  paragraphId?: string;
  pageNumber?: number;
  level: number;
}

export interface Book {
  id: string;
  title: string;
  author: string;
  category: string;
  year: string;
  description: string;
  coverUrl?: string;
  coverTone: string;
  source: 'curated' | 'imported';
  format: 'EPUB' | 'PDF' | 'TXT' | 'MD' | 'EDITION';
  pdfPageCount?: number;
  addedAt: number;
  chapters: Chapter[];
  toc?: TocEntry[];
  ocrCompletedPageIndices?: number[];
}

export interface Highlight {
  id: string;
  bookId: string;
  chapterId: string;
  paragraphId: string;
  startOffset: number;
  endOffset: number;
  selectedText: string;
  color: HighlightColor;
  style?: AnnotationStyle;
  important?: boolean;
  note: string;
  pdfPageNumber?: number;
  pdfRects?: PdfHighlightRect[];
  createdAt: number;
  updatedAt: number;
}

export interface Bookmark {
  id: string;
  bookId: string;
  chapterId: string;
  chapterIndex: number;
  chapterTitle: string;
  excerpt: string;
  createdAt: number;
}

export interface ReadingProgress {
  bookId: string;
  chapterIndex: number;
  pageIndex: number;
  scrollRatio: number;
  percent: number;
  lastReadAt: number;
}

export interface BookNote {
  id: string;
  bookId: string;
  title: string;
  contentHtml: string;
  chapterTitle?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ReaderSettings {
  theme: ReaderTheme;
  fontFamily: ReaderFontFamily;
  fontSize: number; // 14 - 28 px
  lineHeight: number; // 1.5 - 2.2
  columnWidth: ReaderColumnWidth;
  textAlign: ReaderTextAlign;
  layoutMode: ReaderLayoutMode;
}

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  theme: 'paper',
  fontFamily: 'batang',
  fontSize: 18,
  lineHeight: 1.85,
  columnWidth: 'medium',
  textAlign: 'left',
  layoutMode: 'scroll',
};

export const HIGHLIGHT_COLOR_META: Record<
  HighlightColor,
  { label: string; swatch: string; border: string }
> = {
  amber: { label: '노랑', swatch: '#F2C94C', border: '#C99700' },
  sage: { label: '연두', swatch: '#7EC496', border: '#2E7D4F' },
  sky: { label: '하늘', swatch: '#7BB6EB', border: '#2A6BA8' },
  rose: { label: '분홍', swatch: '#EC99AA', border: '#BE455F' },
};

export const THEME_META: Record<
  ReaderTheme,
  { label: string; description: string; previewBg: string; previewInk: string; previewBorder: string }
> = {
  light: {
    label: '주간',
    description: '선명한 순백 바탕',
    previewBg: '#FFFFFF',
    previewInk: '#18181B',
    previewBorder: '#E5E5E2',
  },
  paper: {
    label: '종이',
    description: '편안한 미색 한지',
    previewBg: '#F7F5F0',
    previewInk: '#22201E',
    previewBorder: '#DCD6C8',
  },
  sepia: {
    label: '세피아',
    description: '따뜻한 고서 색감',
    previewBg: '#EFE7D6',
    previewInk: '#362B1F',
    previewBorder: '#D0C1A3',
  },
  dark: {
    label: '야간',
    description: '눈이 편안한 다크 모드',
    previewBg: '#141517',
    previewInk: '#E6E4DF',
    previewBorder: '#323640',
  },
};
