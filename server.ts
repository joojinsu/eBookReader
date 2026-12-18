import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  callAntigravityCli,
  extractJsonObjectFromText,
  resolveAntigravityCliConfig,
} from './local-ocr-api.mjs';
import {
  classifyTtsError,
  GEMINI_TTS_VOICES,
  resolveLocalTtsConfig,
  synthesizeGeminiSpeech,
  validateTtsPayload,
} from './local-tts-api.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const OCR_MODEL = 'gemini-3.5-flash-lite';
const ALLOWED_LANGUAGES = new Set(['kor+eng', 'kor', 'eng']);
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BASE64_LEN = 8 * 1024 * 1024;

function validateOcrImagePayload(
  imageBase64: unknown,
  mimeType: unknown
): { ok: true; base64: string; mimeType: string } | { ok: false; error: string } {
  if (typeof mimeType !== 'string' || !ALLOWED_MIME_TYPES.has(mimeType)) {
    return {
      ok: false,
      error: '지원하지 않는 이미지 형식입니다. (JPEG, PNG, WebP만 허용)',
    };
  }
  if (typeof imageBase64 !== 'string' || imageBase64.trim().length < 32) {
    return { ok: false, error: '유효한 페이지 이미지 데이터가 필요합니다.' };
  }
  const stripped = imageBase64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '').trim();
  if (stripped.length > MAX_IMAGE_BASE64_LEN) {
    return { ok: false, error: '이미지 크기가 허용 한도(6MB)를 초과했습니다.' };
  }
  if (!/^[A-Za-z0-9+/=\s]+$/.test(stripped)) {
    return { ok: false, error: '이미지 인코딩 형식이 올바르지 않습니다.' };
  }
  return { ok: true, base64: stripped.replace(/\s+/g, ''), mimeType };
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function classifyGeminiError(err: unknown): { status: number; message: string } {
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
      message:
        'Gemini API 키가 유효하지 않거나 권한이 없습니다. AI Studio의 Settings > Secrets 패널에서 GEMINI_API_KEY를 확인해 주세요.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      status: 429,
      message:
        'Gemini API 호출 한도를 초과했습니다. 잠시 후 다시 시도하거나 Settings > Secrets에서 결제 연동 키를 선택해 주세요.',
    };
  }
  if (lower.includes('404') || lower.includes('not_found')) {
    return {
      status: 502,
      message: '요청한 AI OCR 모델을 찾을 수 없습니다. 잠시 후 다시 시도해 주세요.',
    };
  }
  return {
    status: 502,
    message: 'AI 문자 인식 처리 중 일시적인 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.',
  };
}

