import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Eraser,
  GripHorizontal,
  Heading2,
  Heading3,
  Highlighter,
  Italic,
  List,
  ListOrdered,
  MapPin,
  Maximize2,
  Minimize2,
  Minus,
  Palette,
  Plus,
  Quote,
  Redo2,
  Strikethrough,
  Trash2,
  Type,
  Underline,
  Undo2,
  X,
} from 'lucide-react';
import type { BookNote } from '../types/ebook';
import {
  clampPopupRect,
  computeDraggedRect,
  computeNoteStats,
  computeResizedRect,
  createBookNote,
  formatNoteTimestamp,
  getDefaultNotepadRect,
  htmlToMarkdown,
  htmlToPlainText,
  sanitizeNoteHtml,
  type PopupRect,
  type ResizeHandle,
} from '../utils/bookNotepad';
import { loadNotepadLayout, saveNotepadLayout } from '../utils/storage';
import type { LocalStorageMode } from '../utils/localFolderSync';

interface ReaderNotepadPopupProps {
  open: boolean;
  bookId: string;
  bookTitle: string;
  currentChapterTitle: string;
  currentPercent: number;
  notes: BookNote[];
  initialSelectedNoteId?: string | null;
  localFolderMode?: LocalStorageMode;
  onSaveNote: (note: BookNote) => void;
  onDeleteNote: (noteId: string) => void;
  onClose: () => void;
}

const TEXT_COLOR_SWATCHES = [
  { label: '기본 글자색', value: 'default', swatch: '#22201E' },
  { label: '숲 초록', value: '#1E4D3B', swatch: '#1E4D3B' },
  { label: '코발트 블루', value: '#1D5B94', swatch: '#1D5B94' },
  { label: '버건디', value: '#9E2F42', swatch: '#9E2F42' },
  { label: '호박 갈색', value: '#94570A', swatch: '#94570A' },
  { label: '회색', value: '#6E6A65', swatch: '#6E6A65' },
] as const;

const HIGHLIGHT_SWATCHES = [
  { label: '배경 없음', value: 'transparent', swatch: 'transparent' },
  { label: '노랑 형광펜', value: 'rgba(245, 194, 66, 0.42)', swatch: '#F5C242' },
  { label: '연두 형광펜', value: 'rgba(114, 184, 137, 0.38)', swatch: '#72B889' },
  { label: '하늘 형광펜', value: 'rgba(110, 174, 232, 0.36)', swatch: '#6EAEE8' },
  { label: '분홍 형광펜', value: 'rgba(235, 146, 162, 0.4)', swatch: '#EB92A2' },
] as const;

interface ActiveFormatState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikeThrough: boolean;
  unorderedList: boolean;
  orderedList: boolean;
  alignLeft: boolean;
  alignCenter: boolean;
  alignRight: boolean;
  blockTag: string;
}

const INITIAL_FORMAT_STATE: ActiveFormatState = {
  bold: false,
  italic: false,
  underline: false,
  strikeThrough: false,
  unorderedList: false,
  orderedList: false,
  alignLeft: false,
  alignCenter: false,
  alignRight: false,
  blockTag: 'p',
};

function getViewportSize() {
  if (typeof window === 'undefined') {
    return { width: 1440, height: 900 };
  }
  return { width: window.innerWidth, height: window.innerHeight };
}

