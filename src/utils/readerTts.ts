import type { Book, Paragraph } from '../types/ebook';
import { EMPTY_PDF_PAGE_PLACEHOLDER } from './pdfTextLayout';

export type TtsEngine = 'browser' | 'gemini';
export type TtsScope = 'continuous' | 'current';
export type TtsPlayMode = 'selection' | 'book';
export type TtsStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

export interface TtsSettings {
  engine: TtsEngine;
  rate: number;
  browserVoiceUri: string;
  geminiVoice: string;
  scope: TtsScope;
}

export interface GeminiTtsVoiceOption {
  id: string;
  label: string;
}

export interface BrowserVoiceCandidate {
  voiceURI: string;
  name: string;
  lang: string;
  localService?: boolean;
}

export interface TtsQueueItem {
  id: string;
  text: string;
  chapterIndex: number;
  chapterId: string;
  chapterTitle: string;
  paragraphId: string | null;
  paragraphIds?: string[];
  pdfPageNumber?: number;
  isSelection?: boolean;
}

export interface BuildBookTtsQueueOptions {
  startChapterIndex: number;
  startParagraphId?: string;
  startOffset?: number;
  scope: TtsScope;
  visibleParagraphIds?: string[];
  maxChunkChars?: number;
}

export const TTS_RATE_OPTIONS = [0.75, 0.9, 1.0, 1.15, 1.25, 1.5, 1.75, 2.0] as const;

export const FALLBACK_GEMINI_TTS_VOICES: GeminiTtsVoiceOption[] = [
  { id: 'Kore', label: 'Kore (차분·또렷)' },
  { id: 'Puck', label: 'Puck (밝고 경쾌)' },
  { id: 'Aoede', label: 'Aoede (부드럽고 따뜻)' },
  { id: 'Zephyr', label: 'Zephyr (자연·균형)' },
  { id: 'Fenrir', label: 'Fenrir (낮고 안정)' },
  { id: 'Charon', label: 'Charon (깊고 중후)' },
];

export const DEFAULT_TTS_SETTINGS: TtsSettings = {
  engine: 'browser',
  rate: 1.0,
  browserVoiceUri: '',
  geminiVoice: 'Kore',
  scope: 'continuous',
};

/**
 * Normalizes text for natural TTS playback and strips unscanned PDF placeholders.
 */
