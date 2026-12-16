import JSZip from 'jszip';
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
import { mergeBookNotes } from './bookNotepad';

export const BACKUP_FORMAT = 'seojae-library-backup' as const;
export const BACKUP_VERSION = 1 as const;

export interface LibraryBackupPayload {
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
  importedBooks: Book[];
  pdfBlobs: Record<string, ArrayBuffer>;
}

export interface BackupManifest {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: number;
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
  importedBooks: Book[];
  pdfFiles: { bookId: string; path: string; byteLength: number }[];
}

export interface BackupSummary {
  exportedAt: number;
  importedBookCount: number;
  pdfCount: number;
  highlightCount: number;
  bookmarkCount: number;
  progressCount: number;
  bookNoteCount: number;
}

function sanitizeArchiveKey(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]/g, '_');
}

export function buildBackupFilename(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
  return `seojae-backup-${stamp}.seojae.zip`;
}

/**
 * Serializes all localStorage + IndexedDB library state (imported EPUB/TXT/MD/PDF books,
 * raw PDF binaries, reading progress, highlights, memos, bookmarks, and reader settings)
 * into a single portable ZIP archive.
 */
export async function createLibraryBackupArchive(
  payload: LibraryBackupPayload
): Promise<Uint8Array> {
  const zip = new JSZip();
  const pdfFiles: { bookId: string; path: string; byteLength: number }[] = [];

  for (const [bookId, buffer] of Object.entries(payload.pdfBlobs)) {
    if (!buffer || buffer.byteLength === 0) continue;
    const entryPath = `pdfs/${sanitizeArchiveKey(bookId)}.pdf`;
    zip.file(entryPath, new Uint8Array(buffer.slice(0)), { compression: 'STORE' });
    pdfFiles.push({
      bookId,
      path: entryPath,
      byteLength: buffer.byteLength,
    });
  }

  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: Date.now(),
    settings: { ...DEFAULT_READER_SETTINGS, ...payload.settings },
    progressMap: payload.progressMap,
    highlights: payload.highlights,
    bookmarks: payload.bookmarks,
    favoriteBookIds: payload.favoriteBookIds ?? [],
    folders: payload.folders ?? [],
    bookFolderMap: payload.bookFolderMap ?? {},
    bookTitleOverrides: payload.bookTitleOverrides ?? {},
    bookTocOverrides: payload.bookTocOverrides ?? {},
    bookNotes: payload.bookNotes ?? [],
    importedBooks: payload.importedBooks,
    pdfFiles,
  };

  zip.file('manifest.json', JSON.stringify(manifest), {
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  // Also store each memo as an individual JSON file under notes/ for transparent portability
  for (const note of manifest.bookNotes ?? []) {
    if (!note || !note.id) continue;
    zip.file(`notes/${sanitizeArchiveKey(note.id)}.json`, JSON.stringify(note, null, 2), {
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });
  }

  return zip.generateAsync({ type: 'uint8array' });
}

function validateAndNormalizeManifest(raw: unknown): BackupManifest {
  if (!raw || typeof raw !== 'object') {
    throw new Error('올바른 서재 백업 파일이 아닙니다.');
  }
  const obj = raw as Partial<BackupManifest>;
  if (obj.format !== BACKUP_FORMAT) {
    throw new Error('지원하지 않는 백업 형식입니다. 서재에서 내보낸 .seojae.zip 파일을 선택해 주세요.');
  }

  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: typeof obj.exportedAt === 'number' ? obj.exportedAt : Date.now(),
    settings: {
      ...DEFAULT_READER_SETTINGS,
      ...(obj.settings && typeof obj.settings === 'object' ? obj.settings : {}),
    },
    progressMap:
      obj.progressMap && typeof obj.progressMap === 'object' ? obj.progressMap : {},
    highlights: Array.isArray(obj.highlights) ? obj.highlights : [],
    bookmarks: Array.isArray(obj.bookmarks) ? obj.bookmarks : [],
    favoriteBookIds: Array.isArray(obj.favoriteBookIds)
      ? obj.favoriteBookIds.filter((id): id is string => typeof id === 'string')
      : [],
    folders: Array.isArray(obj.folders) ? obj.folders : [],
    bookFolderMap:
      obj.bookFolderMap && typeof obj.bookFolderMap === 'object' && !Array.isArray(obj.bookFolderMap)
        ? obj.bookFolderMap
        : {},
    bookTitleOverrides:
      obj.bookTitleOverrides &&
      typeof obj.bookTitleOverrides === 'object' &&
      !Array.isArray(obj.bookTitleOverrides)
        ? obj.bookTitleOverrides
        : {},
    bookTocOverrides:
      obj.bookTocOverrides &&
      typeof obj.bookTocOverrides === 'object' &&
      !Array.isArray(obj.bookTocOverrides)
        ? obj.bookTocOverrides
        : {},
    bookNotes: Array.isArray(obj.bookNotes) ? obj.bookNotes : [],
    importedBooks: Array.isArray(obj.importedBooks) ? obj.importedBooks : [],
    pdfFiles: Array.isArray(obj.pdfFiles) ? obj.pdfFiles : [],
  };
}

