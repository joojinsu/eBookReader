/**
 * Zero-dependency local Gemini TTS API handler for 서재 — E-Book 리더.
 * Serves `/api/tts/status` and `/api/tts/synthesize` on 127.0.0.1
 * and provides pure synthesis helpers for `server.ts`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { parseEnvContent, resolveLocalGeminiConfig } from './local-ocr-api.mjs';

export const DEFAULT_TTS_MODEL = 'gemini-2.5-flash-preview-tts';
export const DEFAULT_TTS_LANGUAGE_CODE = 'ko-KR';
export const GEMINI_TTS_TEMPERATURE = 0.2;
export const MAX_TTS_TEXT_CHARS = 1500;
const MAX_TTS_BODY_BYTES = 1024 * 1024;
const SAFE_MODEL_NAME_RE = /^[a-zA-Z0-9._:/-]{1,80}$/;
const BCP47_LANG_RE = /^[a-z]{2,3}-[A-Z]{2}$/;

export const GEMINI_TTS_VOICES = [
  { id: 'Kore', label: 'Kore (차분·또렷)' },
  { id: 'Puck', label: 'Puck (밝고 경쾌)' },
  { id: 'Aoede', label: 'Aoede (부드럽고 따뜻)' },
  { id: 'Zephyr', label: 'Zephyr (자연·균형)' },
  { id: 'Fenrir', label: 'Fenrir (낮고 안정)' },
  { id: 'Charon', label: 'Charon (깊고 중후)' },
];

const ALLOWED_VOICES = new Set(GEMINI_TTS_VOICES.map((v) => v.id));

function decodeEnvBuffer(buffer) {
  if (!buffer || buffer.length === 0) return '';
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString('utf16le');
  }
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.subarray(3).toString('utf8');
  }
  return buffer.toString('utf8');
}

function readTtsModelOverride(baseDir) {
  const fromProcess = (process.env.GEMINI_TTS_MODEL || '').trim();
  if (SAFE_MODEL_NAME_RE.test(fromProcess)) {
    return fromProcess;
  }

  for (const filename of ['.env', '.env.local']) {
    const filePath = path.join(baseDir, filename);
    if (!fs.existsSync(filePath)) continue;
    try {
      const parsed = parseEnvContent(decodeEnvBuffer(fs.readFileSync(filePath)));
      const candidate = (parsed.GEMINI_TTS_MODEL || '').trim();
      if (SAFE_MODEL_NAME_RE.test(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore unreadable env file
    }
  }
  return DEFAULT_TTS_MODEL;
}

/**
 * Resolves `GEMINI_API_KEY` and optional `GEMINI_TTS_MODEL` from process env or `.env`.
 */
export function resolveLocalTtsConfig(baseDir) {
  const geminiCfg = resolveLocalGeminiConfig(baseDir);
  return {
    apiKey: geminiCfg.apiKey,
    source: geminiCfg.source,
    model: readTtsModelOverride(baseDir),
  };
}

/**
 * Parses `rate=<hz>` from Gemini audio mimeType strings such as `audio/L16;codec=pcm;rate=24000`.
 */
export function parsePcmSampleRate(mimeType, fallback = 24000) {
  if (typeof mimeType !== 'string') return fallback;
  const match = mimeType.match(/rate=(\d{4,6})/i);
  if (!match) return fallback;
  const parsed = Number(match[1]);
  if (!Number.isFinite(parsed) || parsed < 8000 || parsed > 192000) {
    return fallback;
  }
  return parsed;
}

/**
 * Wraps raw signed 16-bit little-endian PCM bytes in a standard 44-byte RIFF/WAVE header.
 */
export function pcm16LeToWavBuffer(pcmBuffer, sampleRate = 24000, channels = 1, bitsPerSample = 16) {
  const pcm = Buffer.isBuffer(pcmBuffer) ? pcmBuffer : Buffer.from(pcmBuffer);
  const blockAlign = (channels * bitsPerSample) >> 3;
  const byteRate = sampleRate * blockAlign;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20);  // AudioFormat = PCM (1)
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);

  return Buffer.concat([header, pcm]);
}

/**
 * Validates incoming `/api/tts/synthesize` JSON body.
 */
