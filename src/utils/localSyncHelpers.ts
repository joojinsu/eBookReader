import type {
  Book,
  BookNote,
  Bookmark,
  Highlight,
  ReaderSettings,
  ReadingProgress,
  TocEntry,
} from '../types/ebook';
import { sanitizeNoteHtml } from './bookNotepad';
import { sanitizeExportFilename } from './bookTextExport';
import type { LibraryBackupPayload } from './libraryBackup';
import type { LocalStorageMode } from './localFolderSync';

export const NOTES_ARCHIVE_FORMAT = 'seojae-notes-archive' as const;
export const NOTES_ARCHIVE_VERSION = 1 as const;

export interface MergedBookCollectionResult {
  mergedBooks: Book[];
  diskBookIds: string[];
  browserOnlyBookIds: string[];
}

/**
 * Merges books persisted in the local disk folder (`library-data/books/`) with books found in
 * browser storage (IndexedDB/localStorage) without dropping browser-only books.
 * Disk copies take precedence when IDs match; any book present only in browser storage is
 * returned in `browserOnlyBookIds` so the user can save it to the local folder.
 */
export function mergeBookCollections(
  diskBooks: Book[],
  browserBooks: Book[]
): MergedBookCollectionResult {
  const byId = new Map<string, Book>();
  const diskIdSet = new Set<string>();

  for (const book of diskBooks) {
    if (!book?.id) continue;
    byId.set(book.id, book);
    diskIdSet.add(book.id);
  }

  const browserOnlyBookIds: string[] = [];
  for (const book of browserBooks) {
    if (!book?.id) continue;
    if (!diskIdSet.has(book.id) && !byId.has(book.id)) {
      byId.set(book.id, book);
      browserOnlyBookIds.push(book.id);
    }
  }

  const mergedBooks = Array.from(byId.values()).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));

  return {
    mergedBooks,
    diskBookIds: Array.from(diskIdSet),
    browserOnlyBookIds,
  };
}

/**
 * Determines whether a book currently exists only in the browser's local repository
 * (IndexedDB / localStorage) and has not yet been persisted to the local disk folder.
 */
export function isBookBrowserOnly(
  book: Book,
  diskSyncedBookIds: ReadonlySet<string>,
  localFolderMode: LocalStorageMode
): boolean {
  if (book.source !== 'imported') {
    return false;
  }
  if (localFolderMode === 'browser-only') {
    return true;
  }
  return !diskSyncedBookIds.has(book.id);
}

/**
 * Builds a self-contained single-book backup payload containing the book, its PDF binary (if any),
 * its reading progress, highlights, bookmarks, title/TOC overrides, and all book notes so that
 * restoring it via "기존 서재에 합치기" preserves every memo and annotation cleanly.
 */
export function collectSingleBookArchivePayload(
  book: Book,
  context: {
    settings: ReaderSettings;
    progressMap: Record<string, ReadingProgress>;
    highlights: Highlight[];
    bookmarks: Bookmark[];
    bookTitleOverrides: Record<string, string>;
    bookTocOverrides: Record<string, TocEntry[]>;
    bookNotes: BookNote[];
    pdfBuffer: ArrayBuffer | null;
  }
): LibraryBackupPayload {
  const progress = context.progressMap[book.id];
  const titleOverride = context.bookTitleOverrides[book.id];
  const tocOverride = context.bookTocOverrides[book.id];

  return {
    settings: context.settings,
    progressMap: progress ? { [book.id]: progress } : {},
    highlights: context.highlights.filter((h) => h.bookId === book.id),
    bookmarks: context.bookmarks.filter((b) => b.bookId === book.id),
    favoriteBookIds: [],
    folders: [],
    bookFolderMap: {},
    bookTitleOverrides: titleOverride ? { [book.id]: titleOverride } : {},
    bookTocOverrides: tocOverride ? { [book.id]: tocOverride } : {},
    bookNotes: context.bookNotes.filter((n) => n.bookId === book.id),
    importedBooks: [book],
    pdfBlobs: context.pdfBuffer ? { [book.id]: context.pdfBuffer } : {},
  };
}

export function buildSingleBookArchiveFilename(book: Book): string {
  const safeTitle = sanitizeExportFilename(book.title, '도서');
  return `${safeTitle}_로컬보관.seojae.zip`;
}

export interface PortableNotesArchive {
  format: typeof NOTES_ARCHIVE_FORMAT;
  version: typeof NOTES_ARCHIVE_VERSION;
  exportedAt: number;
  notes: (BookNote & { bookTitle?: string })[];
}

export function buildNotesArchiveFilename(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
  return `seojae-notes-${stamp}.json`;
}

export function serializeNotesArchive(notes: BookNote[], books: Book[]): string {
  const titleByBookId = new Map<string, string>();
  for (const b of books) {
    titleByBookId.set(b.id, b.title);
  }
  const archive: PortableNotesArchive = {
    format: NOTES_ARCHIVE_FORMAT,
    version: NOTES_ARCHIVE_VERSION,
    exportedAt: Date.now(),
    notes: notes.map((n) => ({
      ...n,
      contentHtml: sanitizeNoteHtml(n.contentHtml),
      bookTitle: titleByBookId.get(n.bookId),
    })),
  };
  return JSON.stringify(archive, null, 2);
}

export function parseNotesArchive(rawText: string): BookNote[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('메모 파일을 읽을 수 없습니다. 올바른 JSON 형식인지 확인해 주세요.');
  }

  let candidateList: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    candidateList = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.notes)) {
      candidateList = obj.notes;
    } else if (Array.isArray(obj.bookNotes)) {
      candidateList = obj.bookNotes;
    }
  }

  if (!candidateList) {
    throw new Error('서재 메모 파일 형식이 아닙니다. 내보낸 메모 JSON 파일을 선택해 주세요.');
  }

  const now = Date.now();
  const valid: BookNote[] = [];
  for (const item of candidateList) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Partial<BookNote>;
    if (typeof raw.id !== 'string' || !raw.id.trim()) continue;
    if (typeof raw.bookId !== 'string' || !raw.bookId.trim()) continue;
    if (typeof raw.contentHtml !== 'string') continue;
    valid.push({
      id: raw.id.trim(),
      bookId: raw.bookId.trim(),
      title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : '제목 없는 메모',
      contentHtml: sanitizeNoteHtml(raw.contentHtml),
      chapterTitle: typeof raw.chapterTitle === 'string' ? raw.chapterTitle : undefined,
      createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now,
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : now,
    });
  }

  if (valid.length === 0) {
    throw new Error('불러올 수 있는 유효한 메모가 파일에 없습니다.');
  }

  return valid;
}
