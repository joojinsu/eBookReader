import type { Book, BookFolder } from '../types/ebook';

export type FolderFilterValue = 'all' | 'unassigned' | string;

export function normalizeFolderName(rawName: string): string {
  return rawName.replace(/\s+/g, ' ').trim();
}

export function createBookFolder(
  folders: BookFolder[],
  rawName: string,
  now = Date.now()
): { folders: BookFolder[]; created?: BookFolder; error?: string } {
  const name = normalizeFolderName(rawName);
  if (!name) {
    return { folders, error: '폴더 이름을 입력해 주세요.' };
  }
  if (name.length > 32) {
    return { folders, error: '폴더 이름은 32자 이하로 입력해 주세요.' };
  }
  const duplicate = folders.some((f) => f.name.toLowerCase() === name.toLowerCase());
  if (duplicate) {
    return { folders, error: '같은 이름의 폴더가 이미 있습니다.' };
  }

  const created: BookFolder = {
    id: `folder-${now}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    createdAt: now,
  };
  return {
    folders: [...folders, created],
    created,
  };
}

export function renameBookFolder(
  folders: BookFolder[],
  folderId: string,
  rawName: string
): { folders: BookFolder[]; error?: string } {
  const name = normalizeFolderName(rawName);
  if (!name) {
    return { folders, error: '폴더 이름을 입력해 주세요.' };
  }
  if (name.length > 32) {
    return { folders, error: '폴더 이름은 32자 이하로 입력해 주세요.' };
  }
  const duplicate = folders.some(
    (f) => f.id !== folderId && f.name.toLowerCase() === name.toLowerCase()
  );
  if (duplicate) {
    return { folders, error: '같은 이름의 폴더가 이미 있습니다.' };
  }

  return {
    folders: folders.map((f) => (f.id === folderId ? { ...f, name } : f)),
  };
}

export function deleteBookFolder(
  folders: BookFolder[],
  bookFolderMap: Record<string, string>,
  folderId: string
): { folders: BookFolder[]; bookFolderMap: Record<string, string> } {
  const nextFolders = folders.filter((f) => f.id !== folderId);
  const nextMap: Record<string, string> = {};
  for (const [bookId, assignedId] of Object.entries(bookFolderMap)) {
    if (assignedId !== folderId) {
      nextMap[bookId] = assignedId;
    }
  }
  return {
    folders: nextFolders,
    bookFolderMap: nextMap,
  };
}

export function assignBookToFolder(
  bookFolderMap: Record<string, string>,
  bookId: string,
  folderId: string | null
): Record<string, string> {
  const next = { ...bookFolderMap };
  if (!folderId) {
    delete next[bookId];
  } else {
    next[bookId] = folderId;
  }
  return next;
}

export function toggleFavoriteBook(favoriteBookIds: string[], bookId: string): string[] {
  if (favoriteBookIds.includes(bookId)) {
    return favoriteBookIds.filter((id) => id !== bookId);
  }
  return [bookId, ...favoriteBookIds];
}

export function filterBooksByFolder(
  books: Book[],
  folderFilter: FolderFilterValue,
  folders: BookFolder[],
  bookFolderMap: Record<string, string>
): Book[] {
  if (folderFilter === 'all') return books;
  const validFolderIds = new Set(folders.map((f) => f.id));

  if (folderFilter === 'unassigned') {
    return books.filter((book) => {
      const assigned = bookFolderMap[book.id];
      return !assigned || !validFolderIds.has(assigned);
    });
  }

  return books.filter((book) => bookFolderMap[book.id] === folderFilter);
}

export function countBooksByFolder(
  books: Book[],
  folders: BookFolder[],
  bookFolderMap: Record<string, string>,
  favoriteBookIds: string[]
): {
  all: number;
  favorites: number;
  unassigned: number;
  byFolder: Record<string, number>;
} {
  const validFolderIds = new Set(folders.map((f) => f.id));
  const favSet = new Set(favoriteBookIds);
  const byFolder: Record<string, number> = {};
  for (const f of folders) {
    byFolder[f.id] = 0;
  }

  let favorites = 0;
  let unassigned = 0;

  for (const book of books) {
    if (favSet.has(book.id)) favorites++;
    const assigned = bookFolderMap[book.id];
    if (assigned && validFolderIds.has(assigned)) {
      byFolder[assigned] = (byFolder[assigned] ?? 0) + 1;
    } else {
      unassigned++;
    }
  }

  return {
    all: books.length,
    favorites,
    unassigned,
    byFolder,
  };
}

export const SUPPORTED_EBOOK_EXTENSIONS = new Set(['pdf', 'epub', 'txt', 'md', 'markdown']);

export function normalizeBookTitle(rawTitle: string): string {
  return rawTitle.replace(/\s+/g, ' ').trim();
}

export function validateBookTitle(rawTitle: string): { title?: string; error?: string } {
  const title = normalizeBookTitle(rawTitle);
  if (!title) {
    return { error: '책 제목을 입력해 주세요.' };
  }
  if (title.length > 120) {
    return { error: '책 제목은 120자 이하로 입력해 주세요.' };
  }
  return { title };
}

export function applyBookTitleOverrides(
  books: Book[],
  overrides: Record<string, string>
): Book[] {
  if (!overrides || Object.keys(overrides).length === 0) return books;
  return books.map((book) => {
    const customTitle = overrides[book.id];
    if (customTitle && customTitle !== book.title) {
      return { ...book, title: customTitle };
    }
    return book;
  });
}

export interface FileLikeForImport {
  name: string;
  webkitRelativePath?: string;
}

export function getFileExtension(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? filename;
  const idx = base.lastIndexOf('.');
  if (idx <= 0 || idx === base.length - 1) return '';
  return base.slice(idx + 1).toLowerCase();
}

export function isSupportedEbookFilename(filename: string): boolean {
  const base = filename.split(/[\\/]/).pop() ?? filename;
  if (!base || base.startsWith('.') || base.startsWith('~$')) return false;
  return SUPPORTED_EBOOK_EXTENSIONS.has(getFileExtension(base));
}

export function extractRootFolderName<T extends FileLikeForImport>(files: T[]): string | null {
  const roots = new Set<string>();
  for (const file of files) {
    const rel = file.webkitRelativePath?.replace(/\\/g, '/').trim();
    if (!rel || !rel.includes('/')) continue;
    const firstSegment = rel.split('/')[0]?.trim();
    if (firstSegment) roots.add(firstSegment);
  }
  if (roots.size === 1) {
    return Array.from(roots)[0];
  }
  return null;
}

export function filterSupportedEbookFiles<T extends FileLikeForImport>(files: T[]): {
  supported: T[];
  skippedCount: number;
  detectedFolderName: string | null;
} {
  const supported: T[] = [];
  let skippedCount = 0;

  for (const file of files) {
    if (isSupportedEbookFilename(file.name)) {
      supported.push(file);
    } else {
      skippedCount++;
    }
  }

  supported.sort((a, b) => {
    const keyA = a.webkitRelativePath || a.name;
    const keyB = b.webkitRelativePath || b.name;
    return keyA.localeCompare(keyB, 'ko', { numeric: true, sensitivity: 'base' });
  });

  return {
    supported,
    skippedCount,
    detectedFolderName: extractRootFolderName(supported.length > 0 ? supported : files),
  };
}

export const BOOK_DRAG_MIME = 'application/x-seojae-book-id';
export const BOOK_DRAG_LIST_MIME = 'application/x-seojae-book-ids';

export function assignBooksToFolder(
  bookFolderMap: Record<string, string>,
  bookIds: string[],
  folderId: string | null
): Record<string, string> {
  if (bookIds.length === 0) return bookFolderMap;
  const next = { ...bookFolderMap };
  for (const bookId of bookIds) {
    if (!folderId) {
      delete next[bookId];
    } else {
      next[bookId] = folderId;
    }
  }
  return next;
}

export function resolveDraggedBookIds(
  draggedBookId: string,
  selectedBookIds: string[]
): string[] {
  if (selectedBookIds.length > 0 && selectedBookIds.includes(draggedBookId)) {
    return Array.from(new Set(selectedBookIds));
  }
  return [draggedBookId];
}

export interface SimpleRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function computeMarqueeRect(
  start: { x: number; y: number },
  current: { x: number; y: number }
): SimpleRect & { width: number; height: number } {
  const left = Math.min(start.x, current.x);
  const right = Math.max(start.x, current.x);
  const top = Math.min(start.y, current.y);
  const bottom = Math.max(start.y, current.y);
  return {
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
  };
}

export function doRectsIntersect(a: SimpleRect, b: SimpleRect): boolean {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;
}

export function formatBookMoveFeedback(bookTitle: string, folderName: string | null): string {
  if (!folderName) {
    return `'${bookTitle}' 도서를 미분류로 이동했습니다.`;
  }
  return `'${bookTitle}' 도서를 '${folderName}' 폴더로 이동했습니다.`;
}

export function formatBooksMoveFeedback(
  count: number,
  singleBookTitle: string | undefined,
  folderName: string | null
): string {
  if (count <= 1 && singleBookTitle) {
    return formatBookMoveFeedback(singleBookTitle, folderName);
  }
  if (!folderName) {
    return `${count}권의 도서를 미분류로 이동했습니다.`;
  }
  return `${count}권의 도서를 '${folderName}' 폴더로 이동했습니다.`;
}



