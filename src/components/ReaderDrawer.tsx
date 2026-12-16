import { useEffect, useMemo, useState } from 'react';
import {
  Bookmark as BookmarkIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Highlighter,
  List,
  Pencil,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  HIGHLIGHT_COLOR_META,
  type Book,
  type Bookmark,
  type Highlight,
  type TocEntry,
} from '../types/ebook';
import { ANNOTATION_STYLE_META, resolveAnnotationStyle } from '../utils/pdfAnnotations';
import {
  addManualTocEntry,
  removeManualTocEntry,
  shiftTocEntryLevel,
  updateManualTocEntry,
} from '../utils/pdfTextLayout';
import { getBookToc } from '../utils/readerEngine';

export type DrawerTab = 'toc' | 'bookmarks' | 'highlights';

interface ReaderDrawerProps {
  open: boolean;
  activeTab: DrawerTab;
  onTabChange: (tab: DrawerTab) => void;
  onClose: () => void;
  book: Book;
  currentChapterIndex: number;
  bookmarks: Bookmark[];
  highlights: Highlight[];
  onSelectChapter: (chapterIndex: number, paragraphId?: string) => void;
  onDeleteBookmark: (bookmarkId: string) => void;
  onEditHighlight: (highlight: Highlight) => void;
  onDeleteHighlight: (highlightId: string) => void;
  onUpdateBookToc?: (nextToc: TocEntry[]) => void;
}

