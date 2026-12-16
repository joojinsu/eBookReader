import { useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent as ReactMouseEvent } from 'react';
import {
  Archive,
  ArrowRight,
  BookOpen,
  Check,
  Download,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDriveDownload,
  MessageSquareText,
  NotebookPen,
  Pencil,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  HIGHLIGHT_COLOR_META,
  type Book,
  type BookFolder,
  type BookNote,
  type Highlight,
  type HighlightColor,
  type LibraryFilter,
  type LibrarySort,
  type ReadingProgress,
} from '../types/ebook';
import {
  BOOK_DRAG_LIST_MIME,
  BOOK_DRAG_MIME,
  computeMarqueeRect,
  countBooksByFolder,
  doRectsIntersect,
  filterBooksByFolder,
  formatBooksMoveFeedback,
  resolveDraggedBookIds,
  type FolderFilterValue,
} from '../utils/libraryOrganization';
import { ANNOTATION_STYLE_META, resolveAnnotationStyle } from '../utils/pdfAnnotations';
import {
  estimateReadingMinutes,
  filterAndSortBooks,
  getBookCharCount,
} from '../utils/readerEngine';
import { downloadTextFile, formatFullBookText } from '../utils/bookTextExport';
import { formatNoteTimestamp, htmlToMarkdown, htmlToPlainText } from '../utils/bookNotepad';
import type { LocalFolderStatus } from '../utils/localFolderSync';
import {
  buildNotesArchiveFilename,
  isBookBrowserOnly,
  parseNotesArchive,
  serializeNotesArchive,
} from '../utils/localSyncHelpers';
import { BookCover } from './BookCover';

export interface SaveLocalBookResult {
  mode: 'folder' | 'download';
  locationLabel?: string;
  filename?: string;
  sizeBytes?: number;
  noteCount: number;
}

interface LibraryViewProps {
  books: Book[];
  progressMap: Record<string, ReadingProgress>;
  highlights: Highlight[];
  bookNotes: BookNote[];
  favoriteBookIds: string[];
  folders: BookFolder[];
  bookFolderMap: Record<string, string>;
  localFolderStatus: LocalFolderStatus;
  diskSyncedBookIds: ReadonlySet<string>;
  onOpenBook: (
    bookId: string,
    chapterIndex?: number,
    paragraphId?: string,
    openNotepadNoteId?: string | null
  ) => void;
  onOpenImport: () => void;
  onOpenBackup: () => void;
  onDeleteBook: (bookId: string) => void;
  onDeleteHighlight: (highlightId: string) => void;
  onDeleteBookNote: (noteId: string) => void;
  onImportNotes: (notes: BookNote[]) => number;
  onSaveBookToLocal: (bookId: string) => Promise<SaveLocalBookResult>;
  onSaveAllUnsavedBooksToLocal: () => Promise<{
    savedCount: number;
    mode: 'folder' | 'download';
    filename?: string;
  }>;
  onToggleFavorite: (bookId: string) => void;
  onCreateFolder: (name: string) => { created?: BookFolder; error?: string };
  onRenameFolder: (folderId: string, name: string) => { error?: string };
  onDeleteFolder: (folderId: string) => void;
  onAssignBookFolder: (bookId: string, folderId: string | null) => void;
  onAssignBooksFolder: (bookIds: string[], folderId: string | null) => void;
  onRenameBook: (bookId: string, title: string) => { error?: string };
}

const NAV_ITEMS: { id: LibraryFilter; label: string }[] = [
  { id: 'all', label: '전체 도서' },
  { id: 'favorites', label: '즐겨찾기' },
  { id: 'reading', label: '읽는 중' },
  { id: 'completed', label: '완독' },
  { id: 'highlights', label: '메모 · 밑줄' },
];

const COLOR_FILTERS: { id: HighlightColor | 'all'; label: string }[] = [
  { id: 'all', label: '전체' },
  { id: 'amber', label: '노랑' },
  { id: 'sage', label: '연두' },
  { id: 'sky', label: '하늘' },
  { id: 'rose', label: '분홍' },
];

