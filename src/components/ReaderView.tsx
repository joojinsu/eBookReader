import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark as BookmarkIcon,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Highlighter,
  List,
  Loader2,
  MessageSquareText,
  NotebookPen,
  ScanText,
  Search,
  SlidersHorizontal,
  Star,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AnnotationStyle,
  Book,
  BookNote,
  Bookmark,
  Highlight,
  HighlightColor,
  Paragraph,
  PdfHighlightRect,
  ReaderSettings,
  ReadingProgress,
  TocEntry,
} from '../types/ebook';
import { resolveAnnotationStyle } from '../utils/pdfAnnotations';
import {
  applyOcrResultsToBook,
  buildBatchOcrTargetPages,
  checkOcrServerStatus,
  getOcrCompletedPageIndices,
  getRemainingOcrPageIndices,
  runGeminiTocExtraction,
  runPdfOcrOnPages,
  type OcrEngine,
  type OcrLanguage,
  type OcrProgressUpdate,
  type OcrServerStatus,
} from '../utils/pdfOcr';
import { detectScannedPdfPages } from '../utils/pdfTextLayout';
import {
  calculateBookProgress,
  computeCharsPerPage,
  getFirstSentenceRange,
  paginateChapter,
  searchBookContent,
  segmentParagraphWithHighlights,
  splitTextBySearchQuery,
  type SearchMatch,
} from '../utils/readerEngine';
import {
  buildBookTtsQueue,
  buildSelectionTtsQueue,
  type TtsQueueItem,
  type TtsScope,
} from '../utils/readerTts';
import { useReaderTts } from '../utils/useReaderTts';
import { loadPdfBlob } from '../utils/storage';
import type { LocalStorageMode } from '../utils/localFolderSync';
import { AppearancePopover } from './AppearancePopover';
import { HighlightPopover, type SelectionDraft } from './HighlightPopover';
import { PdfPageCanvas } from './PdfPageCanvas';
import { ReaderDrawer, type DrawerTab } from './ReaderDrawer';
import { ReaderNotepadPopup } from './ReaderNotepadPopup';
import { ReaderTtsBar } from './ReaderTtsBar';
import { SearchDrawer } from './SearchDrawer';
import { TextExportPopover } from './TextExportPopover';

interface ReaderViewProps {
  book: Book;
  initialPdfBuffer?: ArrayBuffer | null;
  initialProgress?: ReadingProgress;
  initialParagraphId?: string | null;
  initialNotepadNoteId?: string | null;
  localFolderMode?: LocalStorageMode;
  settings: ReaderSettings;
  highlights: Highlight[];
  bookmarks: Bookmark[];
  notes: BookNote[];
  onSettingsChange: (next: ReaderSettings) => void;
  onProgressChange: (progress: ReadingProgress) => void;
  onCreateHighlight: (payload: {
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
  }) => void;
  onUpdateHighlight: (
    id: string,
    color: HighlightColor,
    note: string,
    style?: AnnotationStyle
  ) => void;
  onDeleteHighlight: (id: string) => void;
  onToggleBookmark: (payload: {
    bookId: string;
    chapterId: string;
    chapterIndex: number;
    chapterTitle: string;
    excerpt: string;
  }) => void;
  onDeleteBookmark: (id: string) => void;
  onSaveNote: (note: BookNote) => void;
  onDeleteNote: (noteId: string) => void;
  onUpdateBookToc?: (nextToc: TocEntry[]) => void;
  onUpdateBookContent?: (updatedBook: Book) => void;
  onBackToLibrary: () => void;
}

const FONT_CLASS_MAP = {
  batang: 'font-reader-batang',
  dodum: 'font-reader-dodum',
  classic: 'font-reader-classic',
} as const;

const WIDTH_CLASS_MAP = {
  narrow: 'max-w-[580px]',
  medium: 'max-w-[680px]',
  wide: 'max-w-[820px]',
} as const;

function getCharacterOffsetWithin(root: HTMLElement, targetNode: Node, targetOffset: number): number {
  const range = document.createRange();
  range.selectNodeContents(root);
  range.setEnd(targetNode, targetOffset);
  return range.toString().length;
}

function renderTextWithSearchHighlight(
  text: string,
  query: string,
  segmentStartOffset: number,
  activeMatchOffset: number | null,
  caseSensitive: boolean
) {
  if (!query.trim()) return text;
  const parts = splitTextBySearchQuery(text, query, caseSensitive);
  return parts.map((part, idx) => {
    if (!part.isMatch) {
      return <span key={idx}>{part.text}</span>;
    }
    const absoluteOffset = segmentStartOffset + part.startOffset;
    const isActive = activeMatchOffset !== null && absoluteOffset === activeMatchOffset;
    return (
      <mark
        key={idx}
        className={`search-match-mark ${isActive ? 'search-match-active' : ''}`}
        data-testid="inline-search-match"
        data-search-active={isActive ? 'true' : 'false'}
      >
        {part.text}
      </mark>
    );
  });
}