export function ReaderDrawer({
  open,
  activeTab,
  onTabChange,
  onClose,
  book,
  currentChapterIndex,
  bookmarks,
  highlights,
  onSelectChapter,
  onDeleteBookmark,
  onEditHighlight,
  onDeleteHighlight,
  onUpdateBookToc,
}: ReaderDrawerProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [tocFilter, setTocFilter] = useState('');

  // Manual TOC editor state
  const [isEditingToc, setIsEditingToc] = useState(false);
  const [newTocTitle, setNewTocTitle] = useState('');
  const [newTocPage, setNewTocPage] = useState(String(currentChapterIndex + 1));
  const [newTocLevel, setNewTocLevel] = useState<number>(0);
  const [tocEditError, setTocEditError] = useState<string | null>(null);
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [editingEntryTitle, setEditingEntryTitle] = useState('');
  const [editingEntryPage, setEditingEntryPage] = useState('1');

  // Keep default page input synced to current page when user navigates while adding TOC entries
  useEffect(() => {
    setNewTocPage(String(currentChapterIndex + 1));
  }, [currentChapterIndex]);

  const rawTocEntries = useMemo(() => getBookToc(book), [book]);

  const indexedTocEntries = useMemo(() => {
    let topLevelOrder = 0;
    return rawTocEntries.map((entry) => ({
      entry,
      orderNumber: entry.level === 0 ? ++topLevelOrder : null,
    }));
  }, [rawTocEntries]);

  const filteredToc = useMemo(() => {
    const q = tocFilter.trim().toLowerCase();
    if (!q) return indexedTocEntries;
    return indexedTocEntries.filter(({ entry }) => entry.title.toLowerCase().includes(q));
  }, [indexedTocEntries, tocFilter]);

  if (!open) return null;

  const getChapterIndexById = (chapterId: string) =>
    Math.max(
      0,
      book.chapters.findIndex((c) => c.id === chapterId)
    );

  const getChapterTitleById = (chapterId: string) =>
    book.chapters.find((c) => c.id === chapterId)?.title ?? '';

  const handleTocClick = (chapterIndex: number, paragraphId?: string) => {
    onSelectChapter(chapterIndex, paragraphId);
    // Keep sidebar docked on desktop for rapid chapter browsing; auto-close on mobile/tablet overlays
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      onClose();
    }
  };

  const handleAddTocSubmit = () => {
    if (!onUpdateBookToc) return;
    const pageNum = Number.parseInt(newTocPage, 10);
    const res = addManualTocEntry(
      rawTocEntries,
      {
        title: newTocTitle,
        pageNumber: Number.isFinite(pageNum) ? pageNum : currentChapterIndex + 1,
        level: newTocLevel,
      },
      book.chapters.length
    );
    if (res.error) {
      setTocEditError(res.error);
      return;
    }
    setTocEditError(null);
    setNewTocTitle('');
    onUpdateBookToc(res.entries);
  };

  const handleStartInlineEdit = (entry: TocEntry) => {
    setEditingEntryId(entry.id);
    setEditingEntryTitle(entry.title);
    setEditingEntryPage(String(entry.pageNumber ?? entry.chapterIndex + 1));
  };

  const handleSaveInlineEdit = (entryId: string) => {
    if (!onUpdateBookToc) return;
    const pageNum = Number.parseInt(editingEntryPage, 10);
    const updated = updateManualTocEntry(
      rawTocEntries,
      entryId,
      {
        title: editingEntryTitle,
        pageNumber: Number.isFinite(pageNum) ? pageNum : undefined,
      },
      book.chapters.length
    );
    onUpdateBookToc(updated);
    setEditingEntryId(null);
  };

  const handleShiftLevel = (entryId: string, delta: 1 | -1) => {
    if (!onUpdateBookToc) return;
    onUpdateBookToc(shiftTocEntryLevel(rawTocEntries, entryId, delta));
  };

  const handleRemoveEntry = (entryId: string) => {
    if (!onUpdateBookToc) return;
    onUpdateBookToc(removeManualTocEntry(rawTocEntries, entryId));
    if (editingEntryId === entryId) {
      setEditingEntryId(null);
    }
  };

  const maxPages = Math.max(1, book.chapters.length);
  const unitLabel = book.format === 'PDF' ? 'p' : '장';

  return (
    <>
      {/* Backdrop shown only on mobile / tablet where sidebar overlays the reading canvas */}
      <div
        className="fixed inset-0 z-30 bg-black/35 backdrop-blur-[1px] lg:hidden"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        data-testid="toc-sidebar"
        aria-label="목차 및 독서 내비게이션 사이드바"
        onClick={(e) => e.stopPropagation()}
        className="fixed inset-y-0 left-0 z-40 flex h-full w-[320px] max-w-[86vw] shrink-0 flex-col border-r shadow-2xl lg:static lg:z-10 lg:w-[300px] lg:shadow-none"
        style={{
          backgroundColor: 'var(--reader-surface)',
          borderColor: 'var(--reader-border)',
          color: 'var(--reader-ink)',
        }}
      >
        {/* Sidebar Header */}
        <div
          className="flex items-center justify-between border-b px-4 py-3.5"
          style={{ borderColor: 'var(--reader-border)' }}
        >
          <div className="min-w-0">
            <h2 className="truncate font-editorial-serif text-sm font-semibold">{book.title}</h2>
            <p className="font-mono-tabular mt-0.5 truncate text-[11px]" style={{ color: 'var(--reader-ink-muted)' }}>
              {book.author} · {book.format === 'PDF' ? `${book.chapters.length}페이지` : `${book.chapters.length}장`} · 목차 {indexedTocEntries.length}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="목차 사이드바 닫기"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-opacity hover:opacity-75"
            style={{ color: 'var(--reader-ink-muted)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Segmented Navigation Tabs */}
        <div
          className="grid grid-cols-3 gap-1 border-b px-3 py-2"
          style={{ borderColor: 'var(--reader-border)' }}
          role="tablist"
          aria-label="독서 탐색 탭"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'toc'}
            onClick={() => onTabChange('toc')}
            className="flex items-center justify-center gap-1 rounded-lg py-1.5 text-xs font-medium transition-colors whitespace-nowrap"
            style={{
              backgroundColor:
                activeTab === 'toc' ? 'var(--reader-surface-muted)' : 'transparent',
              color: activeTab === 'toc' ? 'var(--reader-ink)' : 'var(--reader-ink-muted)',
            }}
          >
            <List className="h-3.5 w-3.5" aria-hidden="true" />
            목차
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'bookmarks'}
            onClick={() => onTabChange('bookmarks')}
            className="flex items-center justify-center gap-1 rounded-lg py-1.5 text-xs font-medium transition-colors whitespace-nowrap"
            style={{
              backgroundColor:
                activeTab === 'bookmarks' ? 'var(--reader-surface-muted)' : 'transparent',
              color: activeTab === 'bookmarks' ? 'var(--reader-ink)' : 'var(--reader-ink-muted)',
            }}
          >
            <BookmarkIcon className="h-3.5 w-3.5" aria-hidden="true" />
            북마크 ({bookmarks.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'highlights'}
            onClick={() => onTabChange('highlights')}
            className="flex items-center justify-center gap-1 rounded-lg py-1.5 text-xs font-medium transition-colors whitespace-nowrap"
            style={{
              backgroundColor:
                activeTab === 'highlights' ? 'var(--reader-surface-muted)' : 'transparent',
              color: activeTab === 'highlights' ? 'var(--reader-ink)' : 'var(--reader-ink-muted)',
            }}
          >
            <Highlighter className="h-3.5 w-3.5" aria-hidden="true" />
            밑줄 ({highlights.length})
          </button>
        </div>

        {/* TOC Quick Filter & Manual Edit Toggle */}
        {activeTab === 'toc' && (indexedTocEntries.length > 2 || onUpdateBookToc) && (
          <div
            className="flex items-center gap-2 border-b px-3 py-2.5"
            style={{ borderColor: 'var(--reader-border)' }}
          >
            {indexedTocEntries.length > 2 ? (
              <div className="relative flex-1 min-w-0">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
                  style={{ color: 'var(--reader-ink-muted)' }}
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={tocFilter}
                  onChange={(e) => setTocFilter(e.target.value)}
                  placeholder="목차 챕터 필터…"
                  aria-label="목차 챕터 필터"
                  className="h-8 w-full rounded-md border pl-8 pr-2.5 text-xs focus:outline-none"
                  style={{
                    backgroundColor: 'var(--reader-bg)',
                    borderColor: 'var(--reader-border)',
                    color: 'var(--reader-ink)',
                  }}
                />
              </div>
            ) : (
              <span className="flex-1 text-[11px]" style={{ color: 'var(--reader-ink-muted)' }}>
                목차 항목 관리
              </span>
            )}

            {onUpdateBookToc && (
              <button
                type="button"
                data-testid="toggle-toc-edit-btn"
                aria-pressed={isEditingToc}
                onClick={() => {
                  setIsEditingToc((prev) => !prev);
                  setEditingEntryId(null);
                  setTocEditError(null);
                }}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border px-2.5 text-xs font-medium transition-colors whitespace-nowrap"
                style={{
                  borderColor: isEditingToc ? 'var(--reader-accent)' : 'var(--reader-border)',
                  backgroundColor: isEditingToc ? 'var(--reader-surface-muted)' : 'transparent',
                  color: isEditingToc ? 'var(--reader-accent)' : 'var(--reader-ink)',
                }}
              >
                <Pencil className="h-3 w-3" aria-hidden="true" />
                <span>{isEditingToc ? '완료' : '편집'}</span>
              </button>
            )}
          </div>
        )}

        {/* Inline Add TOC Entry Form (shown in edit mode) */}
        {activeTab === 'toc' && isEditingToc && onUpdateBookToc && (
          <div
            data-testid="toc-add-form"
            className="border-b px-3 py-3 space-y-2"
            style={{
              borderColor: 'var(--reader-border)',
              backgroundColor: 'var(--reader-bg)',
            }}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold" style={{ color: 'var(--reader-ink)' }}>
                새 목차 항목 추가
              </span>
              <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--reader-ink-muted)' }}>
                현재 {currentChapterIndex + 1}/{maxPages}
                {unitLabel}
              </span>
            </div>

            <input
              type="text"
              data-testid="toc-add-title-input"
              value={newTocTitle}
              onChange={(e) => {
                setNewTocTitle(e.target.value);
                if (tocEditError) setTocEditError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddTocSubmit();
                }
              }}
              placeholder="목차 제목 (예: 제 1장 서론)"
              aria-label="새 목차 제목"
              className="h-8 w-full rounded-md border px-2.5 text-xs focus:outline-none"
              style={{
                backgroundColor: 'var(--reader-surface)',
                borderColor: 'var(--reader-border)',
                color: 'var(--reader-ink)',
              }}
            />

            <div className="flex items-center gap-1.5">
              <label className="flex items-center gap-1 text-[11px] shrink-0" style={{ color: 'var(--reader-ink-muted)' }}>
                <span>{book.format === 'PDF' ? '쪽' : '장'}</span>
                <input
                  type="number"
                  min={1}
                  max={maxPages}
                  data-testid="toc-add-page-input"
                  value={newTocPage}
                  onChange={(e) => setNewTocPage(e.target.value)}
                  aria-label="목차 이동 페이지"
                  className="font-mono-tabular h-8 w-14 rounded-md border px-1.5 text-center text-xs focus:outline-none"
                  style={{
                    backgroundColor: 'var(--reader-surface)',
                    borderColor: 'var(--reader-border)',
                    color: 'var(--reader-ink)',
                  }}
                />
              </label>

              <select
                data-testid="toc-add-level-select"
                value={newTocLevel}
                onChange={(e) => setNewTocLevel(Number(e.target.value))}
                aria-label="목차 계층 단계"
                className="h-8 flex-1 min-w-0 rounded-md border px-2 text-xs focus:outline-none"
                style={{
                  backgroundColor: 'var(--reader-surface)',
                  borderColor: 'var(--reader-border)',
                  color: 'var(--reader-ink)',
                }}
              >
                <option value={0}>대제목</option>
                <option value={1}>소제목</option>
                <option value={2}>세부 항목</option>
              </select>

              <button
                type="button"
                data-testid="toc-add-submit-btn"
                onClick={handleAddTocSubmit}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-2.5 text-xs font-medium text-white transition-opacity hover:opacity-90 whitespace-nowrap"
                style={{ backgroundColor: '#245A45' }}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>추가</span>
              </button>
            </div>

            {tocEditError && (
              <p className="text-[11px] text-[#B83B4A]" role="alert">
                {tocEditError}
              </p>
            )}
          </div>
        )}

        {/* Sidebar Body */}
        <div className="flex-1 overflow-y-auto px-3 py-3">
          {activeTab === 'toc' && (
            <nav aria-label="책 목차">
              {filteredToc.length === 0 ? (
                <p className="py-10 text-center text-xs" style={{ color: 'var(--reader-ink-muted)' }}>
                  {tocFilter.trim()
                    ? `“${tocFilter}”와 일치하는 목차가 없습니다.`
                    : '등록된 목차가 없습니다. 상단의 편집 버튼을 눌러 목차를 추가해 보세요.'}
                </p>
              ) : (
                <ul className="space-y-0.5" data-testid="toc-list">
                  {filteredToc.map(({ entry, orderNumber }) => {
                    const isActiveChapter =
                      entry.chapterIndex === currentChapterIndex && !entry.paragraphId;
                    const indentPadding =
                      entry.level === 2 ? 'pl-8' : entry.level === 1 ? 'pl-5' : 'pl-2.5';
                    const chapterSubtitle =
                      entry.level === 0 && !entry.paragraphId
                        ? book.chapters[entry.chapterIndex]?.subtitle
                        : undefined;
                    const isRowEditing = isEditingToc && editingEntryId === entry.id;

                    if (isRowEditing) {
                      return (
                        <li
                          key={entry.id}
                          className="rounded-lg border p-2 space-y-1.5"
                          style={{
                            borderColor: 'var(--reader-accent)',
                            backgroundColor: 'var(--reader-bg)',
                          }}
                        >
                          <input
                            type="text"
                            data-testid="toc-inline-title-input"
                            value={editingEntryTitle}
                            onChange={(e) => setEditingEntryTitle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleSaveInlineEdit(entry.id);
                              } else if (e.key === 'Escape') {
                                setEditingEntryId(null);
                              }
                            }}
                            aria-label="목차 제목 수정"
                            className="h-7 w-full rounded border px-2 text-xs focus:outline-none"
                            style={{
                              backgroundColor: 'var(--reader-surface)',
                              borderColor: 'var(--reader-border)',
                              color: 'var(--reader-ink)',
                            }}
                          />
                          <div className="flex items-center justify-between gap-2">
                            <label className="flex items-center gap-1 text-[11px]" style={{ color: 'var(--reader-ink-muted)' }}>
                              <span>{book.format === 'PDF' ? '쪽' : '장'}</span>
                              <input
                                type="number"
                                min={1}
                                max={maxPages}
                                data-testid="toc-inline-page-input"
                                value={editingEntryPage}
                                onChange={(e) => setEditingEntryPage(e.target.value)}
                                aria-label="목차 페이지 수정"
                                className="font-mono-tabular h-7 w-14 rounded border px-1.5 text-center text-xs focus:outline-none"
                                style={{
                                  backgroundColor: 'var(--reader-surface)',
                                  borderColor: 'var(--reader-border)',
                                  color: 'var(--reader-ink)',
                                }}
                              />
                            </label>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                data-testid="toc-inline-save-btn"
                                onClick={() => handleSaveInlineEdit(entry.id)}
                                aria-label="목차 수정 저장"
                                className="inline-flex h-7 items-center gap-1 rounded px-2 text-[11px] font-medium text-white"
                                style={{ backgroundColor: '#245A45' }}
                              >
                                <Check className="h-3 w-3" />
                                저장
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingEntryId(null)}
                                aria-label="목차 수정 취소"
                                className="inline-flex h-7 items-center rounded border px-2 text-[11px]"
                                style={{
                                  borderColor: 'var(--reader-border)',
                                  color: 'var(--reader-ink-muted)',
                                }}
                              >
                                취소
                              </button>
                            </div>
                          </div>
                        </li>
                      );
                    }

                    return (
                      <li key={entry.id} className="group flex items-center gap-1">
                        <button
                          type="button"
                          aria-current={isActiveChapter ? 'location' : undefined}
                          onClick={() => handleTocClick(entry.chapterIndex, entry.paragraphId)}
                          className={`flex min-w-0 flex-1 items-start justify-between gap-2 rounded-lg py-2 pr-2 text-left transition-colors ${indentPadding}`}
                          style={{
                            backgroundColor: isActiveChapter
                              ? 'var(--reader-surface-muted)'
                              : 'transparent',
                            color: isActiveChapter
                              ? 'var(--reader-accent)'
                              : entry.level > 0
                                ? 'var(--reader-ink-muted)'
                                : 'var(--reader-ink)',
                          }}
                        >
                          <div className="flex min-w-0 items-start gap-2">
                            {orderNumber !== null ? (
                              <span className="font-mono-tabular mt-0.5 text-[11px] opacity-55 shrink-0">
                                {String(orderNumber).padStart(2, '0')}
                              </span>
                            ) : (
                              <span
                                aria-hidden="true"
                                className="mt-1.5 h-1 w-1 shrink-0 rounded-full opacity-55"
                                style={{ backgroundColor: 'currentColor' }}
                              />
                            )}
                            <div className="min-w-0">
                              <div
                                className={`leading-snug ${
                                  entry.level === 0
                                    ? 'text-[13px] font-medium'
                                    : 'text-xs font-normal'
                                }`}
                              >
                                {entry.title}
                              </div>
                              {!isEditingToc && chapterSubtitle && (
                                <p
                                  className="mt-0.5 line-clamp-1 text-[11px]"
                                  style={{ color: 'var(--reader-ink-muted)' }}
                                >
                                  {chapterSubtitle}
                                </p>
                              )}
                            </div>
                          </div>

                          {entry.pageNumber !== undefined && (
                            <span
                              className="font-mono-tabular mt-0.5 shrink-0 text-[11px]"
                              style={{ color: 'var(--reader-ink-muted)' }}
                            >
                              {entry.pageNumber}p
                            </span>
                          )}
                        </button>

                        {isEditingToc && onUpdateBookToc && (
                          <div className="flex shrink-0 items-center gap-0.5 pr-0.5">
                            <button
                              type="button"
                              disabled={entry.level === 0}
                              onClick={() => handleShiftLevel(entry.id, -1)}
                              aria-label={`${entry.title} 상위 단계로`}
                              title="상위 단계로 내어쓰기"
                              className="flex h-6 w-6 items-center justify-center rounded disabled:opacity-25 hover:opacity-100 opacity-75"
                              style={{ color: 'var(--reader-ink-muted)' }}
                            >
                              <ChevronLeft className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={entry.level >= 2}
                              onClick={() => handleShiftLevel(entry.id, 1)}
                              aria-label={`${entry.title} 하위 단계로`}
                              title="하위 단계로 들여쓰기"
                              className="flex h-6 w-6 items-center justify-center rounded disabled:opacity-25 hover:opacity-100 opacity-75"
                              style={{ color: 'var(--reader-ink-muted)' }}
                            >
                              <ChevronRight className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              data-testid="toc-item-edit-btn"
                              onClick={() => handleStartInlineEdit(entry)}
                              aria-label={`${entry.title} 수정`}
                              title="제목 및 페이지 수정"
                              className="flex h-6 w-6 items-center justify-center rounded hover:opacity-100 opacity-75"
                              style={{ color: 'var(--reader-ink-muted)' }}
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              data-testid="toc-item-delete-btn"
                              onClick={() => handleRemoveEntry(entry.id)}
                              aria-label={`${entry.title} 삭제`}
                              title="목차 항목 삭제"
                              className="flex h-6 w-6 items-center justify-center rounded hover:text-[#B83B4A] opacity-75"
                              style={{ color: 'var(--reader-ink-muted)' }}
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </nav>
          )}

          {activeTab === 'bookmarks' && (
            <div>
              {bookmarks.length === 0 ? (
                <div className="py-12 text-center">
                  <p className="text-sm font-medium">저장된 북마크가 없습니다.</p>
                  <p className="mt-1.5 text-xs" style={{ color: 'var(--reader-ink-muted)' }}>
                    상단의 북마크 버튼을 눌러 현재 장을 표시해 두세요.
                  </p>
                </div>
              ) : (
                <ul className="space-y-2.5">
                  {bookmarks.map((bm) => (
                    <li
                      key={bm.id}
                      className="rounded-lg border p-3"
                      style={{
                        borderColor: 'var(--reader-border)',
                        backgroundColor: 'var(--reader-bg)',
                      }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => handleTocClick(bm.chapterIndex)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="text-xs font-semibold" style={{ color: 'var(--reader-accent)' }}>
                            {bm.chapterTitle}
                          </div>
                          <p
                            className="mt-1 line-clamp-2 text-xs leading-relaxed"
                            style={{ color: 'var(--reader-ink-muted)' }}
                          >
                            {bm.excerpt}
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteBookmark(bm.id)}
                          aria-label={`${bm.chapterTitle} 북마크 삭제`}
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md opacity-70 hover:opacity-100"
                          style={{ color: 'var(--reader-ink-muted)' }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {activeTab === 'highlights' && (
            <div>
              {highlights.length === 0 ? (
                <div className="py-12 text-center">
                  <p className="text-sm font-medium">아직 남긴 하이라이트가 없습니다.</p>
                  <p className="mt-1.5 text-xs leading-relaxed" style={{ color: 'var(--reader-ink-muted)' }}>
                    본문의 문구를 드래그하거나 문단 오른쪽의 하이라이트 버튼을 눌러 색상과 메모를 남겨 보세요.
                  </p>
                </div>
              ) : (
                <ul className="space-y-3">
                  {highlights.map((hl) => {
                    const colorMeta = HIGHLIGHT_COLOR_META[hl.color];
                    const hlStyle = resolveAnnotationStyle(hl);
                    const styleMeta = ANNOTATION_STYLE_META[hlStyle];
                    const chIdx =
                      hl.pdfPageNumber !== undefined
                        ? Math.max(0, Math.min(book.chapters.length - 1, hl.pdfPageNumber - 1))
                        : getChapterIndexById(hl.chapterId);
                    const chTitle = getChapterTitleById(hl.chapterId) || `${chIdx + 1}페이지`;
                    return (
                      <li
                        key={hl.id}
                        className="rounded-lg border p-3.5"
                        style={{
                          borderColor: 'var(--reader-border)',
                          backgroundColor: 'var(--reader-bg)',
                        }}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: colorMeta.swatch }}
                              aria-hidden="true"
                            />
                            {hlStyle === 'important' && (
                              <Star
                                className="h-3 w-3 shrink-0 text-[#C44662]"
                                fill="currentColor"
                                aria-hidden="true"
                              />
                            )}
                            <span className="font-medium shrink-0">{styleMeta.shortLabel}</span>
                            <span aria-hidden="true" style={{ color: 'var(--reader-ink-muted)' }}>
                              ·
                            </span>
                            <span className="truncate" style={{ color: 'var(--reader-ink-muted)' }}>
                              {chTitle}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                handleTocClick(chIdx, hl.paragraphId);
                                onEditHighlight(hl);
                              }}
                              className="rounded px-1.5 py-0.5 text-[11px] font-medium hover:underline"
                              style={{ color: 'var(--reader-accent)' }}
                            >
                              편집
                            </button>
                            {confirmDeleteId === hl.id ? (
                              <button
                                type="button"
                                onClick={() => {
                                  onDeleteHighlight(hl.id);
                                  setConfirmDeleteId(null);
                                }}
                                className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-[#B83B4A]"
                              >
                                삭제 확인
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(hl.id)}
                                aria-label="하이라이트 삭제"
                                className="flex h-6 w-6 items-center justify-center rounded opacity-70 hover:opacity-100"
                                style={{ color: 'var(--reader-ink-muted)' }}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleTocClick(chIdx, hl.paragraphId)}
                          className="mt-2 block w-full text-left"
                        >
                          <p className="font-editorial-serif text-sm leading-relaxed">
                            “{hl.selectedText}”
                          </p>
                          {hl.note && (
                            <p
                              className="mt-2 rounded-md px-2.5 py-2 text-xs leading-relaxed"
                              style={{
                                backgroundColor: 'var(--reader-surface-muted)',
                                color: 'var(--reader-ink)',
                              }}
                            >
                              {hl.note}
                            </p>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
