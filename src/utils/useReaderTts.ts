import { useCallback, useEffect, useRef, useState } from 'react';
import {
  coalesceShortTtsItems,
  DEFAULT_TTS_SETTINGS,
  detectSessionSpeechLang,
  FALLBACK_GEMINI_TTS_VOICES,
  pickPreferredBrowserVoice,
  sortBrowserVoices,
  type GeminiTtsVoiceOption,
  type TtsEngine,
  type TtsPlayMode,
  type TtsQueueItem,
  type TtsSettings,
  type TtsStatus,
} from './readerTts';
import { loadTtsSettings, saveTtsSettings } from './storage';

export interface UseReaderTtsOptions {
  bookId: string;
  onActiveItemChange?: (item: TtsQueueItem) => void;
}

export interface UseReaderTtsResult {
  isOpen: boolean;
  status: TtsStatus;
  playMode: TtsPlayMode;
  queue: TtsQueueItem[];
  currentIndex: number;
  currentItem: TtsQueueItem | null;
  settings: TtsSettings;
  browserVoices: SpeechSynthesisVoice[];
  activeBrowserVoiceName: string | null;
  browserTtsSupported: boolean;
  geminiAvailable: boolean;
  geminiVoices: GeminiTtsVoiceOption[];
  errorMessage: string | null;
  startQueue: (items: TtsQueueItem[], mode: TtsPlayMode, startIndex?: number) => void;
  openWithError: (message: string) => void;
  togglePlayPause: () => void;
  stop: () => void;
  close: () => void;
  next: () => void;
  prev: () => void;
  updateSettings: (patch: Partial<TtsSettings>) => void;
  switchToBrowserAndResume: () => void;
}

function buildActiveQueueForEngine(
  rawItems: TtsQueueItem[],
  engine: TtsEngine
): TtsQueueItem[] {
  return engine === 'gemini' ? coalesceShortTtsItems(rawItems, 550) : rawItems;
}

function findMatchingQueueIndex(
  targetQueue: TtsQueueItem[],
  sourceItem: TtsQueueItem | null
): number {
  if (!sourceItem || targetQueue.length === 0) return 0;
  const exact = targetQueue.findIndex((item) => item.id === sourceItem.id);
  if (exact >= 0) return exact;

  if (sourceItem.paragraphId) {
    const byParagraph = targetQueue.findIndex(
      (item) =>
        item.chapterIndex === sourceItem.chapterIndex &&
        (item.paragraphId === sourceItem.paragraphId ||
          item.paragraphIds?.includes(sourceItem.paragraphId!))
    );
    if (byParagraph >= 0) return byParagraph;
  }

  const byChapter = targetQueue.findIndex((item) => item.chapterIndex >= sourceItem.chapterIndex);
  return byChapter >= 0 ? byChapter : 0;
}

function base64ToBlobUrl(base64: string, mimeType: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return URL.createObjectURL(new Blob([bytes], { type: mimeType }));
}