/**
 * Parses a portable .seojae.zip (or plain manifest.json) backup file and extracts
 * all books, PDF binaries, progress, highlights, bookmarks, and reader settings.
 */
export async function parseLibraryBackupArchive(
  input: ArrayBuffer | Uint8Array
): Promise<{ payload: LibraryBackupPayload; summary: BackupSummary }> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength === 0) {
    throw new Error('비어 있는 파일입니다.');
  }

  // Detect ZIP magic header (PK\x03\x04) vs plain JSON
  const isZip = bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;

  if (!isZip) {
    let parsed: unknown;
    try {
      const text = new TextDecoder('utf-8').decode(bytes);
      parsed = JSON.parse(text);
    } catch {
      throw new Error('백업 파일을 읽을 수 없습니다. 손상되었거나 올바른 .seojae.zip 파일이 아닙니다.');
    }
    const manifest = validateAndNormalizeManifest(parsed);
    const payload: LibraryBackupPayload = {
      settings: manifest.settings,
      progressMap: manifest.progressMap,
      highlights: manifest.highlights,
      bookmarks: manifest.bookmarks,
      favoriteBookIds: manifest.favoriteBookIds ?? [],
      folders: manifest.folders ?? [],
      bookFolderMap: manifest.bookFolderMap ?? {},
      bookTitleOverrides: manifest.bookTitleOverrides ?? {},
      bookTocOverrides: manifest.bookTocOverrides ?? {},
      bookNotes: manifest.bookNotes ?? [],
      importedBooks: manifest.importedBooks,
      pdfBlobs: {},
    };
    return {
      payload,
      summary: {
        exportedAt: manifest.exportedAt,
        importedBookCount: payload.importedBooks.length,
        pdfCount: 0,
        highlightCount: payload.highlights.length,
        bookmarkCount: payload.bookmarks.length,
        progressCount: Object.keys(payload.progressMap).length,
        bookNoteCount: payload.bookNotes?.length ?? 0,
      },
    };
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error('ZIP 백업 파일을 열 수 없습니다. 파일이 손상되었는지 확인해 주세요.');
  }

  const manifestEntry = zip.file('manifest.json');
  if (!manifestEntry) {
    throw new Error('백업 파일 안에 manifest.json 정보가 없습니다.');
  }

  let parsedManifest: unknown;
  try {
    parsedManifest = JSON.parse(await manifestEntry.async('text'));
  } catch {
    throw new Error('백업 매니페스트 JSON 형식이 올바르지 않습니다.');
  }

  const manifest = validateAndNormalizeManifest(parsedManifest);
  const pdfBlobs: Record<string, ArrayBuffer> = {};

  for (const pdfRef of manifest.pdfFiles) {
    const fileEntry = zip.file(pdfRef.path);
    if (!fileEntry) continue;
    const u8 = await fileEntry.async('uint8array');
    const copy = new ArrayBuffer(u8.byteLength);
    new Uint8Array(copy).set(u8);
    pdfBlobs[pdfRef.bookId] = copy;
  }

  // Also read standalone notes/*.json entries if present and merge with manifest.bookNotes
  const zipNotes: BookNote[] = [];
  const noteEntries = zip.file(/^notes\/.+\.json$/i);
  for (const entry of noteEntries) {
    try {
      const parsed = JSON.parse(await entry.async('text')) as Partial<BookNote>;
      if (
        parsed &&
        typeof parsed.id === 'string' &&
        typeof parsed.bookId === 'string' &&
        typeof parsed.contentHtml === 'string'
      ) {
        zipNotes.push({
          id: parsed.id,
          bookId: parsed.bookId,
          title: typeof parsed.title === 'string' ? parsed.title : '제목 없는 메모',
          contentHtml: parsed.contentHtml,
          chapterTitle: typeof parsed.chapterTitle === 'string' ? parsed.chapterTitle : undefined,
          createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : Date.now(),
          updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
        });
      }
    } catch {
      // Skip unreadable note file
    }
  }
  const combinedBookNotes = mergeBookNotes(manifest.bookNotes ?? [], zipNotes);

  const payload: LibraryBackupPayload = {
    settings: manifest.settings,
    progressMap: manifest.progressMap,
    highlights: manifest.highlights,
    bookmarks: manifest.bookmarks,
    favoriteBookIds: manifest.favoriteBookIds ?? [],
    folders: manifest.folders ?? [],
    bookFolderMap: manifest.bookFolderMap ?? {},
    bookTitleOverrides: manifest.bookTitleOverrides ?? {},
    bookTocOverrides: manifest.bookTocOverrides ?? {},
    bookNotes: combinedBookNotes,
    importedBooks: manifest.importedBooks,
    pdfBlobs,
  };

  return {
    payload,
    summary: {
      exportedAt: manifest.exportedAt,
      importedBookCount: payload.importedBooks.length,
      pdfCount: Object.keys(pdfBlobs).length,
      highlightCount: payload.highlights.length,
      bookmarkCount: payload.bookmarks.length,
      progressCount: Object.keys(payload.progressMap).length,
      bookNoteCount: combinedBookNotes.length,
    },
  };
}

