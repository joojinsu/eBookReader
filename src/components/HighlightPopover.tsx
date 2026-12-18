import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Highlighter,
  MessageSquarePlus,
  Play,
  Star,
  Trash2,
  Underline,
  Volume2,
  X,
} from 'lucide-react';
import {
  HIGHLIGHT_COLOR_META,
  type AnnotationStyle,
  type Highlight,
  type HighlightColor,
  type PdfHighlightRect,
} from '../types/ebook';
import {
  ANNOTATION_STYLE_META,
  copyTextToClipboard,
  resolveAnnotationStyle,
} from '../utils/pdfAnnotations';

export interface SelectionDraft {
  paragraphId: string;
  startOffset: number;
  endOffset: number;
  selectedText: string;
  anchorTop: number;
  anchorLeft: number;
  openNoteImmediately?: boolean;
  isMultiParagraph?: boolean;
  pdfPageNumber?: number;
  pdfRects?: PdfHighlightRect[];
}

interface HighlightPopoverProps {
  draft: SelectionDraft | null;
  editingHighlight: Highlight | null;
  anchorPosition: { top: number; left: number } | null;
  onCreateHighlight: (color: HighlightColor, note: string, style: AnnotationStyle) => void;
  onUpdateHighlight: (
    id: string,
    color: HighlightColor,
    note: string,
    style: AnnotationStyle,
    closeAfter?: boolean
  ) => void;
  onDeleteHighlight: (id: string) => void;
  onSpeakSelection?: (text: string) => void;
  onSpeakFromHere?: () => void;
  onClose: () => void;
}

const COLORS: HighlightColor[] = ['amber', 'sage', 'sky', 'rose'];