export function useReaderTts({
  bookId,
  onActiveItemChange,
}: UseReaderTtsOptions): UseReaderTtsResult {
  const [isOpen, setIsOpen] = useState(false);
  const [status, setStatus] = useState<TtsStatus>('idle');
  const [playMode, setPlayMode] = useState<TtsPlayMode>('book');
  const [queue, setQueue] = useState<TtsQueueItem[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [settings, setSettings] = useState<TtsSettings>(() => loadTtsSettings());
  const [browserVoices, setBrowserVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [lockedBrowserVoiceName, setLockedBrowserVoiceName] = useState<string | null>(null);
  const [geminiAvailable, setGeminiAvailable] = useState(false);
  const [geminiVoices, setGeminiVoices] = useState<GeminiTtsVoiceOption[]>(
    FALLBACK_GEMINI_TTS_VOICES
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const browserTtsSupported =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.SpeechSynthesisUtterance === 'function';

  const sessionIdRef = useRef(0);
  const rawQueueRef = useRef<TtsQueueItem[]>([]);
  const queueRef = useRef<TtsQueueItem[]>([]);
  const currentIndexRef = useRef(0);
  const statusRef = useRef<TtsStatus>('idle');
  const settingsRef = useRef<TtsSettings>(settings);
  const browserVoicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const lockedSessionLangRef = useRef<'ko-KR' | 'en-US'>('ko-KR');
  const lockedBrowserVoiceUriRef = useRef<string>(settings.browserVoiceUri);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeFetchAbortRef = useRef<AbortController | null>(null);
  const prefetchMapRef = useRef<Map<string, Promise<string>>>(new Map());
  const allocatedUrlsRef = useRef<Set<string>>(new Set());
  const onActiveItemChangeRef = useRef(onActiveItemChange);

  queueRef.current = queue;
  currentIndexRef.current = currentIndex;
  statusRef.current = status;
  settingsRef.current = settings;
  browserVoicesRef.current = browserVoices;
  onActiveItemChangeRef.current = onActiveItemChange;

  const revokeAllObjectUrls = useCallback(() => {
    for (const url of allocatedUrlsRef.current) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore already revoked URL
      }
    }
    allocatedUrlsRef.current.clear();
    prefetchMapRef.current.clear();
  }, []);

  const stopActiveMedia = useCallback(() => {
    if (activeFetchAbortRef.current) {
      activeFetchAbortRef.current.abort();
      activeFetchAbortRef.current = null;
    }
    if (activeAudioRef.current) {
      try {
        activeAudioRef.current.onended = null;
        activeAudioRef.current.onerror = null;
        activeAudioRef.current.pause();
        activeAudioRef.current.src = '';
      } catch {
        // Ignore cleanup error
      }
      activeAudioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore Web Speech cleanup error
      }
    }
  }, []);

  // Load OS / browser voices
  useEffect(() => {
    if (!browserTtsSupported) return;
    const loadVoices = () => {
      try {
        const list = sortBrowserVoices(window.speechSynthesis.getVoices() || []);
        setBrowserVoices(list);
        if (!lockedBrowserVoiceUriRef.current && list.length > 0) {
          const picked = pickPreferredBrowserVoice(
            list,
            settingsRef.current.browserVoiceUri,
            lockedSessionLangRef.current
          );
          if (picked) {
            lockedBrowserVoiceUriRef.current = picked.voiceURI;
            setLockedBrowserVoiceName(picked.name);
          }
        }
      } catch {
        setBrowserVoices([]);
      }
    };
    loadVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
    };
  }, [browserTtsSupported]);

  // Probe local server /api/tts/status for Gemini AI TTS availability
  useEffect(() => {
    if (typeof window === 'undefined' || window.location.protocol === 'file:') {
      setGeminiAvailable(false);
      return;
    }
    let cancelled = false;
    fetch('/api/tts/status', { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) return null;
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) return null;
        return (await res.json()) as {
          geminiAvailable?: boolean;
          voices?: GeminiTtsVoiceOption[];
        };
      })
      .then((data) => {
        if (cancelled || !data) return;
        const available = Boolean(data.geminiAvailable);
        setGeminiAvailable(available);
        if (Array.isArray(data.voices) && data.voices.length > 0) {
          setGeminiVoices(data.voices);
        }
        if (!available && settingsRef.current.engine === 'gemini') {
          const fallback = { ...settingsRef.current, engine: 'browser' as const };
          settingsRef.current = fallback;
          setSettings(fallback);
          saveTtsSettings(fallback);
        }
      })
      .catch(() => {
        if (!cancelled) setGeminiAvailable(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const fetchGeminiAudioUrl = useCallback(
    async (
      item: TtsQueueItem,
      voiceName: string,
      languageCode: 'ko-KR' | 'en-US',
      signal?: AbortSignal
    ): Promise<string> => {
      const res = await fetch('/api/tts/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: item.text, voiceName, languageCode }),
        signal,
      });

      const data = (await res.json().catch(() => ({}))) as {
        audioBase64?: string;
        mimeType?: string;
        error?: string;
      };

      if (!res.ok || !data.audioBase64) {
        throw new Error(
          data.error || 'Gemini AI 음성 생성에 실패했습니다. OS 음성으로 전환해 주세요.'
        );
      }

      const objectUrl = base64ToBlobUrl(data.audioBase64, data.mimeType || 'audio/wav');
      allocatedUrlsRef.current.add(objectUrl);
      return objectUrl;
    },
    []
  );

  const prefetchGeminiChunk = useCallback(
    (
      items: TtsQueueItem[],
      index: number,
      voiceName: string,
      languageCode: 'ko-KR' | 'en-US'
    ) => {
      if (index < 0 || index >= items.length) return;
      const item = items[index];
      const cacheKey = `${item.id}:${voiceName}:${languageCode}`;
      if (prefetchMapRef.current.has(cacheKey)) return;

      const promise = fetchGeminiAudioUrl(item, voiceName, languageCode).catch((err) => {
        prefetchMapRef.current.delete(cacheKey);
        throw err;
      });
      prefetchMapRef.current.set(cacheKey, promise);
    },
    [fetchGeminiAudioUrl]
  );

  const playAtIndexRef = useRef<
    (items: TtsQueueItem[], index: number, overrideSettings?: TtsSettings) => void
  >(() => {});

  const playAtIndex = useCallback(
    (items: TtsQueueItem[], index: number, overrideSettings?: TtsSettings) => {
      const mySession = ++sessionIdRef.current;
      stopActiveMedia();

      if (index < 0 || index >= items.length) {
        setStatus('idle');
        setCurrentIndex(0);
        currentIndexRef.current = 0;
        return;
      }

      const activeSettings = overrideSettings ?? settingsRef.current;
      const item = items[index];
      setCurrentIndex(index);
      currentIndexRef.current = index;
      setErrorMessage(null);
      onActiveItemChangeRef.current?.(item);

      if (activeSettings.engine === 'gemini') {
        setStatus('loading');
        const sessionLang = lockedSessionLangRef.current;
        const cacheKey = `${item.id}:${activeSettings.geminiVoice}:${sessionLang}`;
        const cachedPromise = prefetchMapRef.current.get(cacheKey);
        const controller = new AbortController();
        activeFetchAbortRef.current = controller;

        const audioUrlPromise =
          cachedPromise ??
          fetchGeminiAudioUrl(item, activeSettings.geminiVoice, sessionLang, controller.signal);

        // Prefetch next chunk in the background while synthesizing/playing current chunk
        if (index + 1 < items.length) {
          prefetchGeminiChunk(items, index + 1, activeSettings.geminiVoice, sessionLang);
        }

        audioUrlPromise
          .then((objectUrl) => {
            if (sessionIdRef.current !== mySession) return;
            activeFetchAbortRef.current = null;

            const audio = new Audio(objectUrl);
            audio.playbackRate = activeSettings.rate;
            activeAudioRef.current = audio;

            audio.onended = () => {
              if (sessionIdRef.current !== mySession) return;
              prefetchMapRef.current.delete(cacheKey);
              if (allocatedUrlsRef.current.has(objectUrl)) {
                URL.revokeObjectURL(objectUrl);
                allocatedUrlsRef.current.delete(objectUrl);
              }
              if (index + 1 < items.length) {
                playAtIndexRef.current(items, index + 1);
              } else {
                setStatus('idle');
                setCurrentIndex(0);
                currentIndexRef.current = 0;
              }
            };

            audio.onerror = () => {
              if (sessionIdRef.current !== mySession) return;
              setStatus('error');
              setErrorMessage('생성된 오디오를 재생할 수 없습니다. OS 음성으로 전환해 보세요.');
            };

            return audio.play().then(() => {
              if (sessionIdRef.current !== mySession) {
                audio.pause();
                return;
              }
              setStatus('playing');
            });
          })
          .catch((err) => {
            if (sessionIdRef.current !== mySession) return;
            if (err instanceof DOMException && err.name === 'AbortError') return;
            setStatus('error');
            setErrorMessage(
              err instanceof Error
                ? err.message
                : 'Gemini AI 음성 생성 중 오류가 발생했습니다.'
            );
          });

        return;
      }

      // OS / Browser Web Speech API
      if (!browserTtsSupported) {
        setStatus('error');
        setErrorMessage(
          '이 브라우저 환경에서는 OS 내장 음성(Web Speech API)을 지원하지 않습니다.'
        );
        return;
      }

      try {
        const utterance = new window.SpeechSynthesisUtterance(item.text);
        // Use the session-locked single voice & language for all chunks (never flip per sentence)
        const sessionLang = lockedSessionLangRef.current;
        const lockedUri = activeSettings.browserVoiceUri || lockedBrowserVoiceUriRef.current;
        const voice = pickPreferredBrowserVoice(
          browserVoicesRef.current,
          lockedUri,
          sessionLang
        );
        if (voice) {
          utterance.voice = voice;
          utterance.lang = voice.lang;
        } else {
          utterance.lang = sessionLang;
        }
        utterance.rate = activeSettings.rate;

        utterance.onstart = () => {
          if (sessionIdRef.current !== mySession) return;
          setStatus('playing');
        };

        utterance.onend = () => {
          if (sessionIdRef.current !== mySession) return;
          if (index + 1 < items.length) {
            playAtIndexRef.current(items, index + 1);
          } else {
            setStatus('idle');
            setCurrentIndex(0);
            currentIndexRef.current = 0;
          }
        };

        utterance.onerror = (event) => {
          if (sessionIdRef.current !== mySession) return;
          const errCode = (event as SpeechSynthesisErrorEvent | undefined)?.error;
          if (errCode === 'interrupted' || errCode === 'canceled') return;
          setStatus('error');
          setErrorMessage('OS 음성 재생 중 오류가 발생했습니다. 다시 시도해 주세요.');
        };

        setStatus('playing');
        window.speechSynthesis.speak(utterance);
      } catch (err) {
        if (sessionIdRef.current !== mySession) return;
        setStatus('error');
        setErrorMessage(
          err instanceof Error ? err.message : 'OS 음성을 시작하지 못했습니다.'
        );
      }
    },
    [browserTtsSupported, fetchGeminiAudioUrl, prefetchGeminiChunk, stopActiveMedia]
  );

  playAtIndexRef.current = playAtIndex;

  const startQueue = useCallback(
    (rawItems: TtsQueueItem[], mode: TtsPlayMode, startIndex = 0) => {
      sessionIdRef.current += 1;
      stopActiveMedia();
      revokeAllObjectUrls();

      rawQueueRef.current = rawItems;
      const sessionLang = detectSessionSpeechLang(rawItems);
      lockedSessionLangRef.current = sessionLang;

      const resolvedVoice = pickPreferredBrowserVoice(
        browserVoicesRef.current,
        settingsRef.current.browserVoiceUri,
        sessionLang
      );
      lockedBrowserVoiceUriRef.current =
        resolvedVoice?.voiceURI ?? settingsRef.current.browserVoiceUri;
      setLockedBrowserVoiceName(resolvedVoice?.name ?? null);

      const activeItems = buildActiveQueueForEngine(rawItems, settingsRef.current.engine);

      setIsOpen(true);
      setPlayMode(mode);
      setQueue(activeItems);
      queueRef.current = activeItems;

      if (activeItems.length === 0) {
        setStatus('idle');
        setCurrentIndex(0);
        currentIndexRef.current = 0;
        return;
      }

      const rawStartItem =
        startIndex > 0 && startIndex < rawItems.length ? rawItems[startIndex] : null;
      const mappedStart = rawStartItem
        ? findMatchingQueueIndex(activeItems, rawStartItem)
        : 0;
      playAtIndex(activeItems, mappedStart);
    },
    [playAtIndex, revokeAllObjectUrls, stopActiveMedia]
  );

  const openWithError = useCallback(
    (message: string) => {
      sessionIdRef.current += 1;
      stopActiveMedia();
      revokeAllObjectUrls();
      setQueue([]);
      queueRef.current = [];
      setCurrentIndex(0);
      currentIndexRef.current = 0;
      setIsOpen(true);
      setStatus('error');
      setErrorMessage(message);
    },
    [revokeAllObjectUrls, stopActiveMedia]
  );

  const stop = useCallback(() => {
    sessionIdRef.current += 1;
    stopActiveMedia();
    revokeAllObjectUrls();
    setStatus('idle');
    setErrorMessage(null);
    setCurrentIndex(0);
    currentIndexRef.current = 0;
  }, [revokeAllObjectUrls, stopActiveMedia]);

  const close = useCallback(() => {
    stop();
    setIsOpen(false);
    setQueue([]);
    queueRef.current = [];
  }, [stop]);

  const togglePlayPause = useCallback(() => {
    const curStatus = statusRef.current;
    const items = queueRef.current;
    if (items.length === 0) return;

    if (curStatus === 'playing') {
      if (settingsRef.current.engine === 'gemini') {
        activeAudioRef.current?.pause();
        setStatus('paused');
      } else if (browserTtsSupported) {
        try {
          window.speechSynthesis.pause();
          setStatus('paused');
        } catch {
          stop();
        }
      }
      return;
    }

    if (curStatus === 'paused') {
      if (settingsRef.current.engine === 'gemini' && activeAudioRef.current) {
        void activeAudioRef.current.play().then(() => setStatus('playing'));
        return;
      }
      if (browserTtsSupported && window.speechSynthesis.paused) {
        try {
          window.speechSynthesis.resume();
          setStatus('playing');
          return;
        } catch {
          // Fall through to re-speak active chunk
        }
      }
      playAtIndex(items, currentIndexRef.current);
      return;
    }

    if (curStatus === 'idle' || curStatus === 'error') {
      playAtIndex(items, currentIndexRef.current);
    }
  }, [browserTtsSupported, playAtIndex, stop]);

  const next = useCallback(() => {
    const items = queueRef.current;
    if (items.length === 0) return;
    const nextIdx = Math.min(items.length - 1, currentIndexRef.current + 1);
    if (nextIdx !== currentIndexRef.current || statusRef.current === 'idle') {
      playAtIndex(items, nextIdx);
    }
  }, [playAtIndex]);

  const prev = useCallback(() => {
    const items = queueRef.current;
    if (items.length === 0) return;
    const prevIdx = Math.max(0, currentIndexRef.current - 1);
    playAtIndex(items, prevIdx);
  }, [playAtIndex]);

  const updateSettings = useCallback(
    (patch: Partial<TtsSettings>) => {
      const prevSettings = settingsRef.current;
      const nextSettings: TtsSettings = {
        ...DEFAULT_TTS_SETTINGS,
        ...prevSettings,
        ...patch,
      };
      settingsRef.current = nextSettings;
      setSettings(nextSettings);
      saveTtsSettings(nextSettings);

      const curStatus = statusRef.current;
      const isActive = curStatus === 'playing' || curStatus === 'loading' || curStatus === 'paused';

      const engineChanged = patch.engine !== undefined && patch.engine !== prevSettings.engine;
      const browserVoiceChanged =
        patch.browserVoiceUri !== undefined &&
        patch.browserVoiceUri !== prevSettings.browserVoiceUri;
      const geminiVoiceChanged =
        patch.geminiVoice !== undefined && patch.geminiVoice !== prevSettings.geminiVoice;
      const rateChanged = patch.rate !== undefined && patch.rate !== prevSettings.rate;

      if (browserVoiceChanged) {
        const resolved = pickPreferredBrowserVoice(
          browserVoicesRef.current,
          nextSettings.browserVoiceUri,
          lockedSessionLangRef.current
        );
        lockedBrowserVoiceUriRef.current =
          resolved?.voiceURI ?? nextSettings.browserVoiceUri;
        setLockedBrowserVoiceName(resolved?.name ?? null);
      }

      let activeItems = queueRef.current;
      let targetIndex = currentIndexRef.current;

      if (engineChanged && rawQueueRef.current.length > 0) {
        const prevItem =
          queueRef.current[currentIndexRef.current] ?? null;
        activeItems = buildActiveQueueForEngine(rawQueueRef.current, nextSettings.engine);
        targetIndex = findMatchingQueueIndex(activeItems, prevItem);
        queueRef.current = activeItems;
        setQueue(activeItems);
        currentIndexRef.current = targetIndex;
        setCurrentIndex(targetIndex);
      }

      if (!isActive || activeItems.length === 0) {
        return;
      }

      if (engineChanged || browserVoiceChanged || geminiVoiceChanged) {
        if (geminiVoiceChanged || engineChanged) {
          revokeAllObjectUrls();
        }
        playAtIndex(activeItems, targetIndex, nextSettings);
      } else if (rateChanged) {
        if (nextSettings.engine === 'gemini' && activeAudioRef.current) {
          activeAudioRef.current.playbackRate = nextSettings.rate;
        } else if (nextSettings.engine === 'browser') {
          playAtIndex(activeItems, targetIndex, nextSettings);
        }
      }
    },
    [playAtIndex, revokeAllObjectUrls]
  );

  const switchToBrowserAndResume = useCallback(() => {
    const nextSettings: TtsSettings = {
      ...settingsRef.current,
      engine: 'browser',
    };
    settingsRef.current = nextSettings;
    setSettings(nextSettings);
    saveTtsSettings(nextSettings);
    setErrorMessage(null);
    revokeAllObjectUrls();

    if (rawQueueRef.current.length > 0) {
      const prevItem = queueRef.current[currentIndexRef.current] ?? null;
      const browserItems = buildActiveQueueForEngine(rawQueueRef.current, 'browser');
      const targetIndex = findMatchingQueueIndex(browserItems, prevItem);
      queueRef.current = browserItems;
      setQueue(browserItems);
      playAtIndex(browserItems, targetIndex, nextSettings);
    } else if (queueRef.current.length > 0) {
      playAtIndex(queueRef.current, currentIndexRef.current, nextSettings);
    } else {
      setStatus('idle');
    }
  }, [playAtIndex, revokeAllObjectUrls]);

  // Reset playback when switching books or unmounting
  useEffect(() => {
    return () => {
      sessionIdRef.current += 1;
      stopActiveMedia();
      revokeAllObjectUrls();
    };
  }, [bookId, revokeAllObjectUrls, stopActiveMedia]);

  const currentItem =
    queue.length > 0 && currentIndex >= 0 && currentIndex < queue.length
      ? queue[currentIndex]
      : null;

  const activeBrowserVoiceName =
    lockedBrowserVoiceName ??
    pickPreferredBrowserVoice(
      browserVoices,
      settings.browserVoiceUri,
      lockedSessionLangRef.current
    )?.name ??
    null;

  return {
    isOpen,
    status,
    playMode,
    queue,
    currentIndex,
    currentItem,
    settings,
    browserVoices,
    activeBrowserVoiceName,
    browserTtsSupported,
    geminiAvailable,
    geminiVoices,
    errorMessage,
    startQueue,
    openWithError,
    togglePlayPause,
    stop,
    close,
    next,
    prev,
    updateSettings,
    switchToBrowserAndResume,
  };
}
