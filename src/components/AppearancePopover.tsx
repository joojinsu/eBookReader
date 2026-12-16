import {
  AlignJustify,
  AlignLeft,
  BookOpen,
  Check,
  Minus,
  Plus,
  RotateCcw,
  ScrollText,
  X,
} from 'lucide-react';
import {
  DEFAULT_READER_SETTINGS,
  THEME_META,
  type ReaderColumnWidth,
  type ReaderFontFamily,
  type ReaderSettings,
  type ReaderTheme,
} from '../types/ebook';

interface AppearancePopoverProps {
  open: boolean;
  settings: ReaderSettings;
  onChange: (next: ReaderSettings) => void;
  onClose: () => void;
}

const FONT_OPTIONS: { id: ReaderFontFamily; label: string; sampleClass: string }[] = [
  { id: 'batang', label: '바탕 (명조)', sampleClass: 'font-reader-batang' },
  { id: 'dodum', label: '돋움 (고딕)', sampleClass: 'font-reader-dodum' },
  { id: 'classic', label: '클래식 세리프', sampleClass: 'font-reader-classic' },
];

const LINE_HEIGHT_OPTIONS: { value: number; label: string }[] = [
  { value: 1.6, label: '좁게' },
  { value: 1.85, label: '보통' },
  { value: 2.1, label: '넓게' },
];

const WIDTH_OPTIONS: { id: ReaderColumnWidth; label: string }[] = [
  { id: 'narrow', label: '좁게' },
  { id: 'medium', label: '보통' },
  { id: 'wide', label: '넓게' },
];

const THEMES: ReaderTheme[] = ['light', 'paper', 'sepia', 'dark'];

