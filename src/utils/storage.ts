import {
  DEFAULT_READER_SETTINGS,
  type Book,
  type BookFolder,
  type BookNote,
  type Bookmark,
  type Highlight,
  type ReaderSettings,
  type ReadingProgress,
  type TocEntry,
} from '../types/ebook';
import type { PopupRect } from './bookNotepad';
import { DEFAULT_TTS_SETTINGS, type TtsSettings } from './readerTts';
import {
  deleteFolderBook,
  isLocalFolderActive,
  mergeFolderBooksAndPdfs,
  readAllFolderPdfs,
  readFolderBooks,
  readFolderPdf,
  replaceFolderBooksAndPdfs,
  writeFolderBook,
  writeFolderPdf,
} from './localFolderSync';

const KEYS = {
  SETTINGS: 'seojae_reader_settings_v1',
  PROGRESS: 'seojae_reading_progress_v1',
  HIGHLIGHTS: 'seojae_highlights_v1',
  BOOKMARKS: 'seojae_bookmarks_v1',
  IMPORTED_BOOKS: 'seojae_imported_books_v1',
  FAVORITES: 'seojae_favorites_v1',
  FOLDERS: 'seojae_folders_v1',
  BOOK_FOLDER_MAP: 'seojae_book_folder_map_v1',
  BOOK_TITLE_OVERRIDES: 'seojae_book_title_overrides_v1',
  BOOK_TOC_OVERRIDES: 'seojae_book_toc_overrides_v1',
  BOOK_NOTES: 'seojae_book_notes_v1',
  NOTEPAD_LAYOUT: 'seojae_notepad_layout_v1',
  TTS_SETTINGS: 'seojae_tts_settings_v1',
} as const;

const IDB_NAME = 'seojae_library_db';
const IDB_STORE = 'imported_books';
const IDB_PDF_STORE = 'pdf_blobs';

function safeParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeGetStorage(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetStorage(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or file:// origin restriction errors
  }
}

export function loadReaderSettings(): ReaderSettings {
  if (typeof window === 'undefined') return DEFAULT_READER_SETTINGS;
  const saved = safeParse<Partial<ReaderSettings>>(safeGetStorage(KEYS.SETTINGS), {});
  return { ...DEFAULT_READER_SETTINGS, ...saved };
}

export function saveReaderSettings(settings: ReaderSettings): void {
  safeSetStorage(KEYS.SETTINGS, JSON.stringify(settings));
}

export function loadTtsSettings(): TtsSettings {
  if (typeof window === 'undefined') return DEFAULT_TTS_SETTINGS;
  const saved = safeParse<Partial<TtsSettings>>(safeGetStorage(KEYS.TTS_SETTINGS), {});
  const rawRate = typeof saved.rate === 'number' && Number.isFinite(saved.rate) ? saved.rate : 1.0;
  return {
    engine: saved.engine === 'gemini' ? 'gemini' : 'browser',
    rate: Math.max(0.5, Math.min(2.5, Number(rawRate.toFixed(2)))),
    browserVoiceUri: typeof saved.browserVoiceUri === 'string' ? saved.browserVoiceUri : '',
    geminiVoice:
      typeof saved.geminiVoice === 'string' && saved.geminiVoice.trim().length > 0
        ? saved.geminiVoice
        : DEFAULT_TTS_SETTINGS.geminiVoice,
    scope: saved.scope === 'current' ? 'current' : 'continuous',
  };
}

export function saveTtsSettings(settings: TtsSettings): void {
  safeSetStorage(KEYS.TTS_SETTINGS, JSON.stringify(settings));
}

export function loadProgressMap(
  seed: Record<string, ReadingProgress>
): Record<string, ReadingProgress> {
  if (typeof window === 'undefined') return seed;
  const raw = safeGetStorage(KEYS.PROGRESS);
  if (!raw) return seed;
  return safeParse<Record<string, ReadingProgress>>(raw, seed);
}

export function saveProgressMap(map: Record<string, ReadingProgress>): void {
  safeSetStorage(KEYS.PROGRESS, JSON.stringify(map));
}

