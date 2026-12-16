/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  INITIAL_BOOKMARKS,
  INITIAL_HIGHLIGHTS,
  INITIAL_PROGRESS,
  SAMPLE_BOOKS,
} from './data/sampleBooks';
import {
  DEFAULT_READER_SETTINGS,
  type AnnotationStyle,
  type Book,
  type BookFolder,
  type BookNote,
  type Bookmark,
  type Highlight,
  type HighlightColor,
  type PdfHighlightRect,
  type ReaderSettings,
  type ReadingProgress,
  type TocEntry,
} from './types/ebook';
import {
  deleteImportedBook,
  loadAllPdfBlobs,
  loadBookFolderMap,
  loadBookNotes,
  loadBookTitleOverrides,
  loadBookTocOverrides,
  loadBookmarks,
  loadBrowserImportedBooks,
  loadBrowserPdfBlobs,
  loadFavoriteBookIds,
  loadFolders,
  loadHighlights,
  loadPdfBlob,
  loadProgressMap,
  loadReaderSettings,
  mergeImportedData,
  persistImportedBook,
  persistPdfBlob,
  replaceAllImportedData,
  replaceBrowserImportedDataOnly,
  saveBookFolderMap,
  saveBookNotes,
  saveBookTitleOverrides,
  saveBookTocOverrides,
  saveBookmarks,
  saveFavoriteBookIds,
  saveFolders,
  saveHighlights,
  saveProgressMap,
  saveReaderSettings,
} from './utils/storage';
import { deleteBookNote, mergeBookNotes, upsertBookNote } from './utils/bookNotepad';
import {
  applyBookTitleOverrides,
  assignBookToFolder,
  assignBooksToFolder,
  createBookFolder,
  deleteBookFolder,
  renameBookFolder,
  toggleFavoriteBook,
  validateBookTitle,
} from './utils/libraryOrganization';
import {
  connectPcDirectory,
  deleteFolderNote,
  getLocalFolderStatus,
  isLocalFolderActive,
  mergeFolderBooksAndPdfs,
  mergeFolderNotes,
  probeLocalServerStorage,
  readAllFolderPdfs,
  readFolderBooks,
  readFolderNotes,
  readFolderState,
  replaceFolderBooksAndPdfs,
  replaceFolderNotes,
  writeFolderBook,
  writeFolderNote,
  writeFolderPdf,
  writeFolderState,
  type LocalFolderStatus,
} from './utils/localFolderSync';
import {
  buildBackupFilename,
  createLibraryBackupArchive,
  mergeLibraryState,
  parseLibraryBackupArchive,
  type LibraryBackupPayload,
} from './utils/libraryBackup';
import {
  buildSingleBookArchiveFilename,
  collectSingleBookArchivePayload,
  isBookBrowserOnly,
  mergeBookCollections,
} from './utils/localSyncHelpers';
import {
  BackupRestoreModal,
  type ConnectFolderResult,
  type RestoreMode,
} from './components/BackupRestoreModal';
import { ImportBookModal, type ImportedBookItem } from './components/ImportBookModal';
import { LibraryView, type SaveLocalBookResult } from './components/LibraryView';
import { ReaderView } from './components/ReaderView';

