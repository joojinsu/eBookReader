import { useEffect, useMemo, useRef, useState } from 'react';
import { BookText, Check, Download, FileText, X } from 'lucide-react';
import type { Book, Chapter, Paragraph } from '../types/ebook';
import {
  downloadTextFile,
  formatCurrentPageText,
  formatFullBookText,
  type TextExportFormat,
} from '../utils/bookTextExport';

interface TextExportPopoverProps {
  open: boolean;
  book: Book;
  chapter: Chapter;
  currentPageParagraphs: Paragraph[];
  currentPageLabel: string;
  currentPageSuffix: string;
  isCurrentScopeChapter?: boolean;
  onClose: () => void;
}

export function TextExportPopover({
  open,
  book,
  chapter,
  currentPageParagraphs,
  currentPageLabel,
  currentPageSuffix,
  isCurrentScopeChapter = false,
  onClose,
}: TextExportPopoverProps) {
  const [format, setFormat] = useState<TextExportFormat>(() => {
    if (typeof window === 'undefined') return 'txt';
    try {
      const saved = window.localStorage.getItem('seojae_text_export_format');
      if (saved === 'txt' || saved === 'md') return saved;
    } catch {
      // Ignore storage access errors
    }
    return 'txt';
  });
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const noticeTimerRef = useRef<number | undefined>(undefined);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const pagePreview = useMemo(
    () =>
      open
        ? formatCurrentPageText(book, chapter, currentPageParagraphs, {
            format,
            pageLabel: currentPageLabel,
            fileSuffix: currentPageSuffix,
          })
        : null,
    [open, book, chapter, currentPageParagraphs, format, currentPageLabel, currentPageSuffix]
  );

  const fullPreview = useMemo(
    () => (open ? formatFullBookText(book, { format }) : null),
    [open, book, format]
  );

  useEffect(() => {
    if (!open) {
      setSavedNotice(null);
      return;
    }

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (popoverRef.current && target && popoverRef.current.contains(target)) {
        return;
      }
      if (target?.closest('[data-testid="toggle-export-text-btn"]')) {
        return;
      }
      onCloseRef.current();
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [open]);

  useEffect(() => {
    return () => {
      window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  if (!open || !pagePreview || !fullPreview) return null;

  const handleFormatChange = (next: TextExportFormat) => {
    setFormat(next);
    try {
      window.localStorage.setItem('seojae_text_export_format', next);
    } catch {
      // Ignore storage write errors
    }
  };

  const showSavedFeedback = (filename: string) => {
    setSavedNotice(`"${filename}" 저장 완료`);
    window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      setSavedNotice(null);
    }, 2600);
  };

  const handleDownloadCurrentPage = () => {
    if (!pagePreview.hasText) return;
    downloadTextFile(pagePreview.filename, pagePreview.content, format);
    showSavedFeedback(pagePreview.filename);
  };

  const handleDownloadFullBook = () => {
    if (!fullPreview.hasText) return;
    downloadTextFile(fullPreview.filename, fullPreview.content, format);
    showSavedFeedback(fullPreview.filename);
  };

  const isPdf = book.format === 'PDF';
  const unitLabel = isPdf ? '페이지' : '장';
  const fullScopeSubtitle = !fullPreview.hasText
    ? '추출된 텍스트 없음 · 스캔 PDF는 OCR 실행 후 저장 가능'
    : fullPreview.skippedEmptyCount > 0
      ? `텍스트 있는 ${fullPreview.exportedSectionCount}/${fullPreview.totalSectionCount}${unitLabel} · ${fullPreview.charCount.toLocaleString()}자`
      : `전체 ${fullPreview.totalSectionCount}${unitLabel} · ${fullPreview.charCount.toLocaleString()}자`;

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="책 텍스트 저장"
      data-testid="text-export-popover"
      className="fixed right-4 top-16 z-40 w-[336px] max-w-[calc(100vw-2rem)] rounded-2xl border p-4 shadow-2xl sm:right-6"
      style={{
        backgroundColor: 'var(--reader-surface)',
        borderColor: 'var(--reader-border)',
        color: 'var(--reader-ink)',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">텍스트 파일 저장</h2>
          <p className="mt-0.5 text-[11px]" style={{ color: 'var(--reader-ink-muted)' }}>
            현재 보고 있는 페이지 또는 책 전체 본문을 저장합니다.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="텍스트 저장 메뉴 닫기"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-opacity hover:opacity-75"
          style={{ color: 'var(--reader-ink-muted)' }}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Format Toggle (.txt vs .md) */}
      <div className="mt-3 flex items-center justify-between gap-2">
        <span className="text-xs font-medium" style={{ color: 'var(--reader-ink-muted)' }}>
          파일 형식
        </span>
        <div
          role="group"
          aria-label="텍스트 저장 파일 형식 선택"
          className="flex items-center rounded-lg border p-0.5 text-[11px]"
          style={{
            borderColor: 'var(--reader-border)',
            backgroundColor: 'var(--reader-bg)',
          }}
        >
          <button
            type="button"
            data-testid="export-format-txt"
            aria-pressed={format === 'txt'}
            onClick={() => handleFormatChange('txt')}
            className="rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap"
            style={{
              backgroundColor: format === 'txt' ? 'var(--reader-surface-muted)' : 'transparent',
              color: format === 'txt' ? 'var(--reader-accent)' : 'var(--reader-ink-muted)',
            }}
          >
            일반 텍스트 (.txt)
          </button>
          <button
            type="button"
            data-testid="export-format-md"
            aria-pressed={format === 'md'}
            onClick={() => handleFormatChange('md')}
            className="rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap"
            style={{
              backgroundColor: format === 'md' ? 'var(--reader-surface-muted)' : 'transparent',
              color: format === 'md' ? 'var(--reader-accent)' : 'var(--reader-ink-muted)',
            }}
          >
            마크다운 (.md)
          </button>
        </div>
      </div>

      {/* Export Scope Buttons */}
      <div className="mt-3.5 space-y-2">
        <button
          type="button"
          data-testid="export-current-page-btn"
          disabled={!pagePreview.hasText}
          onClick={handleDownloadCurrentPage}
          className="flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
          style={{
            borderColor: 'var(--reader-border)',
            backgroundColor: 'var(--reader-bg)',
          }}
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <FileText
              className="mt-0.5 h-4 w-4 shrink-0"
              style={{ color: 'var(--reader-accent)' }}
              aria-hidden="true"
            />
            <div className="min-w-0">
              <div className="text-xs font-semibold">
                {isCurrentScopeChapter ? '현재 페이지(장) 저장' : '현재 페이지 저장'}
              </div>
              <div
                className="mt-0.5 truncate text-[11px]"
                style={{ color: 'var(--reader-ink-muted)' }}
              >
                {pagePreview.hasText
                  ? `${currentPageLabel} · ${pagePreview.charCount.toLocaleString()}자`
                  : '현재 페이지에 추출된 텍스트 없음 (OCR 필요)'}
              </div>
            </div>
          </div>
          <Download
            className="h-3.5 w-3.5 shrink-0"
            style={{ color: 'var(--reader-ink-muted)' }}
            aria-hidden="true"
          />
        </button>

        <button
          type="button"
          data-testid="export-full-book-btn"
          disabled={!fullPreview.hasText}
          onClick={handleDownloadFullBook}
          className="flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
          style={{
            borderColor: 'var(--reader-accent)',
            backgroundColor: 'var(--reader-surface-muted)',
          }}
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <BookText
              className="mt-0.5 h-4 w-4 shrink-0"
              style={{ color: 'var(--reader-accent)' }}
              aria-hidden="true"
            />
            <div className="min-w-0">
              <div className="text-xs font-semibold" style={{ color: 'var(--reader-accent)' }}>
                전체 책 텍스트 저장
              </div>
              <div
                className="mt-0.5 truncate text-[11px]"
                style={{ color: 'var(--reader-ink-muted)' }}
              >
                {fullScopeSubtitle}
              </div>
            </div>
          </div>
          <Download
            className="h-3.5 w-3.5 shrink-0"
            style={{ color: 'var(--reader-accent)' }}
            aria-hidden="true"
          />
        </button>
      </div>

      {savedNotice && (
        <div
          role="status"
          data-testid="export-saved-notice"
          className="mt-3 flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium"
          style={{
            backgroundColor: 'var(--reader-surface-muted)',
            color: 'var(--reader-accent)',
          }}
        >
          <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{savedNotice}</span>
        </div>
      )}
    </div>
  );
}