export function loadHighlights(seed: Highlight[]): Highlight[] {
  if (typeof window === 'undefined') return seed;
  const raw = safeGetStorage(KEYS.HIGHLIGHTS);
  if (!raw) return seed;
  return safeParse<Highlight[]>(raw, seed);
}

export function saveHighlights(highlights: Highlight[]): void {
  safeSetStorage(KEYS.HIGHLIGHTS, JSON.stringify(highlights));
}

export function loadBookmarks(seed: Bookmark[]): Bookmark[] {
  if (typeof window === 'undefined') return seed;
  const raw = safeGetStorage(KEYS.BOOKMARKS);
  if (!raw) return seed;
  return safeParse<Bookmark[]>(raw, seed);
}

export function saveBookmarks(bookmarks: Bookmark[]): void {
  safeSetStorage(KEYS.BOOKMARKS, JSON.stringify(bookmarks));
}

export function loadFavoriteBookIds(): string[] {
  if (typeof window === 'undefined') return [];
  const parsed = safeParse<unknown>(safeGetStorage(KEYS.FAVORITES), []);
  return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
}

export function saveFavoriteBookIds(ids: string[]): void {
  safeSetStorage(KEYS.FAVORITES, JSON.stringify(ids));
}

export function loadFolders(): BookFolder[] {
  if (typeof window === 'undefined') return [];
  const parsed = safeParse<unknown>(safeGetStorage(KEYS.FOLDERS), []);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (item): item is BookFolder =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof (item as BookFolder).id === 'string' &&
      typeof (item as BookFolder).name === 'string'
  );
}

export function saveFolders(folders: BookFolder[]): void {
  safeSetStorage(KEYS.FOLDERS, JSON.stringify(folders));
}

export function loadBookFolderMap(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  const parsed = safeParse<unknown>(safeGetStorage(KEYS.BOOK_FOLDER_MAP), {});
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const map: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof v === 'string' && v.length > 0) {
      map[k] = v;
    }
  }
  return map;
}

export function saveBookFolderMap(map: Record<string, string>): void {
  safeSetStorage(KEYS.BOOK_FOLDER_MAP, JSON.stringify(map));
}

export function loadBookTitleOverrides(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  const parsed = safeParse<unknown>(safeGetStorage(KEYS.BOOK_TITLE_OVERRIDES), {});
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const map: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof v === 'string' && v.trim().length > 0) {
      map[k] = v.trim();
    }
  }
  return map;
}

export function saveBookTitleOverrides(map: Record<string, string>): void {
  safeSetStorage(KEYS.BOOK_TITLE_OVERRIDES, JSON.stringify(map));
}

export function loadBookTocOverrides(): Record<string, TocEntry[]> {
  if (typeof window === 'undefined') return {};
  const parsed = safeParse<unknown>(safeGetStorage(KEYS.BOOK_TOC_OVERRIDES), {});
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const map: Record<string, TocEntry[]> = {};
  for (const [bookId, entries] of Object.entries(parsed as Record<string, unknown>)) {
    if (!Array.isArray(entries)) continue;
    const valid = entries.filter(
      (item): item is TocEntry =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as TocEntry).id === 'string' &&
        typeof (item as TocEntry).title === 'string' &&
        typeof (item as TocEntry).chapterIndex === 'number'
    );
    if (valid.length > 0) {
      map[bookId] = valid;
    }
  }
  return map;
}

export function saveBookTocOverrides(map: Record<string, TocEntry[]>): void {
  safeSetStorage(KEYS.BOOK_TOC_OVERRIDES, JSON.stringify(map));
}

export function loadBookNotes(): BookNote[] {
  if (typeof window === 'undefined') return [];
  const parsed = safeParse<unknown>(safeGetStorage(KEYS.BOOK_NOTES), []);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (item): item is BookNote =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof (item as BookNote).id === 'string' &&
      typeof (item as BookNote).bookId === 'string' &&
      typeof (item as BookNote).contentHtml === 'string'
  );
}