export function HighlightPopover({
  draft,
  editingHighlight,
  anchorPosition,
  onCreateHighlight,
  onUpdateHighlight,
  onDeleteHighlight,
  onSpeakSelection,
  onSpeakFromHere,
  onClose,
}: HighlightPopoverProps) {
  const [selectedColor, setSelectedColor] = useState<HighlightColor>('amber');
  const [selectedStyle, setSelectedStyle] = useState<AnnotationStyle>('highlight');
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [copied, setCopied] = useState(false);

  const popoverRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const suppressSelectionCloseRef = useRef(false);
  const suppressTimerRef = useRef<number | undefined>(undefined);

  const isOpen = Boolean(draft || editingHighlight);
  const shouldTrackSelection = Boolean(
    draft && !editingHighlight && !noteOpen && !draft.openNoteImmediately
  );

  useEffect(() => {
    setCopied(false);
    suppressSelectionCloseRef.current = false;
    window.clearTimeout(suppressTimerRef.current);
    if (editingHighlight) {
      setSelectedColor(editingHighlight.color);
      setSelectedStyle(resolveAnnotationStyle(editingHighlight));
      setNoteText(editingHighlight.note);
      setNoteOpen(true);
    } else if (draft) {
      setSelectedColor('amber');
      setSelectedStyle('highlight');
      setNoteText('');
      setNoteOpen(Boolean(draft.openNoteImmediately));
    }
  }, [draft, editingHighlight]);

  // Dismiss immediately when clicking/tapping anywhere outside the popover
  useEffect(() => {
    if (!isOpen) return;

    const handleDocumentPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (popoverRef.current && target && popoverRef.current.contains(target)) {
        return;
      }
      const isEditableTarget =
        target !== null &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (!isEditableTarget) {
        window.getSelection()?.removeAllRanges();
      }
      onCloseRef.current();
    };

    document.addEventListener('pointerdown', handleDocumentPointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', handleDocumentPointerDown, true);
    };
  }, [isOpen]);

  // Dismiss automatically when the text selection disappears (unless composing a note or clicking inside)
  useEffect(() => {
    if (!shouldTrackSelection) return;
    let recheckTimer: number | undefined;

    const isComposingInsidePopover = () => {
      const active = document.activeElement as HTMLElement | null;
      if (!active || !popoverRef.current || !popoverRef.current.contains(active)) return false;
      return active.tagName === 'TEXTAREA' || active.tagName === 'INPUT' || active.isContentEditable;
    };

    const handleSelectionChange = () => {
      if (suppressSelectionCloseRef.current || isComposingInsidePopover()) return;

      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.toString().trim().length === 0) {
        window.clearTimeout(recheckTimer);
        recheckTimer = window.setTimeout(() => {
          if (suppressSelectionCloseRef.current || isComposingInsidePopover()) return;
          const latest = window.getSelection();
          if (!latest || latest.isCollapsed || latest.toString().trim().length === 0) {
            onCloseRef.current();
          }
        }, 0);
      }
    };

    document.addEventListener('selectionchange', handleSelectionChange);
    return () => {
      window.clearTimeout(recheckTimer);
      document.removeEventListener('selectionchange', handleSelectionChange);
    };
  }, [shouldTrackSelection]);

  useEffect(() => {
    return () => {
      window.clearTimeout(suppressTimerRef.current);
    };
  }, []);

  if (!draft && !editingHighlight) return null;

  const quote = editingHighlight?.selectedText ?? draft?.selectedText ?? '';
  const pos = anchorPosition ?? {
    top: draft?.anchorTop ?? 160,
    left: draft?.anchorLeft ?? 320,
  };

  const isMultiParagraph = Boolean(draft?.isMultiParagraph && !editingHighlight);
  const clampedLeft =
    typeof window !== 'undefined'
      ? Math.max(16, Math.min(window.innerWidth - 420, pos.left - 202))
      : pos.left;
  const clampedTop =
    typeof window !== 'undefined'
      ? Math.max(72, Math.min(window.innerHeight - (noteOpen ? 360 : 148), pos.top))
      : pos.top;

  const armSelectionCloseGuard = () => {
    suppressSelectionCloseRef.current = true;
    window.clearTimeout(suppressTimerRef.current);
    suppressTimerRef.current = window.setTimeout(() => {
      suppressSelectionCloseRef.current = false;
    }, 250);
  };

  const handleCopy = async () => {
    armSelectionCloseGuard();
    const ok = await copyTextToClipboard(quote);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleStyleClick = (style: AnnotationStyle) => {
    setSelectedStyle(style);
    const nextColor: HighlightColor =
      style === 'important' && !editingHighlight && selectedColor === 'amber'
        ? 'rose'
        : selectedColor;
    if (nextColor !== selectedColor) {
      setSelectedColor(nextColor);
    }

    if (editingHighlight) {
      onUpdateHighlight(editingHighlight.id, nextColor, noteText, style, false);
    } else if (!noteOpen) {
      onCreateHighlight(nextColor, '', style);
    }
  };

  const handleColorClick = (color: HighlightColor) => {
    setSelectedColor(color);
    if (editingHighlight) {
      onUpdateHighlight(editingHighlight.id, color, noteText, selectedStyle, false);
    } else if (!noteOpen) {
      onCreateHighlight(color, '', selectedStyle);
    }
  };

  const handleSaveNote = () => {
    if (editingHighlight) {
      onUpdateHighlight(editingHighlight.id, selectedColor, noteText.trim(), selectedStyle, true);
    } else {
      onCreateHighlight(selectedColor, noteText.trim(), selectedStyle);
    }
  };

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={editingHighlight ? '표시 및 설명 편집' : '텍스트 복사, 읽기, 밑줄, 중요표시 및 설명 추가'}
      data-testid="highlight-popover"
      className="fixed z-50 w-[404px] max-w-[calc(100vw-2rem)] rounded-xl border p-3.5 shadow-2xl"
      style={{
        top: `${clampedTop}px`,
        left: `${clampedLeft}px`,
        backgroundColor: 'var(--reader-surface)',
        borderColor: 'var(--reader-border)',
        color: 'var(--reader-ink)',
      }}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => {
        e.stopPropagation();
        armSelectionCloseGuard();
      }}
    >
      {isMultiParagraph ? (
        <div>
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="popover-copy-btn"
                onClick={() => void handleCopy()}
                aria-label="선택한 텍스트 복사"
                className="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition-colors whitespace-nowrap"
                style={{
                  borderColor: copied ? 'var(--reader-accent)' : 'var(--reader-border)',
                  backgroundColor: copied ? 'var(--reader-surface-muted)' : 'transparent',
                  color: copied ? 'var(--reader-accent)' : 'var(--reader-ink)',
                }}
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>{copied ? '복사됨' : '복사'}</span>
              </button>

              {onSpeakSelection && (
                <button
                  type="button"
                  data-testid="popover-speak-btn"
                  onClick={() => onSpeakSelection(quote)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-white transition-opacity hover:opacity-90 whitespace-nowrap"
                  style={{ backgroundColor: 'var(--reader-accent)' }}
                >
                  <Volume2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>선택 읽기</span>
                </button>
              )}

              {onSpeakFromHere && (
                <button
                  type="button"
                  data-testid="popover-speak-from-here-btn"
                  onClick={onSpeakFromHere}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition-colors whitespace-nowrap"
                  style={{
                    borderColor: 'var(--reader-border)',
                    backgroundColor: 'var(--reader-surface-muted)',
                    color: 'var(--reader-ink)',
                  }}
                >
                  <Play className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>여기서부터 읽기</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="선택 도구 닫기"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-opacity hover:opacity-75"
              style={{ color: 'var(--reader-ink-muted)' }}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <p
            className="mt-2 line-clamp-2 rounded-md px-2.5 py-1.5 text-[11px] leading-relaxed"
            style={{
              backgroundColor: 'var(--reader-surface-muted)',
              color: 'var(--reader-ink-muted)',
            }}
          >
            여러 문단 선택됨 · 형광펜/밑줄은 한 문단 안에서 지정할 수 있습니다.
          </p>
        </div>
      ) : (
      <>
      {/* Row 1: Primary Quick Actions (Copy, Speak, Highlight, Underline, Important) */}
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="표시 도구">
          <button
            type="button"
            data-testid="popover-copy-btn"
            onClick={() => void handleCopy()}
            aria-label="선택한 텍스트 복사"
            className="inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors whitespace-nowrap"
            style={{
              borderColor: copied ? 'var(--reader-accent)' : 'var(--reader-border)',
              backgroundColor: copied ? 'var(--reader-surface-muted)' : 'transparent',
              color: copied ? 'var(--reader-accent)' : 'var(--reader-ink)',
            }}
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{copied ? '복사됨' : '복사'}</span>
          </button>

          {onSpeakSelection && (
            <button
              type="button"
              data-testid="popover-speak-btn"
              onClick={() => onSpeakSelection(quote)}
              aria-label="선택한 텍스트 읽어주기"
              title="선택한 텍스트만 읽어주기"
              className="inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors whitespace-nowrap"
              style={{
                borderColor: 'var(--reader-border)',
                backgroundColor: 'transparent',
                color: 'var(--reader-ink)',
              }}
            >
              <Volume2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>읽기</span>
            </button>
          )}

          <button
            type="button"
            data-testid="popover-style-highlight"
            aria-pressed={selectedStyle === 'highlight'}
            onClick={() => handleStyleClick('highlight')}
            title={ANNOTATION_STYLE_META.highlight.description}
            className="inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors whitespace-nowrap"
            style={{
              borderColor:
                selectedStyle === 'highlight' ? 'var(--reader-accent)' : 'var(--reader-border)',
              backgroundColor:
                selectedStyle === 'highlight' ? 'var(--reader-surface-muted)' : 'transparent',
              color:
                selectedStyle === 'highlight' ? 'var(--reader-accent)' : 'var(--reader-ink)',
            }}
          >
            <Highlighter className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>형광펜</span>
          </button>

          <button
            type="button"
            data-testid="popover-style-underline"
            aria-pressed={selectedStyle === 'underline'}
            onClick={() => handleStyleClick('underline')}
            title={ANNOTATION_STYLE_META.underline.description}
            className="inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors whitespace-nowrap"
            style={{
              borderColor:
                selectedStyle === 'underline' ? 'var(--reader-accent)' : 'var(--reader-border)',
              backgroundColor:
                selectedStyle === 'underline' ? 'var(--reader-surface-muted)' : 'transparent',
              color:
                selectedStyle === 'underline' ? 'var(--reader-accent)' : 'var(--reader-ink)',
            }}
          >
            <Underline className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>밑줄</span>
          </button>

          <button
            type="button"
            data-testid="popover-style-important"
            aria-pressed={selectedStyle === 'important'}
            onClick={() => handleStyleClick('important')}
            title={ANNOTATION_STYLE_META.important.description}
            className="inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors whitespace-nowrap"
            style={{
              borderColor:
                selectedStyle === 'important' ? '#C44662' : 'var(--reader-border)',
              backgroundColor:
                selectedStyle === 'important' ? 'var(--reader-surface-muted)' : 'transparent',
              color: selectedStyle === 'important' ? '#C44662' : 'var(--reader-ink)',
            }}
          >
            <Star
              className="h-3.5 w-3.5 shrink-0"
              fill={selectedStyle === 'important' ? 'currentColor' : 'none'}
              aria-hidden="true"
            />
            <span>중요</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="표시 도구 닫기"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-opacity hover:opacity-75"
          style={{ color: 'var(--reader-ink-muted)' }}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Row 2: Color Swatches + Note/Explanation Toggle or Delete */}
      <div
        className="mt-2.5 flex items-center justify-between gap-2 border-t pt-2.5"
        style={{ borderColor: 'var(--reader-border)' }}
      >
        <div className="flex items-center gap-1.5" role="group" aria-label="표시 색상 선택">
          {COLORS.map((color) => {
            const meta = HIGHLIGHT_COLOR_META[color];
            const isSelected = selectedColor === color;
            return (
              <button
                key={color}
                type="button"
                onClick={() => handleColorClick(color)}
                aria-label={`${meta.label} 색상`}
                title={`${meta.label} 색상으로 적용`}
                className="flex h-6 w-6 items-center justify-center rounded-full border transition-transform hover:scale-105"
                style={{
                  backgroundColor: meta.swatch,
                  borderColor: isSelected ? 'var(--reader-ink)' : meta.border,
                  borderWidth: isSelected ? '2px' : '1px',
                }}
              >
                {isSelected && <Check className="h-3 w-3 text-[#1A1918]" />}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          {!editingHighlight && !draft?.pdfPageNumber && onSpeakFromHere && (
            <button
              type="button"
              data-testid="popover-speak-from-here-btn"
              onClick={onSpeakFromHere}
              title="이 위치부터 이어서 읽어주기"
              className="inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors whitespace-nowrap"
              style={{
                borderColor: 'var(--reader-border)',
                backgroundColor: 'transparent',
                color: 'var(--reader-ink)',
              }}
            >
              <Play className="h-3 w-3" aria-hidden="true" />
              <span>여기서부터</span>
            </button>
          )}

          {!noteOpen && !editingHighlight && (
            <button
              type="button"
              data-testid="popover-open-note-btn"
              onClick={() => setNoteOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors whitespace-nowrap"
              style={{
                borderColor: 'var(--reader-border)',
                backgroundColor: 'var(--reader-surface-muted)',
                color: 'var(--reader-ink)',
              }}
            >
              <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
              설명 쓰기
            </button>
          )}

          {editingHighlight && (
            <button
              type="button"
              onClick={() => onDeleteHighlight(editingHighlight.id)}
              aria-label="표시 삭제"
              title="표시 삭제"
              className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-[#B83B4A] transition-colors hover:bg-[#B83B4A]/10 whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              삭제
            </button>
          )}
        </div>
      </div>

      {/* Selected Phrase Preview & Explanation / Note Composer */}
      {noteOpen && (
        <div className="mt-3 border-t pt-3" style={{ borderColor: 'var(--reader-border)' }}>
          <p
            className="line-clamp-2 rounded-md px-2.5 py-1.5 text-xs leading-relaxed"
            style={{
              backgroundColor: 'var(--reader-surface-muted)',
              color: 'var(--reader-ink-muted)',
            }}
          >
            “{quote}”
          </p>

          <label
            htmlFor="highlight-memo-textarea"
            className="mt-2.5 block text-xs font-medium"
            style={{ color: 'var(--reader-ink-muted)' }}
          >
            설명 · 메모 ({ANNOTATION_STYLE_META[selectedStyle].label} ·{' '}
            {HIGHLIGHT_COLOR_META[selectedColor].label})
          </label>
          <textarea
            id="highlight-memo-textarea"
            rows={3}
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            placeholder="이 문장에 대한 설명, 요약, 또는 메모를 남겨보세요…"
            className="mt-1.5 w-full resize-none rounded-lg border px-3 py-2 text-sm leading-relaxed focus:outline-none"
            style={{
              backgroundColor: 'var(--reader-bg)',
              borderColor: 'var(--reader-border)',
              color: 'var(--reader-ink)',
            }}
          />

          <div className="mt-2.5 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-3 py-1.5 text-xs font-medium transition-opacity hover:opacity-80 whitespace-nowrap"
              style={{ color: 'var(--reader-ink-muted)' }}
            >
              취소
            </button>
            <button
              type="button"
              data-testid="popover-save-note-btn"
              onClick={handleSaveNote}
              className="rounded-lg px-3.5 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90 whitespace-nowrap"
              style={{ backgroundColor: 'var(--reader-accent)' }}
            >
              {editingHighlight ? '설명 저장' : '표시 및 설명 저장'}
            </button>
          </div>
        </div>
      )}
      </>
      )}
    </div>
  );
}