/**
 * Pure merge helper for combining an imported backup with the user's current local library
 * without losing existing books, highlights, bookmarks, or newer reading progress.
 */
export function mergeLibraryState(
  current: LibraryBackupPayload,
  incoming: LibraryBackupPayload
): LibraryBackupPayload {
  const bookMap = new Map<string, Book>();
  for (const b of current.importedBooks) bookMap.set(b.id, b);
  for (const b of incoming.importedBooks) bookMap.set(b.id, b);

  const progressMap: Record<string, ReadingProgress> = { ...current.progressMap };
  for (const [bookId, inc] of Object.entries(incoming.progressMap)) {
    const existing = progressMap[bookId];
    if (!existing || inc.lastReadAt >= existing.lastReadAt) {
      progressMap[bookId] = inc;
    }
  }

  const highlightMap = new Map<string, Highlight>();
  for (const h of current.highlights) highlightMap.set(h.id, h);
  for (const h of incoming.highlights) {
    const existing = highlightMap.get(h.id);
    if (!existing || h.updatedAt >= existing.updatedAt) {
      highlightMap.set(h.id, h);
    }
  }

  const bookmarkBySlot = new Map<string, Bookmark>();
  for (const bm of current.bookmarks) {
    bookmarkBySlot.set(`${bm.bookId}::${bm.chapterId}`, bm);
  }
  for (const bm of incoming.bookmarks) {
    bookmarkBySlot.set(`${bm.bookId}::${bm.chapterId}`, bm);
  }

  const mergedFavs = Array.from(
    new Set([...(current.favoriteBookIds ?? []), ...(incoming.favoriteBookIds ?? [])])
  );

  const folderMap = new Map<string, BookFolder>();
  for (const f of current.folders ?? []) folderMap.set(f.id, f);
  for (const f of incoming.folders ?? []) folderMap.set(f.id, f);

  const mergedBookFolderMap: Record<string, string> = {
    ...(current.bookFolderMap ?? {}),
    ...(incoming.bookFolderMap ?? {}),
  };

  const mergedTitleOverrides: Record<string, string> = {
    ...(current.bookTitleOverrides ?? {}),
    ...(incoming.bookTitleOverrides ?? {}),
  };

  const mergedTocOverrides: Record<string, TocEntry[]> = {
    ...(current.bookTocOverrides ?? {}),
    ...(incoming.bookTocOverrides ?? {}),
  };

  const mergedBookNotes = mergeBookNotes(
    current.bookNotes ?? [],
    incoming.bookNotes ?? []
  );

  return {
    settings: { ...DEFAULT_READER_SETTINGS, ...incoming.settings },
    progressMap,
    highlights: Array.from(highlightMap.values()).sort((a, b) => b.updatedAt - a.updatedAt),
    bookmarks: Array.from(bookmarkBySlot.values()).sort((a, b) => b.createdAt - a.createdAt),
    favoriteBookIds: mergedFavs,
    folders: Array.from(folderMap.values()).sort((a, b) => a.createdAt - b.createdAt),
    bookFolderMap: mergedBookFolderMap,
    bookTitleOverrides: mergedTitleOverrides,
    bookTocOverrides: mergedTocOverrides,
    bookNotes: mergedBookNotes,
    importedBooks: Array.from(bookMap.values()).sort((a, b) => b.addedAt - a.addedAt),
    pdfBlobs: {
      ...current.pdfBlobs,
      ...incoming.pdfBlobs,
    },
  };
}