export function saveBookNotes(notes: BookNote[]): void {
  safeSetStorage(KEYS.BOOK_NOTES, JSON.stringify(notes));
}

export interface NotepadLayoutPref {
  rect: PopupRect;
  fontSize?: number;
}

export function loadNotepadLayout(): NotepadLayoutPref | null {
  if (typeof window === 'undefined') return null;
  const parsed = safeParse<unknown>(safeGetStorage(KEYS.NOTEPAD_LAYOUT), null);
  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as Partial<NotepadLayoutPref>;
  if (
    !obj.rect ||
    typeof obj.rect.x !== 'number' ||
    typeof obj.rect.y !== 'number' ||
    typeof obj.rect.width !== 'number' ||
    typeof obj.rect.height !== 'number'
  ) {
    return null;
  }
  return {
    rect: obj.rect,
    fontSize: typeof obj.fontSize === 'number' ? obj.fontSize : undefined,
  };
}

export function saveNotepadLayout(pref: NotepadLayoutPref): void {
  safeSetStorage(KEYS.NOTEPAD_LAYOUT, JSON.stringify(pref));
}

function openLibraryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    try {
      const request = window.indexedDB.open(IDB_NAME, 2);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(IDB_PDF_STORE)) {
          db.createObjectStore(IDB_PDF_STORE, { keyPath: 'bookId' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    } catch (err) {
      reject(err);
    }
  });
}

async function persistBookToBrowserOnly(book: Book): Promise<void> {
  try {
    const db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(book);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const existing = safeParse<Book[]>(safeGetStorage(KEYS.IMPORTED_BOOKS), []);
    const next = [book, ...existing.filter((b) => b.id !== book.id)];
    safeSetStorage(KEYS.IMPORTED_BOOKS, JSON.stringify(next));
  }
}

async function persistPdfToBrowserOnly(bookId: string, data: ArrayBuffer): Promise<void> {
  try {
    const db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_PDF_STORE, 'readwrite');
      tx.objectStore(IDB_PDF_STORE).put({ bookId, data: data.slice(0) });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore if IndexedDB is unavailable (e.g. file:// origin)
  }
}

