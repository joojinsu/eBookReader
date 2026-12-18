import {
  AlertCircle,
  Loader2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import {
  TTS_RATE_OPTIONS,
  type GeminiTtsVoiceOption,
  type TtsEngine,
  type TtsPlayMode,
  type TtsQueueItem,
  type TtsScope,
  type TtsSettings,
  type TtsStatus,
} from '../utils/readerTts';

interface ReaderTtsBarProps {
  open: boolean;
  status: TtsStatus;
  playMode: TtsPlayMode;
  currentItem: TtsQueueItem | null;
  currentIndex: number;
  totalItems: number;
  settings: TtsSettings;
  browserVoices: SpeechSynthesisVoice[];
  activeBrowserVoiceName?: string | null;
  browserTtsSupported: boolean;
  geminiAvailable: boolean;
  geminiVoices: GeminiTtsVoiceOption[];
  errorMessage: string | null;
  onTogglePlayPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onStop: () => void;
  onClose: () => void;
  onUpdateSettings: (patch: Partial<TtsSettings>) => void;
  onSwitchToBrowserAndResume: () => void;
  onRestartWithScope: (scope: TtsScope) => void;
}

export function ReaderTtsBar({
  open,
  status,
  playMode,
  currentItem,
  currentIndex,
  totalItems,
  settings,
  browserVoices,
  activeBrowserVoiceName,
  browserTtsSupported,
  geminiAvailable,
  geminiVoices,
  errorMessage,
  onTogglePlayPause,
  onPrev,
  onNext,
  onStop,
  onClose,
  onUpdateSettings,
  onSwitchToBrowserAndResume,
  onRestartWithScope,
}: ReaderTtsBarProps) {
  if (!open) return null;

  const isPlaying = status === 'playing';
  const isLoading = status === 'loading';
  const hasQueue = totalItems > 0;
  const modeLabel =
    playMode === 'selection'
      ? '선택 읽기'
      : settings.scope === 'continuous'
        ? '전체 연속 읽기'
        : '현재 페이지 읽기';

  const handleEngineSwitch = (nextEngine: TtsEngine) => {
    if (nextEngine === 'gemini' && !geminiAvailable) return;
    if (nextEngine === 'browser' && !browserTtsSupported) return;
    if (nextEngine !== settings.engine) {
      onUpdateSettings({ engine: nextEngine });
    }
  };

  return (
    <aside
      aria-label="음성 낭독 미니 플레이어"
      data-testid="reader-tts-bar"
      className="fixed bottom-16 left-1/2 z-40 w-[min(740px,calc(100vw-1.5rem))] -translate-x-1/2 rounded-2xl border px-3.5 py-2.5 shadow-2xl backdrop-blur-md"
      style={{
        backgroundColor: 'var(--reader-surface)',
        borderColor: 'var(--reader-border)',
        color: 'var(--reader-ink)',
      }}
    >
      {/* Row 1: Playback controls + current snippet */}
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            data-testid="tts-prev-btn"
            onClick={onPrev}
            disabled={!hasQueue || currentIndex <= 0}
            aria-label="이전 문장"
            title="이전 문장"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-opacity hover:opacity-85 disabled:opacity-35"
            style={{
              borderColor: 'var(--reader-border)',
              color: 'var(--reader-ink)',
            }}
          >
            <SkipBack className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            data-testid="tts-play-pause-btn"
            onClick={onTogglePlayPause}
            disabled={!hasQueue || isLoading}
            aria-label={isPlaying ? '일시정지' : '재생'}
            title={isPlaying ? '일시정지' : '재생'}
            className="inline-flex h-8 w-9 items-center justify-center rounded-lg text-white transition-opacity hover:opacity-90 disabled:opacity-45"
            style={{ backgroundColor: 'var(--reader-accent)' }}
          >
            {isLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isPlaying ? (
              <Pause className="h-4 w-4" />
            ) : (
              <Play className="h-4 w-4 translate-x-[0.5px]" />
            )}
          </button>

          <button
            type="button"
            data-testid="tts-next-btn"
            onClick={onNext}
            disabled={!hasQueue || currentIndex >= totalItems - 1}
            aria-label="다음 문장"
            title="다음 문장"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-opacity hover:opacity-85 disabled:opacity-35"
            style={{
              borderColor: 'var(--reader-border)',
              color: 'var(--reader-ink)',
            }}
          >
            <SkipForward className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            data-testid="tts-stop-btn"
            onClick={onStop}
            disabled={!hasQueue || status === 'idle'}
            aria-label="정지"
            title="처음으로 정지"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-opacity hover:opacity-85 disabled:opacity-35"
            style={{
              borderColor: 'var(--reader-border)',
              color: 'var(--reader-ink-muted)',
            }}
          >
            <Square className="h-3 w-3" />
          </button>
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[11px]">
            <span
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium shrink-0"
              style={{
                backgroundColor: 'var(--reader-surface-muted)',
                color: 'var(--reader-accent)',
              }}
            >
              <Volume2 className="h-3 w-3" aria-hidden="true" />
              {modeLabel}
            </span>
            {hasQueue && (
              <span
                className="font-mono-tabular shrink-0"
                style={{ color: 'var(--reader-ink-muted)' }}
              >
                {currentIndex + 1} / {totalItems}
              </span>
            )}
            {currentItem && (
              <span
                className="truncate text-[11px]"
                style={{ color: 'var(--reader-ink-muted)' }}
              >
                {currentItem.chapterTitle}
              </span>
            )}
          </div>
          <p
            data-testid="tts-current-snippet"
            className="mt-0.5 truncate text-xs"
            style={{ color: 'var(--reader-ink)' }}
          >
            {isLoading
              ? 'Gemini AI 음성을 생성하는 중...'
              : currentItem?.text ?? '읽어줄 구간을 선택하거나 재생을 누르세요.'}
          </p>
        </div>

        <button
          type="button"
          data-testid="tts-close-btn"
          onClick={onClose}
          aria-label="읽어주기 닫기"
          title="읽어주기 닫기"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-opacity hover:opacity-75"
          style={{ color: 'var(--reader-ink-muted)' }}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Row 2: Speed, Scope, Engine, Voice */}
      <div
        className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-[11px]"
        style={{ borderColor: 'var(--reader-border)' }}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Speed */}
          <label className="inline-flex items-center gap-1">
            <span style={{ color: 'var(--reader-ink-muted)' }}>배속</span>
            <select
              aria-label="낭독 배속"
              data-testid="tts-rate-select"
              value={settings.rate}
              onChange={(e) => onUpdateSettings({ rate: Number(e.target.value) })}
              className="h-7 rounded-md border px-1.5 text-[11px] font-medium focus:outline-none"
              style={{
                backgroundColor: 'var(--reader-bg)',
                borderColor: 'var(--reader-border)',
                color: 'var(--reader-ink)',
              }}
            >
              {TTS_RATE_OPTIONS.map((r) => (
                <option key={r} value={r}>
                  {r.toFixed(r % 1 === 0 ? 1 : 2).replace(/0$/, '')}x
                </option>
              ))}
            </select>
          </label>

          {/* Scope toggle (book mode only) */}
          {playMode === 'book' && (
            <div
              className="inline-flex items-center rounded-lg border p-0.5"
              style={{ borderColor: 'var(--reader-border)' }}
              role="group"
              aria-label="낭독 범위"
            >
              <button
                type="button"
                data-testid="tts-scope-continuous"
                aria-pressed={settings.scope === 'continuous'}
                onClick={() => onRestartWithScope('continuous')}
                className="rounded-md px-2 py-0.5 font-medium transition-colors whitespace-nowrap"
                style={{
                  backgroundColor:
                    settings.scope === 'continuous'
                      ? 'var(--reader-surface-muted)'
                      : 'transparent',
                  color:
                    settings.scope === 'continuous'
                      ? 'var(--reader-accent)'
                      : 'var(--reader-ink-muted)',
                }}
              >
                연속 읽기
              </button>
              <button
                type="button"
                data-testid="tts-scope-current"
                aria-pressed={settings.scope === 'current'}
                onClick={() => onRestartWithScope('current')}
                className="rounded-md px-2 py-0.5 font-medium transition-colors whitespace-nowrap"
                style={{
                  backgroundColor:
                    settings.scope === 'current'
                      ? 'var(--reader-surface-muted)'
                      : 'transparent',
                  color:
                    settings.scope === 'current'
                      ? 'var(--reader-accent)'
                      : 'var(--reader-ink-muted)',
                }}
              >
                현재 페이지만
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Engine switcher */}
          <div
            className="inline-flex items-center rounded-lg border p-0.5"
            style={{ borderColor: 'var(--reader-border)' }}
            role="group"
            aria-label="음성 엔진 선택"
          >
            <button
              type="button"
              data-testid="tts-engine-browser"
              aria-pressed={settings.engine === 'browser'}
              disabled={!browserTtsSupported}
              onClick={() => handleEngineSwitch('browser')}
              className="rounded-md px-2 py-0.5 font-medium transition-colors disabled:opacity-40 whitespace-nowrap"
              style={{
                backgroundColor:
                  settings.engine === 'browser' ? 'var(--reader-surface-muted)' : 'transparent',
                color:
                  settings.engine === 'browser'
                    ? 'var(--reader-accent)'
                    : 'var(--reader-ink-muted)',
              }}
            >
              OS 음성
            </button>
            <button
              type="button"
              data-testid="tts-engine-gemini"
              aria-pressed={settings.engine === 'gemini'}
              disabled={!geminiAvailable}
              onClick={() => handleEngineSwitch('gemini')}
              title={
                geminiAvailable
                  ? 'Gemini AI 고품질 음성 사용'
                  : '.env에 GEMINI_API_KEY를 설정하면 사용할 수 있습니다.'
              }
              className="rounded-md px-2 py-0.5 font-medium transition-colors disabled:opacity-40 whitespace-nowrap"
              style={{
                backgroundColor:
                  settings.engine === 'gemini' ? 'var(--reader-surface-muted)' : 'transparent',
                color:
                  settings.engine === 'gemini'
                    ? 'var(--reader-accent)'
                    : 'var(--reader-ink-muted)',
              }}
            >
              Gemini AI
            </button>
          </div>

          {/* Voice picker */}
          {settings.engine === 'gemini' ? (
            <select
              aria-label="Gemini AI 목소리 선택"
              data-testid="tts-voice-select"
              value={settings.geminiVoice}
              onChange={(e) => onUpdateSettings({ geminiVoice: e.target.value })}
              className="h-7 max-w-[165px] rounded-md border px-1.5 text-[11px] focus:outline-none"
              style={{
                backgroundColor: 'var(--reader-bg)',
                borderColor: 'var(--reader-border)',
                color: 'var(--reader-ink)',
              }}
            >
              {geminiVoices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          ) : (
            <select
              aria-label="OS 음성 선택"
              data-testid="tts-voice-select"
              value={settings.browserVoiceUri}
              onChange={(e) => onUpdateSettings({ browserVoiceUri: e.target.value })}
              className="h-7 max-w-[185px] rounded-md border px-1.5 text-[11px] focus:outline-none"
              style={{
                backgroundColor: 'var(--reader-bg)',
                borderColor: 'var(--reader-border)',
                color: 'var(--reader-ink)',
              }}
            >
              <option value="">
                {activeBrowserVoiceName
                  ? `자동 고정 · ${activeBrowserVoiceName}`
                  : '자동 고정 (책 언어 기준)'}
              </option>
              {browserVoices.map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name} ({v.lang})
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Explicit Error Banner */}
      {status === 'error' && errorMessage && (
        <div
          data-testid="tts-error-banner"
          className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs"
          style={{
            borderColor: '#C44662',
            backgroundColor: 'var(--reader-surface-muted)',
            color: 'var(--reader-ink)',
          }}
        >
          <span className="inline-flex items-center gap-1.5 min-w-0 flex-1">
            <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[#C44662]" aria-hidden="true" />
            <span className="truncate">{errorMessage}</span>
          </span>
          {settings.engine === 'gemini' && browserTtsSupported && hasQueue && (
            <button
              type="button"
              data-testid="tts-fallback-browser-btn"
              onClick={onSwitchToBrowserAndResume}
              className="rounded-md px-2.5 py-1 text-[11px] font-medium text-white shrink-0 whitespace-nowrap"
              style={{ backgroundColor: 'var(--reader-accent)' }}
            >
              OS 음성으로 전환해 이어 듣기
            </button>
          )}
        </div>
      )}
    </aside>
  );
}