export function ReaderNotepadPopup({
  open,
  bookId,
  bookTitle,
  currentChapterTitle,
  currentPercent,
  notes,
  initialSelectedNoteId = null,
  localFolderMode = 'browser-only',
  onSaveNote,
  onDeleteNote,
  onClose,
}: ReaderNotepadPopupProps) {
  const [rect, setRect] = useState<PopupRect>(() => {
    const vp = getViewportSize();
    const saved = loadNotepadLayout();
    if (saved?.rect) {
      return clampPopupRect(saved.rect, vp);
    }
    return getDefaultNotepadRect(vp);
  });
  const [editorFontSize, setEditorFontSize] = useState<number>(() => {
    const saved = loadNotepadLayout();
    if (saved?.fontSize && saved.fontSize >= 13 && saved.fontSize <= 22) {
      return saved.fontSize;
    }
    return 15;
  });
  const [minimized, setMinimized] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const restoreRectRef = useRef<PopupRect | null>(null);

  const initialMatchedNote =
    (initialSelectedNoteId ? notes.find((n) => n.id === initialSelectedNoteId) : undefined) ??
    notes[0] ??
    null;

  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(
    () => initialMatchedNote?.id ?? null
  );
  const [draftNote, setDraftNote] = useState<BookNote | null>(() =>
    notes.length === 0
      ? createBookNote(bookId, { chapterTitle: currentChapterTitle })
      : null
  );
  const [titleInput, setTitleInput] = useState<string>(
    () => initialMatchedNote?.title ?? `${currentChapterTitle} 메모`
  );
  const [plainPreview, setPlainPreview] = useState<string>(() =>
    htmlToPlainText(initialMatchedNote?.contentHtml ?? '')
  );
  const [formatState, setFormatState] = useState<ActiveFormatState>(INITIAL_FORMAT_STATE);
  const [colorPopover, setColorPopover] = useState<'text' | 'highlight' | null>(null);
  const [copiedFeedback, setCopiedFeedback] = useState(false);
  const [saveStamp, setSaveStamp] = useState<number | null>(
    () => initialMatchedNote?.updatedAt ?? null
  );

  const editorRef = useRef<HTMLDivElement>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const syncedNoteKeyRef = useRef<string | null>(null);
  const rectRef = useRef<PopupRect>(rect);
  rectRef.current = rect;

  const activeSavedNote = useMemo(
    () => (selectedNoteId ? notes.find((n) => n.id === selectedNoteId) ?? null : null),
    [notes, selectedNoteId]
  );

  const activeNote: BookNote = useMemo(() => {
    if (activeSavedNote) return activeSavedNote;
    if (draftNote && draftNote.bookId === bookId) return draftNote;
    return createBookNote(bookId, { chapterTitle: currentChapterTitle });
  }, [activeSavedNote, draftNote, bookId, currentChapterTitle]);

  // Reset selected note if book changes or saved note gets deleted externally
  useEffect(() => {
    if (notes.length > 0) {
      if (!selectedNoteId || !notes.some((n) => n.id === selectedNoteId)) {
        if (!draftNote || draftNote.bookId !== bookId) {
          setSelectedNoteId(notes[0].id);
          setDraftNote(null);
        }
      }
    } else if (!draftNote || draftNote.bookId !== bookId) {
      const fresh = createBookNote(bookId, { chapterTitle: currentChapterTitle });
      setDraftNote(fresh);
      setSelectedNoteId(null);
    }
  }, [bookId, notes, selectedNoteId, draftNote, currentChapterTitle]);

  // Sync title & editor DOM whenever popup opens or active note switches
  useEffect(() => {
    if (!open || minimized) return;
    const syncKey = `${activeNote.id}::${open ? 'open' : 'closed'}`;
    if (syncedNoteKeyRef.current === syncKey && editorRef.current) return;

    syncedNoteKeyRef.current = syncKey;
    setTitleInput(activeNote.title);
    setSaveStamp(activeSavedNote ? activeSavedNote.updatedAt : null);

    const safeHtml = sanitizeNoteHtml(activeNote.contentHtml);
    if (editorRef.current) {
      editorRef.current.innerHTML = safeHtml;
    }
    setPlainPreview(htmlToPlainText(safeHtml));
  }, [open, minimized, activeNote.id, activeNote.title, activeNote.contentHtml, activeSavedNote]);

  // Reset sync key when closing or minimizing so re-opening re-hydrates DOM cleanly
  useEffect(() => {
    if (!open || minimized) {
      syncedNoteKeyRef.current = null;
      setColorPopover(null);
    }
  }, [open, minimized]);

  // Clamp popup bounds when viewport resizes
  useEffect(() => {
    const onResize = () => {
      const vp = getViewportSize();
      setRect((prev) => clampPopupRect(prev, vp));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Persist font size changes alongside rect
  useEffect(() => {
    if (!maximized) {
      saveNotepadLayout({ rect: rectRef.current, fontSize: editorFontSize });
    }
  }, [editorFontSize, maximized]);

  const persistCurrentEditor = useCallback(
    (overrideTitle?: string) => {
      const editorEl = editorRef.current;
      const rawHtml = editorEl ? editorEl.innerHTML : activeNote.contentHtml;
      const cleanHtml = sanitizeNoteHtml(rawHtml);
      const nextTitle = (overrideTitle ?? titleInput).trim() || '제목 없는 메모';
      const now = Date.now();

      const updated: BookNote = {
        ...activeNote,
        bookId,
        title: nextTitle,
        contentHtml: cleanHtml,
        chapterTitle: activeNote.chapterTitle ?? currentChapterTitle,
        updatedAt: now,
      };

      setPlainPreview(htmlToPlainText(cleanHtml));
      setSaveStamp(now);
      if (!activeSavedNote) {
        setSelectedNoteId(updated.id);
        setDraftNote(null);
      }
      onSaveNote(updated);
    },
    [activeNote, activeSavedNote, bookId, currentChapterTitle, onSaveNote, titleInput]
  );

  const captureSelectionAndFormats = useCallback(() => {
    const editorEl = editorRef.current;
    if (!editorEl) return;

    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      if (editorEl.contains(range.commonAncestorContainer)) {
        savedRangeRef.current = range.cloneRange();
      }
    }

    try {
      const blockValue = String(document.queryCommandValue('formatBlock') || 'p')
        .replace(/[<>]/g, '')
        .toLowerCase();
      setFormatState({
        bold: document.queryCommandState('bold'),
        italic: document.queryCommandState('italic'),
        underline: document.queryCommandState('underline'),
        strikeThrough: document.queryCommandState('strikeThrough'),
        unorderedList: document.queryCommandState('insertUnorderedList'),
        orderedList: document.queryCommandState('insertOrderedList'),
        alignLeft: document.queryCommandState('justifyLeft'),
        alignCenter: document.queryCommandState('justifyCenter'),
        alignRight: document.queryCommandState('justifyRight'),
        blockTag: blockValue || 'p',
      });
    } catch {
      // Ignore unsupported queryCommandState errors in non-standard environments
    }
  }, []);

  useEffect(() => {
    if (!open || minimized) return;
    const onSelChange = () => captureSelectionAndFormats();
    document.addEventListener('selectionchange', onSelChange);
    return () => document.removeEventListener('selectionchange', onSelChange);
  }, [open, minimized, captureSelectionAndFormats]);

  const restoreEditorSelection = useCallback(() => {
    const editorEl = editorRef.current;
    if (!editorEl) return;
    editorEl.focus();
    const sel = window.getSelection();
    if (!sel) return;
    if (savedRangeRef.current && editorEl.contains(savedRangeRef.current.commonAncestorContainer)) {
      sel.removeAllRanges();
      sel.addRange(savedRangeRef.current);
    } else if (!sel.rangeCount || !editorEl.contains(sel.anchorNode)) {
      const range = document.createRange();
      range.selectNodeContents(editorEl);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }, []);

  const execFormatCommand = useCallback(
    (command: string, value?: string) => {
      restoreEditorSelection();
      try {
        document.execCommand(command, false, value);
      } catch {
        // Fallback no-op
      }
      captureSelectionAndFormats();
      persistCurrentEditor();
    },
    [restoreEditorSelection, captureSelectionAndFormats, persistCurrentEditor]
  );

  const handleToggleBlock = useCallback(
    (tag: 'p' | 'h2' | 'h3' | 'blockquote') => {
      const target = formatState.blockTag === tag && tag !== 'p' ? 'p' : tag;
      execFormatCommand('formatBlock', `<${target}>`);
    },
    [formatState.blockTag, execFormatCommand]
  );

  const handleInsertChecklist = useCallback(() => {
    restoreEditorSelection();
    const snippet =
      '<div data-checklist="item" data-checked="false"><input type="checkbox" data-note-checkbox="true" /> <span>할 일 항목</span></div><p><br /></p>';
    try {
      document.execCommand('insertHTML', false, snippet);
    } catch {
      if (editorRef.current) {
        editorRef.current.insertAdjacentHTML('beforeend', snippet);
      }
    }
    captureSelectionAndFormats();
    persistCurrentEditor();
  }, [restoreEditorSelection, captureSelectionAndFormats, persistCurrentEditor]);

  const handleInsertLocation = useCallback(() => {
    restoreEditorSelection();
    const safeChapter = currentChapterTitle
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    const snippet = `<p><span data-note-location="true">[${safeChapter} · ${currentPercent}%]</span>&nbsp;</p>`;
    try {
      document.execCommand('insertHTML', false, snippet);
    } catch {
      if (editorRef.current) {
        editorRef.current.insertAdjacentHTML('beforeend', snippet);
      }
    }
    captureSelectionAndFormats();
    persistCurrentEditor();
  }, [
    restoreEditorSelection,
    currentChapterTitle,
    currentPercent,
    captureSelectionAndFormats,
    persistCurrentEditor,
  ]);

  const handleApplyTextColor = useCallback(
    (color: string) => {
      setColorPopover(null);
      if (color === 'default') {
        execFormatCommand('removeFormat');
        return;
      }
      execFormatCommand('foreColor', color);
    },
    [execFormatCommand]
  );

  const handleApplyHighlight = useCallback(
    (bgColor: string) => {
      setColorPopover(null);
      restoreEditorSelection();
      try {
        const applied = document.execCommand('hiliteColor', false, bgColor);
        if (!applied) {
          document.execCommand('backColor', false, bgColor);
        }
      } catch {
        // Ignore
      }
      captureSelectionAndFormats();
      persistCurrentEditor();
    },
    [restoreEditorSelection, captureSelectionAndFormats, persistCurrentEditor]
  );

  const handleEditorClick = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (target && target.tagName === 'INPUT' && (target as HTMLInputElement).type === 'checkbox') {
        const checkbox = target as HTMLInputElement;
        if (checkbox.checked) {
          checkbox.setAttribute('checked', '');
        } else {
          checkbox.removeAttribute('checked');
        }
        const item = checkbox.closest('[data-checklist="item"]');
        if (item) {
          item.setAttribute('data-checked', checkbox.checked ? 'true' : 'false');
        }
        persistCurrentEditor();
      }
    },
    [persistCurrentEditor]
  );

  const handleCreateNewNote = useCallback(() => {
    const fresh = createBookNote(bookId, {
      title: `${currentChapterTitle} 메모 ${notes.length + 1}`,
      chapterTitle: currentChapterTitle,
    });
    syncedNoteKeyRef.current = null;
    setDraftNote(null);
    setSelectedNoteId(fresh.id);
    setTitleInput(fresh.title);
    onSaveNote(fresh);
    window.setTimeout(() => {
      editorRef.current?.focus();
    }, 20);
  }, [bookId, currentChapterTitle, notes.length, onSaveNote]);

  const handleDeleteActiveNote = useCallback(() => {
    if (!activeSavedNote) {
      if (editorRef.current) editorRef.current.innerHTML = '';
      setPlainPreview('');
      return;
    }
    const remaining = notes.filter((n) => n.id !== activeSavedNote.id);
    onDeleteNote(activeSavedNote.id);
    syncedNoteKeyRef.current = null;
    if (remaining.length > 0) {
      setSelectedNoteId(remaining[0].id);
      setDraftNote(null);
    } else {
      const fresh = createBookNote(bookId, { chapterTitle: currentChapterTitle });
      setDraftNote(fresh);
      setSelectedNoteId(null);
      setTitleInput(fresh.title);
      if (editorRef.current) editorRef.current.innerHTML = '';
      setPlainPreview('');
    }
  }, [activeSavedNote, notes, onDeleteNote, bookId, currentChapterTitle]);

  const handleCopyText = useCallback(async () => {
    const html = editorRef.current ? editorRef.current.innerHTML : activeNote.contentHtml;
    const text = `${titleInput}\n\n${htmlToPlainText(html)}`.trim();
    try {
      await navigator.clipboard.writeText(text);
      setCopiedFeedback(true);
      window.setTimeout(() => setCopiedFeedback(false), 1800);
    } catch {
      // Fallback copy via temporary textarea
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        setCopiedFeedback(true);
        window.setTimeout(() => setCopiedFeedback(false), 1800);
      } finally {
        ta.remove();
      }
    }
  }, [activeNote.contentHtml, titleInput]);

  const handleExportMarkdown = useCallback(() => {
    const html = editorRef.current ? editorRef.current.innerHTML : activeNote.contentHtml;
    const mdBody = htmlToMarkdown(html);
    const fullMd = `# ${titleInput.trim() || '독서 메모'}\n\n> 도서: ${bookTitle}\n\n${mdBody}\n`;
    const blob = new Blob([fullMd], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeName = `${bookTitle}-${titleInput || '메모'}`.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
    link.href = url;
    link.download = `${safeName}.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1200);
  }, [activeNote.contentHtml, bookTitle, titleInput]);

  // Drag title bar to reposition popup
  const handleStartDrag = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement;
      if (target.closest('button, input, select')) return;

      e.preventDefault();
      e.stopPropagation();

      if (maximized) {
        setMaximized(false);
      }

      const startX = e.clientX;
      const startY = e.clientY;
      const startRect = rectRef.current;

      const onMouseMove = (ev: MouseEvent) => {
        const next = computeDraggedRect(
          startRect,
          ev.clientX - startX,
          ev.clientY - startY,
          getViewportSize()
        );
        setRect(next);
      };

      const onMouseUp = () => {
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp, true);
        window.removeEventListener('blur', onMouseUp);
        saveNotepadLayout({ rect: rectRef.current, fontSize: editorFontSize });
      };

      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp, true);
      window.addEventListener('blur', onMouseUp);
    },
    [maximized, editorFontSize]
  );

  // Drag edge/corner handle to resize popup
  const handleStartResize = useCallback(
    (handle: ResizeHandle) => (e: ReactMouseEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();

      if (maximized) {
        setMaximized(false);
      }
      if (minimized) {
        setMinimized(false);
      }

      const startX = e.clientX;
      const startY = e.clientY;
      const startRect = rectRef.current;

      const onMouseMove = (ev: MouseEvent) => {
        const next = computeResizedRect(
          startRect,
          handle,
          ev.clientX - startX,
          ev.clientY - startY,
          getViewportSize()
        );
        setRect(next);
      };

      const onMouseUp = () => {
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp, true);
        window.removeEventListener('blur', onMouseUp);
        saveNotepadLayout({ rect: rectRef.current, fontSize: editorFontSize });
      };

      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp, true);
      window.addEventListener('blur', onMouseUp);
    },
    [maximized, minimized, editorFontSize]
  );

  const handleToggleMaximize = useCallback(() => {
    const vp = getViewportSize();
    if (!maximized) {
      restoreRectRef.current = rectRef.current;
      const targetWidth = Math.min(860, Math.max(360, vp.width - 48));
      const targetHeight = Math.min(720, Math.max(380, vp.height - 96));
      setMinimized(false);
      setMaximized(true);
      setRect(
        clampPopupRect(
          {
            x: Math.round((vp.width - targetWidth) / 2),
            y: Math.max(64, Math.round((vp.height - targetHeight) / 2)),
            width: targetWidth,
            height: targetHeight,
          },
          vp
        )
      );
    } else {
      setMaximized(false);
      const restored = restoreRectRef.current
        ? clampPopupRect(restoreRectRef.current, vp)
        : getDefaultNotepadRect(vp);
      setRect(restored);
    }
  }, [maximized]);

  const stats = useMemo(() => computeNoteStats(plainPreview), [plainPreview]);

  if (!open) return null;

  const toolbarBtnClass = (active = false) =>
    `inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
      active ? 'font-semibold' : 'hover:opacity-85'
    }`;

  return (
    <section
      role="dialog"
      aria-modal="false"
      aria-label={`${bookTitle} 독서 메모장`}
      data-testid="reader-notepad-popup"
      data-minimized={minimized ? 'true' : 'false'}
      data-maximized={maximized ? 'true' : 'false'}
      onClick={(e) => {
        e.stopPropagation();
        if (colorPopover) setColorPopover(null);
      }}
      className="fixed z-40 flex flex-col overflow-hidden rounded-xl border shadow-[0_18px_48px_rgba(15,15,15,0.2)]"
      style={{
        left: `${rect.x}px`,
        top: `${rect.y}px`,
        width: `${rect.width}px`,
        height: minimized ? '46px' : `${rect.height}px`,
        backgroundColor: 'var(--reader-surface)',
        borderColor: 'var(--reader-border)',
        color: 'var(--reader-ink)',
      }}
    >
      {/* Draggable Title Bar */}
      <div
        data-testid="notepad-drag-handle"
        onMouseDown={handleStartDrag}
        onDoubleClick={handleToggleMaximize}
        className="flex h-[46px] shrink-0 cursor-grab items-center justify-between gap-2 border-b px-3.5 select-none active:cursor-grabbing"
        style={{
          backgroundColor: 'var(--reader-surface-muted)',
          borderColor: minimized ? 'transparent' : 'var(--reader-border)',
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <GripHorizontal
            className="h-4 w-4 shrink-0 opacity-55"
            style={{ color: 'var(--reader-ink-muted)' }}
            aria-hidden="true"
          />
          <span className="truncate font-editorial-serif text-sm font-semibold">메모장</span>
          <span aria-hidden="true" className="text-xs" style={{ color: 'var(--reader-ink-muted)' }}>
            ·
          </span>
          <span
            className="truncate text-xs"
            style={{ color: 'var(--reader-ink-muted)' }}
            title={bookTitle}
          >
            {bookTitle}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-testid="notepad-minimize-btn"
            onClick={() => setMinimized((prev) => !prev)}
            aria-label={minimized ? '메모장 펼치기' : '메모장 접기'}
            title={minimized ? '펼치기' : '접기'}
            className="flex h-7 w-7 items-center justify-center rounded-md transition-opacity hover:opacity-75"
            style={{ color: 'var(--reader-ink-muted)' }}
          >
            {minimized ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          <button
            type="button"
            data-testid="notepad-maximize-btn"
            onClick={handleToggleMaximize}
            aria-label={maximized ? '메모장 원래 크기로 복원' : '메모장 크게 보기'}
            title={maximized ? '원래 크기' : '크게 보기'}
            className="flex h-7 w-7 items-center justify-center rounded-md transition-opacity hover:opacity-75"
            style={{ color: 'var(--reader-ink-muted)' }}
          >
            {maximized ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            data-testid="notepad-close-btn"
            onClick={onClose}
            aria-label="메모장 닫기"
            title="닫기"
            className="flex h-7 w-7 items-center justify-center rounded-md transition-opacity hover:opacity-75"
            style={{ color: 'var(--reader-ink-muted)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {!minimized && (
        <>
          {/* Note Selector & Title Row */}
          <div
            className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3.5 py-2"
            style={{ borderColor: 'var(--reader-border)' }}
          >
            {notes.length > 1 && (
              <select
                aria-label="저장된 메모 선택"
                data-testid="notepad-note-select"
                value={activeNote.id}
                onChange={(e) => {
                  const nextId = e.target.value;
                  syncedNoteKeyRef.current = null;
                  setSelectedNoteId(nextId);
                  setDraftNote(null);
                }}
                className="h-8 max-w-[148px] truncate rounded-md border px-2 text-xs font-medium focus:outline-none"
                style={{
                  borderColor: 'var(--reader-border)',
                  backgroundColor: 'var(--reader-bg)',
                  color: 'var(--reader-ink)',
                }}
              >
                {notes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.title}
                  </option>
                ))}
              </select>
            )}

            <input
              type="text"
              data-testid="notepad-title-input"
              aria-label="메모 제목"
              value={titleInput}
              onChange={(e) => {
                const val = e.target.value;
                setTitleInput(val);
                persistCurrentEditor(val);
              }}
              placeholder="메모 제목을 입력하세요…"
              maxLength={100}
              className="h-8 min-w-0 flex-1 bg-transparent font-editorial-serif text-sm font-semibold focus:outline-none"
              style={{ color: 'var(--reader-ink)' }}
            />

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                data-testid="notepad-new-note-btn"
                onClick={handleCreateNewNote}
                title="새 메모 추가"
                aria-label="새 메모 추가"
                className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-medium transition-opacity hover:opacity-80 whitespace-nowrap"
                style={{
                  borderColor: 'var(--reader-border)',
                  backgroundColor: 'var(--reader-bg)',
                  color: 'var(--reader-ink)',
                }}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>새 메모</span>
              </button>

              {activeSavedNote && (
                <button
                  type="button"
                  data-testid="notepad-delete-note-btn"
                  onClick={handleDeleteActiveNote}
                  title="현재 메모 삭제"
                  aria-label="현재 메모 삭제"
                  className="flex h-7 w-7 items-center justify-center rounded-md transition-opacity hover:opacity-80"
                  style={{ color: 'var(--reader-ink-muted)' }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Rich Text Formatting Toolbar */}
          <div
            role="toolbar"
            aria-label="메모장 서식 도구"
            data-testid="notepad-toolbar"
            className="relative flex shrink-0 flex-wrap items-center gap-0.5 border-b px-2.5 py-1.5"
            style={{
              backgroundColor: 'var(--reader-bg)',
              borderColor: 'var(--reader-border)',
            }}
          >
            {/* Undo / Redo */}
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => execFormatCommand('undo')}
              aria-label="실행 취소"
              title="실행 취소 (Ctrl+Z)"
              className={toolbarBtnClass(false)}
              style={{ color: 'var(--reader-ink-muted)' }}
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => execFormatCommand('redo')}
              aria-label="다시 실행"
              title="다시 실행 (Ctrl+Y)"
              className={toolbarBtnClass(false)}
              style={{ color: 'var(--reader-ink-muted)' }}
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>

            <span className="mx-1 h-4 w-px" style={{ backgroundColor: 'var(--reader-border)' }} aria-hidden="true" />

            {/* Headings */}
            <button
              type="button"
              data-testid="fmt-h2-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleToggleBlock('h2')}
              aria-pressed={formatState.blockTag === 'h2'}
              aria-label="제목 1"
              title="제목 1"
              className={toolbarBtnClass(formatState.blockTag === 'h2')}
              style={{
                backgroundColor:
                  formatState.blockTag === 'h2' ? 'var(--reader-surface-muted)' : 'transparent',
                color:
                  formatState.blockTag === 'h2' ? 'var(--reader-accent)' : 'var(--reader-ink)',
              }}
            >
              <Heading2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-testid="fmt-h3-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleToggleBlock('h3')}
              aria-pressed={formatState.blockTag === 'h3'}
              aria-label="제목 2"
              title="제목 2"
              className={toolbarBtnClass(formatState.blockTag === 'h3')}
              style={{
                backgroundColor:
                  formatState.blockTag === 'h3' ? 'var(--reader-surface-muted)' : 'transparent',
                color:
                  formatState.blockTag === 'h3' ? 'var(--reader-accent)' : 'var(--reader-ink)',
              }}
            >
              <Heading3 className="h-3.5 w-3.5" />
            </button>

            <span className="mx-1 h-4 w-px" style={{ backgroundColor: 'var(--reader-border)' }} aria-hidden="true" />

            {/* Inline Styles */}
            <button
              type="button"
              data-testid="fmt-bold-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => execFormatCommand('bold')}
              aria-pressed={formatState.bold}
              aria-label="굵게"
              title="굵게 (Ctrl+B)"
              className={toolbarBtnClass(formatState.bold)}
              style={{
                backgroundColor: formatState.bold ? 'var(--reader-surface-muted)' : 'transparent',
                color: formatState.bold ? 'var(--reader-accent)' : 'var(--reader-ink)',
              }}
            >
              <Bold className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-testid="fmt-italic-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => execFormatCommand('italic')}
              aria-pressed={formatState.italic}
              aria-label="기울임"
              title="기울임 (Ctrl+I)"
              className={toolbarBtnClass(formatState.italic)}
              style={{
                backgroundColor: formatState.italic ? 'var(--reader-surface-muted)' : 'transparent',
                color: formatState.italic ? 'var(--reader-accent)' : 'var(--reader-ink)',
              }}
            >
              <Italic className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-testid="fmt-underline-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => execFormatCommand('underline')}
              aria-pressed={formatState.underline}
              aria-label="밑줄"
              title="밑줄 (Ctrl+U)"
              className={toolbarBtnClass(formatState.underline)}
              style={{
                backgroundColor: formatState.underline ? 'var(--reader-surface-muted)' : 'transparent',
                color: formatState.underline ? 'var(--reader-accent)' : 'var(--reader-ink)',
              }}
            >
              <Underline className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-testid="fmt-strike-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => execFormatCommand('strikeThrough')}
              aria-pressed={formatState.strikeThrough}
              aria-label="취소선"
              title="취소선"
              className={toolbarBtnClass(formatState.strikeThrough)}
              style={{
                backgroundColor: formatState.strikeThrough ? 'var(--reader-surface-muted)' : 'transparent',
                color: formatState.strikeThrough ? 'var(--reader-accent)' : 'var(--reader-ink)',
              }}
            >
              <Strikethrough className="h-3.5 w-3.5" />
            </button>

            {/* Text Color & Highlight Swatches */}
            <div className="relative">
              <button
                type="button"
                data-testid="fmt-text-color-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation();
                  setColorPopover((prev) => (prev === 'text' ? null : 'text'));
                }}
                aria-expanded={colorPopover === 'text'}
                aria-label="글자 색상"
                title="글자 색상"
                className={toolbarBtnClass(colorPopover === 'text')}
                style={{
                  backgroundColor:
                    colorPopover === 'text' ? 'var(--reader-surface-muted)' : 'transparent',
                  color: 'var(--reader-ink)',
                }}
              >
                <Palette className="h-3.5 w-3.5" />
              </button>

              {colorPopover === 'text' && (
                <div
                  data-testid="notepad-text-color-popover"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => e.stopPropagation()}
                  className="absolute left-0 top-full z-50 mt-1 flex items-center gap-1.5 rounded-lg border p-2 shadow-lg"
                  style={{
                    backgroundColor: 'var(--reader-surface)',
                    borderColor: 'var(--reader-border)',
                  }}
                >
                  {TEXT_COLOR_SWATCHES.map((sw) => (
                    <button
                      key={sw.value}
                      type="button"
                      onClick={() => handleApplyTextColor(sw.value)}
                      aria-label={sw.label}
                      title={sw.label}
                      className="h-5 w-5 rounded-full border transition-transform hover:scale-110"
                      style={{
                        backgroundColor: sw.swatch,
                        borderColor: 'var(--reader-border)',
                      }}
                    />
                  ))}
                </div>
              )}
            </div>

            <div className="relative">
              <button
                type="button"
                data-testid="fmt-highlight-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation();
                  setColorPopover((prev) => (prev === 'highlight' ? null : 'highlight'));
                }}
                aria-expanded={colorPopover === 'highlight'}
                aria-label="형광펜 배경색"
                title="형광펜 배경색"
                className={toolbarBtnClass(colorPopover === 'highlight')}
                style={{
                  backgroundColor:
                    colorPopover === 'highlight' ? 'var(--reader-surface-muted)' : 'transparent',
                  color: 'var(--reader-ink)',
                }}
              >
                <Highlighter className="h-3.5 w-3.5" />
              </button>

              {colorPopover === 'highlight' && (
                <div
                  data-testid="notepad-highlight-popover"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => e.stopPropagation()}
                  className="absolute left-0 top-full z-50 mt-1 flex items-center gap-1.5 rounded-lg border p-2 shadow-lg"
                  style={{
                    backgroundColor: 'var(--reader-surface)',
                    borderColor: 'var(--reader-border)',
                  }}
                >
                  {HIGHLIGHT_SWATCHES.map((sw) => (
                    <button
                      key={sw.label}
                      type="button"
                      onClick={() => handleApplyHighlight(sw.value)}
                      aria-label={sw.label}
                      title={sw.label}
                      className="flex h-5 w-5 items-center justify-center rounded-full border transition-transform hover:scale-110"
                      style={{
                        backgroundColor: sw.swatch === 'transparent' ? 'var(--reader-bg)' : sw.swatch,
                        borderColor: 'var(--reader-border)',
                      }}
                    >
                      {sw.swatch === 'transparent' && (
                        <X className="h-3 w-3" style={{ color: 'var(--reader-ink-muted)' }} />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <span className="mx-1 h-4 w-px" style={{ backgroundColor: 'var(--reader-border)' }} aria-hidden="true" />

            {/* Lists, Checklist, Quote, Divider */}
            <button
              type="button"
              data-testid="fmt-ul-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => execFormatCommand('insertUnorderedList')}
              aria-pressed={formatState.unorderedList}
              aria-label="글머리 기호 목록"
              title="글머리 기호 목록"
              className={toolbarBtnClass(formatState.unorderedList)}
              style={{
                backgroundColor: formatState.unorderedList
                  ? 'var(--reader-surface-muted)'
                  : 'transparent',
                color: formatState.unorderedList ? 'var(--reader-accent)' : 'var(--reader-ink)',
              }}
            >
              <List className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-testid="fmt-ol-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => execFormatCommand('insertOrderedList')}
              aria-pressed={formatState.orderedList}
              aria-label="번호 매기기 목록"
              title="번호 매기기 목록"
              className={toolbarBtnClass(formatState.orderedList)}
              style={{
                backgroundColor: formatState.orderedList
                  ? 'var(--reader-surface-muted)'
                  : 'transparent',
                color: formatState.orderedList ? 'var(--reader-accent)' : 'var(--reader-ink)',
              }}
            >
              <ListOrdered className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-testid="fmt-checklist-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleInsertChecklist}
              aria-label="체크리스트 추가"
              title="체크리스트 항목 추가"
              className={toolbarBtnClass(false)}
              style={{ color: 'var(--reader-ink)' }}
            >
              <CheckSquare className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-testid="fmt-quote-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleToggleBlock('blockquote')}
              aria-pressed={formatState.blockTag === 'blockquote'}
              aria-label="인용구"
              title="인용구"
              className={toolbarBtnClass(formatState.blockTag === 'blockquote')}
              style={{
                backgroundColor:
                  formatState.blockTag === 'blockquote'
                    ? 'var(--reader-surface-muted)'
                    : 'transparent',
                color:
                  formatState.blockTag === 'blockquote'
                    ? 'var(--reader-accent)'
                    : 'var(--reader-ink)',
              }}
            >
              <Quote className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-testid="fmt-hr-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => execFormatCommand('insertHorizontalRule')}
              aria-label="구분선 삽입"
              title="구분선 삽입"
              className={toolbarBtnClass(false)}
              style={{ color: 'var(--reader-ink)' }}
            >
              <Minus className="h-3.5 w-3.5" />
            </button>

            <span className="mx-1 h-4 w-px" style={{ backgroundColor: 'var(--reader-border)' }} aria-hidden="true" />

            {/* Alignment */}
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => execFormatCommand('justifyLeft')}
              aria-pressed={formatState.alignLeft}
              aria-label="왼쪽 정렬"
              title="왼쪽 정렬"
              className={toolbarBtnClass(formatState.alignLeft)}
              style={{
                color: formatState.alignLeft ? 'var(--reader-accent)' : 'var(--reader-ink-muted)',
              }}
            >
              <AlignLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => execFormatCommand('justifyCenter')}
              aria-pressed={formatState.alignCenter}
              aria-label="가운데 정렬"
              title="가운데 정렬"
              className={toolbarBtnClass(formatState.alignCenter)}
              style={{
                color: formatState.alignCenter ? 'var(--reader-accent)' : 'var(--reader-ink-muted)',
              }}
            >
              <AlignCenter className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => execFormatCommand('justifyRight')}
              aria-pressed={formatState.alignRight}
              aria-label="오른쪽 정렬"
              title="오른쪽 정렬"
              className={toolbarBtnClass(formatState.alignRight)}
              style={{
                color: formatState.alignRight ? 'var(--reader-accent)' : 'var(--reader-ink-muted)',
              }}
            >
              <AlignRight className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => execFormatCommand('removeFormat')}
              aria-label="서식 지우기"
              title="선택 텍스트 서식 지우기"
              className={toolbarBtnClass(false)}
              style={{ color: 'var(--reader-ink-muted)' }}
            >
              <Eraser className="h-3.5 w-3.5" />
            </button>

            <span className="mx-1 h-4 w-px" style={{ backgroundColor: 'var(--reader-border)' }} aria-hidden="true" />

            {/* Reader-integrated utility actions */}
            <button
              type="button"
              data-testid="notepad-insert-location-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleInsertLocation}
              aria-label="현재 읽는 위치 삽입"
              title="현재 장과 진행률을 메모에 삽입"
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-opacity hover:opacity-80 whitespace-nowrap"
              style={{ color: 'var(--reader-accent)' }}
            >
              <MapPin className="h-3 w-3" aria-hidden="true" />
              <span>위치 삽입</span>
            </button>

            <div className="ml-auto flex items-center gap-0.5">
              <button
                type="button"
                data-testid="notepad-font-dec-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setEditorFontSize((s) => Math.max(13, s - 1))}
                aria-label="메모 글자 작게"
                title="글자 작게"
                className="inline-flex h-7 items-center gap-0.5 rounded-md px-1.5 text-[11px] font-medium hover:opacity-75"
                style={{ color: 'var(--reader-ink-muted)' }}
              >
                <Type className="h-3 w-3" aria-hidden="true" />
                <span>-</span>
              </button>
              <button
                type="button"
                data-testid="notepad-font-inc-btn"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setEditorFontSize((s) => Math.min(22, s + 1))}
                aria-label="메모 글자 크게"
                title="글자 크게"
                className="inline-flex h-7 items-center gap-0.5 rounded-md px-1.5 text-[11px] font-medium hover:opacity-75"
                style={{ color: 'var(--reader-ink-muted)' }}
              >
                <Type className="h-3.5 w-3.5" aria-hidden="true" />
                <span>+</span>
              </button>
            </div>
          </div>

          {/* Rich Text Editable Canvas */}
          <div className="relative min-h-0 flex-1 overflow-y-auto px-4 py-3.5">
            {plainPreview.length === 0 && (
              <p
                aria-hidden="true"
                className="pointer-events-none absolute left-4 top-3.5 select-none text-sm leading-relaxed opacity-45"
                style={{
                  color: 'var(--reader-ink-muted)',
                  fontSize: `${editorFontSize}px`,
                }}
              >
                책을 읽으며 떠오른 생각, 요약, 질문을 자유롭게 적어 보세요…
              </p>
            )}
            <div
              ref={editorRef}
              contentEditable
              suppressContentEditableWarning
              role="textbox"
              aria-multiline="true"
              aria-label="독서 메모 본문 편집기"
              data-testid="notepad-editor"
              onInput={() => {
                captureSelectionAndFormats();
                persistCurrentEditor();
              }}
              onKeyUp={captureSelectionAndFormats}
              onMouseUp={captureSelectionAndFormats}
              onClick={handleEditorClick}
              onPaste={(e) => {
                // Keep pasted content clean & safe
                const htmlData = e.clipboardData.getData('text/html');
                const plainData = e.clipboardData.getData('text/plain');
                if (htmlData) {
                  e.preventDefault();
                  const clean = sanitizeNoteHtml(htmlData);
                  document.execCommand('insertHTML', false, clean);
                  persistCurrentEditor();
                } else if (plainData) {
                  e.preventDefault();
                  document.execCommand('insertText', false, plainData);
                  persistCurrentEditor();
                }
              }}
              className="notepad-richtext min-h-full w-full outline-none"
              style={{
                fontSize: `${editorFontSize}px`,
                lineHeight: 1.72,
                color: 'var(--reader-ink)',
              }}
            />
          </div>

          {/* Footer Status & Export Bar */}
          <div
            className="flex shrink-0 items-center justify-between gap-2 border-t px-3.5 py-2 text-[11px]"
            style={{
              backgroundColor: 'var(--reader-surface-muted)',
              borderColor: 'var(--reader-border)',
              color: 'var(--reader-ink-muted)',
            }}
          >
            <div
              data-testid="notepad-stats"
              className="font-mono-tabular flex min-w-0 items-center gap-1.5 truncate"
            >
              <span>{stats.chars}자</span>
              <span aria-hidden="true">·</span>
              <span>{stats.words}단어</span>
              {saveStamp && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="truncate">
                    {localFolderMode === 'browser-only' ? '자동 저장' : '로컬 폴더 저장'}{' '}
                    {formatNoteTimestamp(saveStamp)}
                  </span>
                </>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1 pr-3">
              <button
                type="button"
                data-testid="notepad-copy-btn"
                onClick={() => void handleCopyText()}
                className="inline-flex h-6 items-center gap-1 rounded px-1.5 font-medium transition-opacity hover:opacity-80 whitespace-nowrap"
                style={{ color: copiedFeedback ? 'var(--reader-accent)' : 'var(--reader-ink)' }}
              >
                {copiedFeedback ? (
                  <Check className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <Copy className="h-3 w-3" aria-hidden="true" />
                )}
                <span>{copiedFeedback ? '복사됨' : '복사'}</span>
              </button>
              <button
                type="button"
                data-testid="notepad-export-btn"
                onClick={handleExportMarkdown}
                className="inline-flex h-6 items-center gap-1 rounded px-1.5 font-medium transition-opacity hover:opacity-80 whitespace-nowrap"
                style={{ color: 'var(--reader-ink)' }}
              >
                <Download className="h-3 w-3" aria-hidden="true" />
                <span>MD 저장</span>
              </button>
            </div>
          </div>

          {/* Multi-edge & Corner Resize Handles */}
          <div
            data-testid="notepad-resize-e"
            onMouseDown={handleStartResize('e')}
            aria-hidden="true"
            className="absolute bottom-3 right-0 top-12 w-1.5 cursor-ew-resize"
          />
          <div
            data-testid="notepad-resize-w"
            onMouseDown={handleStartResize('w')}
            aria-hidden="true"
            className="absolute bottom-3 left-0 top-12 w-1.5 cursor-ew-resize"
          />
          <div
            data-testid="notepad-resize-s"
            onMouseDown={handleStartResize('s')}
            aria-hidden="true"
            className="absolute bottom-0 left-3 right-3 h-1.5 cursor-ns-resize"
          />
          <div
            data-testid="notepad-resize-n"
            onMouseDown={handleStartResize('n')}
            aria-hidden="true"
            className="absolute left-3 right-3 top-0 h-1.5 cursor-ns-resize"
          />
          <div
            data-testid="notepad-resize-sw"
            onMouseDown={handleStartResize('sw')}
            aria-hidden="true"
            className="absolute bottom-0 left-0 h-3.5 w-3.5 cursor-nesw-resize"
          />
          <div
            data-testid="notepad-resize-se"
            onMouseDown={handleStartResize('se')}
            role="separator"
            aria-label="메모장 크기 조절 핸들"
            title="드래그하여 크기 조절"
            className="absolute bottom-0 right-0 flex h-5 w-5 cursor-nwse-resize items-end justify-end p-1 opacity-60 transition-opacity hover:opacity-100"
          >
            <svg
              width="10"
              height="10"
              viewBox="0 0 10 10"
              fill="none"
              aria-hidden="true"
              style={{ color: 'var(--reader-ink-muted)' }}
            >
              <path
                d="M9 1L1 9M9 5L5 9"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
          </div>
        </>
      )}
    </section>
  );
}