export function LibraryView({
  books,
  progressMap,
  highlights,
  bookNotes,
  favoriteBookIds,
  folders,
  bookFolderMap,
  localFolderStatus,
  diskSyncedBookIds,
  onOpenBook,
  onOpenImport,
  onOpenBackup,
  onDeleteBook,
  onDeleteHighlight,
  onDeleteBookNote,
  onImportNotes,
  onSaveBookToLocal,
  onSaveAllUnsavedBooksToLocal,
  onToggleFavorite,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onAssignBookFolder,
  onAssignBooksFolder,
  onRenameBook,
}: LibraryViewProps) {
  const [activeNav, setActiveNav] = useState<LibraryFilter>('all');
  const [activeFolder, setActiveFolder] = useState<FolderFilterValue>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<LibrarySort>('recent');
  const [highlightColorFilter, setHighlightColorFilter] = useState<HighlightColor | 'all'>('all');
  const [memoSubTab, setMemoSubTab] = useState<'notes' | 'highlights'>('notes');
  const [savingBookId, setSavingBookId] = useState<string | null>(null);
  const [savingAllLocal, setSavingAllLocal] = useState(false);
  const [notesImportError, setNotesImportError] = useState<string | null>(null);
  const notesFileInputRef = useRef<HTMLInputElement>(null);

  // Inline folder creation / rename UI states
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [folderError, setFolderError] = useState<string | null>(null);
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameFolderDraft, setRenameFolderDraft] = useState('');

  // Inline book title rename UI state
  const [renamingBookId, setRenamingBookId] = useState<string | null>(null);
  const [renameBookDraft, setRenameBookDraft] = useState('');
  const [renameBookError, setRenameBookError] = useState<string | null>(null);

  // Book card folder assignment dropdown
  const [folderMenuBookId, setFolderMenuBookId] = useState<string | null>(null);
  const [quickFolderName, setQuickFolderName] = useState('');
  const folderMenuRef = useRef<HTMLDivElement>(null);

  // Multi-book selection (checkboxes + marquee box drag)
  const [selectedBookIds, setSelectedBookIds] = useState<string[]>([]);
  const lastSelectedIdRef = useRef<string | null>(null);
  const bookGridRef = useRef<HTMLDivElement>(null);
  const [marqueeBox, setMarqueeBox] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);

  // Drag-and-drop book(s)-to-folder states
  const [draggingBookIds, setDraggingBookIds] = useState<string[]>([]);
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const [pendingDropBookIds, setPendingDropBookIds] = useState<string[]>([]);
  const [moveFeedback, setMoveFeedback] = useState<string | null>(null);
  const moveFeedbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (moveFeedbackTimerRef.current) {
        window.clearTimeout(moveFeedbackTimerRef.current);
      }
    };
  }, []);

  // Prune selected IDs when books are deleted
  useEffect(() => {
    const validIds = new Set(books.map((b) => b.id));
    setSelectedBookIds((prev) => {
      const filtered = prev.filter((id) => validIds.has(id));
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [books]);

  // Clear selection on Escape when no inline input/popover is focused
  useEffect(() => {
    if (selectedBookIds.length === 0) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !renamingBookId && !creatingFolder && !renamingFolderId) {
        setSelectedBookIds([]);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedBookIds.length, renamingBookId, creatingFolder, renamingFolderId]);

  const selectedBookSet = useMemo(() => new Set(selectedBookIds), [selectedBookIds]);
  const draggingBookSet = useMemo(() => new Set(draggingBookIds), [draggingBookIds]);
  const isDraggingBooks = draggingBookIds.length > 0;
  const favoriteSet = useMemo(() => new Set(favoriteBookIds), [favoriteBookIds]);
  const folderById = useMemo(() => {
    const map = new Map<string, BookFolder>();
    for (const f of folders) map.set(f.id, f);
    return map;
  }, [folders]);

  // Reset activeFolder if the selected folder was deleted
  useEffect(() => {
    if (
      activeFolder !== 'all' &&
      activeFolder !== 'unassigned' &&
      !folders.some((f) => f.id === activeFolder)
    ) {
      setActiveFolder('all');
    }
  }, [activeFolder, folders]);

  // Dismiss book folder popover on outside click or Escape
  useEffect(() => {
    if (!folderMenuBookId) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (folderMenuRef.current && !folderMenuRef.current.contains(e.target as Node)) {
        setFolderMenuBookId(null);
        setQuickFolderName('');
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFolderMenuBookId(null);
        setQuickFolderName('');
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [folderMenuBookId]);

  const featuredBook = useMemo(() => {
    const inProgress = books
      .filter((b) => {
        const pct = progressMap[b.id]?.percent ?? 0;
        return pct > 0 && pct < 100;
      })
      .sort((a, b) => (progressMap[b.id]?.lastReadAt ?? 0) - (progressMap[a.id]?.lastReadAt ?? 0));
    return inProgress[0] ?? books[0] ?? null;
  }, [books, progressMap]);

  const navFilteredBooks = useMemo(() => {
    if (activeNav === 'highlights') return [];
    return filterAndSortBooks(books, progressMap, activeNav, searchQuery, sortBy, favoriteBookIds);
  }, [books, progressMap, activeNav, searchQuery, sortBy, favoriteBookIds]);

  const displayedBooks = useMemo(() => {
    if (activeNav === 'highlights') return [];
    return filterBooksByFolder(navFilteredBooks, activeFolder, folders, bookFolderMap);
  }, [activeNav, navFilteredBooks, activeFolder, folders, bookFolderMap]);

  const folderCounts = useMemo(
    () => countBooksByFolder(books, folders, bookFolderMap, favoriteBookIds),
    [books, folders, bookFolderMap, favoriteBookIds]
  );

  const filteredHighlights = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...highlights]
      .filter((hl) => {
        if (highlightColorFilter !== 'all' && hl.color !== highlightColorFilter) return false;
        if (!q) return true;
        const book = books.find((b) => b.id === hl.bookId);
        return (
          hl.selectedText.toLowerCase().includes(q) ||
          hl.note.toLowerCase().includes(q) ||
          (book?.title.toLowerCase().includes(q) ?? false)
        );
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [highlights, highlightColorFilter, searchQuery, books]);

  const filteredBookNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...bookNotes]
      .filter((note) => {
        if (!q) return true;
        const book = books.find((b) => b.id === note.bookId);
        const plain = htmlToPlainText(note.contentHtml).toLowerCase();
        return (
          note.title.toLowerCase().includes(q) ||
          plain.includes(q) ||
          (note.chapterTitle?.toLowerCase().includes(q) ?? false) ||
          (book?.title.toLowerCase().includes(q) ?? false)
        );
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [bookNotes, searchQuery, books]);

  const unsavedBrowserOnlyBooks = useMemo(
    () =>
      books.filter((b) => isBookBrowserOnly(b, diskSyncedBookIds, localFolderStatus.mode)),
    [books, diskSyncedBookIds, localFolderStatus.mode]
  );

  const noteCountByBookId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of bookNotes) {
      counts.set(n.bookId, (counts.get(n.bookId) ?? 0) + 1);
    }
    return counts;
  }, [bookNotes]);

  const featuredProgress = featuredBook ? progressMap[featuredBook.id] : undefined;
  const featuredChapter = featuredBook
    ? featuredBook.chapters[featuredProgress?.chapterIndex ?? 0] ?? featuredBook.chapters[0]
    : null;
  const featuredPercent = featuredProgress?.percent ?? 0;
  const featuredRemaining = featuredBook
    ? Math.max(
        1,
        Math.round(
          estimateReadingMinutes(getBookCharCount(featuredBook)) * ((100 - featuredPercent) / 100)
        )
      )
    : 0;
  const featuredIsFavorite = featuredBook ? favoriteSet.has(featuredBook.id) : false;

  const selectedFolderObj =
    activeFolder !== 'all' && activeFolder !== 'unassigned'
      ? folderById.get(activeFolder) ?? null
      : null;

  const showMoveFeedback = (message: string) => {
    setMoveFeedback(message);
    if (moveFeedbackTimerRef.current) {
      window.clearTimeout(moveFeedbackTimerRef.current);
    }
    moveFeedbackTimerRef.current = window.setTimeout(() => {
      setMoveFeedback(null);
    }, 3400);
  };

  const handleSaveBookLocally = async (book: Book) => {
    setSavingBookId(book.id);
    try {
      const res = await onSaveBookToLocal(book.id);
      if (res.mode === 'folder') {
        showMoveFeedback(
          res.noteCount > 0
            ? `'${book.title}'과(와) 메모 ${res.noteCount}개를 로컬 폴더에 저장했습니다.`
            : `'${book.title}'을(를) 로컬 폴더에 저장했습니다.`
        );
      } else {
        showMoveFeedback(
          res.noteCount > 0
            ? `'${book.title}'과(와) 메모 ${res.noteCount}개를 로컬 파일(${res.filename})로 저장했습니다.`
            : `'${book.title}'을(를) 로컬 파일(${res.filename})로 저장했습니다.`
        );
      }
    } catch (err) {
      showMoveFeedback(
        err instanceof Error ? err.message : `'${book.title}' 로컬 저장 중 오류가 발생했습니다.`
      );
    } finally {
      setSavingBookId(null);
    }
  };

  const handleSaveAllUnsavedLocally = async () => {
    setSavingAllLocal(true);
    try {
      const res = await onSaveAllUnsavedBooksToLocal();
      if (res.mode === 'folder') {
        showMoveFeedback(
          `브라우저 전용 도서 ${res.savedCount}권과 메모를 로컬 폴더에 모두 저장했습니다.`
        );
      } else if (res.filename) {
        showMoveFeedback(
          `브라우저 전용 도서 ${res.savedCount}권과 메모를 로컬 파일(${res.filename})로 저장했습니다.`
        );
      }
    } catch (err) {
      showMoveFeedback(err instanceof Error ? err.message : '로컬 저장 중 오류가 발생했습니다.');
    } finally {
      setSavingAllLocal(false);
    }
  };

  const handleExportAllNotesJson = () => {
    if (bookNotes.length === 0) {
      showMoveFeedback('저장할 독서 메모가 아직 없습니다.');
      return;
    }
    const json = serializeNotesArchive(bookNotes, books);
    const filename = buildNotesArchiveFilename();
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1200);
    showMoveFeedback(`독서 메모 ${bookNotes.length}개를 "${filename}" 파일로 저장했습니다.`);
  };

  const handleImportNotesFile = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setNotesImportError(null);
    try {
      const text = await file.text();
      const parsedNotes = parseNotesArchive(text);
      const count = onImportNotes(parsedNotes);
      showMoveFeedback(`로컬 파일에서 독서 메모 ${count}개를 서재에 불러왔습니다.`);
    } catch (err) {
      setNotesImportError(
        err instanceof Error ? err.message : '메모 파일을 불러오는 중 오류가 발생했습니다.'
      );
    } finally {
      if (notesFileInputRef.current) {
        notesFileInputRef.current.value = '';
      }
    }
  };

  const handleExportSingleNoteMarkdown = (note: BookNote, bookTitle: string) => {
    const mdBody = htmlToMarkdown(note.contentHtml);
    const fullMd = `# ${note.title}\n\n> 도서: ${bookTitle}${note.chapterTitle ? ` · ${note.chapterTitle}` : ''}\n\n${mdBody}\n`;
    const safeName = `${bookTitle}-${note.title}`.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
    downloadTextFile(`${safeName}.md`, fullMd, 'md');
    showMoveFeedback(`"${safeName}.md" 메모를 저장했습니다.`);
  };

  const handleToggleSelectBook = (bookId: string, shiftKey = false) => {
    setSelectedBookIds((prev) => {
      if (shiftKey && lastSelectedIdRef.current) {
        const order = displayedBooks.map((b) => b.id);
        const startIdx = order.indexOf(lastSelectedIdRef.current);
        const endIdx = order.indexOf(bookId);
        if (startIdx !== -1 && endIdx !== -1) {
          const [from, to] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
          const range = order.slice(from, to + 1);
          return Array.from(new Set([...prev, ...range]));
        }
      }
      lastSelectedIdRef.current = bookId;
      if (prev.includes(bookId)) {
        return prev.filter((id) => id !== bookId);
      }
      return [...prev, bookId];
    });
  };

  const handleToggleSelectAllDisplayed = () => {
    const displayedIds = displayedBooks.map((b) => b.id);
    const allSelected =
      displayedIds.length > 0 && displayedIds.every((id) => selectedBookSet.has(id));
    if (allSelected) {
      setSelectedBookIds([]);
    } else {
      setSelectedBookIds(displayedIds);
    }
  };

  const handleBulkMoveSelectedToFolder = (folderId: string | null) => {
    if (selectedBookIds.length === 0) return;
    const idsToMove = [...selectedBookIds];
    onAssignBooksFolder(idsToMove, folderId);
    const singleTitle =
      idsToMove.length === 1 ? books.find((b) => b.id === idsToMove[0])?.title : undefined;
    const folderName = folderId ? folderById.get(folderId)?.name ?? null : null;
    showMoveFeedback(formatBooksMoveFeedback(idsToMove.length, singleTitle, folderName));
    setSelectedBookIds([]);
  };

  // Marquee / rubber-band drag selection across empty grid gaps/margins
  const handleGridZoneMouseDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || renamingBookId) return;
    const target = e.target as HTMLElement | null;
    if (!target) return;
    // Clicking inside a book card or interactive control lets normal click / card-drag work
    if (target.closest('[data-book-id]') || target.closest('button, input, select, a, [role="menu"]')) {
      return;
    }

    const startPoint = { x: e.clientX, y: e.clientY };
    const additive = e.metaKey || e.ctrlKey || e.shiftKey;
    const baseSelection = additive ? [...selectedBookIds] : [];
    let activated = false;

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const dx = Math.abs(moveEvent.clientX - startPoint.x);
      const dy = Math.abs(moveEvent.clientY - startPoint.y);
      if (!activated && dx < 6 && dy < 6) return;
      activated = true;

      const rect = computeMarqueeRect(startPoint, {
        x: moveEvent.clientX,
        y: moveEvent.clientY,
      });
      setMarqueeBox({
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      });

      const container = bookGridRef.current;
      if (!container) return;
      const cards = container.querySelectorAll<HTMLElement>('[data-book-id]');
      const hitIds: string[] = [];
      cards.forEach((card) => {
        const bookId = card.dataset.bookId;
        if (!bookId) return;
        const cardRect = card.getBoundingClientRect();
        if (
          doRectsIntersect(rect, {
            left: cardRect.left,
            top: cardRect.top,
            right: cardRect.right,
            bottom: cardRect.bottom,
          })
        ) {
          hitIds.push(bookId);
        }
      });

      setSelectedBookIds(Array.from(new Set([...baseSelection, ...hitIds])));
    };

    const handleMouseUp = () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      setMarqueeBox(null);
      if (!activated && !additive && selectedBookIds.length > 0) {
        setSelectedBookIds([]);
      }
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  const extractDraggedBookIds = (e: DragEvent): string[] => {
    const rawList = e.dataTransfer.getData(BOOK_DRAG_LIST_MIME);
    if (rawList) {
      try {
        const parsed = JSON.parse(rawList) as unknown;
        if (Array.isArray(parsed)) {
          const valid = parsed.filter(
            (id): id is string => typeof id === 'string' && books.some((b) => b.id === id)
          );
          if (valid.length > 0) return valid;
        }
      } catch {
        // Fallback below
      }
    }
    const customSingle = e.dataTransfer.getData(BOOK_DRAG_MIME);
    if (customSingle && books.some((b) => b.id === customSingle)) {
      return resolveDraggedBookIds(customSingle, selectedBookIds);
    }
    const plain = e.dataTransfer.getData('text/plain');
    if (plain && books.some((b) => b.id === plain)) {
      return resolveDraggedBookIds(plain, selectedBookIds);
    }
    return draggingBookIds;
  };

  const handleBookDragStart = (e: DragEvent<HTMLElement>, book: Book) => {
    setFolderMenuBookId(null);
    const ids = resolveDraggedBookIds(book.id, selectedBookIds);
    setDraggingBookIds(ids);
    setDragOverTarget(null);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(BOOK_DRAG_LIST_MIME, JSON.stringify(ids));
    e.dataTransfer.setData(BOOK_DRAG_MIME, book.id);
    e.dataTransfer.setData('text/plain', book.id);
  };

  const handleBookDragEnd = () => {
    setDraggingBookIds([]);
    setDragOverTarget(null);
  };

  const handleFolderDragOver = (e: DragEvent, targetKey: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverTarget !== targetKey) {
      setDragOverTarget(targetKey);
    }
  };

  const handleFolderDragLeave = (e: DragEvent, targetKey: string) => {
    const related = e.relatedTarget as Node | null;
    if (related && (e.currentTarget as HTMLElement).contains(related)) {
      return;
    }
    if (dragOverTarget === targetKey) {
      setDragOverTarget(null);
    }
  };

  const handleDropOnFolder = (e: DragEvent, folderId: string | null) => {
    e.preventDefault();
    const ids = extractDraggedBookIds(e);
    setDraggingBookIds([]);
    setDragOverTarget(null);
    if (ids.length === 0) return;

    onAssignBooksFolder(ids, folderId);
    const singleTitle = ids.length === 1 ? books.find((b) => b.id === ids[0])?.title : undefined;
    const folderName = folderId ? folderById.get(folderId)?.name ?? null : null;
    showMoveFeedback(formatBooksMoveFeedback(ids.length, singleTitle, folderName));
    if (ids.some((id) => selectedBookSet.has(id))) {
      setSelectedBookIds([]);
    }
  };

  const handleDropOnNewFolder = (e: DragEvent) => {
    e.preventDefault();
    const ids = extractDraggedBookIds(e);
    setDraggingBookIds([]);
    setDragOverTarget(null);
    if (ids.length === 0) return;

    setPendingDropBookIds(ids);
    setRenamingFolderId(null);
    setFolderError(null);
    setCreatingFolder(true);
  };

  const handleSubmitNewFolder = () => {
    const res = onCreateFolder(newFolderName);
    if (res.error) {
      setFolderError(res.error);
      return;
    }
    if (pendingDropBookIds.length > 0 && res.created) {
      onAssignBooksFolder(pendingDropBookIds, res.created.id);
      const singleTitle =
        pendingDropBookIds.length === 1
          ? books.find((b) => b.id === pendingDropBookIds[0])?.title
          : undefined;
      showMoveFeedback(
        formatBooksMoveFeedback(pendingDropBookIds.length, singleTitle, res.created.name)
      );
      setSelectedBookIds([]);
    }
    setPendingDropBookIds([]);
    setFolderError(null);
    setNewFolderName('');
    setCreatingFolder(false);
  };

  const handleSubmitRenameFolder = () => {
    if (!renamingFolderId) return;
    const res = onRenameFolder(renamingFolderId, renameFolderDraft);
    if (res.error) {
      setFolderError(res.error);
      return;
    }
    setFolderError(null);
    setRenamingFolderId(null);
    setRenameFolderDraft('');
  };

  const handleQuickCreateAndAssign = (bookId: string) => {
    const res = onCreateFolder(quickFolderName);
    if (res.error) {
      setFolderError(res.error);
      return;
    }
    setFolderError(null);
    setQuickFolderName('');
    if (res.created) {
      onAssignBookFolder(bookId, res.created.id);
    }
    setFolderMenuBookId(null);
  };

  const handleStartRenameBook = (book: Book) => {
    setFolderMenuBookId(null);
    setRenamingBookId(book.id);
    setRenameBookDraft(book.title);
    setRenameBookError(null);
  };

  const handleSubmitRenameBook = () => {
    if (!renamingBookId) return;
    const res = onRenameBook(renamingBookId, renameBookDraft);
    if (res.error) {
      setRenameBookError(res.error);
      return;
    }
    setRenamingBookId(null);
    setRenameBookDraft('');
    setRenameBookError(null);
  };

  const handleCancelRenameBook = () => {
    setRenamingBookId(null);
    setRenameBookDraft('');
    setRenameBookError(null);
  };

  const sectionHeading = (() => {
    if (activeNav === 'highlights') {
      return memoSubTab === 'notes' ? '서재 독서 메모' : '하이라이트 및 문구 메모';
    }
    const base =
      activeNav === 'favorites'
        ? '즐겨찾기 도서'
        : activeNav === 'reading'
          ? '읽고 있는 책'
          : activeNav === 'completed'
            ? '완독한 책'
            : '서재 목록';
    if (selectedFolderObj) {
      return activeNav === 'all' ? selectedFolderObj.name : `${base} · ${selectedFolderObj.name}`;
    }
    if (activeFolder === 'unassigned') {
      return activeNav === 'all' ? '미분류 도서' : `${base} · 미분류`;
    }
    return base;
  })();

  return (
    <div className="min-h-screen bg-[#FBFBF9] text-[#1A1918] transition-colors dark:bg-[#141517] dark:text-[#E6E4DF]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-[#E6E4DF] bg-[#FBFBF9]/95 backdrop-blur-sm dark:border-[#2B2F36] dark:bg-[#141517]/95">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-6 px-5 sm:px-8">
          {/* Zone 1: Single text element wordmark */}
          <button
            type="button"
            onClick={() => {
              setActiveNav('all');
              setActiveFolder('all');
              setSearchQuery('');
            }}
            className="font-editorial-serif text-xl font-bold tracking-tight text-[#1A1918] whitespace-nowrap shrink-0 dark:text-[#E6E4DF]"
          >
            서재
          </button>

          {/* Zone 2: Concise single-line nav links */}
          <nav
            aria-label="서재 탐색"
            className="flex h-16 items-center gap-5 overflow-x-auto sm:gap-7"
          >
            {NAV_ITEMS.map((item) => {
              const active = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveNav(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative flex h-full items-center gap-1.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'text-[#1A1918] dark:text-[#FFFFFF]'
                      : 'text-[#6E6A65] hover:text-[#1A1918] dark:text-[#9A9EA8] dark:hover:text-[#E6E4DF]'
                  }`}
                >
                  <span>{item.label}</span>
                  {item.id === 'favorites' && folderCounts.favorites > 0 && (
                    <span className="font-mono-tabular text-[11px] text-[#7D7871] dark:text-[#9A9EA8]">
                      {folderCounts.favorites}
                    </span>
                  )}
                  {item.id === 'highlights' && bookNotes.length + highlights.length > 0 && (
                    <span className="font-mono-tabular text-[11px] text-[#7D7871] dark:text-[#9A9EA8]">
                      {bookNotes.length + highlights.length}
                    </span>
                  )}
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 bottom-0 h-[2px] bg-[#1E4D3B] dark:bg-[#6BBF9B]"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Backup & primary import actions */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenBackup}
              data-testid="open-backup-btn"
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#D8D4CC] bg-white px-3.5 text-xs font-medium text-[#1A1918] transition-colors hover:bg-[#F3F2EE] whitespace-nowrap shrink-0 dark:border-[#343842] dark:bg-[#1C1E22] dark:text-[#E6E4DF] dark:hover:bg-[#25282E]"
            >
              <Archive className="h-3.5 w-3.5 text-[#5E5A54] dark:text-[#9A9EA8]" aria-hidden="true" />
              <span>백업 · 복원</span>
            </button>
            <button
              type="button"
              onClick={onOpenImport}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#1E4D3B] px-4 text-xs font-medium text-white transition-colors hover:bg-[#163A2C] whitespace-nowrap shrink-0 dark:bg-[#2B6B52] dark:hover:bg-[#358063]"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>책 불러오기</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1200px] px-5 py-7 sm:px-8 sm:py-8">
        {/* Featured Currently Reading Split Hero (only on All Books, All Folders, without active search) */}
        {activeNav === 'all' && activeFolder === 'all' && !searchQuery.trim() && featuredBook && (
          <section
            aria-label="이어서 읽는 책"
            className="mb-8 border-b border-[#E6E4DF] pb-8 dark:border-[#2B2F36]"
          >
            <div className="grid items-center gap-6 md:grid-cols-[172px_1fr] lg:grid-cols-[188px_1fr] lg:gap-10">
              <button
                type="button"
                onClick={() => onOpenBook(featuredBook.id)}
                aria-label={`${featuredBook.title} 표지 — 이어서 읽기`}
                className="group mx-auto w-[164px] text-left md:mx-0 md:w-full"
              >
                <BookCover book={featuredBook} size="lg" />
              </button>

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#6E6A65] dark:text-[#9A9EA8]">
                  <span>이어서 읽기</span>
                  <span aria-hidden="true">·</span>
                  <span>{featuredBook.category}</span>
                  <span aria-hidden="true">·</span>
                  <span>{featuredBook.year}</span>
                </div>

                <h1 className="mt-2 font-editorial-serif text-2xl font-semibold tracking-tight text-[#1A1918] [text-wrap:balance] sm:text-3xl dark:text-[#F3F2EE]">
                  {featuredBook.title}
                </h1>

                <p className="mt-1.5 text-sm font-medium text-[#4A4742] dark:text-[#B8BCC6]">
                  {featuredBook.author}
                  {featuredChapter && (
                    <span className="font-normal text-[#6E6A65] dark:text-[#9A9EA8]">
                      {' '}
                      · 현재 위치: {featuredChapter.title}
                    </span>
                  )}
                </p>

                <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[#524E49] dark:text-[#B0B4BE]">
                  {featuredBook.description}
                </p>

                {/* Progress Strip */}
                <div className="mt-4 max-w-md">
                  <div className="flex items-center justify-between text-xs text-[#6E6A65] dark:text-[#9A9EA8]">
                    <span className="font-mono-tabular">진행률 {featuredPercent}%</span>
                    <span className="font-mono-tabular">
                      {featuredPercent >= 100 ? '완독 완료' : `약 ${featuredRemaining}분 남음`}
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E8E5DE] dark:bg-[#2A2D34]">
                    <div
                      className="h-full rounded-full bg-[#1E4D3B] transition-all duration-300 dark:bg-[#6BBF9B]"
                      style={{ width: `${featuredPercent}%` }}
                    />
                  </div>
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onOpenBook(featuredBook.id)}
                    className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#1E4D3B] px-5 text-sm font-medium text-white transition-colors hover:bg-[#163A2C] whitespace-nowrap dark:bg-[#2B6B52] dark:hover:bg-[#358063]"
                  >
                    <span>{featuredPercent > 0 ? '이어서 읽기' : '읽기 시작'}</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleFavorite(featuredBook.id)}
                    aria-pressed={featuredIsFavorite}
                    aria-label={
                      featuredIsFavorite
                        ? `${featuredBook.title} 즐겨찾기 해제`
                        : `${featuredBook.title} 즐겨찾기 추가`
                    }
                    className={`inline-flex h-10 items-center gap-1.5 rounded-lg border px-3.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      featuredIsFavorite
                        ? 'border-[#DFC684] bg-[#FBF4DF] text-[#8E6408] dark:border-[#6B5624] dark:bg-[#2A2416] dark:text-[#F2C94C]'
                        : 'border-[#D8D4CC] bg-white text-[#524E49] hover:bg-[#F3F2EE] dark:border-[#343842] dark:bg-[#1C1E22] dark:text-[#C4C7D0] dark:hover:bg-[#25282E]'
                    }`}
                  >
                    <Star
                      className="h-3.5 w-3.5"
                      fill={featuredIsFavorite ? 'currentColor' : 'none'}
                      aria-hidden="true"
                    />
                    <span>{featuredIsFavorite ? '즐겨찾기됨' : '즐겨찾기'}</span>
                  </button>
                  <span className="font-mono-tabular text-xs text-[#6E6A65] dark:text-[#9A9EA8]">
                    총 {featuredBook.chapters.length}장 · 하이라이트{' '}
                    {highlights.filter((h) => h.bookId === featuredBook.id).length}개
                    {(noteCountByBookId.get(featuredBook.id) ?? 0) > 0
                      ? ` · 메모 ${noteCountByBookId.get(featuredBook.id)}개`
                      : ''}
                  </span>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Workspace Filter & Search Toolbar */}
        {activeNav === 'highlights' ? (
          <div className="mb-6 space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div className="min-w-0">
                <h2 className="font-editorial-serif text-xl font-semibold text-[#1A1918] dark:text-[#F3F2EE]">
                  {sectionHeading}
                </h2>
                <p className="font-mono-tabular mt-1 text-xs text-[#6E6A65] dark:text-[#9A9EA8]">
                  {memoSubTab === 'notes'
                    ? `총 ${filteredBookNotes.length}개의 독서 메모 · ${
                        localFolderStatus.mode === 'browser-only'
                          ? '브라우저 저장 (백업·파일로 로컬 보관 가능)'
                          : '로컬 폴더(library-data/notes) 자동 저장'
                      }`
                    : `총 ${filteredHighlights.length}개의 하이라이트 기록`}
                </p>
              </div>

              <div
                className="inline-flex shrink-0 items-center gap-1 self-start rounded-lg bg-[#F1EFEA] p-1 sm:self-auto dark:bg-[#22252B]"
                role="tablist"
                aria-label="메모 및 밑줄 전환"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={memoSubTab === 'notes'}
                  data-testid="memo-subtab-notes"
                  onClick={() => setMemoSubTab('notes')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    memoSubTab === 'notes'
                      ? 'bg-white text-[#1A1918] shadow-xs dark:bg-[#323640] dark:text-white'
                      : 'text-[#6E6A65] hover:text-[#1A1918] dark:text-[#9A9EA8]'
                  }`}
                >
                  독서 메모 ({bookNotes.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={memoSubTab === 'highlights'}
                  data-testid="memo-subtab-highlights"
                  onClick={() => setMemoSubTab('highlights')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    memoSubTab === 'highlights'
                      ? 'bg-white text-[#1A1918] shadow-xs dark:bg-[#323640] dark:text-white'
                      : 'text-[#6E6A65] hover:text-[#1A1918] dark:text-[#9A9EA8]'
                  }`}
                >
                  하이라이트 · 밑줄 ({highlights.length})
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative flex-1 sm:max-w-xs">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6E6A65] dark:text-[#9A9EA8]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    memoSubTab === 'notes'
                      ? '메모 제목, 내용, 책 검색…'
                      : '문구 또는 메모 검색…'
                  }
                  aria-label={
                    memoSubTab === 'notes' ? '독서 메모 검색' : '하이라이트 검색'
                  }
                  className="h-10 w-full rounded-lg border border-[#E6E4DF] bg-white pl-9 pr-3 text-sm text-[#1A1918] placeholder:text-[#8E8982] focus:border-[#1E4D3B] focus:outline-none dark:border-[#2E323A] dark:bg-[#1C1E22] dark:text-[#E6E4DF]"
                />
              </div>

              {memoSubTab === 'highlights' ? (
                <div
                  className="flex flex-wrap items-center gap-1 rounded-lg bg-[#F1EFEA] p-1 dark:bg-[#22252B]"
                  role="group"
                  aria-label="하이라이트 색상 필터"
                >
                  {COLOR_FILTERS.map((cf) => {
                    const active = highlightColorFilter === cf.id;
                    return (
                      <button
                        key={cf.id}
                        type="button"
                        onClick={() => setHighlightColorFilter(cf.id)}
                        className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-white text-[#1A1918] shadow-xs dark:bg-[#323640] dark:text-white'
                            : 'text-[#6E6A65] hover:text-[#1A1918] dark:text-[#9A9EA8]'
                        }`}
                      >
                        {cf.label}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={notesFileInputRef}
                    type="file"
                    accept=".json,application/json"
                    aria-label="로컬 메모 파일 불러오기"
                    onChange={(e) => void handleImportNotesFile(e.target.files)}
                    className="sr-only"
                  />
                  <button
                    type="button"
                    data-testid="import-notes-json-btn"
                    onClick={() => notesFileInputRef.current?.click()}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#D8D4CC] bg-white px-3 text-xs font-medium text-[#1A1918] transition-colors hover:bg-[#F3F2EE] whitespace-nowrap dark:border-[#343842] dark:bg-[#1C1E22] dark:text-[#E6E4DF] dark:hover:bg-[#25282E]"
                  >
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>메모 불러오기</span>
                  </button>
                  <button
                    type="button"
                    data-testid="export-notes-json-btn"
                    disabled={bookNotes.length === 0}
                    onClick={handleExportAllNotesJson}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#1E4D3B] px-3.5 text-xs font-medium text-white transition-colors hover:bg-[#163A2C] disabled:opacity-45 whitespace-nowrap dark:bg-[#2B6B52] dark:hover:bg-[#358063]"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>전체 메모 로컬 저장</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="mb-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-editorial-serif text-xl font-semibold text-[#1A1918] dark:text-[#F3F2EE]">
                {sectionHeading}
              </h2>
              <p className="font-mono-tabular mt-1 text-xs text-[#6E6A65] dark:text-[#9A9EA8]">
                {`총 ${displayedBooks.length}권`}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="relative flex-1 sm:w-64 sm:flex-initial">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6E6A65] dark:text-[#9A9EA8]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="제목, 저자 검색…"
                  aria-label="서재 도서 검색"
                  className="h-10 w-full rounded-lg border border-[#E6E4DF] bg-white pl-9 pr-3 text-sm text-[#1A1918] placeholder:text-[#8E8982] focus:border-[#1E4D3B] focus:outline-none dark:border-[#2E323A] dark:bg-[#1C1E22] dark:text-[#E6E4DF]"
                />
              </div>

              <select
                aria-label="도서 정렬 기준"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as LibrarySort)}
                className="h-10 rounded-lg border border-[#E6E4DF] bg-white px-3 text-xs font-medium text-[#1A1918] focus:border-[#1E4D3B] focus:outline-none dark:border-[#2E323A] dark:bg-[#1C1E22] dark:text-[#E6E4DF]"
              >
                <option value="recent">최근 읽은 순</option>
                <option value="title">제목순</option>
                <option value="progress">진행률순</option>
              </select>
            </div>
          </div>
        )}

        {/* Folder Shelf Organizer Bar (shown on book views, sticky so drop targets stay reachable) */}
        {activeNav !== 'highlights' && (
          <section
            aria-label="도서 폴더 분류"
            data-testid="folder-bar"
            className={`sticky top-[68px] z-20 mb-6 rounded-xl border px-3.5 py-2.5 transition-all backdrop-blur-md ${
              isDraggingBooks
                ? 'border-[#1E4D3B] bg-[#EDF4F0]/95 shadow-md dark:border-[#6BBF9B] dark:bg-[#192520]/95'
                : 'border-[#E6E4DF] bg-[#F6F4EF]/95 dark:border-[#2B2F36] dark:bg-[#1A1C20]/95'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="폴더 선택">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeFolder === 'all'}
                  onClick={() => {
                    setActiveFolder('all');
                    setRenamingFolderId(null);
                    setFolderError(null);
                  }}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                    activeFolder === 'all'
                      ? 'bg-[#1E4D3B] text-white dark:bg-[#2B6B52]'
                      : 'text-[#5C5852] hover:bg-[#EAE7DF] hover:text-[#1A1918] dark:text-[#A4A8B2] dark:hover:bg-[#25282E] dark:hover:text-[#E6E4DF]'
                  }`}
                >
                  <FolderOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>전체 폴더</span>
                  <span className="font-mono-tabular text-[11px] opacity-80">{folderCounts.all}</span>
                </button>

                {folders.map((folder) => {
                  const selected = activeFolder === folder.id;
                  const count = folderCounts.byFolder[folder.id] ?? 0;
                  const isDropOver = dragOverTarget === folder.id;
                  return (
                    <button
                      key={folder.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      data-testid={`folder-tab-${folder.id}`}
                      data-drop-active={isDropOver ? 'true' : 'false'}
                      onDragOver={(e) => handleFolderDragOver(e, folder.id)}
                      onDragEnter={(e) => handleFolderDragOver(e, folder.id)}
                      onDragLeave={(e) => handleFolderDragLeave(e, folder.id)}
                      onDrop={(e) => handleDropOnFolder(e, folder.id)}
                      onClick={() => {
                        setActiveFolder(folder.id);
                        setRenamingFolderId(null);
                        setFolderError(null);
                      }}
                      className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-all whitespace-nowrap ${
                        isDropOver
                          ? 'scale-[1.04] bg-[#1E4D3B] text-white ring-2 ring-[#1E4D3B]/45 ring-offset-1 dark:bg-[#2B6B52] dark:ring-[#6BBF9B]/55'
                          : selected
                            ? 'bg-[#1E4D3B] text-white dark:bg-[#2B6B52]'
                            : isDraggingBooks
                              ? 'border border-dashed border-[#1E4D3B]/55 bg-white text-[#1E4D3B] dark:border-[#6BBF9B]/60 dark:bg-[#232A27] dark:text-[#8CD4B4]'
                              : 'bg-white/75 text-[#4A4742] hover:bg-white hover:text-[#1A1918] dark:bg-[#23262C] dark:text-[#C4C7D0] dark:hover:bg-[#2C3038]'
                      }`}
                    >
                      <Folder className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{folder.name}</span>
                      <span className="font-mono-tabular text-[11px] opacity-80">{count}</span>
                    </button>
                  );
                })}

                {folders.length > 0 && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeFolder === 'unassigned'}
                    data-testid="folder-tab-unassigned"
                    data-drop-active={dragOverTarget === 'unassigned' ? 'true' : 'false'}
                    onDragOver={(e) => handleFolderDragOver(e, 'unassigned')}
                    onDragEnter={(e) => handleFolderDragOver(e, 'unassigned')}
                    onDragLeave={(e) => handleFolderDragLeave(e, 'unassigned')}
                    onDrop={(e) => handleDropOnFolder(e, null)}
                    onClick={() => {
                      setActiveFolder('unassigned');
                      setRenamingFolderId(null);
                      setFolderError(null);
                    }}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-all whitespace-nowrap ${
                      dragOverTarget === 'unassigned'
                        ? 'scale-[1.04] bg-[#1E4D3B] text-white ring-2 ring-[#1E4D3B]/45 ring-offset-1 dark:bg-[#2B6B52]'
                        : activeFolder === 'unassigned'
                          ? 'bg-[#1E4D3B] text-white dark:bg-[#2B6B52]'
                          : isDraggingBooks
                            ? 'border border-dashed border-[#8C877F]/60 bg-white/80 text-[#4A4742] dark:border-[#6E737D] dark:bg-[#23262C] dark:text-[#C4C7D0]'
                            : 'text-[#6E6A65] hover:bg-[#EAE7DF] hover:text-[#1A1918] dark:text-[#9A9EA8] dark:hover:bg-[#25282E]'
                    }`}
                  >
                    <span>미분류</span>
                    <span className="font-mono-tabular text-[11px] opacity-80">
                      {folderCounts.unassigned}
                    </span>
                  </button>
                )}
              </div>

              {/* Right Actions: Manage Selected Folder + Create New Folder */}
              <div className="flex flex-wrap items-center gap-1.5">
                {selectedFolderObj && renamingFolderId !== selectedFolderObj.id && (
                  <>
                    <button
                      type="button"
                      data-testid="rename-folder-btn"
                      onClick={() => {
                        setCreatingFolder(false);
                        setPendingDropBookIds([]);
                        setFolderError(null);
                        setRenamingFolderId(selectedFolderObj.id);
                        setRenameFolderDraft(selectedFolderObj.name);
                      }}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#DCD8CF] bg-white px-2.5 text-xs font-medium text-[#4A4742] transition-colors hover:bg-[#EFECE6] whitespace-nowrap dark:border-[#343842] dark:bg-[#23262C] dark:text-[#C4C7D0] dark:hover:bg-[#2C3038]"
                    >
                      <Pencil className="h-3 w-3" aria-hidden="true" />
                      <span>이름 변경</span>
                    </button>
                    <button
                      type="button"
                      data-testid="delete-folder-btn"
                      onClick={() => {
                        onDeleteFolder(selectedFolderObj.id);
                        setActiveFolder('all');
                        setRenamingFolderId(null);
                      }}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E6D0D3] bg-white px-2.5 text-xs font-medium text-[#9A3442] transition-colors hover:bg-[#FDF2F3] whitespace-nowrap dark:border-[#522B31] dark:bg-[#24191B] dark:text-[#E8919E] dark:hover:bg-[#311F22]"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                      <span>폴더 삭제</span>
                    </button>
                  </>
                )}

                {!creatingFolder && (
                  <button
                    type="button"
                    data-testid="new-folder-btn"
                    data-drop-active={dragOverTarget === 'new-folder' ? 'true' : 'false'}
                    onDragOver={(e) => handleFolderDragOver(e, 'new-folder')}
                    onDragEnter={(e) => handleFolderDragOver(e, 'new-folder')}
                    onDragLeave={(e) => handleFolderDragLeave(e, 'new-folder')}
                    onDrop={handleDropOnNewFolder}
                    onClick={() => {
                      setPendingDropBookIds([]);
                      setRenamingFolderId(null);
                      setFolderError(null);
                      setCreatingFolder(true);
                    }}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-all whitespace-nowrap ${
                      dragOverTarget === 'new-folder'
                        ? 'scale-[1.04] border-[#1E4D3B] bg-[#1E4D3B] text-white ring-2 ring-[#1E4D3B]/45 dark:border-[#6BBF9B] dark:bg-[#2B6B52]'
                        : isDraggingBooks
                          ? 'border-dashed border-[#1E4D3B] bg-white text-[#1E4D3B] dark:border-[#6BBF9B] dark:bg-[#1E2B25] dark:text-[#8CD4B4]'
                          : 'border-[#CFCBC2] bg-white text-[#1E4D3B] hover:bg-[#EDF4F0] dark:border-[#384640] dark:bg-[#1E2522] dark:text-[#6BBF9B] dark:hover:bg-[#24322C]'
                    }`}
                  >
                    <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {isDraggingBooks
                        ? draggingBookIds.length > 1
                          ? `${draggingBookIds.length}권 새 폴더에 넣기`
                          : '새 폴더에 넣기'
                        : '새 폴더'}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {/* Multi-Book Selection Action Bar */}
            {selectedBookIds.length > 0 && !isDraggingBooks && (
              <div
                data-testid="selection-action-bar"
                className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#E6E4DF] pt-2.5 dark:border-[#2B2F36]"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    data-testid="selected-count-label"
                    className="font-mono-tabular inline-flex items-center gap-1.5 rounded-md bg-[#1E4D3B] px-2.5 py-1 text-xs font-semibold text-white dark:bg-[#2B6B52]"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{selectedBookIds.length}권 선택됨</span>
                  </span>
                  <button
                    type="button"
                    data-testid="select-all-books-btn"
                    onClick={handleToggleSelectAllDisplayed}
                    className="rounded-md border border-[#DCD8CF] bg-white px-2.5 py-1 text-xs font-medium text-[#4A4742] transition-colors hover:bg-[#EFECE6] whitespace-nowrap dark:border-[#343842] dark:bg-[#23262C] dark:text-[#C4C7D0] dark:hover:bg-[#2C3038]"
                  >
                    {displayedBooks.length > 0 &&
                    displayedBooks.every((b) => selectedBookSet.has(b.id))
                      ? '전체 해제'
                      : `전체 선택 (${displayedBooks.length})`}
                  </button>
                  <button
                    type="button"
                    data-testid="clear-selection-btn"
                    onClick={() => setSelectedBookIds([])}
                    className="rounded-md px-2 py-1 text-xs text-[#6E6A65] hover:bg-[#EAE7DF] hover:text-[#1A1918] whitespace-nowrap dark:text-[#9A9EA8] dark:hover:bg-[#25282E]"
                  >
                    선택 취소
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="hidden text-[11px] text-[#6E6A65] sm:inline dark:text-[#9A9EA8]">
                    선택한 책을 폴더 탭으로 드래그하거나 선택하세요
                  </span>
                  <select
                    aria-label="선택한 도서를 담을 폴더 선택"
                    data-testid="bulk-move-folder-select"
                    value=""
                    onChange={(e) => {
                      const val = e.target.value;
                      if (!val) return;
                      if (val === '__new__') {
                        setPendingDropBookIds([...selectedBookIds]);
                        setRenamingFolderId(null);
                        setFolderError(null);
                        setCreatingFolder(true);
                        return;
                      }
                      handleBulkMoveSelectedToFolder(val === '__unassigned__' ? null : val);
                    }}
                    className="h-8 rounded-lg border border-[#CFCBC2] bg-white px-2.5 text-xs font-medium text-[#1A1918] focus:border-[#1E4D3B] focus:outline-none dark:border-[#343842] dark:bg-[#23262C] dark:text-[#E6E4DF]"
                  >
                    <option value="">선택 도서 폴더 담기…</option>
                    {folders.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        📁 {folder.name}
                      </option>
                    ))}
                    <option value="__unassigned__">폴더에서 빼기 (미분류)</option>
                    <option value="__new__">+ 새 폴더 만들어 담기…</option>
                  </select>
                </div>
              </div>
            )}

            {isDraggingBooks && (
              <p
                data-testid="drag-drop-hint"
                className="mt-2 flex items-center gap-1.5 text-[11px] font-medium text-[#1E4D3B] dark:text-[#8CD4B4]"
              >
                <Folder className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>
                  {draggingBookIds.length > 1
                    ? `선택한 ${draggingBookIds.length}권을 원하는 폴더(또는 미분류 · 새 폴더에 넣기) 위에 놓으면 한꺼번에 이동됩니다.`
                    : folders.length > 0
                      ? '원하는 폴더(또는 미분류 · 새 폴더에 넣기) 위에 책을 놓으면 바로 이동됩니다.'
                      : '오른쪽 ‘새 폴더에 넣기’ 위에 책을 놓으면 새 폴더를 만들어 바로 분류할 수 있습니다.'}
                </span>
              </p>
            )}

            {moveFeedback && !isDraggingBooks && (
              <p
                role="status"
                aria-live="polite"
                data-testid="folder-move-feedback"
                className="mt-2 flex items-center gap-1.5 text-xs font-medium text-[#1E4D3B] dark:text-[#8CD4B4]"
              >
                <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{moveFeedback}</span>
              </p>
            )}

            {/* Inline Create Folder Form */}
            {creatingFolder && (
              <form
                className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-[#E6E4DF] pt-2.5 dark:border-[#2B2F36]"
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSubmitNewFolder();
                }}
              >
                <input
                  type="text"
                  autoFocus
                  value={newFolderName}
                  onChange={(e) => {
                    setNewFolderName(e.target.value);
                    if (folderError) setFolderError(null);
                  }}
                  placeholder={
                    pendingDropBookIds.length > 0
                      ? `새 폴더 이름 입력 (만들면 ${pendingDropBookIds.length}권이 바로 이동됩니다)`
                      : '새 폴더 이름 입력 (예: 한국 문학, 전공 PDF)'
                  }
                  aria-label="새 폴더 이름"
                  data-testid="new-folder-input"
                  maxLength={32}
                  className="h-8 min-w-[200px] flex-1 rounded-lg border border-[#D4D0C7] bg-white px-3 text-xs text-[#1A1918] placeholder:text-[#8E8982] focus:border-[#1E4D3B] focus:outline-none dark:border-[#343842] dark:bg-[#141517] dark:text-[#E6E4DF]"
                />
                <button
                  type="submit"
                  data-testid="confirm-create-folder-btn"
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#1E4D3B] px-3 text-xs font-medium text-white hover:bg-[#163A2C] whitespace-nowrap dark:bg-[#2B6B52]"
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {pendingDropBookIds.length > 1
                      ? `만들고 ${pendingDropBookIds.length}권 이동`
                      : pendingDropBookIds.length === 1
                        ? '만들고 이동'
                        : '만들기'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreatingFolder(false);
                    setPendingDropBookIds([]);
                    setNewFolderName('');
                    setFolderError(null);
                  }}
                  className="inline-flex h-8 items-center rounded-lg border border-[#D8D4CC] bg-white px-2.5 text-xs text-[#6E6A65] hover:bg-[#F3F2EE] whitespace-nowrap dark:border-[#343842] dark:bg-[#23262C] dark:text-[#9A9EA8]"
                >
                  취소
                </button>
              </form>
            )}

            {/* Inline Rename Folder Form */}
            {renamingFolderId && (
              <form
                className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-[#E6E4DF] pt-2.5 dark:border-[#2B2F36]"
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSubmitRenameFolder();
                }}
              >
                <input
                  type="text"
                  autoFocus
                  value={renameFolderDraft}
                  onChange={(e) => {
                    setRenameFolderDraft(e.target.value);
                    if (folderError) setFolderError(null);
                  }}
                  aria-label="폴더 이름 변경"
                  data-testid="rename-folder-input"
                  maxLength={32}
                  className="h-8 min-w-[200px] flex-1 rounded-lg border border-[#D4D0C7] bg-white px-3 text-xs text-[#1A1918] focus:border-[#1E4D3B] focus:outline-none dark:border-[#343842] dark:bg-[#141517] dark:text-[#E6E4DF]"
                />
                <button
                  type="submit"
                  data-testid="confirm-rename-folder-btn"
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#1E4D3B] px-3 text-xs font-medium text-white hover:bg-[#163A2C] whitespace-nowrap dark:bg-[#2B6B52]"
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>저장</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRenamingFolderId(null);
                    setRenameFolderDraft('');
                    setFolderError(null);
                  }}
                  className="inline-flex h-8 items-center rounded-lg border border-[#D8D4CC] bg-white px-2.5 text-xs text-[#6E6A65] hover:bg-[#F3F2EE] whitespace-nowrap dark:border-[#343842] dark:bg-[#23262C] dark:text-[#9A9EA8]"
                >
                  취소
                </button>
              </form>
            )}

            {folderError && (
              <p
                role="alert"
                className="mt-2 text-xs text-[#9A3442] dark:text-[#F29AA6]"
              >
                {folderError}
              </p>
            )}
          </section>
        )}

        {/* Local Folder Sync Banner when browser-only books haven't been written to the active local folder */}
        {activeNav !== 'highlights' &&
          localFolderStatus.mode !== 'browser-only' &&
          unsavedBrowserOnlyBooks.length > 0 && (
            <div
              data-testid="unsaved-local-books-banner"
              className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#C6DACF] bg-[#EDF5F0] px-4 py-3 text-xs text-[#1B4936] dark:border-[#2C5544] dark:bg-[#172821] dark:text-[#9AD9BC]"
            >
              <div className="flex items-center gap-2">
                <HardDriveDownload className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  브라우저 저장소에만 존재하는 도서{' '}
                  <strong className="font-mono-tabular font-semibold">
                    {unsavedBrowserOnlyBooks.length}권
                  </strong>
                  이 아직 로컬 폴더에 저장되지 않았습니다.
                </span>
              </div>
              <button
                type="button"
                data-testid="save-all-unsaved-local-btn"
                disabled={savingAllLocal}
                onClick={() => void handleSaveAllUnsavedLocally()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#1E4D3B] px-3 text-xs font-medium text-white transition-colors hover:bg-[#163A2C] disabled:opacity-60 whitespace-nowrap dark:bg-[#2B6B52] dark:hover:bg-[#358063]"
              >
                <HardDriveDownload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{savingAllLocal ? '저장 중…' : '모두 로컬 폴더에 저장'}</span>
              </button>
            </div>
          )}

        {/* Content Grid: Books or Highlights Archive */}
        {activeNav !== 'highlights' ? (
          displayedBooks.length === 0 ? (
            <div className="rounded-xl border border-[#E6E4DF] bg-[#F5F4F0] py-16 text-center dark:border-[#2B2F36] dark:bg-[#1C1E22]">
              <BookOpen
                className="mx-auto h-8 w-8 text-[#8C877F] dark:text-[#7E828C]"
                aria-hidden="true"
              />
              <p className="mt-3 text-sm font-medium text-[#1A1918] dark:text-[#E6E4DF]">
                {activeNav === 'favorites'
                  ? '즐겨찾기한 도서가 아직 없습니다.'
                  : selectedFolderObj
                    ? `'${selectedFolderObj.name}' 폴더에 담긴 도서가 없습니다.`
                    : '조건에 맞는 도서가 없습니다.'}
              </p>
              <p className="mt-1 text-xs text-[#6E6A65] dark:text-[#9A9EA8]">
                {activeNav === 'favorites'
                  ? '책 표지의 별 아이콘을 눌러 자주 보는 책을 즐겨찾기에 추가해 보세요.'
                  : selectedFolderObj
                    ? '전체 도서에서 각 책 아래의 폴더 버튼을 눌러 이 폴더로 옮길 수 있습니다.'
                    : '검색어를 지우거나 내 기기에서 새 PDF·EPUB·TXT·MD 파일을 불러와 보세요.'}
              </p>
              <div className="mt-4 flex items-center justify-center gap-2">
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="rounded-lg border border-[#D8D4CC] bg-white px-4 py-2 text-xs font-medium text-[#1A1918] hover:bg-[#F3F2EE] dark:border-[#363A44] dark:bg-[#25282E] dark:text-[#E6E4DF]"
                  >
                    검색 초기화
                  </button>
                )}
                {(activeNav !== 'all' || activeFolder !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveNav('all');
                      setActiveFolder('all');
                    }}
                    className="rounded-lg border border-[#D8D4CC] bg-white px-4 py-2 text-xs font-medium text-[#1A1918] hover:bg-[#F3F2EE] dark:border-[#363A44] dark:bg-[#25282E] dark:text-[#E6E4DF]"
                  >
                    전체 도서 보기
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div
              data-testid="book-grid-zone"
              onMouseDown={handleGridZoneMouseDown}
              className="relative -mx-4 px-4 pb-8 pt-2 select-none"
            >
              {marqueeBox && (
                <div
                  data-testid="marquee-selection-box"
                  aria-hidden="true"
                  className="pointer-events-none fixed z-40 rounded-md border border-[#1E4D3B] bg-[#1E4D3B]/15 dark:border-[#6BBF9B] dark:bg-[#6BBF9B]/20"
                  style={{
                    left: `${marqueeBox.left}px`,
                    top: `${marqueeBox.top}px`,
                    width: `${marqueeBox.width}px`,
                    height: `${marqueeBox.height}px`,
                  }}
                />
              )}

              <div
                ref={bookGridRef}
                data-testid="book-grid"
                className="grid grid-cols-2 gap-x-6 gap-y-10 sm:grid-cols-3 lg:grid-cols-5"
              >
                {displayedBooks.map((book) => {
                  const prog = progressMap[book.id];
                  const pct = prog?.percent ?? 0;
                  const hlCount = highlights.filter((h) => h.bookId === book.id).length;
                  const bookNoteCount = noteCountByBookId.get(book.id) ?? 0;
                  const isBrowserOnly = isBookBrowserOnly(
                    book,
                    diskSyncedBookIds,
                    localFolderStatus.mode
                  );
                  const isFavorite = favoriteSet.has(book.id);
                  const isSelected = selectedBookSet.has(book.id);
                  const isCardDragging = draggingBookSet.has(book.id);
                  const assignedFolderId = bookFolderMap[book.id];
                  const assignedFolder = assignedFolderId ? folderById.get(assignedFolderId) : null;
                  const isMenuOpen = folderMenuBookId === book.id;

                  return (
                    <article
                      key={book.id}
                      data-book-id={book.id}
                      data-testid={`book-card-${book.id}`}
                      data-selected={isSelected ? 'true' : 'false'}
                      draggable={renamingBookId !== book.id}
                      onDragStart={(e) => handleBookDragStart(e, book)}
                      onDragEnd={handleBookDragEnd}
                      className={`group relative flex flex-col rounded-lg p-1.5 -m-1.5 transition-all ${
                        isCardDragging
                          ? 'scale-[0.97] opacity-45'
                          : isSelected
                            ? 'bg-[#EDF4F0]/80 ring-2 ring-[#1E4D3B] dark:bg-[#1A2922]/85 dark:ring-[#6BBF9B]'
                            : ''
                      } ${renamingBookId !== book.id ? 'cursor-grab active:cursor-grabbing' : ''}`}
                    >
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => onOpenBook(book.id)}
                          aria-label={`${book.title} — ${book.author} 읽기`}
                          className="block w-full text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#1E4D3B]"
                        >
                          <BookCover book={book} />
                        </button>

                        {/* Favorite Star Toggle on Top-Left of Cover */}
                        <button
                          type="button"
                          data-testid={`favorite-btn-${book.id}`}
                          aria-pressed={isFavorite}
                          aria-label={
                            isFavorite
                              ? `${book.title} 즐겨찾기 해제`
                              : `${book.title} 즐겨찾기 추가`
                          }
                          title={isFavorite ? '즐겨찾기 해제' : '즐겨찾기 추가'}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleFavorite(book.id);
                          }}
                          className={`absolute left-2 top-2 flex h-8 w-8 items-center justify-center rounded-lg backdrop-blur-xs transition-all ${
                            isFavorite
                              ? 'bg-[#1A1918]/75 text-[#F2C94C] opacity-100 shadow-xs'
                              : 'bg-black/55 text-white/90 opacity-0 hover:bg-black/75 focus-visible:opacity-100 group-hover:opacity-100'
                          }`}
                        >
                          <Star
                            className="h-3.5 w-3.5"
                            fill={isFavorite ? 'currentColor' : 'none'}
                          />
                        </button>

                        {/* Multi-Select Checkbox on Bottom-Left of Cover */}
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={isSelected}
                          aria-label={
                            isSelected ? `${book.title} 선택 해제` : `${book.title} 선택`
                          }
                          title={isSelected ? '선택 해제' : '선택하여 폴더로 이동'}
                          data-testid={`select-book-checkbox-${book.id}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleSelectBook(book.id, e.shiftKey);
                          }}
                          className={`absolute bottom-2 left-2 flex h-7 w-7 items-center justify-center rounded-md border transition-all backdrop-blur-xs ${
                            isSelected
                              ? 'border-[#1E4D3B] bg-[#1E4D3B] text-white opacity-100 shadow-sm dark:border-[#6BBF9B] dark:bg-[#2B6B52]'
                              : selectedBookIds.length > 0
                                ? 'border-white/85 bg-black/45 text-white/90 opacity-100 hover:bg-black/65'
                                : 'border-white/80 bg-black/45 text-white/90 opacity-0 hover:bg-black/70 focus-visible:opacity-100 group-hover:opacity-100'
                          }`}
                        >
                          {isSelected && <Check className="h-4 w-4 stroke-[2.5]" aria-hidden="true" />}
                        </button>

                        {book.source === 'imported' && (
                          <button
                            type="button"
                            onClick={() => onDeleteBook(book.id)}
                            aria-label={`${book.title} 서재에서 삭제`}
                            title="서재에서 삭제"
                            className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-lg bg-black/65 text-white opacity-0 transition-opacity hover:bg-black/85 focus-visible:opacity-100 group-hover:opacity-100"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>

                    {/* Subtle reading progress hairline */}
                    <div className="mt-3 h-0.5 w-full overflow-hidden rounded-full bg-[#E8E5DE] dark:bg-[#2A2D34]">
                      <div
                        className="h-full bg-[#1E4D3B] dark:bg-[#6BBF9B]"
                        style={{ width: `${pct}%` }}
                      />
                    </div>

                    {renamingBookId === book.id ? (
                      <form
                        className="mt-2.5 space-y-1.5"
                        data-testid="rename-book-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleSubmitRenameBook();
                        }}
                      >
                        <input
                          type="text"
                          autoFocus
                          value={renameBookDraft}
                          onChange={(e) => {
                            setRenameBookDraft(e.target.value);
                            if (renameBookError) setRenameBookError(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.preventDefault();
                              handleCancelRenameBook();
                            }
                          }}
                          aria-label="새 책 제목 입력"
                          data-testid="rename-book-input"
                          maxLength={120}
                          className="h-8 w-full rounded-md border border-[#1E4D3B] bg-white px-2 text-xs font-medium text-[#1A1918] focus:outline-none dark:border-[#6BBF9B] dark:bg-[#141517] dark:text-[#F0EFEA]"
                        />
                        {renameBookError && (
                          <p role="alert" className="text-[11px] text-[#9A3442] dark:text-[#F29BA8]">
                            {renameBookError}
                          </p>
                        )}
                        <div className="flex items-center gap-1">
                          <button
                            type="submit"
                            data-testid="confirm-rename-book-btn"
                            className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-md bg-[#1E4D3B] px-2 text-[11px] font-medium text-white hover:bg-[#163A2C] whitespace-nowrap dark:bg-[#2B6B52]"
                          >
                            <Check className="h-3 w-3" aria-hidden="true" />
                            <span>저장</span>
                          </button>
                          <button
                            type="button"
                            data-testid="cancel-rename-book-btn"
                            onClick={handleCancelRenameBook}
                            className="inline-flex h-7 items-center justify-center rounded-md border border-[#D8D4CC] bg-white px-2 text-[11px] text-[#6E6A65] hover:bg-[#F3F2EE] whitespace-nowrap dark:border-[#343842] dark:bg-[#23262C] dark:text-[#9A9EA8]"
                          >
                            취소
                          </button>
                        </div>
                      </form>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onOpenBook(book.id)}
                        className="mt-2.5 text-left"
                      >
                        <h3 className="line-clamp-1 font-editorial-serif text-[15px] font-semibold text-[#1A1918] group-hover:text-[#1E4D3B] dark:text-[#F0EFEA] dark:group-hover:text-[#6BBF9B]">
                          {book.title}
                        </h3>
                        <p className="mt-0.5 truncate text-xs text-[#6E6A65] dark:text-[#9A9EA8]">
                          {book.author}
                        </p>
                        <p className="font-mono-tabular mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#7D7871] dark:text-[#8E939E]">
                          <span>{pct === 100 ? '완독' : pct > 0 ? `${pct}%` : '읽기 전'}</span>
                          <span aria-hidden="true">·</span>
                          <span>{book.chapters.length}장</span>
                          {hlCount > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>밑줄 {hlCount}</span>
                            </>
                          )}
                          {bookNoteCount > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>메모 {bookNoteCount}</span>
                            </>
                          )}
                        </p>
                      </button>
                    )}

                    {/* Per-Card Folder Assignment & Rename Row */}
                    <div className="relative mt-2 flex items-center justify-between gap-1">
                      <button
                        type="button"
                        data-testid={`book-folder-btn-${book.id}`}
                        aria-expanded={isMenuOpen}
                        aria-label={`${book.title} 폴더 이동`}
                        onClick={() => {
                          setFolderMenuBookId(isMenuOpen ? null : book.id);
                          setQuickFolderName('');
                        }}
                        className={`inline-flex min-w-0 max-w-full items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                          assignedFolder
                            ? 'bg-[#EDF4F0] text-[#1E4D3B] hover:bg-[#DFECE5] dark:bg-[#1E2E27] dark:text-[#7ACBA6] dark:hover:bg-[#253A31]'
                            : 'text-[#7D7871] hover:bg-[#EFECE6] hover:text-[#1A1918] dark:text-[#8E939E] dark:hover:bg-[#25282E] dark:hover:text-[#E6E4DF]'
                        }`}
                      >
                        <Folder className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          {assignedFolder ? assignedFolder.name : '폴더 지정'}
                        </span>
                      </button>

                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          data-testid={`export-book-text-btn-${book.id}`}
                          aria-label={`${book.title} 전체 텍스트 저장`}
                          title="전체 텍스트 저장 (.txt)"
                          onClick={(e) => {
                            e.stopPropagation();
                            const exported = formatFullBookText(book, { format: 'txt' });
                            if (!exported.hasText) {
                              showMoveFeedback(
                                `'${book.title}'에 저장할 텍스트가 없습니다. 책을 열어 OCR 실행 후 저장해 주세요.`
                              );
                              return;
                            }
                            downloadTextFile(exported.filename, exported.content, 'txt');
                            showMoveFeedback(`"${exported.filename}" 전체 텍스트를 저장했습니다.`);
                          }}
                          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[#8E8982] transition-colors hover:bg-[#EFECE6] hover:text-[#1E4D3B] focus-visible:outline-2 focus-visible:outline-[#1E4D3B] dark:text-[#8E939E] dark:hover:bg-[#25282E] dark:hover:text-[#6BBF9B]"
                        >
                          <Download className="h-3 w-3" aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          data-testid={`rename-book-btn-${book.id}`}
                          aria-label={`${book.title} 이름 변경`}
                          title="이름 변경"
                          onClick={() => handleStartRenameBook(book)}
                          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[#8E8982] transition-colors hover:bg-[#EFECE6] hover:text-[#1A1918] focus-visible:outline-2 focus-visible:outline-[#1E4D3B] dark:text-[#8E939E] dark:hover:bg-[#25282E] dark:hover:text-[#E6E4DF]"
                        >
                          <Pencil className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </div>

                      {isMenuOpen && (
                        <div
                          ref={folderMenuRef}
                          role="menu"
                          aria-label={`${book.title} 폴더 선택`}
                          data-testid="book-folder-menu"
                          className="absolute left-0 top-full z-30 mt-1.5 w-52 rounded-xl border border-[#DFDCD5] bg-white p-1.5 shadow-xl dark:border-[#323640] dark:bg-[#1E2025]"
                        >
                          <div className="flex items-center justify-between px-2 py-1 text-[11px] font-medium text-[#7D7871] dark:text-[#9A9EA8]">
                            <span>폴더 이동</span>
                            <button
                              type="button"
                              aria-label="폴더 메뉴 닫기"
                              onClick={() => setFolderMenuBookId(null)}
                              className="rounded p-0.5 hover:bg-[#F3F2EE] dark:hover:bg-[#2A2D34]"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>

                          {folders.length > 0 ? (
                            <div className="max-h-44 overflow-y-auto py-0.5">
                              {folders.map((folder) => {
                                const isCurrent = assignedFolderId === folder.id;
                                return (
                                  <button
                                    key={folder.id}
                                    type="button"
                                    role="menuitemradio"
                                    aria-checked={isCurrent}
                                    onClick={() => {
                                      onAssignBookFolder(book.id, folder.id);
                                      setFolderMenuBookId(null);
                                    }}
                                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[#1A1918] transition-colors hover:bg-[#F3F2EE] dark:text-[#E6E4DF] dark:hover:bg-[#2A2D34]"
                                  >
                                    <span className="flex min-w-0 items-center gap-1.5">
                                      <Folder
                                        className="h-3.5 w-3.5 shrink-0 text-[#6E6A65] dark:text-[#9A9EA8]"
                                        aria-hidden="true"
                                      />
                                      <span className="truncate">{folder.name}</span>
                                    </span>
                                    {isCurrent && (
                                      <Check
                                        className="h-3.5 w-3.5 shrink-0 text-[#1E4D3B] dark:text-[#6BBF9B]"
                                        aria-hidden="true"
                                      />
                                    )}
                                  </button>
                                );
                              })}

                              {assignedFolder && (
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    onAssignBookFolder(book.id, null);
                                    setFolderMenuBookId(null);
                                  }}
                                  className="mt-1 flex w-full items-center gap-1.5 border-t border-[#EEECE6] px-2.5 pb-1 pt-2 text-left text-xs text-[#6E6A65] hover:text-[#1A1918] dark:border-[#2E323A] dark:text-[#9A9EA8] dark:hover:text-[#E6E4DF]"
                                >
                                  <X className="h-3 w-3 shrink-0" aria-hidden="true" />
                                  <span>폴더에서 빼기 (미분류)</span>
                                </button>
                              )}
                            </div>
                          ) : (
                            <p className="px-2.5 py-1.5 text-[11px] text-[#7D7871] dark:text-[#9A9EA8]">
                              아직 만든 폴더가 없습니다.
                            </p>
                          )}

                          {/* Quick Create Folder + Move inside menu */}
                          <form
                            className="mt-1 flex items-center gap-1 border-t border-[#EEECE6] pt-1.5 dark:border-[#2E323A]"
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleQuickCreateAndAssign(book.id);
                            }}
                          >
                            <input
                              type="text"
                              value={quickFolderName}
                              onChange={(e) => setQuickFolderName(e.target.value)}
                              placeholder="새 폴더로 이동…"
                              aria-label="새 폴더 이름으로 바로 이동"
                              maxLength={32}
                              className="h-7 min-w-0 flex-1 rounded-md border border-[#DFDCD5] bg-[#FAF9F6] px-2 text-[11px] text-[#1A1918] placeholder:text-[#8E8982] focus:border-[#1E4D3B] focus:outline-none dark:border-[#343842] dark:bg-[#141517] dark:text-[#E6E4DF]"
                            />
                            <button
                              type="submit"
                              aria-label="새 폴더 만들고 이동"
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#1E4D3B] text-white hover:bg-[#163A2C] dark:bg-[#2B6B52]"
                            >
                              <FolderPlus className="h-3.5 w-3.5" />
                            </button>
                          </form>
                        </div>
                      )}
                    </div>

                    {/* Local Save Action for books that exist only in browser local storage */}
                    {isBrowserOnly && (
                      <button
                        type="button"
                        data-testid={`save-local-book-btn-${book.id}`}
                        disabled={savingBookId === book.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleSaveBookLocally(book);
                        }}
                        aria-label={`${book.title} 로컬에 저장`}
                        title={
                          localFolderStatus.mode === 'browser-only'
                            ? '브라우저 저장소에만 있는 책과 메모를 로컬 파일(.seojae.zip)로 저장'
                            : '브라우저 저장소에만 있는 책과 메모를 로컬 폴더에 저장'
                        }
                        className="mt-1.5 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-[#C7DDD2] bg-[#EDF5F0] px-2 py-1 text-[11px] font-medium text-[#1E4D3B] transition-colors hover:bg-[#DFECE5] disabled:opacity-60 whitespace-nowrap dark:border-[#2C5544] dark:bg-[#172821] dark:text-[#7ACBA6] dark:hover:bg-[#1E352B]"
                      >
                        <HardDriveDownload className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          {savingBookId === book.id
                            ? '로컬 저장 중…'
                            : localFolderStatus.mode === 'browser-only'
                              ? '로컬 파일로 저장'
                              : '로컬 폴더에 저장'}
                        </span>
                      </button>
                    )}
                  </article>
                );
              })}
              </div>
            </div>
          )
        ) : (
          /* Memos & Highlights Archive View */
          <section aria-label={memoSubTab === 'notes' ? '저장된 독서 메모 목록' : '저장된 하이라이트 목록'}>
            {moveFeedback && (
              <p
                role="status"
                data-testid="memo-feedback-banner"
                className="mb-4 flex items-center gap-1.5 rounded-lg border border-[#C6DACF] bg-[#EDF5F0] px-3.5 py-2.5 text-xs font-medium text-[#1E4D3B] dark:border-[#2C5544] dark:bg-[#172821] dark:text-[#8CD4B4]"
              >
                <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{moveFeedback}</span>
              </p>
            )}

            {notesImportError && (
              <p
                role="alert"
                className="mb-4 rounded-lg border border-[#E5B7BC] bg-[#FDF2F3] px-3.5 py-2.5 text-xs text-[#8F2433] dark:border-[#6B2A34] dark:bg-[#2B171A] dark:text-[#F29AA6]"
              >
                {notesImportError}
              </p>
            )}

            {memoSubTab === 'notes' ? (
              filteredBookNotes.length === 0 ? (
                <div className="rounded-xl border border-[#E6E4DF] bg-[#F5F4F0] py-16 text-center dark:border-[#2B2F36] dark:bg-[#1C1E22]">
                  <NotebookPen
                    className="mx-auto h-8 w-8 text-[#8C877F] dark:text-[#7E828C]"
                    aria-hidden="true"
                  />
                  <p className="mt-3 text-sm font-medium text-[#1A1918] dark:text-[#E6E4DF]">
                    {searchQuery.trim()
                      ? '검색 조건에 맞는 독서 메모가 없습니다.'
                      : '저장된 독서 메모가 아직 없습니다.'}
                  </p>
                  <p className="mt-1 text-xs text-[#6E6A65] dark:text-[#9A9EA8]">
                    책을 읽으며 상단의 ‘메모장’ 버튼으로 메모를 남기면 로컬에 저장되어 서재에 항상 함께 보관됩니다.
                  </p>
                </div>
              ) : (
                <div data-testid="library-notes-grid" className="grid gap-4 md:grid-cols-2">
                  {filteredBookNotes.map((note) => {
                    const book = books.find((b) => b.id === note.bookId);
                    const bookTitle = book?.title ?? '삭제되거나 미연결된 도서';
                    const plainBody = htmlToPlainText(note.contentHtml);
                    const preview =
                      plainBody.length > 260 ? `${plainBody.slice(0, 260).trim()}…` : plainBody;

                    return (
                      <article
                        key={note.id}
                        data-testid={`library-note-card-${note.id}`}
                        className="flex flex-col justify-between rounded-xl border border-[#E6E4DF] bg-white p-5 dark:border-[#2B2F36] dark:bg-[#1C1E22]"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-3 text-xs text-[#6E6A65] dark:text-[#9A9EA8]">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <NotebookPen
                                className="h-3.5 w-3.5 shrink-0 text-[#1E4D3B] dark:text-[#6BBF9B]"
                                aria-hidden="true"
                              />
                              <span className="truncate font-medium text-[#1A1918] dark:text-[#E6E4DF]">
                                {bookTitle}
                              </span>
                              {note.chapterTitle && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="truncate">{note.chapterTitle}</span>
                                </>
                              )}
                            </div>

                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleExportSingleNoteMarkdown(note, bookTitle)}
                                aria-label={`${note.title} 마크다운 파일로 저장`}
                                title="마크다운(.md)으로 로컬 저장"
                                className="flex h-7 w-7 items-center justify-center rounded-md text-[#8C877F] hover:bg-[#F3F2EE] hover:text-[#1E4D3B] dark:hover:bg-[#2A2D34] dark:hover:text-[#6BBF9B]"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteBookNote(note.id)}
                                aria-label={`${note.title} 메모 삭제`}
                                title="메모 삭제"
                                className="flex h-7 w-7 items-center justify-center rounded-md text-[#8C877F] hover:bg-[#F3F2EE] hover:text-[#B83B4A] dark:hover:bg-[#2A2D34]"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          <h3 className="mt-2.5 font-editorial-serif text-base font-semibold text-[#1A1918] dark:text-[#F0EFEA]">
                            {note.title}
                          </h3>

                          <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-[#4A4742] dark:text-[#C4C7D0]">
                            {preview || '(내용 없음)'}
                          </p>
                        </div>

                        <div className="mt-4 flex items-center justify-between border-t border-[#EEECE6] pt-3 text-xs dark:border-[#2B2F36]">
                          <span className="font-mono-tabular text-[#7D7871] dark:text-[#8E939E]">
                            수정 {formatNoteTimestamp(note.updatedAt)} · {plainBody.length}자
                          </span>
                          {book && (
                            <button
                              type="button"
                              data-testid={`open-note-in-book-btn-${note.id}`}
                              onClick={() => onOpenBook(book.id, undefined, undefined, note.id)}
                              className="inline-flex items-center gap-1 font-medium text-[#1E4D3B] hover:underline dark:text-[#6BBF9B]"
                            >
                              <span>책에서 열기</span>
                              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )
            ) : filteredHighlights.length === 0 ? (
              <div className="rounded-xl border border-[#E6E4DF] bg-[#F5F4F0] py-16 text-center dark:border-[#2B2F36] dark:bg-[#1C1E22]">
                <MessageSquareText
                  className="mx-auto h-8 w-8 text-[#8C877F] dark:text-[#7E828C]"
                  aria-hidden="true"
                />
                <p className="mt-3 text-sm font-medium text-[#1A1918] dark:text-[#E6E4DF]">
                  표시할 하이라이트가 없습니다.
                </p>
                <p className="mt-1 text-xs text-[#6E6A65] dark:text-[#9A9EA8]">
                  책을 읽으며 마음에 드는 문장을 드래그해 하이라이트와 메모를 남겨 보세요.
                </p>
              </div>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {filteredHighlights.map((hl) => {
                  const book = books.find((b) => b.id === hl.bookId);
                  if (!book) return null;
                  const chIdx =
                    hl.pdfPageNumber !== undefined
                      ? Math.max(0, Math.min(book.chapters.length - 1, hl.pdfPageNumber - 1))
                      : Math.max(
                          0,
                          book.chapters.findIndex((c) => c.id === hl.chapterId)
                        );
                  const chapter = book.chapters[chIdx];
                  const colorMeta = HIGHLIGHT_COLOR_META[hl.color];
                  const hlStyle = resolveAnnotationStyle(hl);
                  const styleMeta = ANNOTATION_STYLE_META[hlStyle];

                  return (
                    <article
                      key={hl.id}
                      className="flex flex-col justify-between rounded-xl border border-[#E6E4DF] bg-white p-5 dark:border-[#2B2F36] dark:bg-[#1C1E22]"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-3 text-xs text-[#6E6A65] dark:text-[#9A9EA8]">
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: colorMeta.swatch }}
                              aria-hidden="true"
                            />
                            {hlStyle === 'important' && (
                              <Star
                                className="h-3.5 w-3.5 shrink-0 text-[#C44662]"
                                fill="currentColor"
                                aria-hidden="true"
                              />
                            )}
                            <span className="shrink-0 font-medium text-[#1A1918] dark:text-[#E6E4DF]">
                              {styleMeta.label}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{book.title}</span>
                            {chapter && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="truncate">{chapter.title}</span>
                              </>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => onDeleteHighlight(hl.id)}
                            aria-label={`${book.title} 하이라이트 삭제`}
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#8C877F] hover:bg-[#F3F2EE] hover:text-[#B83B4A] dark:hover:bg-[#2A2D34]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        <p className="mt-3 font-editorial-serif text-[15px] leading-relaxed text-[#1A1918] dark:text-[#F0EFEA]">
                          “{hl.selectedText}”
                        </p>

                        {hl.note && (
                          <div className="mt-3 rounded-lg bg-[#F5F4F0] px-3.5 py-2.5 text-xs leading-relaxed text-[#3F3C37] dark:bg-[#24272D] dark:text-[#D5D7DE]">
                            {hl.note}
                          </div>
                        )}
                      </div>

                      <div className="mt-4 flex items-center justify-between border-t border-[#EEECE6] pt-3 text-xs dark:border-[#2B2F36]">
                        <span className="text-[#7D7871] dark:text-[#8E939E]">{book.author}</span>
                        <button
                          type="button"
                          onClick={() => onOpenBook(book.id, chIdx, hl.paragraphId)}
                          className="inline-flex items-center gap-1 font-medium text-[#1E4D3B] hover:underline dark:text-[#6BBF9B]"
                        >
                          <span>본문에서 보기</span>
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
