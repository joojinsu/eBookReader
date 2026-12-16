import type {
  Book,
  BookFolder,
  BookNote,
  Bookmark,
  Highlight,
  ReaderSettings,
  ReadingProgress,
  TocEntry,
} from '../types/ebook';

export type LocalStorageMode = 'local-server' | 'fs-access' | 'browser-only';

export interface LocalFolderStatus {
  mode: LocalStorageMode;
  locationLabel: string;
  isFileProtocol: boolean;
  canPickDirectory: boolean;
}

export interface PersistedLibraryState {
  settings: ReaderSettings;
  progressMap: Record<string, ReadingProgress>;
  highlights: Highlight[];
  bookmarks: Bookmark[];
  favoriteBookIds?: string[];
  folders?: BookFolder[];
  bookFolderMap?: Record<string, string>;
  bookTitleOverrides?: Record<string, string>;
  bookTocOverrides?: Record<string, TocEntry[]>;
  bookNotes?: BookNote[];
}

interface LocalServerStatusResponse {
  ok: boolean;
  mode: 'local-folder';
  dataDir: string;
  hasState: boolean;
  bookCount: number;
  pdfCount: number;
}

interface MinimalFileWritable {
  write(data: BlobPart | ArrayBuffer | ArrayBufferView | string): Promise<void>;
  close(): Promise<void>;
}

interface MinimalFileHandle {
  kind: 'file';
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<MinimalFileWritable>;
}

interface MinimalDirectoryHandle {
  kind: 'directory';
  name: string;
  getDirectoryHandle(
    name: string,
    options?: { create?: boolean }
  ): Promise<MinimalDirectoryHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<MinimalFileHandle>;
  removeEntry(name: string): Promise<void>;
  values(): AsyncIterable<MinimalFileHandle | MinimalDirectoryHandle>;
}

interface DirectoryPickerWindow extends Window {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: 'read' | 'readwrite';
  }) => Promise<MinimalDirectoryHandle>;
}

let activeMode: LocalStorageMode = 'browser-only';
let activeDataDir = '';
let activeDirHandle: MinimalDirectoryHandle | null = null;

export function sanitizeStorageId(rawId: string): string {
  const cleaned = String(rawId || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/^\.+/, '');
  return cleaned.slice(0, 160) || 'item';
}

export function isFileProtocolEnv(): boolean {
  return typeof window !== 'undefined' && window.location.protocol === 'file:';
}

export function isDirectoryPickerSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return typeof (window as DirectoryPickerWindow).showDirectoryPicker === 'function';
}

export function getLocalFolderStatus(): LocalFolderStatus {
  const isFileProtocol = isFileProtocolEnv();
  const canPickDirectory = isDirectoryPickerSupported();
  if (activeMode === 'local-server') {
    return {
      mode: 'local-server',
      locationLabel: activeDataDir || 'library-data',
      isFileProtocol,
      canPickDirectory,
    };
  }
  if (activeMode === 'fs-access' && activeDirHandle) {
    return {
      mode: 'fs-access',
      locationLabel: activeDirHandle.name,
      isFileProtocol,
      canPickDirectory,
    };
  }
  return {
    mode: 'browser-only',
    locationLabel: isFileProtocol
      ? '단독 HTML (브라우저 임시 저장)'
      : '브라우저 내부 저장소 (IndexedDB / localStorage)',
    isFileProtocol,
    canPickDirectory,
  };
}

export function isLocalFolderActive(): boolean {
  return activeMode === 'local-server' || (activeMode === 'fs-access' && activeDirHandle !== null);
}

/**
 * Probes `run-local.mjs`'s `/api/local-storage/status` endpoint on startup.
 * Safely no-ops under `file://` or when served from a static host without the local API.
 */