export function validateTtsPayload(body) {
  const rawText =
    typeof body?.text === 'string'
      ? body.text
          .replace(/\r\n?/g, '\n')
          .split('\n')
          .map((line) => line.replace(/[ \t]+/g, ' ').trim())
          .filter(Boolean)
          .join('\n')
      : '';
  if (!rawText) {
    return { ok: false, error: '읽어줄 텍스트가 비어 있습니다.' };
  }
  if (rawText.length > MAX_TTS_TEXT_CHARS) {
    return {
      ok: false,
      error: `한 번에 합성할 수 있는 텍스트 길이(${MAX_TTS_TEXT_CHARS}자)를 초과했습니다.`,
    };
  }

  const rawVoice = body?.voiceName;
  let voiceName = 'Kore';
  if (rawVoice !== undefined && rawVoice !== null && rawVoice !== '') {
    if (typeof rawVoice !== 'string' || !ALLOWED_VOICES.has(rawVoice)) {
      return { ok: false, error: '지원하지 않는 Gemini TTS 음성입니다.' };
    }
    voiceName = rawVoice;
  }

  const rawLang = body?.languageCode;
  let languageCode = DEFAULT_TTS_LANGUAGE_CODE;
  if (rawLang !== undefined && rawLang !== null && rawLang !== '') {
    if (typeof rawLang !== 'string' || !BCP47_LANG_RE.test(rawLang.trim())) {
      return { ok: false, error: '올바르지 않은 음성 언어 코드 형식입니다.' };
    }
    languageCode = rawLang.trim();
  }

  return { ok: true, text: rawText, voiceName, languageCode };
}

export function classifyTtsError(err) {
  const rawMessage = err instanceof Error ? err.message : String(err ?? '');
  const lower = rawMessage.toLowerCase();

  if (
    lower.includes('api_key_invalid') ||
    lower.includes('permission_denied') ||
    lower.includes('api key not valid') ||
    lower.includes('403')
  ) {
    return {
      status: 403,
      message: 'Gemini API 키가 유효하지 않거나 권한이 없습니다. .env의 GEMINI_API_KEY를 확인해 주세요.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      status: 429,
      message: 'Gemini API 호출 한도를 초과했습니다. 잠시 후 다시 시도하거나 OS 음성으로 전환해 주세요.',
    };
  }
  if (lower.includes('404') || lower.includes('not_found')) {
    return {
      status: 502,
      message: 'Gemini TTS 모델을 사용할 수 없습니다. OS 음성으로 전환하거나 잠시 후 다시 시도해 주세요.',
    };
  }
  return {
    status: 502,
    message: 'Gemini AI 음성 생성 중 일시적인 오류가 발생했습니다. 네트워크 상태를 확인하거나 OS 음성으로 전환해 주세요.',
  };
}

function buildTtsPrompt(text, languageCode) {
  if (languageCode.toLowerCase().startsWith('ko')) {
    return (
      '한 명의 차분하고 일관된 한국어 오디오북 낭독자 목소리로, 일정한 음높이·속도·어조를 유지해 아래 원문만 그대로 읽어주세요. ' +
      '화자나 말투를 바꾸지 말고, 영문 용어나 숫자도 같은 한국어 낭독자 목소리로 자연스럽게 이어 읽으세요. 추가 설명이나 감탄사는 넣지 마세요.\n\n' +
      text
    );
  }
  return (
    'Read the following text verbatim in one calm, steady, consistent audiobook narrator voice with even pitch and pace. ' +
    'Do not change speaker, accent, or style, and do not add commentary.\n\n' +
    text
  );
}

/**
 * Calls Gemini REST API with `responseModalities: ['AUDIO']` and returns browser-playable audio (WAV).
 */