export async function loadBrowserImportedBooks(): Promise<Book[]> {
  try {
    const db = await openLibraryDb();
    return await new Promise<Book[]>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => resolve((req.result as Book[]) || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return safeParse<Book[]>(safeGetStorage(KEYS.IMPORTED_BOOKS), []);
  }
}

export async function loadBrowserPdfBlobs(): Promise<Record<string, ArrayBuffer>> {
  try {
    const db = await openLibraryDb();
    return await new Promise<Record<string, ArrayBuffer>>((resolve, reject) => {
      const tx = db.transaction(IDB_PDF_STORE, 'readonly');
      const req = tx.objectStore(IDB_PDF_STORE).getAll();
      req.onsuccess = () => {
        const records = (req.result as { bookId: string; data: ArrayBuffer }[]) || [];
        const map: Record<string, ArrayBuffer> = {};
        for (const rec of records) {
          if (rec?.bookId && rec.data instanceof ArrayBuffer) {
            map[rec.bookId] = rec.data;
          }
        }
        resolve(map);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return {};
  }
}

export async function loadImportedBooks(): Promise<Book[]> {
  if (isLocalFolderActive()) {
    const diskBooks = await readFolderBooks();
    if (diskBooks.length > 0) {
      return diskBooks;
    }
  }
  return loadBrowserImportedBooks();
}

export async function persistImportedBook(book: Book): Promise<void> {
  await persistBookToBrowserOnly(book);
  if (isLocalFolderActive()) {
    await writeFolderBook(book);
  }
}

export async function persistPdfBlob(bookId: string, data: ArrayBuffer): Promise<void> {
  const copy = data.slice(0);
  await persistPdfToBrowserOnly(bookId, copy);
  if (isLocalFolderActive()) {
    await writeFolderPdf(bookId, copy);
  }
}

export async function loadPdfBlob(bookId: string): Promise<ArrayBuffer | null> {
  if (isLocalFolderActive()) {
    const fromFolder = await readFolderPdf(bookId);
    if (fromFolder) {
      void persistPdfToBrowserOnly(bookId, fromFolder);
      return fromFolder;
    }
  }

  try {
    const db = await openLibraryDb();
    const fromIdb = await new Promise<ArrayBuffer | null>((resolve, reject) => {
      const tx = db.transaction(IDB_PDF_STORE, 'readonly');
      const req = tx.objectStore(IDB_PDF_STORE).get(bookId);
      req.onsuccess = () => {
        const record = req.result as { bookId: string; data: ArrayBuffer } | undefined;
        resolve(record?.data ?? null);
      };
      req.onerror = () => reject(req.error);
    });
    if (fromIdb && isLocalFolderActive()) {
      void writeFolderPdf(bookId, fromIdb);
    }
    return fromIdb;
  } catch {
    return null;
  }
}

export async function deletePdfBlob(bookId: string): Promise<void> {
  try {
    const db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_PDF_STORE, 'readwrite');
      tx.objectStore(IDB_PDF_STORE).delete(bookId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export async function deleteImportedBook(bookId: string): Promise<void> {
  void deletePdfBlob(bookId);
  try {
    const db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(bookId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const existing = safeParse<Book[]>(safeGetStorage(KEYS.IMPORTED_BOOKS), []);
    const next = existing.filter((b) => b.id !== bookId);
    safeSetStorage(KEYS.IMPORTED_BOOKS, JSON.stringify(next));
  }
  if (isLocalFolderActive()) {
    await deleteFolderBook(bookId);
  }
}

export async function loadAllPdfBlobs(): Promise<Record<string, ArrayBuffer>> {
  const browserBlobs = await loadBrowserPdfBlobs();
  if (!isLocalFolderActive()) {
    return browserBlobs;
  }
  const folderBlobs = await readAllFolderPdfs();
  return {
    ...browserBlobs,
    ...folderBlobs,
  };
}

export async function replaceBrowserImportedDataOnly(
  books: Book[],
  pdfBlobs: Record<string, ArrayBuffer>
): Promise<void> {
  try {
    const db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([IDB_STORE, IDB_PDF_STORE], 'readwrite');
      const bookStore = tx.objectStore(IDB_STORE);
      const pdfStore = tx.objectStore(IDB_PDF_STORE);
      bookStore.clear();
      pdfStore.clear();
      for (const book of books) {
        bookStore.put(book);
      }
      for (const [bookId, data] of Object.entries(pdfBlobs)) {
        pdfStore.put({ bookId, data: data.slice(0) });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    safeSetStorage(KEYS.IMPORTED_BOOKS, JSON.stringify(books));
  }
}

export async function replaceAllImportedData(
  books: Book[],
  pdfBlobs: Record<string, ArrayBuffer>
): Promise<void> {
  await replaceBrowserImportedDataOnly(books, pdfBlobs);
  if (isLocalFolderActive()) {
    await replaceFolderBooksAndPdfs(books, pdfBlobs);
  }
}

export async function mergeImportedData(
  books: Book[],
  pdfBlobs: Record<string, ArrayBuffer>
): Promise<void> {
  try {
    const db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([IDB_STORE, IDB_PDF_STORE], 'readwrite');
      const bookStore = tx.objectStore(IDB_STORE);
      const pdfStore = tx.objectStore(IDB_PDF_STORE);
      for (const book of books) {
        bookStore.put(book);
      }
      for (const [bookId, data] of Object.entries(pdfBlobs)) {
        pdfStore.put({ bookId, data: data.slice(0) });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const existing = safeParse<Book[]>(safeGetStorage(KEYS.IMPORTED_BOOKS), []);
    const map = new Map<string, Book>();
    for (const b of existing) map.set(b.id, b);
    for (const b of books) map.set(b.id, b);
    safeSetStorage(KEYS.IMPORTED_BOOKS, JSON.stringify(Array.from(map.values())));
  }

  if (isLocalFolderActive()) {
    await mergeFolderBooksAndPdfs(books, pdfBlobs);
  }
}