export function ReaderView({
  book,
  initialPdfBuffer = null,
  initialProgress,
  initialParagraphId,
  initialNotepadNoteId = null,
  localFolderMode = 'browser-only',
  settings,
  highlights,
  bookmarks,
  notes,
  onSettingsChange,
  onProgressChange,
  onCreateHighlight,
  onUpdateHighlight,
  onDeleteHighlight,
  onToggleBookmark,
  onDeleteBookmark,
  onSaveNote,
  onDeleteNote,
  onUpdateBookToc,
  onUpdateBookContent,
  onBackToLibrary,
}: ReaderViewProps) {
  const isPdfBook = book.format === 'PDF';

  const [chapterIndex, setChapterIndex] = useState(() =>
    Math.max(0, Math.min(book.chapters.length - 1, initialProgress?.chapterIndex ?? 0))
  );
  const [pageIndex, setPageIndex] = useState(() => Math.max(0, initialProgress?.pageIndex ?? 0));
  const [scrollRatio, setScrollRatio] = useState(initialProgress?.scrollRatio ?? 0);

  // PDF viewing mode: 'original' renders the actual PDF page canvas; 'reflow' renders searchable/highlightable text
  const [pdfViewMode, setPdfViewMode] = useState<'original' | 'reflow'>(
    isPdfBook ? 'original' : 'reflow'
  );
  const [pdfBuffer, setPdfBuffer] = useState<ArrayBuffer | null>(initialPdfBuffer);

  const scannedStatus = useMemo(
    () => (isPdfBook ? detectScannedPdfPages(book.chapters) : null),
    [isPdfBook, book.chapters]
  );

  // PDF OCR state (auto-surface when empty/scanned or garbled OCR pages are detected)
  const [ocrBarOpen, setOcrBarOpen] = useState(() => {
    if (!isPdfBook) return false;
    const status = detectScannedPdfPages(book.chapters);
    return status.hasEmptyPages || status.hasLowQualityPages;
  });
  const [ocrEngine, setOcrEngine] = useState<OcrEngine>(() => {
    if (typeof window === 'undefined') return 'local';
    try {
      const saved = window.localStorage.getItem('seojae_ocr_engine');
      if (saved === 'gemini' || saved === 'antigravity' || saved === 'local') {
        return saved;
      }
    } catch {
      // Ignore storage access errors
    }
    return 'local';
  });
  const [ocrServerStatus, setOcrServerStatus] = useState<OcrServerStatus>({
    geminiAvailable: false,
    antigravityAvailable: false,
  });
  const [ocrLanguage, setOcrLanguage] = useState<OcrLanguage>('kor+eng');
  const [ocrRunning, setOcrRunning] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<OcrProgressUpdate | null>(null);
  const [ocrFeedback, setOcrFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const ocrAbortRef = useRef<AbortController | null>(null);

  const handleSelectOcrEngine = useCallback((nextEngine: OcrEngine) => {
    setOcrEngine(nextEngine);
    try {
      window.localStorage.setItem('seojae_ocr_engine', nextEngine);
    } catch {
      // Ignore storage write errors
    }
  }, []);

  const [drawerOpen, setDrawerOpen] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.innerWidth >= 1024 && book.source === 'imported' && (book.toc?.length ?? book.chapters.length) > 1;
  });
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('toc');
  const [searchOpen, setSearchOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [notepadOpen, setNotepadOpen] = useState(() => Boolean(initialNotepadNoteId));

  const [selectionDraft, setSelectionDraft] = useState<SelectionDraft | null>(null);
  const [editingHighlight, setEditingHighlight] = useState<Highlight | null>(null);
  const [editAnchor, setEditAnchor] = useState<{ top: number; left: number } | null>(null);
  const [focusedParagraphId, setFocusedParagraphId] = useState<string | null>(
    initialParagraphId ?? null
  );

  // Synchronized in-book keyword search state
  const [searchQuery, setSearchQuery] = useState('');
  const [activeSearchQuery, setActiveSearchQuery] = useState('');
  const [activeMatchIndex, setActiveMatchIndex] = useState(-1);
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
  const [pdfJumpSignal, setPdfJumpSignal] = useState(0);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const latestBookRef = useRef<Book>(book);
  latestBookRef.current = book;
  const chapterIndexRef = useRef(chapterIndex);
  chapterIndexRef.current = chapterIndex;

  const [ttsFollowTarget, setTtsFollowTarget] = useState<{
    chapterIndex: number;
    paragraphId: string | null;
    token: number;
  } | null>(null);

  const handleTtsActiveItemChange = useCallback(
    (item: TtsQueueItem) => {
      if (item.chapterIndex !== chapterIndexRef.current) {
        const clamped = Math.max(
          0,
          Math.min(latestBookRef.current.chapters.length - 1, item.chapterIndex)
        );
        setChapterIndex(clamped);
        setPageIndex(0);
        setScrollRatio(0);
        setSelectionDraft(null);
        setEditingHighlight(null);
        setPdfJumpSignal((s) => s + 1);
      }
      setTtsFollowTarget({
        chapterIndex: item.chapterIndex,
        paragraphId: item.paragraphId,
        token: Date.now(),
      });
    },
    []
  );

  const tts = useReaderTts({
    bookId: book.id,
    onActiveItemChange: handleTtsActiveItemChange,
  });

  const chapterIds = useMemo(() => book.chapters.map((c) => c.id), [book.chapters]);
  const ocrCompletedIndices = useMemo(
    () => (isPdfBook ? getOcrCompletedPageIndices(book) : []),
    [isPdfBook, book]
  );
  const ocrRemainingIndices = useMemo(
    () => (isPdfBook ? getRemainingOcrPageIndices(book) : []),
    [isPdfBook, book]
  );

  useEffect(() => {
    if (!isPdfBook) return;
    const controller = new AbortController();
    void checkOcrServerStatus(controller.signal).then((status) => {
      if (controller.signal.aborted) return;
      setOcrServerStatus(status);
      // Never auto-switch to Gemini or Antigravity; only fall back to local if previously saved engine is unavailable
      setOcrEngine((current) => {
        if (current === 'gemini' && !status.geminiAvailable) return 'local';
        if (current === 'antigravity' && !status.antigravityAvailable) return 'local';
        return current;
      });
    });
    return () => {
      controller.abort();
    };
  }, [isPdfBook, ocrBarOpen]);

  useEffect(() => {
    return () => {
      ocrAbortRef.current?.abort();
    };
  }, []);

  const handleRunPdfOcr = useCallback(
    async (
      targetPageIndices: number[],
      options?: { mode?: 'single' | 'all' | 'resume' | 'restart' }
    ) => {
      if (!isPdfBook || !pdfBuffer || !onUpdateBookContent || ocrRunning) return;
      if (targetPageIndices.length === 0) return;

      const runMode = options?.mode ?? (targetPageIndices.length === 1 ? 'single' : 'all');
      const controller = new AbortController();
      ocrAbortRef.current = controller;
      setOcrRunning(true);
      setOcrFeedback(null);
      setOcrBarOpen(true);

      if (runMode === 'restart') {
        const resetBook = applyOcrResultsToBook(latestBookRef.current, [], {
          resetCompletedPages: true,
          skipTocRefresh: true,
        });
        latestBookRef.current = resetBook;
        onUpdateBookContent(resetBook);
      }

      const sortedTargets = Array.from(new Set(targetPageIndices)).sort((a, b) => a - b);
      const rangeLabel =
        sortedTargets.length > 1
          ? `${sortedTargets[0] + 1}~${sortedTargets[sortedTargets.length - 1] + 1}p`
          : `${sortedTargets[0] + 1}p`;
      const checkedPages: number[] = [];
      const failedPages: number[] = [];

      try {
        const results = await runPdfOcrOnPages({
          pdfBuffer,
          pageIndices: sortedTargets,
          language: ocrLanguage,
          chapterIds,
          engine: ocrEngine,
          signal: controller.signal,
          onProgress: (update) => setOcrProgress(update),
          onPageResult: (pageResult) => {
            const nextBook = applyOcrResultsToBook(latestBookRef.current, [pageResult], {
              skipTocRefresh: true,
            });
            latestBookRef.current = nextBook;
            onUpdateBookContent(nextBook);
          },
          onPageChecked: (pageIndex) => {
            checkedPages.push(pageIndex);
            const nextBook = applyOcrResultsToBook(latestBookRef.current, [], {
              checkedPageIndices: [pageIndex],
              skipTocRefresh: true,
            });
            latestBookRef.current = nextBook;
            onUpdateBookContent(nextBook);
          },
          onPageError: (pageNum) => {
            failedPages.push(pageNum);
          },
        });

        if (controller.signal.aborted) {
          const totalDoneNow = getOcrCompletedPageIndices(latestBookRef.current).length;
          if (results.length > 0 || checkedPages.length > 0) {
            const updatedBook = applyOcrResultsToBook(latestBookRef.current, results, {
              checkedPageIndices: checkedPages,
            });
            latestBookRef.current = updatedBook;
            onUpdateBookContent(updatedBook);
            setOcrFeedback({
              type: 'success',
              text: `OCR 중단됨 · 누적 ${totalDoneNow}/${chapterIds.length}p 저장됨 (‘이어하기’로 계속 진행 가능)`,
            });
          } else {
            setOcrFeedback({ type: 'error', text: 'OCR 작업이 취소되었습니다.' });
          }
          return;
        }

        if (results.length === 0 && checkedPages.length === 0) {
          setOcrFeedback({
            type: 'error',
            text: '인식된 문자가 없습니다. 언어 설정을 변경하거나 다른 페이지에서 다시 시도해 보세요.',
          });
          return;
        }

        const updatedBook = applyOcrResultsToBook(latestBookRef.current, results, {
          checkedPageIndices: checkedPages,
        });
        latestBookRef.current = updatedBook;
        onUpdateBookContent(updatedBook);
        const totalChars = results.reduce((sum, r) => sum + r.extractedCharCount, 0);
        const engineLabel =
          ocrEngine === 'gemini'
            ? 'Gemini API'
            : ocrEngine === 'antigravity'
              ? 'Antigravity CLI'
              : '로컬';
        const modePrefix =
          runMode === 'resume'
            ? `${engineLabel} 이어하기 완료`
            : runMode === 'restart'
              ? `${engineLabel} 새로하기 완료`
              : `${engineLabel} OCR 완료`;
        const failNote =
          failedPages.length > 0
            ? ` · 실패: ${failedPages.map((p) => `${p}p`).join(', ')} (이어하기로 재시도 가능)`
            : '';
        setOcrFeedback({
          type: 'success',
          text: `${modePrefix} · ${rangeLabel} 중 ${results.length}페이지 반영 (${totalChars.toLocaleString()}자 추출${failNote})`,
        });
      } catch (err) {
        if (!controller.signal.aborted) {
          setOcrFeedback({
            type: 'error',
            text:
              err instanceof Error
                ? `OCR 실행 실패: ${err.message}`
                : 'OCR 실행 중 오류가 발생했습니다.',
          });
        }
      } finally {
        ocrAbortRef.current = null;
        setOcrRunning(false);
        setOcrProgress(null);
      }
    },
    [isPdfBook, pdfBuffer, onUpdateBookContent, ocrRunning, ocrLanguage, ocrEngine, chapterIds]
  );

  const handleExtractTocWithGemini = useCallback(async () => {
    if (!isPdfBook || !pdfBuffer || !onUpdateBookToc || ocrRunning) return;
    if (ocrEngine !== 'gemini' && ocrEngine !== 'antigravity') return;

    const controller = new AbortController();
    ocrAbortRef.current = controller;
    setOcrRunning(true);
    setOcrFeedback(null);
    setOcrBarOpen(true);

    const providerLabel = ocrEngine === 'antigravity' ? 'Antigravity CLI' : 'Gemini API';

    // Scan current page + up to 3 consecutive pages to cover multi-page printed TOCs in one call
    const maxTocSpan = Math.min(4, book.chapters.length - chapterIndex);
    const tocPageIndices = Array.from({ length: Math.max(1, maxTocSpan) }, (_, idx) => chapterIndex + idx);

    try {
      const result = await runGeminiTocExtraction({
        pdfBuffer,
        tocPageIndices,
        chapters: book.chapters,
        provider: ocrEngine,
        signal: controller.signal,
        onProgress: (update) => setOcrProgress(update),
      });

      if (controller.signal.aborted) {
        setOcrFeedback({ type: 'error', text: '목차 AI 추출이 취소되었습니다.' });
        return;
      }

      if (result.entries.length === 0) {
        setOcrFeedback({
          type: 'error',
          text: `${chapterIndex + 1}페이지 부근에서 목차 항목을 찾지 못했습니다. 책의 목차(차례) 페이지로 이동한 뒤 다시 눌러 주세요.`,
        });
        return;
      }

      onUpdateBookToc(result.entries);
      setDrawerTab('toc');
      setDrawerOpen(true);
      const rangeLabel =
        result.scannedPageNumbers.length > 1
          ? `${result.scannedPageNumbers[0]}~${result.scannedPageNumbers[result.scannedPageNumbers.length - 1]}p`
          : `${result.scannedPageNumbers[0] ?? chapterIndex + 1}p`;
      setOcrFeedback({
        type: 'success',
        text: `${providerLabel} 목차 추출 완료 · ${rangeLabel}에서 ${result.entries.length}개 목차를 반영했습니다.`,
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        setOcrFeedback({
          type: 'error',
          text:
            err instanceof Error
              ? `목차 추출 실패: ${err.message}`
              : '목차 AI 추출 중 오류가 발생했습니다.',
        });
      }
    } finally {
      ocrAbortRef.current = null;
      setOcrRunning(false);
      setOcrProgress(null);
    }
  }, [isPdfBook, pdfBuffer, onUpdateBookToc, ocrRunning, ocrEngine, book.chapters, chapterIndex]);

  const handleCancelPdfOcr = useCallback(() => {
    ocrAbortRef.current?.abort();
  }, []);

  // Load persisted PDF binary from IndexedDB if opening a saved PDF after reload
  useEffect(() => {
    if (!isPdfBook) return;
    if (initialPdfBuffer) {
      setPdfBuffer(initialPdfBuffer);
      return;
    }
    let active = true;
    void loadPdfBlob(book.id).then((buf) => {
      if (active) {
        setPdfBuffer(buf);
      }
    });
    return () => {
      active = false;
    };
  }, [isPdfBook, book.id, initialPdfBuffer]);

  const chapter = book.chapters[chapterIndex] ?? book.chapters[0];
  const bookHighlights = useMemo(
    () => highlights.filter((h) => h.bookId === book.id),
    [highlights, book.id]
  );
  const chapterHighlights = useMemo(
    () => bookHighlights.filter((h) => h.chapterId === chapter.id),
    [bookHighlights, chapter.id]
  );
  const currentPdfPageAnnotations = useMemo(
    () =>
      bookHighlights.filter(
        (h) => h.pdfPageNumber === chapterIndex + 1 || h.chapterId === chapter.id
      ),
    [bookHighlights, chapterIndex, chapter.id]
  );
  const bookBookmarks = useMemo(
    () => bookmarks.filter((b) => b.bookId === book.id),
    [bookmarks, book.id]
  );

  const isChapterBookmarked = useMemo(
    () => bookBookmarks.some((b) => b.chapterId === chapter.id),
    [bookBookmarks, chapter.id]
  );

  const charsPerPage = useMemo(
    () => computeCharsPerPage(settings.fontSize, settings.lineHeight),
    [settings.fontSize, settings.lineHeight]
  );

  const pages = useMemo(
    () => paginateChapter(chapter.paragraphs, charsPerPage),
    [chapter.paragraphs, charsPerPage]
  );

  const safePageIndex = Math.max(0, Math.min(pages.length - 1, pageIndex));

  useEffect(() => {
    if (pageIndex !== safePageIndex) {
      setPageIndex(safePageIndex);
    }
  }, [pageIndex, safePageIndex]);

  // Compute full-text search results with exact page locations
  const drawerSearchResults = useMemo(
    () => searchBookContent(book, searchQuery, charsPerPage, searchCaseSensitive),
    [book, searchQuery, charsPerPage, searchCaseSensitive]
  );

  const activeSearchResults = useMemo(
    () =>
      activeSearchQuery
        ? searchBookContent(book, activeSearchQuery, charsPerPage, searchCaseSensitive)
        : [],
    [book, activeSearchQuery, charsPerPage, searchCaseSensitive]
  );

  // Highlight live while typing in search drawer or while navigating active results
  const effectiveHighlightQuery = activeSearchQuery || (searchOpen ? searchQuery.trim() : '');

  const currentActiveMatch =
    activeMatchIndex >= 0 && activeMatchIndex < activeSearchResults.length
      ? activeSearchResults[activeMatchIndex]
      : null;

  const activePdfPageMatchOrdinal = useMemo(() => {
    if (!currentActiveMatch || currentActiveMatch.chapterIndex !== chapterIndex) return -1;
    let ordinal = 0;
    for (let i = 0; i < activeMatchIndex; i++) {
      if (activeSearchResults[i]?.chapterIndex === chapterIndex) {
        ordinal++;
      }
    }
    return ordinal;
  }, [currentActiveMatch, chapterIndex, activeMatchIndex, activeSearchResults]);

  // Compute progress metrics
  const effectiveChapterRatio =
    isPdfBook && pdfViewMode === 'original'
      ? 1
      : settings.layoutMode === 'paginated'
        ? pages.length <= 1
          ? 1
          : (safePageIndex + 1) / pages.length
        : scrollRatio;

  const { percent, remainingMinutes } = useMemo(
    () => calculateBookProgress(book, chapterIndex, effectiveChapterRatio),
    [book, chapterIndex, effectiveChapterRatio]
  );

  // Sync progress to parent storage
  useEffect(() => {
    onProgressChange({
      bookId: book.id,
      chapterIndex,
      pageIndex: safePageIndex,
      scrollRatio: effectiveChapterRatio,
      percent,
      lastReadAt: Date.now(),
    });
  }, [book.id, chapterIndex, safePageIndex, effectiveChapterRatio, percent, onProgressChange]);

  // Scroll or switch page to target paragraph when navigating from search/highlights
  useEffect(() => {
    if (!focusedParagraphId) return;
    if (isPdfBook && pdfViewMode === 'original') {
      // Original PDF canvas is already on the matching chapter/page
      const timer = window.setTimeout(() => setFocusedParagraphId(null), 1800);
      return () => window.clearTimeout(timer);
    }
    if (settings.layoutMode === 'paginated') {
      const targetPage = pages.findIndex((pg) =>
        pg.paragraphs.some((p) => p.id === focusedParagraphId)
      );
      if (targetPage >= 0) {
        setPageIndex(targetPage);
      }
    } else {
      const targetEl =
        document.querySelector('[data-testid="inline-search-match"][data-search-active="true"]') ??
        document.querySelector(`[data-paragraph-id="${focusedParagraphId}"]`);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
    const timer = window.setTimeout(() => setFocusedParagraphId(null), 2400);
    return () => window.clearTimeout(timer);
  }, [focusedParagraphId, chapterIndex, settings.layoutMode, pages, isPdfBook, pdfViewMode]);

  // Follow actively spoken paragraph in reflowed mode (switch page in paginated, smooth scroll in scroll mode)
  useEffect(() => {
    if (!ttsFollowTarget || ttsFollowTarget.chapterIndex !== chapterIndex) return;
    if (!ttsFollowTarget.paragraphId) return;
    if (isPdfBook && pdfViewMode === 'original') return;

    if (settings.layoutMode === 'paginated') {
      const targetPage = pages.findIndex((pg) =>
        pg.paragraphs.some((p) => p.id === ttsFollowTarget.paragraphId)
      );
      if (targetPage >= 0 && targetPage !== pageIndex) {
        setPageIndex(targetPage);
      }
    } else {
      const el = document.querySelector(`[data-paragraph-id="${ttsFollowTarget.paragraphId}"]`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  }, [ttsFollowTarget, chapterIndex, settings.layoutMode, pages, pageIndex, isPdfBook, pdfViewMode]);

  const goToChapter = useCallback(
    (nextIndex: number, targetParagraphId?: string, targetPageIndex = 0) => {
      const clamped = Math.max(0, Math.min(book.chapters.length - 1, nextIndex));
      setChapterIndex(clamped);
      setPageIndex(Math.max(0, targetPageIndex));
      setScrollRatio(0);
      setSelectionDraft(null);
      setEditingHighlight(null);
      setPdfJumpSignal((s) => s + 1);
      if (targetParagraphId) {
        setFocusedParagraphId(targetParagraphId);
      } else if (
        scrollContainerRef.current &&
        !(isPdfBook && pdfViewMode === 'original' && settings.layoutMode === 'scroll')
      ) {
        scrollContainerRef.current.scrollTop = 0;
      }
    },
    [book.chapters.length, isPdfBook, pdfViewMode, settings.layoutMode]
  );

  const jumpToSearchMatch = useCallback(
    (match: SearchMatch, index: number, queryText: string) => {
      setActiveSearchQuery(queryText);
      setActiveMatchIndex(index);
      goToChapter(match.chapterIndex, match.paragraphId, match.pageIndex);
    },
    [goToChapter]
  );

  const stepActiveSearchMatch = useCallback(
    (delta: number) => {
      if (activeSearchResults.length === 0) return;
      const nextIndex =
        (activeMatchIndex + delta + activeSearchResults.length) % activeSearchResults.length;
      const match = activeSearchResults[nextIndex];
      jumpToSearchMatch(match, nextIndex, activeSearchQuery);
    },
    [activeMatchIndex, activeSearchResults, activeSearchQuery, jumpToSearchMatch]
  );

  const handleNextPage = useCallback(() => {
    if (isPdfBook && pdfViewMode === 'original') {
      if (chapterIndex < book.chapters.length - 1) {
        goToChapter(chapterIndex + 1);
      }
      return;
    }
    if (settings.layoutMode === 'paginated') {
      if (safePageIndex < pages.length - 1) {
        setPageIndex(safePageIndex + 1);
      } else if (chapterIndex < book.chapters.length - 1) {
        goToChapter(chapterIndex + 1);
      }
    } else if (chapterIndex < book.chapters.length - 1) {
      goToChapter(chapterIndex + 1);
    }
  }, [
    isPdfBook,
    pdfViewMode,
    settings.layoutMode,
    safePageIndex,
    pages.length,
    chapterIndex,
    book.chapters.length,
    goToChapter,
  ]);

  const handlePrevPage = useCallback(() => {
    if (isPdfBook && pdfViewMode === 'original') {
      if (chapterIndex > 0) {
        goToChapter(chapterIndex - 1);
      }
      return;
    }
    if (settings.layoutMode === 'paginated') {
      if (safePageIndex > 0) {
        setPageIndex(safePageIndex - 1);
      } else if (chapterIndex > 0) {
        const prevCh = book.chapters[chapterIndex - 1];
        const prevPages = paginateChapter(prevCh.paragraphs, charsPerPage);
        setChapterIndex(chapterIndex - 1);
        setPageIndex(Math.max(0, prevPages.length - 1));
      }
    } else if (chapterIndex > 0) {
      goToChapter(chapterIndex - 1);
    }
  }, [
    isPdfBook,
    pdfViewMode,
    settings.layoutMode,
    safePageIndex,
    chapterIndex,
    book.chapters,
    charsPerPage,
    goToChapter,
  ]);

  // Keyboard shortcuts (Ctrl/Cmd+F for search, Escape to dismiss, Arrows for pages)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setAppearanceOpen(false);
        setDrawerOpen(false);
        setSearchOpen(true);
        return;
      }

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }

      if (e.key === 'Escape') {
        setSelectionDraft(null);
        setEditingHighlight(null);
        setAppearanceOpen(false);
        setExportOpen(false);
        setDrawerOpen(false);
        setSearchOpen(false);
      } else if (settings.layoutMode === 'paginated' || (isPdfBook && pdfViewMode === 'original')) {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          handleNextPage();
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          handlePrevPage();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [settings.layoutMode, isPdfBook, pdfViewMode, handleNextPage, handlePrevPage]);

  const handleScroll = () => {
    if (settings.layoutMode !== 'scroll' || (isPdfBook && pdfViewMode === 'original')) return;
    const el = scrollContainerRef.current;
    if (!el) return;
    const maxScroll = el.scrollHeight - el.clientHeight;
    if (maxScroll <= 10) {
      setScrollRatio(1);
    } else {
      const ratio = Math.max(0, Math.min(1, el.scrollTop / maxScroll));
      setScrollRatio(Number(ratio.toFixed(3)));
    }
  };

  const handleCanvasMouseUp = () => {
    if (isPdfBook && pdfViewMode === 'original') return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;

    const rawText = sel.toString().trim();
    if (rawText.length < 2) return;

    const range = sel.getRangeAt(0);
    const startEl =
      range.startContainer.nodeType === Node.ELEMENT_NODE
        ? (range.startContainer as HTMLElement)
        : range.startContainer.parentElement;
    const endEl =
      range.endContainer.nodeType === Node.ELEMENT_NODE
        ? (range.endContainer as HTMLElement)
        : range.endContainer.parentElement;

    const startPara = startEl?.closest('[data-paragraph-content]') as HTMLElement | null;
    const endPara = endEl?.closest('[data-paragraph-content]') as HTMLElement | null;

    if (!startPara || !endPara) return;
    const paragraphId = startPara.dataset.paragraphContent;
    if (!paragraphId) return;

    const isMultiParagraph = startPara !== endPara;
    const startOffset = getCharacterOffsetWithin(startPara, range.startContainer, range.startOffset);
    const endOffset = isMultiParagraph
      ? startPara.textContent?.length ?? startOffset
      : getCharacterOffsetWithin(startPara, range.endContainer, range.endOffset);
    if (!isMultiParagraph && endOffset <= startOffset) return;

    const rect = range.getBoundingClientRect();
    const anchorTop = rect.top >= 204 ? rect.top - 128 : rect.bottom + 12;
    setEditingHighlight(null);
    setEditAnchor(null);
    setSelectionDraft({
      paragraphId,
      startOffset,
      endOffset,
      selectedText: isMultiParagraph
        ? rawText
        : startPara.textContent?.slice(startOffset, endOffset) ?? rawText,
      anchorTop,
      anchorLeft: rect.left + rect.width / 2,
      openNoteImmediately: false,
      isMultiParagraph,
    });
  };

  const handleQuickHighlightParagraph = (paragraph: Paragraph, buttonEl: HTMLButtonElement) => {
    const range = getFirstSentenceRange(paragraph.text);
    if (!range.text) return;
    const rect = buttonEl.getBoundingClientRect();
    setEditingHighlight(null);
    setEditAnchor(null);
    setSelectionDraft({
      paragraphId: paragraph.id,
      startOffset: range.start,
      endOffset: range.end,
      selectedText: range.text,
      anchorTop: Math.max(80, rect.bottom + 8),
      anchorLeft: rect.left - 80,
      openNoteImmediately: true,
    });
  };

  const handleHighlightClick = (hl: Highlight, targetEl: HTMLElement) => {
    const rect = targetEl.getBoundingClientRect();
    setSelectionDraft(null);
    setEditingHighlight(hl);
    setEditAnchor({
      top: Math.max(80, rect.bottom + 8),
      left: rect.left + rect.width / 2,
    });
  };

  const visibleParagraphs =
    settings.layoutMode === 'paginated'
      ? pages[safePageIndex]?.paragraphs ?? []
      : chapter.paragraphs;

  const handleStartBookReading = useCallback(
    (
      scopeOverride?: TtsScope,
      startOverride?: { paragraphId?: string; startOffset?: number }
    ) => {
      const scope = scopeOverride ?? tts.settings.scope;
      const isPaginatedReflow =
        settings.layoutMode === 'paginated' && !(isPdfBook && pdfViewMode === 'original');
      const visibleIds = isPaginatedReflow ? visibleParagraphs.map((p) => p.id) : undefined;

      const { items } = buildBookTtsQueue(book, {
        startChapterIndex: chapterIndex,
        startParagraphId: startOverride?.paragraphId,
        startOffset: startOverride?.startOffset,
        scope,
        visibleParagraphIds: visibleIds,
      });

      if (items.length === 0) {
        tts.openWithError(
          isPdfBook
            ? '현재 페이지에 읽을 텍스트가 없습니다. 스캔 PDF라면 상단 OCR 도구로 텍스트를 먼저 인식해 주세요.'
            : '현재 위치에서 읽어줄 텍스트를 찾지 못했습니다.'
        );
        return;
      }

      tts.startQueue(items, 'book', 0);
    },
    [book, chapterIndex, isPdfBook, pdfViewMode, settings.layoutMode, tts, visibleParagraphs]
  );

  const handleSpeakSelection = useCallback(
    (text: string) => {
      const targetChapterIdx =
        selectionDraft?.pdfPageNumber && selectionDraft.pdfPageNumber >= 1
          ? Math.min(book.chapters.length - 1, selectionDraft.pdfPageNumber - 1)
          : chapterIndex;
      const targetChapter = book.chapters[targetChapterIdx] ?? chapter;

      const items = buildSelectionTtsQueue(text, {
        chapterIndex: targetChapterIdx,
        chapterId: targetChapter.id,
        chapterTitle: targetChapter.title,
        paragraphId: selectionDraft?.paragraphId ?? editingHighlight?.paragraphId ?? null,
        pdfPageNumber: selectionDraft?.pdfPageNumber ?? editingHighlight?.pdfPageNumber,
      });

      window.getSelection()?.removeAllRanges();
      setSelectionDraft(null);
      setEditingHighlight(null);
      setEditAnchor(null);

      if (items.length === 0) {
        tts.openWithError('선택한 영역에 읽을 텍스트가 없습니다.');
        return;
      }
      tts.startQueue(items, 'selection', 0);
    },
    [book.chapters, chapter, chapterIndex, editingHighlight, selectionDraft, tts]
  );

  const handleSpeakFromSelectionDraft = useCallback(() => {
    if (!selectionDraft) return;
    const { paragraphId, startOffset } = selectionDraft;
    window.getSelection()?.removeAllRanges();
    setSelectionDraft(null);
    handleStartBookReading(undefined, { paragraphId, startOffset });
  }, [handleStartBookReading, selectionDraft]);

  const handleHeaderTtsClick = useCallback(() => {
    setAppearanceOpen(false);
    setExportOpen(false);
    if (!tts.isOpen) {
      handleStartBookReading();
      return;
    }
    if (tts.status === 'playing' || tts.status === 'paused' || tts.status === 'loading') {
      tts.togglePlayPause();
      return;
    }
    handleStartBookReading();
  }, [handleStartBookReading, tts]);

  const handleRestartTtsWithScope = useCallback(
    (nextScope: TtsScope) => {
      tts.updateSettings({ scope: nextScope });
      const activeItem = tts.currentItem;
      const startChapter = activeItem ? activeItem.chapterIndex : chapterIndex;
      const startPara = activeItem?.paragraphId ?? undefined;
      const isPaginatedReflow =
        settings.layoutMode === 'paginated' && !(isPdfBook && pdfViewMode === 'original');
      const visibleIds = isPaginatedReflow ? visibleParagraphs.map((p) => p.id) : undefined;

      const { items } = buildBookTtsQueue(book, {
        startChapterIndex: startChapter,
        startParagraphId: startPara,
        scope: nextScope,
        visibleParagraphIds: visibleIds,
      });
      if (items.length > 0) {
        tts.startQueue(items, 'book', 0);
      }
    },
    [book, chapterIndex, isPdfBook, pdfViewMode, settings.layoutMode, tts, visibleParagraphs]
  );

  const themeClass = `reader-theme-${settings.theme}`;
  const fontClass = FONT_CLASS_MAP[settings.fontFamily];
  const widthClass = WIDTH_CLASS_MAP[settings.columnWidth];

  return (
    <div
      data-testid="reader-view"
      data-theme={settings.theme}
      data-layout-mode={settings.layoutMode}
      data-book-format={book.format}
      className={`${themeClass} flex h-screen flex-col overflow-hidden transition-colors duration-200`}
      style={{
        backgroundColor: 'var(--reader-bg)',
        color: 'var(--reader-ink)',
      }}
      onClick={() => {
        if (appearanceOpen) setAppearanceOpen(false);
      }}
    >
      {/* Minimalist Reader Top Bar */}
      <header
        className="z-30 flex h-14 shrink-0 items-center justify-between gap-4 border-b px-4 sm:px-6"
        style={{
          backgroundColor: 'var(--reader-surface)',
          borderColor: 'var(--reader-border)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => {
              tts.close();
              onBackToLibrary();
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium transition-opacity hover:opacity-75 whitespace-nowrap shrink-0"
            style={{ color: 'var(--reader-ink)' }}
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>서재로</span>
          </button>

          <span
            aria-hidden="true"
            className="hidden h-4 w-px sm:inline-block"
            style={{ backgroundColor: 'var(--reader-border)' }}
          />

          <div className="hidden min-w-0 items-center gap-2 sm:flex">
            <span className="truncate font-editorial-serif text-sm font-semibold">{book.title}</span>
            <span aria-hidden="true" style={{ color: 'var(--reader-ink-muted)' }}>
              ·
            </span>
            <span className="truncate text-xs" style={{ color: 'var(--reader-ink-muted)' }}>
              {chapter.title}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          {/* PDF Original vs Text Reflow Switcher (only shown for PDF books) */}
          {isPdfBook && (
            <div
              role="group"
              aria-label="PDF 보기 방식"
              className="mr-1 flex items-center rounded-lg border p-0.5 text-xs"
              style={{
                borderColor: 'var(--reader-border)',
                backgroundColor: 'var(--reader-bg)',
              }}
            >
              <button
                type="button"
                aria-pressed={pdfViewMode === 'original'}
                onClick={() => setPdfViewMode('original')}
                className="inline-flex h-7 items-center gap-1 rounded-md px-2 font-medium transition-colors whitespace-nowrap"
                style={{
                  backgroundColor:
                    pdfViewMode === 'original' ? 'var(--reader-surface-muted)' : 'transparent',
                  color:
                    pdfViewMode === 'original' ? 'var(--reader-ink)' : 'var(--reader-ink-muted)',
                }}
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                <span>원본 PDF</span>
              </button>
              <button
                type="button"
                aria-pressed={pdfViewMode === 'reflow'}
                onClick={() => setPdfViewMode('reflow')}
                className="inline-flex h-7 items-center rounded-md px-2 font-medium transition-colors whitespace-nowrap"
                style={{
                  backgroundColor:
                    pdfViewMode === 'reflow' ? 'var(--reader-surface-muted)' : 'transparent',
                  color:
                    pdfViewMode === 'reflow' ? 'var(--reader-ink)' : 'var(--reader-ink-muted)',
                }}
              >
                텍스트
              </button>
            </div>
          )}

          {isPdfBook && onUpdateBookContent && (
            <button
              type="button"
              data-testid="toggle-ocr-bar-btn"
              aria-expanded={ocrBarOpen}
              onClick={() => setOcrBarOpen((prev) => !prev)}
              aria-label="PDF 스캔본 문자 인식(OCR) 도구 열기"
              className="relative inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap"
              style={{
                backgroundColor: ocrBarOpen ? 'var(--reader-surface-muted)' : 'transparent',
                color: ocrBarOpen || ocrRunning ? 'var(--reader-accent)' : 'var(--reader-ink)',
              }}
            >
              {ocrRunning ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <ScanText className="h-4 w-4" aria-hidden="true" />
              )}
              <span className="hidden md:inline">OCR</span>
              {(scannedStatus?.hasEmptyPages || scannedStatus?.hasLowQualityPages) && !ocrRunning && (
                <span
                  aria-label="OCR 권장 페이지 감지됨"
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: 'var(--reader-accent)' }}
                />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setAppearanceOpen(false);
              setSearchOpen(false);
              setDrawerTab('toc');
              setDrawerOpen((prev) => !prev);
            }}
            aria-expanded={drawerOpen}
            aria-label={drawerOpen ? '목차 사이드바 접기' : '목차 사이드바 열기'}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap"
            style={{
              backgroundColor: drawerOpen ? 'var(--reader-surface-muted)' : 'transparent',
              color: drawerOpen ? 'var(--reader-accent)' : 'var(--reader-ink)',
            }}
          >
            <List className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">목차</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setAppearanceOpen(false);
              setDrawerOpen(false);
              setSearchOpen(true);
            }}
            aria-label="본문 검색 열기"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap"
            style={{
              color: activeSearchQuery ? 'var(--reader-accent)' : 'var(--reader-ink)',
            }}
          >
            <Search className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">검색</span>
          </button>

          <button
            type="button"
            onClick={() =>
              onToggleBookmark({
                bookId: book.id,
                chapterId: chapter.id,
                chapterIndex,
                chapterTitle: chapter.title,
                excerpt: chapter.paragraphs[0]?.text.slice(0, 90) ?? '',
              })
            }
            aria-pressed={isChapterBookmarked}
            aria-label={isChapterBookmarked ? '현재 장 북마크 해제' : '현재 장 북마크 추가'}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap"
            style={{
              color: isChapterBookmarked ? 'var(--reader-accent)' : 'var(--reader-ink)',
            }}
          >
            <BookmarkIcon
              className="h-4 w-4"
              fill={isChapterBookmarked ? 'currentColor' : 'none'}
              aria-hidden="true"
            />
            <span className="hidden sm:inline">북마크</span>
          </button>

          <button
            type="button"
            data-testid="toggle-notepad-btn"
            onClick={() => {
              setAppearanceOpen(false);
              setNotepadOpen((prev) => !prev);
            }}
            aria-expanded={notepadOpen}
            aria-label={notepadOpen ? '독서 메모장 닫기' : '독서 메모장 열기'}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap"
            style={{
              backgroundColor: notepadOpen ? 'var(--reader-surface-muted)' : 'transparent',
              color: notepadOpen || notes.length > 0 ? 'var(--reader-accent)' : 'var(--reader-ink)',
            }}
          >
            <NotebookPen className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">메모장</span>
            {notes.length > 0 && (
              <span className="font-mono-tabular text-[11px] opacity-80">{notes.length}</span>
            )}
          </button>

          <button
            type="button"
            data-testid="toggle-tts-btn"
            onClick={handleHeaderTtsClick}
            aria-pressed={tts.isOpen && (tts.status === 'playing' || tts.status === 'loading')}
            aria-label="현재 위치부터 책 읽어주기"
            title="현재 위치부터 읽어주기 (드래그 선택 읽기도 지원)"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap"
            style={{
              backgroundColor: tts.isOpen ? 'var(--reader-surface-muted)' : 'transparent',
              color:
                tts.isOpen && tts.status !== 'idle'
                  ? 'var(--reader-accent)'
                  : 'var(--reader-ink)',
            }}
          >
            <Volume2 className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">읽어주기</span>
          </button>

          <button
            type="button"
            data-testid="toggle-export-text-btn"
            onClick={() => {
              setAppearanceOpen(false);
              setSearchOpen(false);
              setExportOpen((prev) => !prev);
            }}
            aria-expanded={exportOpen}
            aria-label="책 텍스트 저장 메뉴 열기"
            title="현재 페이지 또는 전체 책 텍스트 저장"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap"
            style={{
              backgroundColor: exportOpen ? 'var(--reader-surface-muted)' : 'transparent',
              color: exportOpen ? 'var(--reader-accent)' : 'var(--reader-ink)',
            }}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span className="hidden lg:inline">텍스트 저장</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setDrawerOpen(false);
              setSearchOpen(false);
              setExportOpen(false);
              setAppearanceOpen((prev) => !prev);
            }}
            aria-expanded={appearanceOpen}
            aria-label="보기 및 글꼴 설정"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap"
            style={{
              borderColor: appearanceOpen ? 'var(--reader-accent)' : 'var(--reader-border)',
              backgroundColor: appearanceOpen ? 'var(--reader-surface-muted)' : 'transparent',
              color: 'var(--reader-ink)',
            }}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            <span>보기 설정</span>
          </button>
        </div>
      </header>

      {/* Collapsible PDF OCR Action Strip (auto-surfaces on scanned/image-only PDFs) */}
      {isPdfBook && ocrBarOpen && onUpdateBookContent && (
        <div
          data-testid="pdf-ocr-bar"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b px-4 py-2 text-xs sm:px-6"
          style={{
            backgroundColor: 'var(--reader-surface-muted)',
            borderColor: 'var(--reader-border)',
            color: 'var(--reader-ink)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex min-w-0 items-center gap-2">
            {ocrRunning ? (
              <Loader2
                className="h-3.5 w-3.5 shrink-0 animate-spin"
                style={{ color: 'var(--reader-accent)' }}
                aria-hidden="true"
              />
            ) : (
              <ScanText
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: 'var(--reader-accent)' }}
                aria-hidden="true"
              />
            )}

            {ocrRunning && ocrProgress ? (
              <div className="flex items-center gap-2.5 min-w-0">
                <span data-testid="ocr-progress-label" className="truncate font-medium">
                  {ocrProgress.stageLabel}
                </span>
                <span className="font-mono-tabular shrink-0" style={{ color: 'var(--reader-ink-muted)' }}>
                  ({ocrProgress.completedPages}/{ocrProgress.totalPages})
                </span>
              </div>
            ) : ocrFeedback ? (
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span
                  data-testid="ocr-feedback"
                  className={ocrFeedback.type === 'error' ? 'text-[#B83B4A] font-medium' : 'font-medium'}
                >
                  {ocrFeedback.text}
                </span>
                {ocrFeedback.type === 'success' && pdfViewMode === 'original' && (
                  <button
                    type="button"
                    onClick={() => setPdfViewMode('reflow')}
                    className="underline font-medium shrink-0"
                    style={{ color: 'var(--reader-accent)' }}
                  >
                    텍스트 보기로 확인
                  </button>
                )}
              </div>
            ) : (
              <span data-testid="ocr-status-summary" className="truncate">
                {ocrCompletedIndices.length > 0 && ocrRemainingIndices.length > 0 ? (
                  <>
                    <strong>
                      OCR 진행 {ocrCompletedIndices.length}/{book.chapters.length}p 완료
                    </strong>{' '}
                    · 남은 {ocrRemainingIndices.length}쪽을 ‘이어하기’로 계속 진행할 수 있습니다.
                  </>
                ) : ocrCompletedIndices.length > 0 &&
                  ocrCompletedIndices.length === book.chapters.length ? (
                  <>
                    <strong>전체 {book.chapters.length}p OCR 완료</strong> · 필요하면 현재 페이지 또는
                    ‘새로하기’로 다시 인식할 수 있습니다.
                  </>
                ) : scannedStatus?.hasEmptyPages ? (
                  <>
                    <strong>텍스트 없는 스캔 페이지 {scannedStatus.emptyPageIndices.length}쪽</strong> 감지됨 · OCR로 검색·텍스트 보기·목차 추출을 활성화할 수 있습니다.
                  </>
                ) : scannedStatus?.hasLowQualityPages ? (
                  <>
                    <strong>텍스트 깨짐·저품질 OCR {scannedStatus.lowQualityPageIndices.length}쪽</strong> 감지됨 · 고화질 재인식(OCR)으로 본문과 목차를 개선할 수 있습니다.
                  </>
                ) : (
                  '스캔 이미지나 텍스트가 깨진 페이지를 브라우저 내 OCR로 다시 인식할 수 있습니다.'
                )}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {ocrRunning ? (
              <button
                type="button"
                data-testid="ocr-cancel-btn"
                onClick={handleCancelPdfOcr}
                className="inline-flex h-7 items-center gap-1 rounded-md border px-2.5 font-medium text-[#B83B4A] whitespace-nowrap"
                style={{
                  borderColor: 'var(--reader-border)',
                  backgroundColor: 'var(--reader-surface)',
                }}
              >
                중단
              </button>
            ) : (
              <>
                <div
                  role="group"
                  aria-label="OCR 엔진 선택"
                  className="flex items-center rounded-md border p-0.5 text-[11px]"
                  style={{
                    borderColor: 'var(--reader-border)',
                    backgroundColor: 'var(--reader-bg)',
                  }}
                >
                  <button
                    type="button"
                    data-testid="ocr-engine-gemini"
                    aria-pressed={ocrEngine === 'gemini'}
                    disabled={!ocrServerStatus.geminiAvailable}
                    title={
                      ocrServerStatus.geminiAvailable
                        ? 'Gemini API로 한글·영문 기술서와 목차를 고정밀 인식합니다'
                        : '.env 파일에 GEMINI_API_KEY를 설정하면 선택할 수 있습니다'
                    }
                    onClick={() => handleSelectOcrEngine('gemini')}
                    className="rounded px-2 py-0.5 font-medium transition-colors whitespace-nowrap disabled:opacity-40"
                    style={{
                      backgroundColor:
                        ocrEngine === 'gemini' ? 'var(--reader-surface-muted)' : 'transparent',
                      color:
                        ocrEngine === 'gemini' ? 'var(--reader-accent)' : 'var(--reader-ink-muted)',
                    }}
                  >
                    Gemini API
                  </button>
                  <button
                    type="button"
                    data-testid="ocr-engine-antigravity"
                    aria-pressed={ocrEngine === 'antigravity'}
                    disabled={!ocrServerStatus.antigravityAvailable}
                    title={
                      ocrServerStatus.antigravityAvailable
                        ? '내 PC의 Antigravity CLI(agy)로 별도 API 키 없이 본문과 목차를 인식합니다'
                        : 'PC에 Antigravity CLI(agy)가 설치되어 있거나 .env의 ANTIGRAVITY_CLI_PATH를 설정하면 선택할 수 있습니다'
                    }
                    onClick={() => handleSelectOcrEngine('antigravity')}
                    className="rounded px-2 py-0.5 font-medium transition-colors whitespace-nowrap disabled:opacity-40"
                    style={{
                      backgroundColor:
                        ocrEngine === 'antigravity' ? 'var(--reader-surface-muted)' : 'transparent',
                      color:
                        ocrEngine === 'antigravity'
                          ? 'var(--reader-accent)'
                          : 'var(--reader-ink-muted)',
                    }}
                  >
                    Antigravity CLI
                  </button>
                  <button
                    type="button"
                    data-testid="ocr-engine-local"
                    aria-pressed={ocrEngine === 'local'}
                    title="인터넷이나 외부 도구 없이 브라우저 내장 Tesseract로 인식합니다"
                    onClick={() => handleSelectOcrEngine('local')}
                    className="rounded px-2 py-0.5 font-medium transition-colors whitespace-nowrap"
                    style={{
                      backgroundColor:
                        ocrEngine === 'local' ? 'var(--reader-surface-muted)' : 'transparent',
                      color:
                        ocrEngine === 'local' ? 'var(--reader-ink)' : 'var(--reader-ink-muted)',
                    }}
                  >
                    로컬
                  </button>
                </div>

                <select
                  data-testid="ocr-lang-select"
                  value={ocrLanguage}
                  onChange={(e) => setOcrLanguage(e.target.value as OcrLanguage)}
                  aria-label="OCR 인식 언어"
                  className="h-7 rounded-md border px-2 text-xs focus:outline-none"
                  style={{
                    borderColor: 'var(--reader-border)',
                    backgroundColor: 'var(--reader-surface)',
                    color: 'var(--reader-ink)',
                  }}
                >
                  <option value="kor+eng">한국어 + 영어</option>
                  <option value="kor">한국어</option>
                  <option value="eng">영어</option>
                </select>

                {(ocrEngine === 'gemini' || ocrEngine === 'antigravity') && onUpdateBookToc && (
                  <button
                    type="button"
                    data-testid="ocr-ai-toc-btn"
                    disabled={!pdfBuffer}
                    title={`선택한 ${ocrEngine === 'antigravity' ? 'Antigravity CLI' : 'Gemini API'}로 현재 목차 페이지(연속 최대 4쪽)에서 PART·CHAPTER 계층 목차를 추출합니다`}
                    onClick={() => void handleExtractTocWithGemini()}
                    className="inline-flex h-7 items-center gap-1 rounded-md border px-2.5 font-medium transition-opacity disabled:opacity-40 whitespace-nowrap"
                    style={{
                      borderColor: 'var(--reader-accent)',
                      backgroundColor: 'var(--reader-surface)',
                      color: 'var(--reader-accent)',
                    }}
                  >
                    목차 AI 추출
                  </button>
                )}

                <button
                  type="button"
                  data-testid="ocr-current-page-btn"
                  disabled={!pdfBuffer}
                  onClick={() => void handleRunPdfOcr([chapterIndex], { mode: 'single' })}
                  className="inline-flex h-7 items-center gap-1 rounded-md border px-2.5 font-medium transition-opacity disabled:opacity-40 whitespace-nowrap"
                  style={{
                    borderColor: 'var(--reader-border)',
                    backgroundColor: 'var(--reader-surface)',
                    color: 'var(--reader-ink)',
                  }}
                >
                  현재 페이지 ({chapterIndex + 1}p)
                </button>

                {ocrCompletedIndices.length > 0 && ocrRemainingIndices.length > 0 ? (
                  <>
                    <button
                      type="button"
                      data-testid="ocr-resume-btn"
                      disabled={!pdfBuffer}
                      title={`${ocrRemainingIndices[0] + 1}페이지부터 아직 완료되지 않은 ${ocrRemainingIndices.length}쪽만 이어서 OCR합니다`}
                      onClick={() => {
                        const targets = buildBatchOcrTargetPages({
                          totalPages: book.chapters.length,
                          currentPageIndex: chapterIndex,
                          engine: ocrEngine,
                          scope: 'resume',
                          completedPageIndices: ocrCompletedIndices,
                        });
                        void handleRunPdfOcr(targets, { mode: 'resume' });
                      }}
                      className="inline-flex h-7 items-center gap-1 rounded-md px-2.5 font-medium transition-opacity disabled:opacity-40 whitespace-nowrap"
                      style={{
                        backgroundColor:
                          settings.theme === 'dark' ? '#2B6B52' : 'var(--reader-accent)',
                        color: '#FFFFFF',
                      }}
                    >
                      이어하기 ({ocrRemainingIndices.length}p)
                    </button>
                    <button
                      type="button"
                      data-testid="ocr-restart-btn"
                      disabled={!pdfBuffer}
                      title="기존 OCR 진행 기록을 초기화하고 1페이지부터 전체를 처음부터 다시 OCR합니다"
                      onClick={() => {
                        const targets = buildBatchOcrTargetPages({
                          totalPages: book.chapters.length,
                          currentPageIndex: chapterIndex,
                          engine: ocrEngine,
                          scope: 'all',
                        });
                        void handleRunPdfOcr(targets, { mode: 'restart' });
                      }}
                      className="inline-flex h-7 items-center gap-1 rounded-md border px-2.5 font-medium transition-opacity disabled:opacity-40 whitespace-nowrap"
                      style={{
                        borderColor: 'var(--reader-border)',
                        backgroundColor: 'var(--reader-surface)',
                        color: 'var(--reader-ink)',
                      }}
                    >
                      새로하기 ({book.chapters.length}p)
                    </button>
                  </>
                ) : ocrCompletedIndices.length > 0 &&
                  ocrCompletedIndices.length === book.chapters.length ? (
                  <button
                    type="button"
                    data-testid="ocr-restart-btn"
                    disabled={!pdfBuffer}
                    title="기존 OCR 진행 기록을 초기화하고 1페이지부터 전체를 처음부터 다시 OCR합니다"
                    onClick={() => {
                      const targets = buildBatchOcrTargetPages({
                        totalPages: book.chapters.length,
                        currentPageIndex: chapterIndex,
                        engine: ocrEngine,
                        scope: 'all',
                      });
                      void handleRunPdfOcr(targets, { mode: 'restart' });
                    }}
                    className="inline-flex h-7 items-center gap-1 rounded-md px-2.5 font-medium transition-opacity disabled:opacity-40 whitespace-nowrap"
                    style={{
                      backgroundColor:
                        settings.theme === 'dark' ? '#2B6B52' : 'var(--reader-accent)',
                      color: '#FFFFFF',
                    }}
                  >
                    새로하기 ({book.chapters.length}p)
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid="ocr-batch-btn"
                    disabled={!pdfBuffer}
                    title="책의 1페이지부터 마지막 페이지까지 전체를 순차 OCR하며, 완료된 페이지는 즉시 저장되고 언제든 중단 후 이어하기할 수 있습니다"
                    onClick={() => {
                      const targets = buildBatchOcrTargetPages({
                        totalPages: book.chapters.length,
                        currentPageIndex: chapterIndex,
                        engine: ocrEngine,
                        scope: 'all',
                      });
                      void handleRunPdfOcr(targets, { mode: 'all' });
                    }}
                    className="inline-flex h-7 items-center gap-1 rounded-md px-2.5 font-medium transition-opacity disabled:opacity-40 whitespace-nowrap"
                    style={{
                      backgroundColor:
                        settings.theme === 'dark' ? '#2B6B52' : 'var(--reader-accent)',
                      color: '#FFFFFF',
                    }}
                  >
                    {ocrEngine === 'gemini'
                      ? `전체 페이지 AI OCR (${book.chapters.length}p)`
                      : ocrEngine === 'antigravity'
                        ? `전체 페이지 CLI OCR (${book.chapters.length}p)`
                        : `전체 페이지 OCR (${book.chapters.length}p)`}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setOcrBarOpen(false)}
                  aria-label="OCR 안내 바 닫기"
                  className="ml-0.5 flex h-7 w-7 items-center justify-center rounded-md hover:opacity-75"
                  style={{ color: 'var(--reader-ink-muted)' }}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Active Search Match Navigation Strip */}
      {activeSearchQuery && (
        <div
          data-testid="active-search-bar"
          className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2 text-xs sm:px-6"
          style={{
            backgroundColor: 'var(--reader-surface-muted)',
            borderColor: 'var(--reader-border)',
            color: 'var(--reader-ink)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex min-w-0 items-center gap-2">
            <Search className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--reader-accent)' }} aria-hidden="true" />
            <button
              type="button"
              onClick={() => {
                setSearchQuery(activeSearchQuery);
                setSearchOpen(true);
              }}
              title="검색 목록 다시 열기"
              className="truncate font-medium hover:underline"
            >
              “{activeSearchQuery}”
            </button>
            <span className="font-mono-tabular shrink-0" style={{ color: 'var(--reader-ink-muted)' }}>
              {activeSearchResults.length > 0
                ? `${Math.max(0, activeMatchIndex) + 1} / ${activeSearchResults.length}`
                : '결과 없음'}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={activeSearchResults.length <= 1}
              onClick={() => stepActiveSearchMatch(-1)}
              aria-label="이전 검색 결과"
              className="inline-flex h-7 items-center gap-1 rounded-md border px-2 font-medium disabled:opacity-40 whitespace-nowrap"
              style={{
                borderColor: 'var(--reader-border)',
                backgroundColor: 'var(--reader-surface)',
              }}
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>이전</span>
            </button>
            <button
              type="button"
              disabled={activeSearchResults.length <= 1}
              onClick={() => stepActiveSearchMatch(1)}
              aria-label="다음 검색 결과"
              className="inline-flex h-7 items-center gap-1 rounded-md border px-2 font-medium disabled:opacity-40 whitespace-nowrap"
              style={{
                borderColor: 'var(--reader-border)',
                backgroundColor: 'var(--reader-surface)',
              }}
            >
              <span>다음</span>
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveSearchQuery('');
                setActiveMatchIndex(-1);
              }}
              aria-label="검색 강조 닫기"
              className="ml-1 flex h-7 w-7 items-center justify-center rounded-md hover:opacity-75"
              style={{ color: 'var(--reader-ink-muted)' }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Body Area: Docked TOC Sidebar (desktop) + Main Reading Canvas */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <ReaderDrawer
          open={drawerOpen}
          activeTab={drawerTab}
          onTabChange={setDrawerTab}
          onClose={() => setDrawerOpen(false)}
          book={book}
          currentChapterIndex={chapterIndex}
          bookmarks={bookBookmarks}
          highlights={bookHighlights}
          onSelectChapter={(idx, pId) => goToChapter(idx, pId)}
          onDeleteBookmark={onDeleteBookmark}
          onEditHighlight={(hl) => {
            setEditingHighlight(hl);
            setEditAnchor({ top: 140, left: 420 });
          }}
          onDeleteHighlight={onDeleteHighlight}
          onUpdateBookToc={onUpdateBookToc}
        />

        <main
          ref={scrollContainerRef}
          onScroll={handleScroll}
          onMouseUp={handleCanvasMouseUp}
          className={`relative flex-1 overflow-y-auto ${
            isPdfBook && pdfViewMode === 'original'
              ? 'px-3 py-4 sm:px-6 sm:py-6'
              : 'px-5 py-8 sm:px-10 sm:py-12'
          }`}
        >
        {isPdfBook && pdfViewMode === 'original' ? (
          <div className="mx-auto w-full">
            <PdfPageCanvas
              pdfBuffer={pdfBuffer}
              pageNumber={chapterIndex + 1}
              totalPages={book.chapters.length}
              layoutMode={settings.layoutMode}
              theme={settings.theme}
              annotations={currentPdfPageAnnotations}
              allAnnotations={bookHighlights}
              chapterIds={chapterIds}
              searchQuery={effectiveHighlightQuery}
              caseSensitiveSearch={searchCaseSensitive}
              activePageMatchOrdinal={activePdfPageMatchOrdinal}
              scrollContainerRef={scrollContainerRef}
              pageJumpSignal={pdfJumpSignal}
              onPageChange={(nextPageNum) => {
                const nextIdx = Math.max(0, Math.min(book.chapters.length - 1, nextPageNum - 1));
                setChapterIndex((prev) => (prev === nextIdx ? prev : nextIdx));
              }}
              onPrevPage={handlePrevPage}
              onNextPage={handleNextPage}
              onSelectPdfText={({ selectedText, rects, pdfPageNumber, anchorTop, anchorLeft }) => {
                const targetChapter = book.chapters[pdfPageNumber - 1] ?? chapter;
                setEditingHighlight(null);
                setEditAnchor(null);
                setSelectionDraft({
                  paragraphId:
                    targetChapter.paragraphs[0]?.id ?? `pdf-page-${pdfPageNumber}`,
                  startOffset: 0,
                  endOffset: selectedText.length,
                  selectedText,
                  anchorTop,
                  anchorLeft,
                  openNoteImmediately: false,
                  pdfPageNumber,
                  pdfRects: rects,
                });
              }}
              onClickAnnotation={(hl, anchor) => {
                setSelectionDraft(null);
                setEditingHighlight(hl);
                setEditAnchor(anchor);
              }}
            />

            {settings.layoutMode === 'paginated' && (
              <nav
                aria-label="PDF 페이지 이동"
                className="mx-auto mt-10 flex max-w-2xl items-center justify-between gap-4 border-t pt-6 text-sm"
                style={{ borderColor: 'var(--reader-border)' }}
              >
                <button
                  type="button"
                  onClick={handlePrevPage}
                  disabled={chapterIndex === 0}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border px-4 text-xs font-medium transition-opacity disabled:opacity-35 whitespace-nowrap"
                  style={{
                    borderColor: 'var(--reader-border)',
                    backgroundColor: 'var(--reader-surface)',
                    color: 'var(--reader-ink)',
                  }}
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  이전 페이지
                </button>

                <span
                  data-testid="page-indicator"
                  className="font-mono-tabular text-xs"
                  style={{ color: 'var(--reader-ink-muted)' }}
                >
                  {chapterIndex + 1} / {book.chapters.length} 페이지
                </span>

                <button
                  type="button"
                  onClick={handleNextPage}
                  disabled={chapterIndex === book.chapters.length - 1}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border px-4 text-xs font-medium transition-opacity disabled:opacity-35 whitespace-nowrap"
                  style={{
                    borderColor: 'var(--reader-border)',
                    backgroundColor: 'var(--reader-surface)',
                    color: 'var(--reader-ink)',
                  }}
                >
                  다음 페이지
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </nav>
            )}
          </div>
        ) : (
          <article
            data-testid="reader-article"
            className={`mx-auto w-full ${widthClass} ${fontClass} ${
              settings.theme === 'dark' ? 'tracking-[0.01em]' : ''
            }`}
            style={{
              fontSize: `${settings.fontSize}px`,
              lineHeight: settings.lineHeight,
              textAlign: settings.textAlign,
            }}
          >
            {(settings.layoutMode === 'scroll' || safePageIndex === 0) && (
              <header
                className="mb-10 border-b pb-7 text-left"
                style={{ borderColor: 'var(--reader-border)' }}
              >
                <div
                  className="font-mono-tabular text-xs tracking-wider"
                  style={{ color: 'var(--reader-ink-muted)' }}
                >
                  {String(chapterIndex + 1).padStart(2, '0')} /{' '}
                  {String(book.chapters.length).padStart(2, '0')}
                </div>
                <h1
                  className="mt-2.5 font-editorial-serif font-semibold leading-snug [text-wrap:balance]"
                  style={{ fontSize: `${Math.round(settings.fontSize * 1.55)}px` }}
                >
                  {chapter.title}
                </h1>
                {chapter.subtitle && (
                  <p
                    className="mt-2.5 text-sm leading-relaxed"
                    style={{ color: 'var(--reader-ink-muted)' }}
                  >
                    {chapter.subtitle}
                  </p>
                )}
              </header>
            )}

            <div className="space-y-6">
              {visibleParagraphs.map((paragraph, pIdx) => {
                const pHighlights = chapterHighlights.filter((h) => h.paragraphId === paragraph.id);
                const segments = segmentParagraphWithHighlights(paragraph.text, pHighlights);
                const isFocused = focusedParagraphId === paragraph.id;
                const isTtsSpeaking =
                  tts.isOpen &&
                  (tts.status === 'playing' ||
                    tts.status === 'loading' ||
                    tts.status === 'paused') &&
                  tts.currentItem?.chapterIndex === chapterIndex &&
                  (tts.currentItem.paragraphIds
                    ? tts.currentItem.paragraphIds.includes(paragraph.id)
                    : tts.currentItem.paragraphId === paragraph.id);

                const blockTypeClass =
                  paragraph.type === 'quote'
                    ? 'my-8 border-y py-5 italic text-center'
                    : paragraph.type === 'poem'
                      ? 'my-6 whitespace-pre-line'
                      : paragraph.type === 'subheading'
                        ? 'mt-8 font-semibold'
                        : '';

                return (
                  <div
                    key={paragraph.id}
                    data-paragraph-id={paragraph.id}
                    data-tts-speaking={isTtsSpeaking ? 'true' : undefined}
                    className={`group relative rounded-lg transition-colors duration-300 ${
                      isFocused ? 'ring-2 ring-offset-4' : ''
                    } ${isTtsSpeaking ? 'border-l-2 px-3 py-1.5 -mx-3' : ''}`}
                    style={
                      isFocused || isTtsSpeaking
                        ? {
                            backgroundColor: 'var(--reader-surface-muted)',
                            borderColor: isTtsSpeaking ? 'var(--reader-accent)' : undefined,
                          }
                        : undefined
                    }
                  >
                    <p
                      data-paragraph-content={paragraph.id}
                      className={`${blockTypeClass} pr-8 selection:bg-[#1E4D3B]/20`}
                      style={
                        paragraph.type === 'quote'
                          ? { borderColor: 'var(--reader-border)' }
                          : undefined
                      }
                    >
                      {segments.map((seg, sIdx) => {
                        const activeMatchOffset =
                          currentActiveMatch &&
                          currentActiveMatch.chapterIndex === chapterIndex &&
                          currentActiveMatch.paragraphId === paragraph.id
                            ? currentActiveMatch.matchIndex
                            : null;

                        if (!seg.highlight) {
                          return (
                            <span key={sIdx}>
                              {renderTextWithSearchHighlight(
                                seg.text,
                                effectiveHighlightQuery,
                                seg.start,
                                activeMatchOffset,
                                searchCaseSensitive
                              )}
                            </span>
                          );
                        }
                        const hl = seg.highlight;
                        const hasNote = Boolean(hl.note.trim());
                        const hlStyle = resolveAnnotationStyle(hl);
                        return (
                          <mark
                            key={`${hl.id}-${sIdx}`}
                            data-highlight-id={hl.id}
                            role="button"
                            tabIndex={0}
                            title={hasNote ? `설명: ${hl.note}` : '클릭하여 표시 편집'}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleHighlightClick(hl, e.currentTarget);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleHighlightClick(hl, e.currentTarget);
                              }
                            }}
                            className={`highlight-mark highlight-${hl.color} ${
                              hlStyle === 'underline'
                                ? 'highlight-style-underline'
                                : hlStyle === 'important'
                                  ? 'highlight-style-important'
                                  : ''
                            } ${hasNote && hlStyle === 'highlight' ? 'highlight-has-note' : ''}`}
                            style={{ color: 'inherit' }}
                          >
                            {hlStyle === 'important' && (
                              <Star
                                className="mr-0.5 inline-block h-3 w-3 align-text-top text-[#C44662]"
                                fill="currentColor"
                                aria-label="중요 표시"
                              />
                            )}
                            {renderTextWithSearchHighlight(
                              seg.text,
                              effectiveHighlightQuery,
                              seg.start,
                              activeMatchOffset,
                              searchCaseSensitive
                            )}
                            {hasNote && (
                              <MessageSquareText
                                className="ml-1 inline-block h-3.5 w-3.5 align-text-top opacity-75"
                                aria-label="설명 있음"
                              />
                            )}
                          </mark>
                        );
                      })}
                    </p>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleQuickHighlightParagraph(paragraph, e.currentTarget);
                      }}
                      aria-label={`${pIdx + 1}번째 문단 하이라이트 및 메모 추가`}
                      title="이 문단에 하이라이트 및 메모 남기기"
                      className="absolute right-0 top-1 flex h-7 w-7 items-center justify-center rounded-md opacity-20 transition-opacity hover:opacity-100 focus-visible:opacity-100 group-hover:opacity-75"
                      style={{
                        color: 'var(--reader-ink-muted)',
                      }}
                    >
                      <Highlighter className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>

                    {pHighlights.some((h) => h.note.trim()) && (
                      <div className="mt-2.5 space-y-1.5">
                        {pHighlights
                          .filter((h) => h.note.trim())
                          .map((hl) => (
                            <button
                              key={`note-${hl.id}`}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleHighlightClick(hl, e.currentTarget);
                              }}
                              className="flex w-full items-start gap-2 rounded-lg border px-3 py-2 text-left text-xs leading-relaxed transition-opacity hover:opacity-85"
                              style={{
                                backgroundColor: 'var(--reader-surface)',
                                borderColor: 'var(--reader-border)',
                                color: 'var(--reader-ink-muted)',
                              }}
                            >
                              <MessageSquareText
                                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                                style={{ color: 'var(--reader-accent)' }}
                                aria-hidden="true"
                              />
                              <span className="min-w-0 flex-1" style={{ color: 'var(--reader-ink)' }}>
                                {hl.note}
                              </span>
                            </button>
                          ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <nav
              aria-label="페이지 및 장 이동"
              className="mt-14 flex items-center justify-between gap-4 border-t pt-6 text-sm"
              style={{ borderColor: 'var(--reader-border)' }}
            >
              <button
                type="button"
                onClick={handlePrevPage}
                disabled={
                  settings.layoutMode === 'paginated'
                    ? chapterIndex === 0 && safePageIndex === 0
                    : chapterIndex === 0
                }
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border px-4 text-xs font-medium transition-opacity disabled:opacity-35 whitespace-nowrap"
                style={{
                  borderColor: 'var(--reader-border)',
                  backgroundColor: 'var(--reader-surface)',
                  color: 'var(--reader-ink)',
                }}
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                {settings.layoutMode === 'paginated' || isPdfBook ? '이전 페이지' : '이전 장'}
              </button>

              {settings.layoutMode === 'paginated' ? (
                <span
                  data-testid="page-indicator"
                  className="font-mono-tabular text-xs"
                  style={{ color: 'var(--reader-ink-muted)' }}
                >
                  {safePageIndex + 1} / {pages.length} 페이지
                </span>
              ) : (
                <span
                  data-testid="page-indicator"
                  className="font-mono-tabular text-xs"
                  style={{ color: 'var(--reader-ink-muted)' }}
                >
                  {chapterIndex + 1} / {book.chapters.length} {isPdfBook ? '페이지' : '장'}
                </span>
              )}

              <button
                type="button"
                onClick={handleNextPage}
                disabled={
                  settings.layoutMode === 'paginated'
                    ? chapterIndex === book.chapters.length - 1 && safePageIndex === pages.length - 1
                    : chapterIndex === book.chapters.length - 1
                }
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border px-4 text-xs font-medium transition-opacity disabled:opacity-35 whitespace-nowrap"
                style={{
                  borderColor: 'var(--reader-border)',
                  backgroundColor: 'var(--reader-surface)',
                  color: 'var(--reader-ink)',
                }}
              >
                {settings.layoutMode === 'paginated' || isPdfBook ? '다음 페이지' : '다음 장'}
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </nav>
          </article>
        )}
        </main>
      </div>

      {/* Subtle Reading Progress Footer */}
      <footer
        className="shrink-0 border-t px-4 py-2.5 sm:px-6"
        style={{
          backgroundColor: 'var(--reader-surface)',
          borderColor: 'var(--reader-border)',
        }}
      >
        <div className="mx-auto flex max-w-4xl items-center gap-4">
          <div className="flex-1">
            <input
              type="range"
              aria-label={isPdfBook ? 'PDF 페이지 이동 슬라이더' : '장 이동 슬라이더'}
              min={0}
              max={Math.max(0, book.chapters.length - 1)}
              step={1}
              value={chapterIndex}
              onChange={(e) => goToChapter(Number(e.target.value))}
              className="reader-slider w-full"
            />
          </div>
          <div
            className="font-mono-tabular flex items-center gap-2.5 text-xs shrink-0 whitespace-nowrap"
            style={{ color: 'var(--reader-ink-muted)' }}
          >
            <span data-testid="reader-progress-percent">{percent}%</span>
            <span aria-hidden="true">·</span>
            <span>{remainingMinutes === 0 ? '완독' : `약 ${remainingMinutes}분 남음`}</span>
          </div>
        </div>
      </footer>

      <AppearancePopover
        open={appearanceOpen}
        settings={settings}
        onChange={onSettingsChange}
        onClose={() => setAppearanceOpen(false)}
      />

      <TextExportPopover
        open={exportOpen}
        book={book}
        chapter={chapter}
        currentPageParagraphs={isPdfBook ? chapter.paragraphs : visibleParagraphs}
        currentPageLabel={
          isPdfBook
            ? `${chapterIndex + 1}페이지`
            : settings.layoutMode === 'paginated'
              ? `${chapter.title} (${safePageIndex + 1}/${pages.length}쪽)`
              : chapter.title
        }
        currentPageSuffix={
          isPdfBook
            ? `${chapterIndex + 1}p`
            : settings.layoutMode === 'paginated'
              ? `${chapterIndex + 1}장_${safePageIndex + 1}쪽`
              : `${chapterIndex + 1}장`
        }
        isCurrentScopeChapter={!isPdfBook && settings.layoutMode === 'scroll'}
        onClose={() => setExportOpen(false)}
      />

      <HighlightPopover
        draft={selectionDraft}
        editingHighlight={editingHighlight}
        anchorPosition={editAnchor}
        onCreateHighlight={(color, note, style) => {
          if (!selectionDraft) return;
          const targetChapter =
            selectionDraft.pdfPageNumber && book.chapters[selectionDraft.pdfPageNumber - 1]
              ? book.chapters[selectionDraft.pdfPageNumber - 1]
              : chapter;
          onCreateHighlight({
            bookId: book.id,
            chapterId: targetChapter.id,
            paragraphId: selectionDraft.paragraphId,
            startOffset: selectionDraft.startOffset,
            endOffset: selectionDraft.endOffset,
            selectedText: selectionDraft.selectedText,
            color,
            style,
            important: style === 'important',
            note,
            pdfPageNumber: selectionDraft.pdfPageNumber,
            pdfRects: selectionDraft.pdfRects,
          });
          window.getSelection()?.removeAllRanges();
          setSelectionDraft(null);
        }}
        onUpdateHighlight={(id, color, note, style, closeAfter = true) => {
          onUpdateHighlight(id, color, note, style);
          if (closeAfter) {
            setEditingHighlight(null);
            setEditAnchor(null);
          } else {
            setEditingHighlight((prev) =>
              prev && prev.id === id
                ? { ...prev, color, note, style, important: style === 'important' }
                : prev
            );
          }
        }}
        onDeleteHighlight={(id) => {
          onDeleteHighlight(id);
          setEditingHighlight(null);
          setEditAnchor(null);
        }}
        onSpeakSelection={handleSpeakSelection}
        onSpeakFromHere={
          selectionDraft && !selectionDraft.pdfPageNumber ? handleSpeakFromSelectionDraft : undefined
        }
        onClose={() => {
          setSelectionDraft(null);
          setEditingHighlight(null);
          setEditAnchor(null);
        }}
      />

      <ReaderTtsBar
        open={tts.isOpen}
        status={tts.status}
        playMode={tts.playMode}
        currentItem={tts.currentItem}
        currentIndex={tts.currentIndex}
        totalItems={tts.queue.length}
        settings={tts.settings}
        browserVoices={tts.browserVoices}
        activeBrowserVoiceName={tts.activeBrowserVoiceName}
        browserTtsSupported={tts.browserTtsSupported}
        geminiAvailable={tts.geminiAvailable}
        geminiVoices={tts.geminiVoices}
        errorMessage={tts.errorMessage}
        onTogglePlayPause={tts.togglePlayPause}
        onPrev={tts.prev}
        onNext={tts.next}
        onStop={tts.stop}
        onClose={tts.close}
        onUpdateSettings={tts.updateSettings}
        onSwitchToBrowserAndResume={tts.switchToBrowserAndResume}
        onRestartWithScope={handleRestartTtsWithScope}
      />

      <SearchDrawer
        open={searchOpen}
        book={book}
        query={searchQuery}
        caseSensitive={searchCaseSensitive}
        results={drawerSearchResults}
        activeMatchIndex={activeSearchQuery === searchQuery.trim() ? activeMatchIndex : -1}
        onQueryChange={setSearchQuery}
        onCaseSensitiveChange={setSearchCaseSensitive}
        onClose={() => setSearchOpen(false)}
        onSelectMatch={(match, idx) => jumpToSearchMatch(match, idx, searchQuery.trim())}
      />

      <ReaderNotepadPopup
        open={notepadOpen}
        bookId={book.id}
        bookTitle={book.title}
        currentChapterTitle={chapter.title}
        currentPercent={percent}
        notes={notes}
        initialSelectedNoteId={initialNotepadNoteId}
        localFolderMode={localFolderMode}
        onSaveNote={onSaveNote}
        onDeleteNote={onDeleteNote}
        onClose={() => setNotepadOpen(false)}
      />
    </div>
  );
}