export async function probeLocalServerStorage(): Promise<LocalFolderStatus> {
  if (typeof window === 'undefined' || isFileProtocolEnv()) {
    return getLocalFolderStatus();
  }

  try {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 1800);
    const res = await fetch('/api/local-storage/status', {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    window.clearTimeout(timeoutId);

    if (!res.ok) return getLocalFolderStatus();
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return getLocalFolderStatus();

    const data = (await res.json()) as Partial<LocalServerStatusResponse>;
    if (data && data.ok && data.mode === 'local-folder') {
      activeMode = 'local-server';
      activeDataDir = typeof data.dataDir === 'string' ? data.dataDir : 'library-data';
      activeDirHandle = null;
    }
  } catch {
    // Hosted preview or standalone static mode without local server API
  }

  return getLocalFolderStatus();
}

/**
 * Lets Chrome/Edge users running standalone HTML connect a PC folder via File System Access API.
 */
export async function connectPcDirectory(): Promise<LocalFolderStatus> {
  const picker =
    typeof window !== 'undefined'
      ? (window as DirectoryPickerWindow).showDirectoryPicker
      : undefined;
  if (!picker) {
    throw new Error(
      '이 브라우저는 폴더 직접 연결을 지원하지 않습니다. Chrome·Edge를 사용하거나 start-windows.bat으로 실행해 주세요.'
    );
  }

  const handle = await picker({ id: 'seojae-library-data', mode: 'readwrite' });
  // Ensure subdirectories exist immediately so the layout matches `library-data/`
  await handle.getDirectoryHandle('books', { create: true });
  await handle.getDirectoryHandle('pdfs', { create: true });
  await handle.getDirectoryHandle('notes', { create: true });

  activeDirHandle = handle;
  activeMode = 'fs-access';
  activeDataDir = handle.name;
  return getLocalFolderStatus();
}

async function writeTextToDir(
  dir: MinimalDirectoryHandle,
  filename: string,
  text: string
): Promise<void> {
  const fileHandle = await dir.getFileHandle(filename, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(text);
  await writable.close();
}

async function writeBinaryToDir(
  dir: MinimalDirectoryHandle,
  filename: string,
  buffer: ArrayBuffer
): Promise<void> {
  const fileHandle = await dir.getFileHandle(filename, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(new Uint8Array(buffer));
  await writable.close();
}

export async function readFolderState(): Promise<{
  exists: boolean;
  state: Partial<PersistedLibraryState> | null;
}> {
  if (activeMode === 'local-server') {
    try {
      const res = await fetch('/api/local-storage/state', { cache: 'no-store' });
      if (!res.ok) return { exists: false, state: null };
      const data = (await res.json()) as {
        exists?: boolean;
        state?: Partial<PersistedLibraryState> | null;
      };
      return { exists: Boolean(data.exists), state: data.state ?? null };
    } catch {
      return { exists: false, state: null };
    }
  }

  if (activeMode === 'fs-access' && activeDirHandle) {
    try {
      const fileHandle = await activeDirHandle.getFileHandle('state.json');
      const file = await fileHandle.getFile();
      const parsed = JSON.parse(await file.text()) as Partial<PersistedLibraryState>;
      return { exists: true, state: parsed };
    } catch {
      return { exists: false, state: null };
    }
  }

  return { exists: false, state: null };
}

export async function writeFolderState(state: PersistedLibraryState): Promise<void> {
  if (activeMode === 'local-server') {
    try {
      await fetch('/api/local-storage/state', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state),
      });
    } catch {
      // Ignore transient local write error
    }
    return;
  }

  if (activeMode === 'fs-access' && activeDirHandle) {
    try {
      await writeTextToDir(
        activeDirHandle,
        'state.json',
        JSON.stringify({ ...state, updatedAt: Date.now() }, null, 2)
      );
    } catch {
      // Ignore permission or disk errors
    }
  }
}

export async function readFolderBooks(): Promise<Book[]> {
  if (activeMode === 'local-server') {
    try {
      const res = await fetch('/api/local-storage/books', { cache: 'no-store' });
      if (!res.ok) return [];
      const data = (await res.json()) as { books?: Book[] };
      return Array.isArray(data.books) ? data.books : [];
    } catch {
      return [];
    }
  }

  if (activeMode === 'fs-access' && activeDirHandle) {
    try {
      const booksDir = await activeDirHandle.getDirectoryHandle('books', { create: true });
      const books: Book[] = [];
      for await (const entry of booksDir.values()) {
        if (entry.kind === 'file' && entry.name.endsWith('.json')) {
          try {
            const file = await entry.getFile();
            const parsed = JSON.parse(await file.text()) as Book;
            if (parsed && parsed.id) {
              books.push(parsed);
            }
          } catch {
            // Skip malformed JSON
          }
        }
      }
      books.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
      return books;
    } catch {
      return [];
    }
  }

  return [];
}

export async function writeFolderBook(book: Book): Promise<void> {
  if (activeMode === 'local-server') {
    try {
      await fetch(`/api/local-storage/books/${encodeURIComponent(book.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(book),
      });
    } catch {
      // Ignore transient local write error
    }
    return;
  }

  if (activeMode === 'fs-access' && activeDirHandle) {
    try {
      const booksDir = await activeDirHandle.getDirectoryHandle('books', { create: true });
      await writeTextToDir(
        booksDir,
        `${sanitizeStorageId(book.id)}.json`,
        JSON.stringify(book, null, 2)
      );
    } catch {
      // Ignore
    }
  }
}

export async function deleteFolderBook(bookId: string): Promise<void> {
  if (activeMode === 'local-server') {
    try {
      await fetch(`/api/local-storage/books/${encodeURIComponent(bookId)}`, {
        method: 'DELETE',
      });
    } catch {
      // Ignore
    }
    return;
  }

  if (activeMode === 'fs-access' && activeDirHandle) {
    const safeId = sanitizeStorageId(bookId);
    try {
      const booksDir = await activeDirHandle.getDirectoryHandle('books');
      await booksDir.removeEntry(`${safeId}.json`);
    } catch {
      // File may not exist
    }
    try {
      const pdfsDir = await activeDirHandle.getDirectoryHandle('pdfs');
      await pdfsDir.removeEntry(`${safeId}.pdf`);
    } catch {
      // File may not exist
    }
  }
}

export async function writeFolderPdf(bookId: string, data: ArrayBuffer): Promise<void> {
  if (activeMode === 'local-server') {
    try {
      await fetch(`/api/local-storage/pdfs/${encodeURIComponent(bookId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/pdf' },
        body: new Uint8Array(data.slice(0)),
      });
    } catch {
      // Ignore
    }
    return;
  }

  if (activeMode === 'fs-access' && activeDirHandle) {
    try {
      const pdfsDir = await activeDirHandle.getDirectoryHandle('pdfs', { create: true });
      await writeBinaryToDir(pdfsDir, `${sanitizeStorageId(bookId)}.pdf`, data.slice(0));
    } catch {
      // Ignore
    }
  }
}

export async function readFolderPdf(bookId: string): Promise<ArrayBuffer | null> {
  if (activeMode === 'local-server') {
    try {
      const res = await fetch(`/api/local-storage/pdfs/${encodeURIComponent(bookId)}`, {
        cache: 'no-store',
      });
      if (!res.ok) return null;
      return await res.arrayBuffer();
    } catch {
      return null;
    }
  }

  if (activeMode === 'fs-access' && activeDirHandle) {
    try {
      const pdfsDir = await activeDirHandle.getDirectoryHandle('pdfs');
      const fileHandle = await pdfsDir.getFileHandle(`${sanitizeStorageId(bookId)}.pdf`);
      const file = await fileHandle.getFile();
      return await file.arrayBuffer();
    } catch {
      return null;
    }
  }

  return null;
}

export async function readAllFolderPdfs(books?: Book[]): Promise<Record<string, ArrayBuffer>> {
  const result: Record<string, ArrayBuffer> = {};

  if (activeMode === 'local-server') {
    try {
      const res = await fetch('/api/local-storage/pdfs', { cache: 'no-store' });
      if (!res.ok) return result;
      const data = (await res.json()) as { pdfIds?: string[] };
      const pdfIds = Array.isArray(data.pdfIds) ? data.pdfIds : [];
      for (const id of pdfIds) {
        const buf = await readFolderPdf(id);
        if (buf) result[id] = buf;
      }
    } catch {
      // Ignore
    }
    return result;
  }

  if (activeMode === 'fs-access' && activeDirHandle) {
    try {
      const knownBooks = books ?? (await readFolderBooks());
      const bySafeId = new Map<string, string>();
      for (const b of knownBooks) {
        bySafeId.set(sanitizeStorageId(b.id), b.id);
      }
      const pdfsDir = await activeDirHandle.getDirectoryHandle('pdfs', { create: true });
      for await (const entry of pdfsDir.values()) {
        if (entry.kind === 'file' && entry.name.endsWith('.pdf')) {
          try {
            const base = entry.name.slice(0, -4);
            const id = bySafeId.get(base) || base;
            const file = await entry.getFile();
            result[id] = await file.arrayBuffer();
          } catch {
            // Skip unreadable PDF
          }
        }
      }
    } catch {
      // Ignore
    }
  }

  return result;
}

export async function replaceFolderBooksAndPdfs(
  books: Book[],
  pdfBlobs: Record<string, ArrayBuffer>
): Promise<void> {
  const pdfIds = Object.keys(pdfBlobs);

  if (activeMode === 'local-server') {
    try {
      await fetch('/api/local-storage/books/replace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ books, keepPdfIds: pdfIds }),
      });
      for (const [bookId, buf] of Object.entries(pdfBlobs)) {
        await writeFolderPdf(bookId, buf);
      }
    } catch {
      // Ignore
    }
    return;
  }

  if (activeMode === 'fs-access' && activeDirHandle) {
    try {
      const booksDir = await activeDirHandle.getDirectoryHandle('books', { create: true });
      const pdfsDir = await activeDirHandle.getDirectoryHandle('pdfs', { create: true });

      const keepBookFiles = new Set(books.map((b) => `${sanitizeStorageId(b.id)}.json`));
      const keepPdfFiles = new Set(pdfIds.map((id) => `${sanitizeStorageId(id)}.pdf`));

      for await (const entry of booksDir.values()) {
        if (entry.kind === 'file' && entry.name.endsWith('.json') && !keepBookFiles.has(entry.name)) {
          await booksDir.removeEntry(entry.name);
        }
      }
      for await (const entry of pdfsDir.values()) {
        if (entry.kind === 'file' && entry.name.endsWith('.pdf') && !keepPdfFiles.has(entry.name)) {
          await pdfsDir.removeEntry(entry.name);
        }
      }

      for (const book of books) {
        await writeFolderBook(book);
      }
      for (const [bookId, buf] of Object.entries(pdfBlobs)) {
        await writeFolderPdf(bookId, buf);
      }
    } catch {
      // Ignore
    }
  }
}

export async function mergeFolderBooksAndPdfs(
  books: Book[],
  pdfBlobs: Record<string, ArrayBuffer>
): Promise<void> {
  if (!isLocalFolderActive()) return;
  for (const book of books) {
    await writeFolderBook(book);
  }
  for (const [bookId, buf] of Object.entries(pdfBlobs)) {
    await writeFolderPdf(bookId, buf);
  }
}

export async function readFolderNotes(): Promise<BookNote[]> {
  if (activeMode === 'local-server') {
    try {
      const res = await fetch('/api/local-storage/notes', { cache: 'no-store' });
      if (!res.ok) return [];
      const data = (await res.json()) as { notes?: BookNote[] };
      return Array.isArray(data.notes) ? data.notes : [];
    } catch {
      return [];
    }
  }

  if (activeMode === 'fs-access' && activeDirHandle) {
    try {
      const notesDir = await activeDirHandle.getDirectoryHandle('notes', { create: true });
      const notes: BookNote[] = [];
      for await (const entry of notesDir.values()) {
        if (entry.kind === 'file' && entry.name.endsWith('.json')) {
          try {
            const file = await entry.getFile();
            const parsed = JSON.parse(await file.text()) as BookNote;
            if (parsed && typeof parsed.id === 'string' && typeof parsed.bookId === 'string') {
              notes.push(parsed);
            }
          } catch {
            // Skip malformed JSON
          }
        }
      }
      notes.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      return notes;
    } catch {
      return [];
    }
  }

  return [];
}

export async function writeFolderNote(note: BookNote): Promise<void> {
  if (activeMode === 'local-server') {
    try {
      await fetch(`/api/local-storage/notes/${encodeURIComponent(note.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(note),
      });
    } catch {
      // Ignore transient write error
    }
    return;
  }

  if (activeMode === 'fs-access' && activeDirHandle) {
    try {
      const notesDir = await activeDirHandle.getDirectoryHandle('notes', { create: true });
      await writeTextToDir(
        notesDir,
        `${sanitizeStorageId(note.id)}.json`,
        JSON.stringify(note, null, 2)
      );
    } catch {
      // Ignore
    }
  }
}

export async function deleteFolderNote(noteId: string): Promise<void> {
  if (activeMode === 'local-server') {
    try {
      await fetch(`/api/local-storage/notes/${encodeURIComponent(noteId)}`, {
        method: 'DELETE',
      });
    } catch {
      // Ignore
    }
    return;
  }

  if (activeMode === 'fs-access' && activeDirHandle) {
    try {
      const notesDir = await activeDirHandle.getDirectoryHandle('notes');
      await notesDir.removeEntry(`${sanitizeStorageId(noteId)}.json`);
    } catch {
      // File may not exist
    }
  }
}

export async function replaceFolderNotes(notes: BookNote[]): Promise<void> {
  if (activeMode === 'local-server') {
    try {
      await fetch('/api/local-storage/notes/replace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes }),
      });
    } catch {
      // Ignore
    }
    return;
  }

  if (activeMode === 'fs-access' && activeDirHandle) {
    try {
      const notesDir = await activeDirHandle.getDirectoryHandle('notes', { create: true });
      const keepFiles = new Set(notes.map((n) => `${sanitizeStorageId(n.id)}.json`));
      for await (const entry of notesDir.values()) {
        if (entry.kind === 'file' && entry.name.endsWith('.json') && !keepFiles.has(entry.name)) {
          await notesDir.removeEntry(entry.name);
        }
      }
      for (const note of notes) {
        await writeFolderNote(note);
      }
    } catch {
      // Ignore
    }
  }
}

export async function mergeFolderNotes(notes: BookNote[]): Promise<void> {
  if (!isLocalFolderActive()) return;
  for (const note of notes) {
    await writeFolderNote(note);
  }
}