export function normalizeTtsText(rawText: string): string {
  const cleaned = String(rawText || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();

  if (!cleaned) return '';
  if (cleaned === EMPTY_PDF_PAGE_PLACEHOLDER || cleaned.includes('추출 가능한 텍스트가 없습니다')) {
    return '';
  }
  return cleaned;
}

function isReadableParagraph(paragraph: Paragraph): boolean {
  if (!paragraph || paragraph.id.endsWith('-p-empty')) return false;
  return normalizeTtsText(paragraph.text).length > 0;
}

function splitOverlongSentence(sentence: string, maxChars: number): string[] {
  const result: string[] = [];
  let remaining = sentence.trim();

  while (remaining.length > maxChars) {
    const windowSlice = remaining.slice(0, maxChars + 1);
    let cutIndex = Math.max(
      windowSlice.lastIndexOf(', '),
      windowSlice.lastIndexOf('，'),
      windowSlice.lastIndexOf('·'),
      windowSlice.lastIndexOf('; '),
      windowSlice.lastIndexOf(' ')
    );
    if (cutIndex < Math.floor(maxChars * 0.45)) {
      cutIndex = maxChars;
    }
    const head = remaining.slice(0, cutIndex).trim();
    if (head) result.push(head);
    remaining = remaining.slice(cutIndex).trim();
  }

  if (remaining) {
    result.push(remaining);
  }
  return result;
}

/**
 * Splits a paragraph or selection into natural sentence-bounded chunks <= `maxChars`
 * so Web Speech API and Gemini TTS play reliably without truncation.
 */
export function splitTextIntoTtsChunks(rawText: string, maxChars = 340): string[] {
  const normalized = normalizeTtsText(rawText);
  if (!normalized) return [];

  const limit = Math.max(80, maxChars);
  const rawSegments = normalized
    .split('\n')
    .flatMap((line) => {
      const trimmed = line.trim();
      if (!trimmed) return [];
      const matches = trimmed.match(/[^.!?。！？…]+(?:[.!?。！？…]+["'”’)\]]*|$)/g);
      return matches ? matches.map((m) => m.trim()).filter(Boolean) : [trimmed];
    });

  const atomicPieces: string[] = [];
  for (const segment of rawSegments) {
    if (segment.length <= limit) {
      atomicPieces.push(segment);
    } else {
      atomicPieces.push(...splitOverlongSentence(segment, limit));
    }
  }

  const chunks: string[] = [];
  let current = '';

  for (const piece of atomicPieces) {
    if (!current) {
      current = piece;
      continue;
    }
    const candidate = `${current} ${piece}`;
    if (candidate.length <= limit) {
      current = candidate;
    } else {
      chunks.push(current);
      current = piece;
    }
  }

  if (current) {
    chunks.push(current);
  }

  return chunks;
}

/**
 * Builds an ordered TTS playback queue starting at the user's current position.
 */
export function buildBookTtsQueue(
  book: Book,
  options: BuildBookTtsQueueOptions
): { items: TtsQueueItem[]; skippedEmptyChapters: number } {
  const totalChapters = book.chapters.length;
  if (totalChapters === 0) {
    return { items: [], skippedEmptyChapters: 0 };
  }

  const clampedStartChapter = Math.max(0, Math.min(totalChapters - 1, options.startChapterIndex));
  const endChapterIndex = options.scope === 'current' ? clampedStartChapter : totalChapters - 1;
  const maxChunkChars = options.maxChunkChars ?? 340;
  const visibleSet =
    options.visibleParagraphIds && options.visibleParagraphIds.length > 0
      ? new Set(options.visibleParagraphIds)
      : null;

  const items: TtsQueueItem[] = [];
  let skippedEmptyChapters = 0;

  for (let cIdx = clampedStartChapter; cIdx <= endChapterIndex; cIdx++) {
    const chapter = book.chapters[cIdx];
    if (!chapter) continue;

    let paragraphs = chapter.paragraphs;
    if (cIdx === clampedStartChapter) {
      if (options.startParagraphId) {
        const startIdx = paragraphs.findIndex((p) => p.id === options.startParagraphId);
        if (startIdx >= 0) {
          paragraphs = paragraphs.slice(startIdx);
        }
      } else if (visibleSet) {
        if (options.scope === 'current') {
          paragraphs = paragraphs.filter((p) => visibleSet.has(p.id));
        } else {
          const firstVisibleIdx = paragraphs.findIndex((p) => visibleSet.has(p.id));
          if (firstVisibleIdx >= 0) {
            paragraphs = paragraphs.slice(firstVisibleIdx);
          }
        }
      }
    }

    const readable = paragraphs.filter(isReadableParagraph);
    if (readable.length === 0) {
      skippedEmptyChapters += 1;
      continue;
    }

    const pdfPageNumber = book.format === 'PDF' ? cIdx + 1 : undefined;

    for (let pIdx = 0; pIdx < readable.length; pIdx++) {
      const paragraph = readable[pIdx];
      let sourceText = paragraph.text;

      if (
        cIdx === clampedStartChapter &&
        pIdx === 0 &&
        options.startParagraphId === paragraph.id &&
        typeof options.startOffset === 'number' &&
        options.startOffset > 0 &&
        options.startOffset < sourceText.length
      ) {
        sourceText = sourceText.slice(options.startOffset);
      }

      const chunks = splitTextIntoTtsChunks(sourceText, maxChunkChars);
      chunks.forEach((chunkText, chunkIdx) => {
        items.push({
          id: `${chapter.id}:${paragraph.id}:${chunkIdx}`,
          text: chunkText,
          chapterIndex: cIdx,
          chapterId: chapter.id,
          chapterTitle: chapter.title,
          paragraphId: paragraph.id,
          paragraphIds: [paragraph.id],
          pdfPageNumber,
        });
      });
    }
  }

  return { items, skippedEmptyChapters };
}

/**
 * Builds a TTS playback queue for a user-dragged text selection.
 */
export function buildSelectionTtsQueue(
  selectedText: string,
  meta: {
    chapterIndex: number;
    chapterId: string;
    chapterTitle: string;
    paragraphId: string | null;
    pdfPageNumber?: number;
  },
  maxChunkChars = 340
): TtsQueueItem[] {
  const chunks = splitTextIntoTtsChunks(selectedText, maxChunkChars);
  return chunks.map((chunkText, idx) => ({
    id: `selection:${meta.chapterId}:${meta.paragraphId ?? 'pdf'}:${idx}`,
    text: chunkText,
    chapterIndex: meta.chapterIndex,
    chapterId: meta.chapterId,
    chapterTitle: meta.chapterTitle,
    paragraphId: meta.paragraphId,
    paragraphIds: meta.paragraphId ? [meta.paragraphId] : undefined,
    pdfPageNumber: meta.pdfPageNumber,
    isSelection: true,
  }));
}

/**
 * Coalesces adjacent short paragraphs/headings within the same chapter up to `maxChars`
 * so Gemini AI TTS receives fuller narrative context instead of 1-line fragments.
 */
export function coalesceShortTtsItems(
  items: TtsQueueItem[],
  maxChars = 550
): TtsQueueItem[] {
  if (items.length <= 1) return items;
  const limit = Math.max(180, maxChars);
  const result: TtsQueueItem[] = [];

  let current: TtsQueueItem | null = null;
  let firstId = '';
  let lastId = '';

  const pushCurrent = () => {
    if (!current) return;
    result.push({
      ...current,
      id: firstId === lastId ? firstId : `${firstId}~${lastId}`,
    });
  };

  for (const next of items) {
    const nextParaIds = next.paragraphIds ?? (next.paragraphId ? [next.paragraphId] : []);
    if (!current) {
      firstId = next.id;
      lastId = next.id;
      current = {
        ...next,
        paragraphIds: [...nextParaIds],
      };
      continue;
    }

    const sameChapter = current.chapterIndex === next.chapterIndex;
    const sameMode = Boolean(current.isSelection) === Boolean(next.isSelection);
    const candidateText: string = `${current.text}\n${next.text}`;

    if (sameChapter && sameMode && candidateText.length <= limit) {
      lastId = next.id;
      const mergedIds: string[] = [...(current.paragraphIds ?? [])];
      for (const pid of nextParaIds) {
        if (!mergedIds.includes(pid)) {
          mergedIds.push(pid);
        }
      }
      current.text = candidateText;
      current.paragraphId = current.paragraphId ?? next.paragraphId;
      current.paragraphIds = mergedIds.length > 0 ? mergedIds : undefined;
    } else {
      pushCurrent();
      firstId = next.id;
      lastId = next.id;
      current = {
        ...next,
        paragraphIds: [...nextParaIds],
      };
    }
  }

  pushCurrent();
  return result;
}

/**
 * Determines one locked BCP-47 speech language (`ko-KR` or `en-US`) for an entire queue
 * so mixed Korean/English chapters never flip voices mid-reading.
 */
export function detectSessionSpeechLang(
  items: Array<string | { text: string }>
): 'ko-KR' | 'en-US' {
  let sampled = '';
  for (const item of items) {
    const t = typeof item === 'string' ? item : item.text;
    if (!t) continue;
    sampled += ` ${t}`;
    if (sampled.length >= 2500) break;
  }

  const hangulMatches = sampled.match(/[\uAC00-\uD7A3\u3131-\u318E]/g);
  const latinMatches = sampled.match(/[A-Za-z]/g);
  const hangulCount = hangulMatches ? hangulMatches.length : 0;
  const latinCount = latinMatches ? latinMatches.length : 0;

  if (hangulCount >= 5) return 'ko-KR';
  if (hangulCount > 0 && hangulCount + latinCount > 0 && hangulCount / (hangulCount + latinCount) >= 0.08) {
    return 'ko-KR';
  }
  return latinCount > 0 ? 'en-US' : 'ko-KR';
}

/**
 * Detects primary speech synthesis language (`ko-KR` or `en-US`) for a snippet.
 */
export function detectSpeechLang(text: string): string {
  return /[\uAC00-\uD7A3\u3131-\u318E]/.test(text) ? 'ko-KR' : 'en-US';
}

function scoreVoiceQuality(voice: BrowserVoiceCandidate): number {
  const name = voice.name.toLowerCase();
  let score = 0;
  if (name.includes('natural')) score += 40;
  if (name.includes('microsoft')) score += 20;
  if (name.includes('google')) score += 15;
  if (name.includes('heami') || name.includes('sunhi') || name.includes('injoon')) score += 10;
  if (voice.localService) score += 5;
  return score;
}

/**
 * Picks the best matching OS/browser SpeechSynthesisVoice.
 * Accepts either a locked BCP-47 language (`ko-KR` / `en-US`) or sample text.
 */
export function pickPreferredBrowserVoice<T extends BrowserVoiceCandidate>(
  voices: T[],
  preferredUri: string,
  sampleOrLang = ''
): T | null {
  if (!voices || voices.length === 0) return null;

  if (preferredUri) {
    const exact = voices.find((v) => v.voiceURI === preferredUri);
    if (exact) return exact;
  }

  const normalizedHint = sampleOrLang.trim();
  const resolvedLang =
    /^[a-z]{2,3}-[A-Z]{2}$/.test(normalizedHint)
      ? normalizedHint
      : detectSpeechLang(normalizedHint || '가');
  const targetLang = resolvedLang.slice(0, 2).toLowerCase();
  const matching = voices.filter((v) => v.lang.toLowerCase().startsWith(targetLang));
  if (matching.length > 0) {
    return [...matching].sort((a, b) => scoreVoiceQuality(b) - scoreVoiceQuality(a))[0];
  }

  const koVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('ko'));
  if (koVoices.length > 0) {
    return [...koVoices].sort((a, b) => scoreVoiceQuality(b) - scoreVoiceQuality(a))[0];
  }

  return voices[0];
}

/**
 * Sorts available browser voices so Korean voices appear first, followed by English and others.
 */
export function sortBrowserVoices<T extends BrowserVoiceCandidate>(voices: T[]): T[] {
  const rank = (lang: string) => {
    const lower = lang.toLowerCase();
    if (lower.startsWith('ko')) return 0;
    if (lower.startsWith('en')) return 1;
    return 2;
  };
  return [...voices].sort((a, b) => {
    const rDiff = rank(a.lang) - rank(b.lang);
    if (rDiff !== 0) return rDiff;
    const qDiff = scoreVoiceQuality(b) - scoreVoiceQuality(a);
    if (qDiff !== 0) return qDiff;
    return a.name.localeCompare(b.name);
  });
}