async function generateWithRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      const isRateLimit =
        msg.includes('429') || msg.includes('resource_exhausted') || msg.includes('rate');
      const isRetryable =
        isRateLimit ||
        msg.includes('503') ||
        msg.includes('502') ||
        msg.includes('500') ||
        msg.includes('timeout') ||
        msg.includes('econnreset') ||
        msg.includes('unavailable');
      if (!isRetryable || attempt >= maxAttempts) {
        throw err;
      }
      const delayMs = isRateLimit ? 1500 * attempt : 700 * attempt;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastErr;
}

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  app.disable('x-powered-by');
  app.use(express.json({ limit: '24mb' }));

  // Check Gemini API and Antigravity CLI OCR availability (never leaks API keys)
  app.get('/api/ocr/status', (_req, res) => {
    const client = getGeminiClient();
    const agyCfg = resolveAntigravityCliConfig(__dirname);
    res.json({
      geminiAvailable: Boolean(client),
      antigravityAvailable: Boolean(agyCfg.available),
      model: OCR_MODEL,
      antigravityModel: agyCfg.model,
    });
  });

  // High-accuracy Korean + English PDF page OCR via explicitly chosen provider
  app.post('/api/ocr/page', async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const rawProvider = body?.provider;
    const provider =
      rawProvider === undefined || rawProvider === null || rawProvider === ''
        ? 'gemini'
        : rawProvider === 'gemini' || rawProvider === 'antigravity'
          ? rawProvider
          : null;
    if (!provider) {
      res.status(400).json({
        error: '지원하지 않는 OCR 엔진입니다. (gemini 또는 antigravity만 허용)',
      });
      return;
    }

    const validated = validateOcrImagePayload(body?.imageBase64, body?.mimeType);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const language =
      typeof body?.language === 'string' && ALLOWED_LANGUAGES.has(body.language)
        ? body.language
        : 'kor+eng';
    const pageNumber =
      typeof body?.pageNumber === 'number' &&
      Number.isInteger(body.pageNumber) &&
      body.pageNumber >= 1 &&
      body.pageNumber <= 20000
        ? body.pageNumber
        : 1;

    const langHint =
      language === 'kor'
        ? '한국어 위주의 도서 페이지입니다.'
        : language === 'eng'
          ? '영어 위주의 도서 페이지입니다.'
          : '한국어와 영문 기술 용어/코드가 혼용된 도서 페이지입니다.';

    if (provider === 'antigravity') {
      const agyCfg = resolveAntigravityCliConfig(__dirname);
      if (!agyCfg.available || !agyCfg.cliPath) {
        res.status(503).json({
          error:
            'Antigravity CLI(agy)를 찾을 수 없습니다. agy를 설치하거나 .env 파일에 ANTIGRAVITY_CLI_PATH를 지정해 주세요.',
        });
        return;
      }

      try {
        const stdout = await callAntigravityCli({
          cliPath: agyCfg.cliPath,
          model: agyCfg.model,
          images: [{ base64: validated.base64, mimeType: validated.mimeType, pageNumber }],
          promptBuilder: (files: Array<{ fileName: string; pageNumber: number }>) =>
            [
              '당신은 한국어·영문 기술서 및 전자책 전문 고정밀 OCR 엔진입니다. 대각선 워터마크(예: 993713), 점선 리더, 러닝헤더는 제외하고 한글 띄어쓰기와 영문 용어를 원문 그대로 복원하세요.',
              `첨부 이미지 파일 ${files[0].fileName} (PDF ${pageNumber}쪽)의 모든 본문과 제목을 정확히 OCR 추출하세요. ${langHint}`,
              '다른 설명이나 코드펜스 없이 반드시 아래 JSON 형식만 단독으로 출력하세요:',
              '{"heading":"대표 장/절 제목 또는 빈 문자열","paragraphs":[{"type":"heading|body|quote","text":"추출 문단"}]}',
            ].join('\n\n'),
        });
        const extractedJson = extractJsonObjectFromText(stdout);
        res.json({ rawText: extractedJson ?? stdout });
      } catch (err) {
        res.status(502).json({
          error:
            err instanceof Error
              ? err.message
              : 'Antigravity CLI 문자 인식 처리 중 오류가 발생했습니다.',
        });
      }
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY가 설정되지 않았습니다. AI Studio의 Settings > Secrets 패널 또는 .env 파일에서 API 키를 확인하거나 다른 OCR 엔진을 선택해 주세요.',
      });
      return;
    }

    try {
      const response = await generateWithRetry(() =>
        ai.models.generateContent({
          model: OCR_MODEL,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: validated.mimeType,
                  data: validated.base64,
                },
              },
              {
                text: `이 도서 페이지(PDF ${pageNumber}쪽)의 모든 본문과 제목을 정확히 OCR 추출해 JSON으로 반환해 주세요. ${langHint}`,
              },
            ],
          },
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
            systemInstruction:
              '당신은 한국어·영문 기술서 및 전자책 전문 고정밀 OCR 엔진입니다. ' +
              '규칙: (1) 대각선·반투명·반복 숫자 워터마크(예: 993713, 무단복제 금지 등), 목차의 긴 점선 리더(......), 페이지 상/하단 장식 러닝헤더·단독 쪽번호는 제외합니다. ' +
              '(2) 한글 띄어쓰기와 조사(은/는/이/가/을/를/의/과/와)를 원문 그대로 자연스럽게 복원하고, 영문 용어·코드·숫자·기호(LLM, RAG, LangChain 등)를 정확히 유지합니다. ' +
              '(3) 초록색·컬러 배지나 제목(PART, CHAPTER, 1.1 등)은 type="heading"으로, 인용/콜아웃 박스는 type="quote"로, 일반 본문은 자연스러운 문단 단위로 합쳐 type="body"로 반환합니다. ' +
              '(4) 이미지에 없는 내용은 절대 지어내지 말고, 텍스트가 전혀 없는 그림 전용 페이지라면 paragraphs를 빈 배열로 반환하세요.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                heading: {
                  type: Type.STRING,
                  description: '이 페이지의 최상단 대표 장/절 제목 (없으면 빈 문자열)',
                },
                paragraphs: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      type: {
                        type: Type.STRING,
                        description: 'heading | body | quote 중 하나',
                      },
                      text: {
                        type: Type.STRING,
                        description: '정확하게 추출된 문단 텍스트',
                      },
                    },
                    required: ['type', 'text'],
                  },
                },
              },
              required: ['paragraphs'],
            },
          },
        })
      );

      const rawText = (response.text ?? '').trim();
      res.json({ rawText });
    } catch (err) {
      const classified = classifyGeminiError(err);
      res.status(classified.status).json({ error: classified.message });
    }
  });

  // High-accuracy hierarchical Table of Contents extraction via explicitly chosen provider
  app.post('/api/ocr/toc', async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const rawProvider = body?.provider;
    const provider =
      rawProvider === undefined || rawProvider === null || rawProvider === ''
        ? 'gemini'
        : rawProvider === 'gemini' || rawProvider === 'antigravity'
          ? rawProvider
          : null;
    if (!provider) {
      res.status(400).json({
        error: '지원하지 않는 OCR 엔진입니다. (gemini 또는 antigravity만 허용)',
      });
      return;
    }

    const rawPages = Array.isArray(body?.pages) ? body.pages : [];
    if (rawPages.length === 0 || rawPages.length > 8) {
      res.status(400).json({
        error: '목차 추출에는 1~8쪽의 페이지 이미지가 필요합니다.',
      });
      return;
    }

    const validatedPages: Array<{ pageNumber: number; base64: string; mimeType: string }> = [];
    for (const item of rawPages) {
      const p = item as Record<string, unknown>;
      const validated = validateOcrImagePayload(p?.imageBase64, p?.mimeType);
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }
      const pNum =
        typeof p?.pageNumber === 'number' && Number.isInteger(p.pageNumber) ? p.pageNumber : 1;
      validatedPages.push({
        pageNumber: pNum,
        base64: validated.base64,
        mimeType: validated.mimeType,
      });
    }

    if (provider === 'antigravity') {
      const agyCfg = resolveAntigravityCliConfig(__dirname);
      if (!agyCfg.available || !agyCfg.cliPath) {
        res.status(503).json({
          error:
            'Antigravity CLI(agy)를 찾을 수 없습니다. agy를 설치하거나 .env 파일에 ANTIGRAVITY_CLI_PATH를 지정해 주세요.',
        });
        return;
      }

      try {
        const stdout = await callAntigravityCli({
          cliPath: agyCfg.cliPath,
          model: agyCfg.model,
          images: validatedPages,
          promptBuilder: (files: Array<{ fileName: string; pageNumber: number }>) =>
            [
              '당신은 한국어·영문 도서의 인쇄 목차를 구조화하는 전문 비전 파서입니다. 대각선 워터마크와 점선 리더는 무시하고, 로마 숫자 서문은 isFrontmatter=true, PART 헤더는 isPartHeader=true/level=0, CHAPTER는 level=0, 1.1은 level=1, 1.1.1은 level=2로 분류하세요.',
              '아래 목차 이미지 파일들을 순서대로 읽고 모든 목차 항목을 추출하세요:',
              files.map((f) => `- ${f.fileName} (PDF ${f.pageNumber}페이지)`).join('\n'),
              '다른 설명이나 코드펜스 없이 반드시 아래 JSON 형식만 단독으로 출력하세요:',
              '{"entries":[{"title":"항목 제목","level":0,"printedPage":3,"isFrontmatter":false,"isPartHeader":false}]}',
            ].join('\n\n'),
        });
        const extractedJson = extractJsonObjectFromText(stdout);
        let parsed: { entries?: unknown[] } = { entries: [] };
        if (extractedJson) {
          try {
            parsed = JSON.parse(extractedJson) as { entries?: unknown[] };
          } catch {
            parsed = { entries: [] };
          }
        }
        res.json({ entries: Array.isArray(parsed.entries) ? parsed.entries : [] });
      } catch (err) {
        res.status(502).json({
          error:
            err instanceof Error
              ? err.message
              : 'Antigravity CLI 목차 추출 중 오류가 발생했습니다.',
        });
      }
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY가 설정되지 않았습니다. AI Studio의 Settings > Secrets 패널 또는 .env 파일에서 API 키를 확인하거나 다른 OCR 엔진을 선택해 주세요.',
      });
      return;
    }

    const parts: Array<
      { inlineData: { mimeType: string; data: string } } | { text: string }
    > = [];

    for (const page of validatedPages) {
      parts.push({ text: `[PDF ${page.pageNumber}페이지]` });
      parts.push({
        inlineData: {
          mimeType: page.mimeType,
          data: page.base64,
        },
      });
    }

    parts.push({
      text:
        '위 이미지들은 도서의 목차(차례/CONTENTS) 페이지입니다. ' +
        '모든 목차 항목을 순서대로 정확히 추출해 JSON으로 반환해 주세요. ' +
        'PART와 CHAPTER 배지는 제목과 합쳐서(예: "PART 1 개발 전 필요한 배경지식", "CHAPTER 1 LLM과 RAG 기초") level=0으로, ' +
        '1.1 / 1.2 같은 절은 level=1로, 1.1.1 같은 소절은 level=2로 분류하세요.',
    });

    try {
      const response = await generateWithRetry(() =>
        ai.models.generateContent({
          model: OCR_MODEL,
          contents: { parts },
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
            systemInstruction:
              '당신은 한국어·영문 도서의 인쇄 목차를 구조화하는 전문 비전 파서입니다. ' +
              '규칙: (1) 대각선 숫자 워터마크(예: 993713)와 점선 리더(......)는 완전히 무시합니다. ' +
              '(2) 로마 숫자 페이지(x, xiii, xv 등)로 표시된 서문·베타리더 후기·이 책에 대하여 항목은 isFrontmatter=true, printedPage=null로 표시합니다. ' +
              '(3) PART 헤더처럼 단독 페이지 번호가 없는 상위 부(Part) 항목은 isPartHeader=true, level=0, printedPage=null로 표시합니다. ' +
              '(4) 아라비아 숫자로 인쇄된 페이지 번호(예: 3, 4, 16, 21)는 printedPage에 정수로 정확히 기록합니다. ' +
              '(5) 한글·영문 철자와 띄어쓰기를 원문 그대로 깨끗하게 유지하고, 목차 항목이 없는 본문 페이지라면 entries를 빈 배열로 반환하세요.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                entries: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      title: {
                        type: Type.STRING,
                        description: '목차 항목 제목 (점선 리더 및 끝 페이지 번호 제외)',
                      },
                      level: {
                        type: Type.INTEGER,
                        description: '0=PART/CHAPTER 대제목, 1=1.1 절, 2=1.1.1 소절',
                      },
                      printedPage: {
                        type: Type.INTEGER,
                        nullable: true,
                        description: '인쇄된 아라비아 페이지 번호 (로마 숫자나 PART 헤더는 null)',
                      },
                      isFrontmatter: {
                        type: Type.BOOLEAN,
                        description: '로마 숫자 서문/후기/머리말 여부',
                      },
                      isPartHeader: {
                        type: Type.BOOLEAN,
                        description: 'PART / 제1부 등 상위 부 구분 헤더 여부',
                      },
                    },
                    required: ['title', 'level'],
                  },
                },
              },
              required: ['entries'],
            },
          },
        })
      );

      const rawText = (response.text ?? '{}').trim();
      let parsed: { entries?: unknown[] } = { entries: [] };
      try {
        const cleaned = rawText
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/\s*```$/i, '')
          .trim();
        parsed = JSON.parse(cleaned) as { entries?: unknown[] };
      } catch {
        parsed = { entries: [] };
      }

      res.json({ entries: Array.isArray(parsed.entries) ? parsed.entries : [] });
    } catch (err) {
      const classified = classifyGeminiError(err);
      res.status(classified.status).json({ error: classified.message });
    }
  });

  // Gemini TTS availability & synthesis endpoints
  app.get('/api/tts/status', (_req, res) => {
    const cfg = resolveLocalTtsConfig(__dirname);
    res.json({
      geminiAvailable: Boolean(cfg.apiKey),
      model: cfg.model,
      voices: GEMINI_TTS_VOICES,
    });
  });

  app.post('/api/tts/synthesize', async (req, res) => {
    const validated = validateTtsPayload(req.body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const cfg = resolveLocalTtsConfig(__dirname);
    if (!cfg.apiKey) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY가 설정되지 않았습니다. .env에 키를 입력하거나 OS 내장 음성을 사용해 주세요.',
      });
      return;
    }

    try {
      const result = await synthesizeGeminiSpeech({
        apiKey: cfg.apiKey,
        model: cfg.model,
        text: validated.text,
        voiceName: validated.voiceName,
        languageCode: validated.languageCode,
      });
      res.json(result);
    } catch (err) {
      const classified = classifyTtsError(err);
      res.status(classified.status).json({ error: classified.message });
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Not found');
      }
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${port}`);
  });
}

void startServer();