export async function synthesizeGeminiSpeech({
  apiKey,
  model = DEFAULT_TTS_MODEL,
  text,
  voiceName = 'Kore',
  languageCode = DEFAULT_TTS_LANGUAGE_CODE,
  fetchImpl = globalThis.fetch,
}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch API is unavailable in this Node runtime.');
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const buildPayload = (includeConsistencyParams) => ({
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: buildTtsPrompt(text, languageCode),
          },
        ],
      },
    ],
    generationConfig: {
      responseModalities: ['AUDIO'],
      ...(includeConsistencyParams ? { temperature: GEMINI_TTS_TEMPERATURE } : {}),
      speechConfig: {
        ...(includeConsistencyParams ? { languageCode } : {}),
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName },
        },
      },
    },
  });

  let useConsistencyParams = true;
  let lastErr;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(buildPayload(useConsistencyParams)),
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        const lowerErr = errText.toLowerCase();
        if (
          response.status === 400 &&
          useConsistencyParams &&
          (lowerErr.includes('languagecode') ||
            lowerErr.includes('language_code') ||
            lowerErr.includes('temperature'))
        ) {
          useConsistencyParams = false;
          continue;
        }
        const err = new Error(`Gemini TTS HTTP ${response.status}: ${errText}`);
        const retryable = response.status === 429 || response.status >= 500;
        if (!retryable || attempt >= 2) {
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, 900));
        continue;
      }

      const data = await response.json();
      const parts = data?.candidates?.[0]?.content?.parts;
      const audioPart = Array.isArray(parts)
        ? parts.find((p) => p?.inlineData && typeof p.inlineData.data === 'string')
        : null;

      if (!audioPart) {
        throw new Error('Gemini TTS 응답에 오디오 데이터가 포함되지 않았습니다.');
      }

      const rawBase64 = audioPart.inlineData.data;
      const rawMime = String(audioPart.inlineData.mimeType || 'audio/L16;codec=pcm;rate=24000');
      const lowerMime = rawMime.toLowerCase();

      if (lowerMime.includes('pcm') || lowerMime.includes('audio/l16')) {
        const sampleRate = parsePcmSampleRate(rawMime, 24000);
        const pcmBytes = Buffer.from(rawBase64, 'base64');
        const wavBytes = pcm16LeToWavBuffer(pcmBytes, sampleRate, 1, 16);
        return {
          audioBase64: wavBytes.toString('base64'),
          mimeType: 'audio/wav',
          voiceName,
          model,
        };
      }

      return {
        audioBase64: rawBase64,
        mimeType: rawMime,
        voiceName,
        model,
      };
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      const isNetworkRetryable =
        msg.includes('fetch failed') || msg.includes('econnreset') || msg.includes('timeout');
      if (!isNetworkRetryable || attempt >= 2) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 700));
    }
  }

  throw lastErr;
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function readJsonBody(req, maxBytes = MAX_TTS_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;

    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        const err = new Error('요청 크기가 허용 한도를 초과했습니다.');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf-8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        const err = new Error('올바른 JSON 형식이 아닙니다.');
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on('error', (err) => reject(err));
  });
}

/**
 * Handles `/api/tts/*` endpoints for `local-http-server.mjs`.
 */
export async function handleLocalTtsApi(req, res, baseDir, options = {}) {
  const rawUrl = (req.url || '').split('?')[0];
  const method = (req.method || 'GET').toUpperCase();

  if (!rawUrl.startsWith('/api/tts')) {
    return false;
  }

  if (rawUrl === '/api/tts/status' && method === 'GET') {
    const cfg = resolveLocalTtsConfig(baseDir);
    sendJson(res, 200, {
      geminiAvailable: Boolean(cfg.apiKey),
      model: cfg.model,
      voices: GEMINI_TTS_VOICES,
    });
    return true;
  }

  if (rawUrl === '/api/tts/synthesize' && method === 'POST') {
    let body;
    try {
      body = await readJsonBody(req, MAX_TTS_BODY_BYTES);
    } catch (err) {
      sendJson(res, err?.statusCode || 400, {
        error: err instanceof Error ? err.message : '요청을 읽지 못했습니다.',
      });
      return true;
    }

    const validated = validateTtsPayload(body);
    if (!validated.ok) {
      sendJson(res, 400, { error: validated.error });
      return true;
    }

    const cfg = resolveLocalTtsConfig(baseDir);
    if (!cfg.apiKey) {
      sendJson(res, 503, {
        error:
          'GEMINI_API_KEY가 설정되지 않았습니다. .env에 키를 입력하거나 OS 내장 음성을 사용해 주세요.',
      });
      return true;
    }

    try {
      const result = await synthesizeGeminiSpeech({
        apiKey: cfg.apiKey,
        model: cfg.model,
        text: validated.text,
        voiceName: validated.voiceName,
        languageCode: validated.languageCode,
        fetchImpl: options.fetchImpl,
      });
      sendJson(res, 200, result);
    } catch (err) {
      const classified = classifyTtsError(err);
      sendJson(res, classified.status, { error: classified.message });
    }
    return true;
  }

  sendJson(res, 404, { error: 'Unknown TTS endpoint' });
  return true;
}