export function AppearancePopover({
  open,
  settings,
  onChange,
  onClose,
}: AppearancePopoverProps) {
  if (!open) return null;

  const update = <K extends keyof ReaderSettings>(key: K, value: ReaderSettings[K]) => {
    onChange({ ...settings, [key]: value });
  };

  const adjustFontSize = (delta: number) => {
    const clamped = Math.max(14, Math.min(28, settings.fontSize + delta));
    update('fontSize', clamped);
  };

  return (
    <div
      role="dialog"
      aria-label="보기 및 글꼴 설정"
      data-testid="appearance-popover"
      onClick={(e) => e.stopPropagation()}
      className="fixed right-4 top-16 z-50 w-[340px] max-w-[calc(100vw-2rem)] rounded-xl border p-5 shadow-2xl transition-colors duration-150"
      style={{
        backgroundColor: 'var(--reader-surface)',
        borderColor: 'var(--reader-border)',
        color: 'var(--reader-ink)',
      }}
    >
      <div
        className="flex items-center justify-between border-b pb-3"
        style={{ borderColor: 'var(--reader-border)' }}
      >
        <h2 className="text-sm font-semibold">보기 및 글꼴 설정</h2>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onChange(DEFAULT_READER_SETTINGS)}
            aria-label="보기 설정 기본값으로 초기화"
            title="기본값으로 초기화"
            className="flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:opacity-80"
            style={{ color: 'var(--reader-ink-muted)' }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="보기 설정 닫기"
            className="flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:opacity-80"
            style={{ color: 'var(--reader-ink-muted)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 1. Theme Selector (주간 / 종이 / 세피아 / 야간) */}
      <div className="mt-4">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium" style={{ color: 'var(--reader-ink-muted)' }}>
            배경 테마
          </span>
          <span className="text-xs" style={{ color: 'var(--reader-ink-muted)' }}>
            {THEME_META[settings.theme].description}
          </span>
        </div>
        <div className="mt-2.5 grid grid-cols-4 gap-2" role="radiogroup" aria-label="배경 테마 선택">
          {THEMES.map((themeId) => {
            const meta = THEME_META[themeId];
            const active = settings.theme === themeId;
            return (
              <button
                key={themeId}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => update('theme', themeId)}
                className="flex flex-col items-center gap-1.5 rounded-lg p-2 text-xs font-medium transition-all"
                style={{
                  backgroundColor: meta.previewBg,
                  color: meta.previewInk,
                  border: active
                    ? '2px solid var(--reader-accent)'
                    : `1px solid ${meta.previewBorder}`,
                }}
              >
                <span className="flex h-5 items-center justify-center font-editorial-serif text-sm font-semibold">
                  {active ? <Check className="h-4 w-4" /> : '가'}
                </span>
                <span className="whitespace-nowrap text-[11px]">{meta.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. Font Size Stepper + Slider */}
      <div
        className="mt-5 border-t pt-4"
        style={{ borderColor: 'var(--reader-border)' }}
      >
        <div className="flex items-center justify-between">
          <label
            htmlFor="font-size-slider"
            className="text-xs font-medium"
            style={{ color: 'var(--reader-ink-muted)' }}
          >
            글꼴 크기
          </label>
          <span
            data-testid="font-size-value"
            className="font-mono-tabular text-xs font-medium"
            style={{ color: 'var(--reader-ink)' }}
          >
            {settings.fontSize}px
          </span>
        </div>
        <div className="mt-2.5 flex items-center gap-3">
          <button
            type="button"
            onClick={() => adjustFontSize(-1)}
            disabled={settings.fontSize <= 14}
            aria-label="글꼴 크기 줄이기"
            className="flex h-9 w-10 shrink-0 items-center justify-center rounded-lg border text-sm font-medium transition-opacity disabled:opacity-35"
            style={{
              borderColor: 'var(--reader-border)',
              backgroundColor: 'var(--reader-surface-muted)',
              color: 'var(--reader-ink)',
            }}
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <input
            id="font-size-slider"
            type="range"
            min={14}
            max={28}
            step={1}
            value={settings.fontSize}
            onChange={(e) => update('fontSize', Number(e.target.value))}
            className="reader-slider w-full"
          />
          <button
            type="button"
            onClick={() => adjustFontSize(1)}
            disabled={settings.fontSize >= 28}
            aria-label="글꼴 크기 키우기"
            className="flex h-9 w-10 shrink-0 items-center justify-center rounded-lg border text-sm font-medium transition-opacity disabled:opacity-35"
            style={{
              borderColor: 'var(--reader-border)',
              backgroundColor: 'var(--reader-surface-muted)',
              color: 'var(--reader-ink)',
            }}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 3. Font Family */}
      <div
        className="mt-4 border-t pt-4"
        style={{ borderColor: 'var(--reader-border)' }}
      >
        <span className="text-xs font-medium" style={{ color: 'var(--reader-ink-muted)' }}>
          서체
        </span>
        <div className="mt-2 grid grid-cols-3 gap-1.5">
          {FONT_OPTIONS.map((font) => {
            const active = settings.fontFamily === font.id;
            return (
              <button
                key={font.id}
                type="button"
                aria-pressed={active}
                onClick={() => update('fontFamily', font.id)}
                className={`rounded-lg border px-2 py-2 text-xs transition-colors whitespace-nowrap ${font.sampleClass}`}
                style={{
                  borderColor: active ? 'var(--reader-accent)' : 'var(--reader-border)',
                  backgroundColor: active ? 'var(--reader-surface-muted)' : 'transparent',
                  color: 'var(--reader-ink)',
                  fontWeight: active ? 600 : 400,
                }}
              >
                {font.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 4. Line Height & Column Width */}
      <div
        className="mt-4 grid grid-cols-2 gap-3 border-t pt-4"
        style={{ borderColor: 'var(--reader-border)' }}
      >
        <div>
          <span className="text-xs font-medium" style={{ color: 'var(--reader-ink-muted)' }}>
            줄 간격
          </span>
          <div className="mt-2 flex gap-1">
            {LINE_HEIGHT_OPTIONS.map((opt) => {
              const active = Math.abs(settings.lineHeight - opt.value) < 0.05;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => update('lineHeight', opt.value)}
                  className="flex-1 rounded-md border py-1.5 text-xs transition-colors whitespace-nowrap"
                  style={{
                    borderColor: active ? 'var(--reader-accent)' : 'var(--reader-border)',
                    backgroundColor: active ? 'var(--reader-surface-muted)' : 'transparent',
                    color: 'var(--reader-ink)',
                    fontWeight: active ? 600 : 400,
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <span className="text-xs font-medium" style={{ color: 'var(--reader-ink-muted)' }}>
            본문 폭
          </span>
          <div className="mt-2 flex gap-1">
            {WIDTH_OPTIONS.map((opt) => {
              const active = settings.columnWidth === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => update('columnWidth', opt.id)}
                  className="flex-1 rounded-md border py-1.5 text-xs transition-colors whitespace-nowrap"
                  style={{
                    borderColor: active ? 'var(--reader-accent)' : 'var(--reader-border)',
                    backgroundColor: active ? 'var(--reader-surface-muted)' : 'transparent',
                    color: 'var(--reader-ink)',
                    fontWeight: active ? 600 : 400,
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 5. Layout Mode & Text Alignment */}
      <div
        className="mt-4 grid grid-cols-2 gap-3 border-t pt-4"
        style={{ borderColor: 'var(--reader-border)' }}
      >
        <div>
          <span className="text-xs font-medium" style={{ color: 'var(--reader-ink-muted)' }}>
            읽기 방식
          </span>
          <div className="mt-2 flex gap-1">
            <button
              type="button"
              aria-pressed={settings.layoutMode === 'scroll'}
              onClick={() => update('layoutMode', 'scroll')}
              className="flex flex-1 items-center justify-center gap-1 rounded-md border py-1.5 text-xs whitespace-nowrap"
              style={{
                borderColor:
                  settings.layoutMode === 'scroll' ? 'var(--reader-accent)' : 'var(--reader-border)',
                backgroundColor:
                  settings.layoutMode === 'scroll' ? 'var(--reader-surface-muted)' : 'transparent',
                color: 'var(--reader-ink)',
                fontWeight: settings.layoutMode === 'scroll' ? 600 : 400,
              }}
            >
              <ScrollText className="h-3.5 w-3.5" aria-hidden="true" />
              스크롤
            </button>
            <button
              type="button"
              aria-pressed={settings.layoutMode === 'paginated'}
              onClick={() => update('layoutMode', 'paginated')}
              className="flex flex-1 items-center justify-center gap-1 rounded-md border py-1.5 text-xs whitespace-nowrap"
              style={{
                borderColor:
                  settings.layoutMode === 'paginated'
                    ? 'var(--reader-accent)'
                    : 'var(--reader-border)',
                backgroundColor:
                  settings.layoutMode === 'paginated'
                    ? 'var(--reader-surface-muted)'
                    : 'transparent',
                color: 'var(--reader-ink)',
                fontWeight: settings.layoutMode === 'paginated' ? 600 : 400,
              }}
            >
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              페이지
            </button>
          </div>
        </div>

        <div>
          <span className="text-xs font-medium" style={{ color: 'var(--reader-ink-muted)' }}>
            문단 정렬
          </span>
          <div className="mt-2 flex gap-1">
            <button
              type="button"
              aria-pressed={settings.textAlign === 'left'}
              aria-label="왼쪽 정렬"
              onClick={() => update('textAlign', 'left')}
              className="flex flex-1 items-center justify-center gap-1 rounded-md border py-1.5 text-xs whitespace-nowrap"
              style={{
                borderColor:
                  settings.textAlign === 'left' ? 'var(--reader-accent)' : 'var(--reader-border)',
                backgroundColor:
                  settings.textAlign === 'left' ? 'var(--reader-surface-muted)' : 'transparent',
                color: 'var(--reader-ink)',
                fontWeight: settings.textAlign === 'left' ? 600 : 400,
              }}
            >
              <AlignLeft className="h-3.5 w-3.5" aria-hidden="true" />
              왼쪽
            </button>
            <button
              type="button"
              aria-pressed={settings.textAlign === 'justify'}
              aria-label="양쪽 정렬"
              onClick={() => update('textAlign', 'justify')}
              className="flex flex-1 items-center justify-center gap-1 rounded-md border py-1.5 text-xs whitespace-nowrap"
              style={{
                borderColor:
                  settings.textAlign === 'justify'
                    ? 'var(--reader-accent)'
                    : 'var(--reader-border)',
                backgroundColor:
                  settings.textAlign === 'justify' ? 'var(--reader-surface-muted)' : 'transparent',
                color: 'var(--reader-ink)',
                fontWeight: settings.textAlign === 'justify' ? 600 : 400,
              }}
            >
              <AlignJustify className="h-3.5 w-3.5" aria-hidden="true" />
              양쪽
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