export default function App() {
  const [importedBooks, setImportedBooks] = useState<Book[]>([]);
  const [pdfBufferMap, setPdfBufferMap] = useState<Record<string, ArrayBuffer>>({});
  const [settings, setSettings] = useState<ReaderSettings>(() => loadReaderSettings());
  const [progressMap, setProgressMap] = useState<Record<string, ReadingProgress>>(() =>
    loadProgressMap(INITIAL_PROGRESS)
  );
  const [highlights, setHighlights] = useState<Highlight[]>(() =>
    loadHighlights(INITIAL_HIGHLIGHTS)
  );
  const [bookmarks, setBookmarks] = useState<Bookmark[]>(() =>
    loadBookmarks(INITIAL_BOOKMARKS)
  );
  const [favoriteBookIds, setFavoriteBookIds] = useState<string[]>(() => loadFavoriteBookIds());
  const [folders, setFolders] = useState<BookFolder[]>(() => loadFolders());
  const [bookFolderMap, setBookFolderMap] = useState<Record<string, string>>(() =>
    loadBookFolderMap()
  );
  const [bookTitleOverrides, setBookTitleOverrides] = useState<Record<string, string>>(() =>
    loadBookTitleOverrides()
  );
  const [bookTocOverrides, setBookTocOverrides] = useState<Record<string, TocEntry[]>>(() =>
    loadBookTocOverrides()
  );
  const [bookNotes, setBookNotes] = useState<BookNote[]>(() => loadBookNotes());

  const [activeBookId, setActiveBookId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      return SAMPLE_BOOKS[0].id;
    }
    return null;
  });
  const [targetChapterOverride, setTargetChapterOverride] = useState<number | undefined>(undefined);
  const [targetParagraphId, setTargetParagraphId] = useState<string | null>(null);
  const [targetNotepadNoteId, setTargetNotepadNoteId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [backupOpen, setBackupOpen] = useState(false);
  const [localFolderStatus, setLocalFolderStatus] = useState<LocalFolderStatus>(() =>
    getLocalFolderStatus()
  );
  const [diskSyncedBookIds, setDiskSyncedBookIds] = useState<string[]>([]);
  const diskHydratedRef = useRef(false);

  // Probe local folder storage (`run-local.mjs`) and hydrate imported books, notes & state on mount
  useEffect(() => {
    let active = true;

    async function hydrateLibrary() {
      const [status, browserBooks] = await Promise.all([
        probeLocalServerStorage(),
        loadBrowserImportedBooks(),
      ]);
      if (!active) return;
      setLocalFolderStatus(status);

      if (status.mode === 'local-server') {
        const [diskStateRes, diskBooks, diskNotes] = await Promise.all([
          readFolderState(),
          readFolderBooks(),
          readFolderNotes(),
        ]);
        if (!active) return;

        const browserNotes = loadBookNotes();
        const stateNotes = Array.isArray(diskStateRes.state?.bookNotes)
          ? diskStateRes.state.bookNotes
          : [];
        const mergedNotes = mergeBookNotes(mergeBookNotes(stateNotes, diskNotes), browserNotes);

        if (diskStateRes.exists && diskStateRes.state) {
          const st = diskStateRes.state;
          if (st.settings) {
            const mergedSettings: ReaderSettings = {
              ...DEFAULT_READER_SETTINGS,
              ...st.settings,
            };
            setSettings(mergedSettings);
            saveReaderSettings(mergedSettings);
          }
          if (st.progressMap && typeof st.progressMap === 'object') {
            setProgressMap(st.progressMap);
            saveProgressMap(st.progressMap);
          }
          if (Array.isArray(st.highlights)) {
            setHighlights(st.highlights);
            saveHighlights(st.highlights);
          }
          if (Array.isArray(st.bookmarks)) {
            setBookmarks(st.bookmarks);
            saveBookmarks(st.bookmarks);
          }
          if (Array.isArray(st.favoriteBookIds)) {
            setFavoriteBookIds(st.favoriteBookIds);
            saveFavoriteBookIds(st.favoriteBookIds);
          }
          if (Array.isArray(st.folders)) {
            setFolders(st.folders);
            saveFolders(st.folders);
          }
          if (st.bookFolderMap && typeof st.bookFolderMap === 'object') {
            setBookFolderMap(st.bookFolderMap);
            saveBookFolderMap(st.bookFolderMap);
          }
          if (st.bookTitleOverrides && typeof st.bookTitleOverrides === 'object') {
            setBookTitleOverrides(st.bookTitleOverrides);
            saveBookTitleOverrides(st.bookTitleOverrides);
          }
          if (st.bookTocOverrides && typeof st.bookTocOverrides === 'object') {
            setBookTocOverrides(st.bookTocOverrides);
            saveBookTocOverrides(st.bookTocOverrides);
          }
        }

        // Always merge disk notes + state notes + browser notes so memos never disappear
        if (mergedNotes.length > 0) {
          setBookNotes(mergedNotes);
          saveBookNotes(mergedNotes);
          const diskNoteIds = new Set(diskNotes.map((n) => n.id));
          const missingOnDisk = mergedNotes.filter((n) => !diskNoteIds.has(n.id));
          if (missingOnDisk.length > 0) {
            void mergeFolderNotes(missingOnDisk);
          }
        }

        if (diskBooks.length > 0 || diskStateRes.exists) {
          // Keep any browser-only books visible while tracking which ones are already on disk
          const merged = mergeBookCollections(diskBooks, browserBooks);
          setImportedBooks(merged.mergedBooks);
          setDiskSyncedBookIds(merged.diskBookIds);
        } else {
          // First run with local folder mode: auto-migrate any existing browser library & notes to disk
          if (browserBooks.length > 0) {
            setImportedBooks(browserBooks);
            const browserPdfs = await loadBrowserPdfBlobs();
            if (!active) return;
            await mergeFolderBooksAndPdfs(browserBooks, browserPdfs);
            setDiskSyncedBookIds(browserBooks.map((b) => b.id));
          }
          if (mergedNotes.length > 0) {
            await replaceFolderNotes(mergedNotes);
          }
          await writeFolderState({
            settings: loadReaderSettings(),
            progressMap: loadProgressMap(INITIAL_PROGRESS),
            highlights: loadHighlights(INITIAL_HIGHLIGHTS),
            bookmarks: loadBookmarks(INITIAL_BOOKMARKS),
            favoriteBookIds: loadFavoriteBookIds(),
            folders: loadFolders(),
            bookFolderMap: loadBookFolderMap(),
            bookTitleOverrides: loadBookTitleOverrides(),
            bookTocOverrides: loadBookTocOverrides(),
            bookNotes: mergedNotes,
          });
        }
      } else if (browserBooks.length > 0) {
        setImportedBooks(browserBooks);
      }

      if (active) {
        diskHydratedRef.current = true;
      }
    }

    void hydrateLibrary();
    return () => {
      active = false;
    };
  }, []);

  // Automatically sync settings, reading progress, highlights, bookmarks, favorites, folders, titles, and book notes to active local folder
  useEffect(() => {
    if (!diskHydratedRef.current || !isLocalFolderActive()) return;
    const timer = window.setTimeout(() => {
      void writeFolderState({
        settings,
        progressMap,
        highlights,
        bookmarks,
        favoriteBookIds,
        folders,
        bookFolderMap,
        bookTitleOverrides,
        bookTocOverrides,
        bookNotes,
      });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [
    settings,
    progressMap,
    highlights,
    bookmarks,
    favoriteBookIds,
    folders,
    bookFolderMap,
    bookTitleOverrides,
    bookTocOverrides,
    bookNotes,
    localFolderStatus.mode,
  ]);

  // Sync dark mode class on <html> when user chooses night theme
  useEffect(() => {
    document.documentElement.classList.toggle('dark', settings.theme === 'dark');
  }, [settings.theme]);

  const allBooks = useMemo(() => {
    const merged = [...importedBooks, ...SAMPLE_BOOKS];
    const seen = new Set<string>();
    const deduped = merged.filter((b) => {
      if (seen.has(b.id)) return false;
      seen.add(b.id);
      return true;
    });
    const withTitles = applyBookTitleOverrides(deduped, bookTitleOverrides);
    return withTitles.map((book) => {
      const customToc = bookTocOverrides[book.id];
      return customToc && customToc.length > 0 ? { ...book, toc: customToc } : book;
    });
  }, [importedBooks, bookTitleOverrides, bookTocOverrides]);

  const activeBook = useMemo(
    () => (activeBookId ? allBooks.find((b) => b.id === activeBookId) ?? null : null),
    [activeBookId, allBooks]
  );

  const handleSettingsChange = useCallback((next: ReaderSettings) => {
    setSettings(next);
    saveReaderSettings(next);
  }, []);

  const handleProgressChange = useCallback((progress: ReadingProgress) => {
    setProgressMap((prev) => {
      const existing = prev[progress.bookId];
      if (
        existing &&
        existing.chapterIndex === progress.chapterIndex &&
        existing.pageIndex === progress.pageIndex &&
        existing.percent === progress.percent &&
        Math.abs(existing.scrollRatio - progress.scrollRatio) < 0.01
      ) {
        return prev;
      }
      const next = { ...prev, [progress.bookId]: progress };
      saveProgressMap(next);
      return next;
    });
  }, []);

  const handleCreateHighlight = useCallback(
    (payload: {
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
    }) => {
      const now = Date.now();
      const newHighlight: Highlight = {
        id: `hl-${now}-${Math.random().toString(36).slice(2, 6)}`,
        ...payload,
        createdAt: now,
        updatedAt: now,
      };
      setHighlights((prev) => {
        const next = [newHighlight, ...prev];
        saveHighlights(next);
        return next;
      });
    },
    []
  );

  const handleUpdateHighlight = useCallback(
    (id: string, color: HighlightColor, note: string, style?: AnnotationStyle) => {
      setHighlights((prev) => {
        const next = prev.map((h) =>
          h.id === id
            ? {
                ...h,
                color,
                note,
                ...(style !== undefined
                  ? { style, important: style === 'important' }
                  : {}),
                updatedAt: Date.now(),
              }
            : h
        );
        saveHighlights(next);
        return next;
      });
    },
    []
  );

  const handleDeleteHighlight = useCallback((id: string) => {
    setHighlights((prev) => {
      const next = prev.filter((h) => h.id !== id);
      saveHighlights(next);
      return next;
    });
  }, []);

  const handleToggleBookmark = useCallback(
    (payload: {
      bookId: string;
      chapterId: string;
      chapterIndex: number;
      chapterTitle: string;
      excerpt: string;
    }) => {
      setBookmarks((prev) => {
        const existing = prev.find(
          (b) => b.bookId === payload.bookId && b.chapterId === payload.chapterId
        );
        const next = existing
          ? prev.filter((b) => b.id !== existing.id)
          : [
              {
                id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                ...payload,
                createdAt: Date.now(),
              },
              ...prev,
            ];
        saveBookmarks(next);
        return next;
      });
    },
    []
  );

  const handleDeleteBookmark = useCallback((id: string) => {
    setBookmarks((prev) => {
      const next = prev.filter((b) => b.id !== id);
      saveBookmarks(next);
      return next;
    });
  }, []);

  const handleSaveBookNote = useCallback((note: BookNote) => {
    setBookNotes((prev) => {
      const next = upsertBookNote(prev, note);
      saveBookNotes(next);
      const saved = next.find((n) => n.id === note.id);
      if (saved && isLocalFolderActive()) {
        void writeFolderNote(saved);
      }
      return next;
    });
  }, []);

  const handleDeleteBookNote = useCallback((noteId: string) => {
    setBookNotes((prev) => {
      const next = deleteBookNote(prev, noteId);
      saveBookNotes(next);
      return next;
    });
    if (isLocalFolderActive()) {
      void deleteFolderNote(noteId);
    }
  }, []);

  const handleImportNotes = useCallback((incoming: BookNote[]) => {
    if (incoming.length === 0) return 0;
    let addedOrUpdatedCount = incoming.length;
    setBookNotes((prev) => {
      const next = mergeBookNotes(prev, incoming);
      saveBookNotes(next);
      addedOrUpdatedCount = incoming.length;
      if (isLocalFolderActive()) {
        void mergeFolderNotes(incoming);
      }
      return next;
    });
    return addedOrUpdatedCount;
  }, []);

  const handleImportedBatch = useCallback(
    (
      items: ImportedBookItem[],
      options?: {
        targetFolderId?: string | null;
        autoCreateFolderName?: string | null;
        openFirstBook?: boolean;
      }
    ) => {
      if (items.length === 0) return;

      const newBooks = items.map((item) => item.book);
      setImportedBooks((prev) => [...newBooks, ...prev]);

      const folderActive = isLocalFolderActive();
      const newPdfEntries: Record<string, ArrayBuffer> = {};
      for (const item of items) {
        void persistImportedBook(item.book);
        if (item.pdfBuffer) {
          newPdfEntries[item.book.id] = item.pdfBuffer;
          void persistPdfBlob(item.book.id, item.pdfBuffer);
        }
      }
      if (folderActive) {
        setDiskSyncedBookIds((prev) =>
          Array.from(new Set([...prev, ...newBooks.map((b) => b.id)]))
        );
      }
      if (Object.keys(newPdfEntries).length > 0) {
        setPdfBufferMap((prev) => ({ ...prev, ...newPdfEntries }));
      }

      // Resolve optional target folder (existing or auto-created from imported PC folder name)
      let resolvedFolderId: string | null = options?.targetFolderId ?? null;
      const autoFolderName = options?.autoCreateFolderName?.trim();
      if (autoFolderName) {
        const existingFolder = folders.find(
          (f) => f.name.toLowerCase() === autoFolderName.toLowerCase()
        );
        if (existingFolder) {
          resolvedFolderId = existingFolder.id;
        } else {
          const createdRes = createBookFolder(folders, autoFolderName);
          if (!createdRes.error && createdRes.created) {
            setFolders(createdRes.folders);
            saveFolders(createdRes.folders);
            resolvedFolderId = createdRes.created.id;
          }
        }
      }

      if (resolvedFolderId) {
        const folderIdToAssign = resolvedFolderId;
        setBookFolderMap((prev) => {
          let next = prev;
          for (const book of newBooks) {
            next = assignBookToFolder(next, book.id, folderIdToAssign);
          }
          saveBookFolderMap(next);
          return next;
        });
      }

      if (options?.openFirstBook && newBooks.length === 1) {
        setTargetChapterOverride(0);
        setTargetParagraphId(null);
        setActiveBookId(newBooks[0].id);
      }
    },
    [folders]
  );

  const handleDeleteBook = useCallback((bookId: string) => {
    setImportedBooks((prev) => prev.filter((b) => b.id !== bookId));
    setDiskSyncedBookIds((prev) => prev.filter((id) => id !== bookId));
    setPdfBufferMap((prev) => {
      const next = { ...prev };
      delete next[bookId];
      return next;
    });
    void deleteImportedBook(bookId);
    setHighlights((prev) => {
      const next = prev.filter((h) => h.bookId !== bookId);
      saveHighlights(next);
      return next;
    });
    setBookmarks((prev) => {
      const next = prev.filter((b) => b.bookId !== bookId);
      saveBookmarks(next);
      return next;
    });
    setFavoriteBookIds((prev) => {
      if (!prev.includes(bookId)) return prev;
      const next = prev.filter((id) => id !== bookId);
      saveFavoriteBookIds(next);
      return next;
    });
    setBookFolderMap((prev) => {
      if (!(bookId in prev)) return prev;
      const next = assignBookToFolder(prev, bookId, null);
      saveBookFolderMap(next);
      return next;
    });
    setBookTitleOverrides((prev) => {
      if (!(bookId in prev)) return prev;
      const next = { ...prev };
      delete next[bookId];
      saveBookTitleOverrides(next);
      return next;
    });
    setBookTocOverrides((prev) => {
      if (!(bookId in prev)) return prev;
      const next = { ...prev };
      delete next[bookId];
      saveBookTocOverrides(next);
      return next;
    });
    setBookNotes((prev) => {
      const removed = prev.filter((n) => n.bookId === bookId);
      if (removed.length === 0) return prev;
      const next = prev.filter((n) => n.bookId !== bookId);
      saveBookNotes(next);
      if (isLocalFolderActive()) {
        for (const n of removed) {
          void deleteFolderNote(n.id);
        }
      }
      return next;
    });
  }, []);

  const handleUpdateBookToc = useCallback(
    (bookId: string, nextToc: TocEntry[]) => {
      const importedTarget = importedBooks.find((b) => b.id === bookId);
      if (importedTarget) {
        const updatedBook: Book = { ...importedTarget, toc: nextToc };
        setImportedBooks((prev) => prev.map((b) => (b.id === bookId ? updatedBook : b)));
        void persistImportedBook(updatedBook);
      }
      setBookTocOverrides((prev) => {
        const next = { ...prev };
        if (nextToc.length > 0) {
          next[bookId] = nextToc;
        } else {
          delete next[bookId];
        }
        saveBookTocOverrides(next);
        return next;
      });
    },
    [importedBooks]
  );

  const handleUpdateBookContent = useCallback((updatedBook: Book) => {
    setImportedBooks((prev) => {
      const exists = prev.some((b) => b.id === updatedBook.id);
      if (!exists) return prev;
      return prev.map((b) => (b.id === updatedBook.id ? updatedBook : b));
    });
    void persistImportedBook(updatedBook);
    if (updatedBook.toc && updatedBook.toc.length > 0) {
      setBookTocOverrides((prev) => {
        if (!(updatedBook.id in prev)) return prev;
        const next = { ...prev, [updatedBook.id]: updatedBook.toc! };
        saveBookTocOverrides(next);
        return next;
      });
    }
  }, []);

  const handleRenameBook = useCallback(
    (bookId: string, rawTitle: string): { error?: string } => {
      const validation = validateBookTitle(rawTitle);
      if (validation.error || !validation.title) {
        return { error: validation.error ?? '책 제목을 입력해 주세요.' };
      }
      const nextTitle = validation.title;

      const importedTarget = importedBooks.find((b) => b.id === bookId);
      if (importedTarget) {
        const updatedBook: Book = { ...importedTarget, title: nextTitle };
        setImportedBooks((prev) => prev.map((b) => (b.id === bookId ? updatedBook : b)));
        void persistImportedBook(updatedBook);
        setBookTitleOverrides((prev) => {
          if (!(bookId in prev)) return prev;
          const next = { ...prev };
          delete next[bookId];
          saveBookTitleOverrides(next);
          return next;
        });
      } else {
        setBookTitleOverrides((prev) => {
          const next = { ...prev, [bookId]: nextTitle };
          saveBookTitleOverrides(next);
          return next;
        });
      }

      return {};
    },
    [importedBooks]
  );

  const handleToggleFavorite = useCallback((bookId: string) => {
    setFavoriteBookIds((prev) => {
      const next = toggleFavoriteBook(prev, bookId);
      saveFavoriteBookIds(next);
      return next;
    });
  }, []);

  const handleCreateFolder = useCallback(
    (name: string): { created?: BookFolder; error?: string } => {
      const result = createBookFolder(folders, name);
      if (result.error) {
        return { error: result.error };
      }
      setFolders(result.folders);
      saveFolders(result.folders);
      return { created: result.created };
    },
    [folders]
  );

  const handleRenameFolder = useCallback(
    (folderId: string, name: string): { error?: string } => {
      const result = renameBookFolder(folders, folderId, name);
      if (result.error) {
        return { error: result.error };
      }
      setFolders(result.folders);
      saveFolders(result.folders);
      return {};
    },
    [folders]
  );

  const handleDeleteFolder = useCallback(
    (folderId: string) => {
      const result = deleteBookFolder(folders, bookFolderMap, folderId);
      setFolders(result.folders);
      saveFolders(result.folders);
      setBookFolderMap(result.bookFolderMap);
      saveBookFolderMap(result.bookFolderMap);
    },
    [folders, bookFolderMap]
  );

  const handleAssignBookFolder = useCallback((bookId: string, folderId: string | null) => {
    setBookFolderMap((prev) => {
      const next = assignBookToFolder(prev, bookId, folderId);
      saveBookFolderMap(next);
      return next;
    });
  }, []);

  const handleAssignBooksFolder = useCallback((bookIds: string[], folderId: string | null) => {
    if (bookIds.length === 0) return;
    setBookFolderMap((prev) => {
      const next = assignBooksToFolder(prev, bookIds, folderId);
      saveBookFolderMap(next);
      return next;
    });
  }, []);

  const handleOpenBook = useCallback(
    (
      bookId: string,
      chapterIndex?: number,
      paragraphId?: string,
      openNotepadNoteId?: string | null
    ) => {
      setTargetChapterOverride(chapterIndex);
      setTargetParagraphId(paragraphId ?? null);
      setTargetNotepadNoteId(openNotepadNoteId ?? null);
      setActiveBookId(bookId);
    },
    []
  );

  const handleExportBackup = useCallback(async () => {
    const persistedPdfBlobs = await loadAllPdfBlobs();
    const combinedPdfBlobs: Record<string, ArrayBuffer> = {
      ...persistedPdfBlobs,
      ...pdfBufferMap,
    };

    const importedIdSet = new Set(importedBooks.map((b) => b.id));
    const filteredPdfBlobs: Record<string, ArrayBuffer> = {};
    for (const [bookId, buf] of Object.entries(combinedPdfBlobs)) {
      if (importedIdSet.has(bookId)) {
        filteredPdfBlobs[bookId] = buf;
      }
    }

    const bytes = await createLibraryBackupArchive({
      settings,
      progressMap,
      highlights,
      bookmarks,
      favoriteBookIds,
      folders,
      bookFolderMap,
      bookTitleOverrides,
      bookTocOverrides,
      bookNotes,
      importedBooks,
      pdfBlobs: filteredPdfBlobs,
    });

    const filename = buildBackupFilename();
    const blob = new Blob([new Uint8Array(bytes)], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);

    return { filename, sizeBytes: bytes.byteLength };
  }, [
    bookFolderMap,
    bookNotes,
    bookTitleOverrides,
    bookTocOverrides,
    bookmarks,
    favoriteBookIds,
    folders,
    highlights,
    importedBooks,
    pdfBufferMap,
    progressMap,
    settings,
  ]);

  const handleRestoreBackup = useCallback(
    async (file: File, mode: RestoreMode) => {
      const buffer = await file.arrayBuffer();
      const { payload, summary } = await parseLibraryBackupArchive(buffer);

      let nextState: LibraryBackupPayload;
      if (mode === 'merge') {
        const persistedPdfBlobs = await loadAllPdfBlobs();
        const currentPayload: LibraryBackupPayload = {
          settings,
          progressMap,
          highlights,
          bookmarks,
          favoriteBookIds,
          folders,
          bookFolderMap,
          bookTitleOverrides,
          bookTocOverrides,
          bookNotes,
          importedBooks,
          pdfBlobs: {
            ...persistedPdfBlobs,
            ...pdfBufferMap,
          },
        };
        nextState = mergeLibraryState(currentPayload, payload);
        await mergeImportedData(nextState.importedBooks, nextState.pdfBlobs);
      } else {
        nextState = payload;
        await replaceAllImportedData(nextState.importedBooks, nextState.pdfBlobs);
      }

      const nextFavs = nextState.favoriteBookIds ?? [];
      const nextFolders = nextState.folders ?? [];
      const nextFolderMap = nextState.bookFolderMap ?? {};
      const nextTitleOverrides = nextState.bookTitleOverrides ?? {};
      const nextTocOverrides = nextState.bookTocOverrides ?? {};
      const nextBookNotes = nextState.bookNotes ?? [];

      setImportedBooks(nextState.importedBooks);
      setPdfBufferMap(nextState.pdfBlobs);
      setSettings(nextState.settings);
      setProgressMap(nextState.progressMap);
      setHighlights(nextState.highlights);
      setBookmarks(nextState.bookmarks);
      setFavoriteBookIds(nextFavs);
      setFolders(nextFolders);
      setBookFolderMap(nextFolderMap);
      setBookTitleOverrides(nextTitleOverrides);
      setBookTocOverrides(nextTocOverrides);
      setBookNotes(nextBookNotes);

      saveReaderSettings(nextState.settings);
      saveProgressMap(nextState.progressMap);
      saveHighlights(nextState.highlights);
      saveBookmarks(nextState.bookmarks);
      saveFavoriteBookIds(nextFavs);
      saveFolders(nextFolders);
      saveBookFolderMap(nextFolderMap);
      saveBookTitleOverrides(nextTitleOverrides);
      saveBookTocOverrides(nextTocOverrides);
      saveBookNotes(nextBookNotes);

      if (isLocalFolderActive()) {
        setDiskSyncedBookIds(nextState.importedBooks.map((b) => b.id));
        if (mode === 'merge') {
          await mergeFolderNotes(nextBookNotes);
        } else {
          await replaceFolderNotes(nextBookNotes);
        }
        await writeFolderState({
          settings: nextState.settings,
          progressMap: nextState.progressMap,
          highlights: nextState.highlights,
          bookmarks: nextState.bookmarks,
          favoriteBookIds: nextFavs,
          folders: nextFolders,
          bookFolderMap: nextFolderMap,
          bookTitleOverrides: nextTitleOverrides,
          bookTocOverrides: nextTocOverrides,
          bookNotes: nextBookNotes,
        });
      }

      return summary;
    },
    [
      bookFolderMap,
      bookNotes,
      bookTitleOverrides,
      bookTocOverrides,
      bookmarks,
      favoriteBookIds,
      folders,
      highlights,
      importedBooks,
      pdfBufferMap,
      progressMap,
      settings,
    ]
  );

  const handleSaveBookToLocal = useCallback(
    async (bookId: string): Promise<SaveLocalBookResult> => {
      const targetBook = allBooks.find((b) => b.id === bookId);
      if (!targetBook) {
        throw new Error('저장할 도서를 찾을 수 없습니다.');
      }

      let pdfBuffer: ArrayBuffer | null = pdfBufferMap[bookId] ?? null;
      if (!pdfBuffer && targetBook.format === 'PDF') {
        pdfBuffer = await loadPdfBlob(bookId);
      }

      const targetNotes = bookNotes.filter((n) => n.bookId === bookId);

      if (isLocalFolderActive()) {
        await writeFolderBook(targetBook);
        if (pdfBuffer) {
          await writeFolderPdf(bookId, pdfBuffer);
        }
        if (targetNotes.length > 0) {
          await mergeFolderNotes(targetNotes);
        }
        setDiskSyncedBookIds((prev) => (prev.includes(bookId) ? prev : [...prev, bookId]));
        return {
          mode: 'folder',
          locationLabel: localFolderStatus.locationLabel,
          noteCount: targetNotes.length,
        };
      }

      // Browser-only mode: package this book + PDF + progress + highlights + bookmarks + memos into a portable .seojae.zip
      const payload = collectSingleBookArchivePayload(targetBook, {
        settings,
        progressMap,
        highlights,
        bookmarks,
        bookTitleOverrides,
        bookTocOverrides,
        bookNotes,
        pdfBuffer,
      });
      const bytes = await createLibraryBackupArchive(payload);
      const filename = buildSingleBookArchiveFilename(targetBook);
      const blob = new Blob([new Uint8Array(bytes)], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);

      return {
        mode: 'download',
        filename,
        sizeBytes: bytes.byteLength,
        noteCount: targetNotes.length,
      };
    },
    [
      allBooks,
      bookNotes,
      bookTitleOverrides,
      bookTocOverrides,
      bookmarks,
      highlights,
      localFolderStatus.locationLabel,
      pdfBufferMap,
      progressMap,
      settings,
    ]
  );

  const diskSyncedBookIdSet = useMemo(() => new Set(diskSyncedBookIds), [diskSyncedBookIds]);

  const unsavedBrowserBooks = useMemo(
    () =>
      importedBooks.filter((b) =>
        isBookBrowserOnly(b, diskSyncedBookIdSet, localFolderStatus.mode)
      ),
    [importedBooks, diskSyncedBookIdSet, localFolderStatus.mode]
  );

  const handleSaveAllUnsavedBooksToLocal = useCallback(async (): Promise<{
    savedCount: number;
    mode: 'folder' | 'download';
    filename?: string;
  }> => {
    if (unsavedBrowserBooks.length === 0) {
      return { savedCount: 0, mode: isLocalFolderActive() ? 'folder' : 'download' };
    }

    if (isLocalFolderActive()) {
      const browserPdfs = await loadBrowserPdfBlobs();
      const combinedPdfs: Record<string, ArrayBuffer> = {
        ...browserPdfs,
        ...pdfBufferMap,
      };
      const pdfsToWrite: Record<string, ArrayBuffer> = {};
      for (const book of unsavedBrowserBooks) {
        if (combinedPdfs[book.id]) {
          pdfsToWrite[book.id] = combinedPdfs[book.id];
        }
      }
      await mergeFolderBooksAndPdfs(unsavedBrowserBooks, pdfsToWrite);
      if (bookNotes.length > 0) {
        await mergeFolderNotes(bookNotes);
      }
      const newlySynced = unsavedBrowserBooks.map((b) => b.id);
      setDiskSyncedBookIds((prev) => Array.from(new Set([...prev, ...newlySynced])));
      return { savedCount: unsavedBrowserBooks.length, mode: 'folder' };
    }

    const res = await handleExportBackup();
    return {
      savedCount: unsavedBrowserBooks.length,
      mode: 'download',
      filename: res.filename,
    };
  }, [bookNotes, handleExportBackup, pdfBufferMap, unsavedBrowserBooks]);

  const handleConnectPcFolder = useCallback(async (): Promise<ConnectFolderResult> => {
    const status = await connectPcDirectory();
    const [folderStateRes, folderBooks, folderNotes] = await Promise.all([
      readFolderState(),
      readFolderBooks(),
      readFolderNotes(),
    ]);

    if (folderStateRes.exists || folderBooks.length > 0 || folderNotes.length > 0) {
      const folderPdfs = await readAllFolderPdfs(folderBooks);
      const mergedCollections = mergeBookCollections(folderBooks, importedBooks);
      const combinedBooks = mergedCollections.mergedBooks;

      if (folderBooks.length > 0) {
        setImportedBooks(combinedBooks);
        setPdfBufferMap((prev) => ({ ...prev, ...folderPdfs }));
        await replaceBrowserImportedDataOnly(combinedBooks, {
          ...pdfBufferMap,
          ...folderPdfs,
        });
      }
      setDiskSyncedBookIds(mergedCollections.diskBookIds);

      const stateNotes = Array.isArray(folderStateRes.state?.bookNotes)
        ? folderStateRes.state.bookNotes
        : [];
      const combinedNotes = mergeBookNotes(mergeBookNotes(stateNotes, folderNotes), bookNotes);
      if (combinedNotes.length > 0) {
        setBookNotes(combinedNotes);
        saveBookNotes(combinedNotes);
        await mergeFolderNotes(combinedNotes);
      }

      if (folderStateRes.state) {
        const st = folderStateRes.state;
        if (st.settings) {
          const mergedSettings: ReaderSettings = {
            ...DEFAULT_READER_SETTINGS,
            ...st.settings,
          };
          setSettings(mergedSettings);
          saveReaderSettings(mergedSettings);
        }
        if (st.progressMap && typeof st.progressMap === 'object') {
          setProgressMap(st.progressMap);
          saveProgressMap(st.progressMap);
        }
        if (Array.isArray(st.highlights)) {
          setHighlights(st.highlights);
          saveHighlights(st.highlights);
        }
        if (Array.isArray(st.bookmarks)) {
          setBookmarks(st.bookmarks);
          saveBookmarks(st.bookmarks);
        }
        if (Array.isArray(st.favoriteBookIds)) {
          setFavoriteBookIds(st.favoriteBookIds);
          saveFavoriteBookIds(st.favoriteBookIds);
        }
        if (Array.isArray(st.folders)) {
          setFolders(st.folders);
          saveFolders(st.folders);
        }
        if (st.bookFolderMap && typeof st.bookFolderMap === 'object') {
          setBookFolderMap(st.bookFolderMap);
          saveBookFolderMap(st.bookFolderMap);
        }
        if (st.bookTitleOverrides && typeof st.bookTitleOverrides === 'object') {
          setBookTitleOverrides(st.bookTitleOverrides);
          saveBookTitleOverrides(st.bookTitleOverrides);
        }
        if (st.bookTocOverrides && typeof st.bookTocOverrides === 'object') {
          setBookTocOverrides(st.bookTocOverrides);
          saveBookTocOverrides(st.bookTocOverrides);
        }
      }
      setLocalFolderStatus(status);
      return {
        folderName: status.locationLabel,
        restoredBooks: folderBooks.length,
        savedBooks: 0,
      };
    }

    // Fresh folder: immediately save current library, PDFs, notes, and state into it
    const browserPdfs = await loadBrowserPdfBlobs();
    const combinedPdfs: Record<string, ArrayBuffer> = {
      ...browserPdfs,
      ...pdfBufferMap,
    };
    const importedIdSet = new Set(importedBooks.map((b) => b.id));
    const filteredPdfs: Record<string, ArrayBuffer> = {};
    for (const [bookId, buf] of Object.entries(combinedPdfs)) {
      if (importedIdSet.has(bookId)) {
        filteredPdfs[bookId] = buf;
      }
    }

    await replaceFolderBooksAndPdfs(importedBooks, filteredPdfs);
    await replaceFolderNotes(bookNotes);
    await writeFolderState({
      settings,
      progressMap,
      highlights,
      bookmarks,
      favoriteBookIds,
      folders,
      bookFolderMap,
      bookTitleOverrides,
      bookTocOverrides,
      bookNotes,
    });
    setDiskSyncedBookIds(importedBooks.map((b) => b.id));
    setLocalFolderStatus(status);
    return {
      folderName: status.locationLabel,
      restoredBooks: 0,
      savedBooks: importedBooks.length,
    };
  }, [
    bookFolderMap,
    bookNotes,
    bookTitleOverrides,
    bookTocOverrides,
    bookmarks,
    favoriteBookIds,
    folders,
    highlights,
    importedBooks,
    pdfBufferMap,
    progressMap,
    settings,
  ]);

  const importedPdfCount = useMemo(
    () => importedBooks.filter((b) => b.format === 'PDF').length,
    [importedBooks]
  );

  if (activeBook) {
    const savedProgress = progressMap[activeBook.id];
    const effectiveProgress: ReadingProgress | undefined =
      targetChapterOverride !== undefined
        ? {
            bookId: activeBook.id,
            chapterIndex: targetChapterOverride,
            pageIndex: 0,
            scrollRatio: 0,
            percent: savedProgress?.percent ?? 0,
            lastReadAt: Date.now(),
          }
        : savedProgress;

    return (
      <ReaderView
        key={`${activeBook.id}-${targetChapterOverride ?? 'resume'}-${targetNotepadNoteId ?? 'closed'}`}
        book={activeBook}
        initialPdfBuffer={pdfBufferMap[activeBook.id] ?? null}
        initialProgress={effectiveProgress}
        initialParagraphId={targetParagraphId}
        initialNotepadNoteId={targetNotepadNoteId}
        localFolderMode={localFolderStatus.mode}
        settings={settings}
        highlights={highlights}
        bookmarks={bookmarks}
        notes={bookNotes.filter((n) => n.bookId === activeBook.id)}
        onSettingsChange={handleSettingsChange}
        onProgressChange={handleProgressChange}
        onCreateHighlight={handleCreateHighlight}
        onUpdateHighlight={handleUpdateHighlight}
        onDeleteHighlight={handleDeleteHighlight}
        onToggleBookmark={handleToggleBookmark}
        onDeleteBookmark={handleDeleteBookmark}
        onSaveNote={handleSaveBookNote}
        onDeleteNote={handleDeleteBookNote}
        onUpdateBookToc={(nextToc) => handleUpdateBookToc(activeBook.id, nextToc)}
        onUpdateBookContent={handleUpdateBookContent}
        onBackToLibrary={() => {
          setActiveBookId(null);
          setTargetChapterOverride(undefined);
          setTargetParagraphId(null);
          setTargetNotepadNoteId(null);
        }}
      />
    );
  }

  return (
    <>
      <LibraryView
        books={allBooks}
        progressMap={progressMap}
        highlights={highlights}
        bookNotes={bookNotes}
        favoriteBookIds={favoriteBookIds}
        folders={folders}
        bookFolderMap={bookFolderMap}
        localFolderStatus={localFolderStatus}
        diskSyncedBookIds={diskSyncedBookIdSet}
        onOpenBook={handleOpenBook}
        onOpenImport={() => setImportOpen(true)}
        onOpenBackup={() => setBackupOpen(true)}
        onDeleteBook={handleDeleteBook}
        onDeleteHighlight={handleDeleteHighlight}
        onDeleteBookNote={handleDeleteBookNote}
        onImportNotes={handleImportNotes}
        onSaveBookToLocal={handleSaveBookToLocal}
        onSaveAllUnsavedBooksToLocal={handleSaveAllUnsavedBooksToLocal}
        onToggleFavorite={handleToggleFavorite}
        onCreateFolder={handleCreateFolder}
        onRenameFolder={handleRenameFolder}
        onDeleteFolder={handleDeleteFolder}
        onAssignBookFolder={handleAssignBookFolder}
        onAssignBooksFolder={handleAssignBooksFolder}
        onRenameBook={handleRenameBook}
      />

      <ImportBookModal
        open={importOpen}
        folders={folders}
        onClose={() => setImportOpen(false)}
        onImportedBatch={handleImportedBatch}
      />

      <BackupRestoreModal
        open={backupOpen}
        onClose={() => setBackupOpen(false)}
        importedBookCount={importedBooks.length}
        pdfCount={importedPdfCount}
        highlightCount={highlights.length}
        bookmarkCount={bookmarks.length}
        bookNoteCount={bookNotes.length}
        progressCount={Object.keys(progressMap).length}
        unsavedBrowserBookCount={unsavedBrowserBooks.length}
        localFolderStatus={localFolderStatus}
        onConnectPcFolder={handleConnectPcFolder}
        onSaveAllUnsavedBooksToLocal={handleSaveAllUnsavedBooksToLocal}
        onExportBackup={handleExportBackup}
        onRestoreBackup={handleRestoreBackup}
      />
    </>
  );
}
