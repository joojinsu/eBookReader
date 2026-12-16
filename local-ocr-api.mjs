/**
 * Zero-dependency local OCR API handler for `run-local.mjs`.
 * Supports two explicitly selectable server-side AI providers (never auto-switches):
 * 1. `gemini` — Gemini Vision API via `GEMINI_API_KEY` (SDK if installed, native `fetch` fallback)
 * 2. `antigravity` — Local Google Antigravity CLI (`agy -p --mode auto`, prompt via stdin)
 *
 * Serves `/api/ocr/status`, `/api/ocr/page`, and `/api/ocr/toc` on 127.0.0.1.
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const OCR_MODEL = 'gemini-3.5-flash-lite';
const ALLOWED_PROVIDERS = new Set(['gemini', 'antigravity']);
const ALLOWED_LANGUAGES = new Set(['kor+eng', 'kor', 'eng']);
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MIME_TO_EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};
const MAX_IMAGE_BASE64_LEN = 8 * 1024 * 1024;
const MAX_REQUEST_BODY_BYTES = 24 * 1024 * 1024;
const CLI_TIMEOUT_MS = 120_000;
const CLI_MAX_OUTPUT_BYTES = 4 * 1024 * 1024;
const SAFE_MODEL_NAME_RE = /^[a-zA-Z0-9._:/-]{1,80}$/;

const PAGE_OCR_SYSTEM_INSTRUCTION =
  '당신은 한국어·영문 기술서 및 전자책 전문 고정밀 OCR 엔진입니다. ' +
  '규칙: (1) 대각선·반투명·반복 숫자 워터마크(예: 993713, 무단복제 금지 등), 목차의 긴 점선 리더(......), 페이지 상/하단 장식 러닝헤더·단독 쪽번호는 제외합니다. ' +
  '(2) 한글 띄어쓰기와 조사(은/는/이/가/을/를/의/과/와)를 원문 그대로 자연스럽게 복원하고, 영문 용어·코드·숫자·기호(LLM, RAG, LangChain 등)를 정확히 유지합니다. ' +
  '(3) 초록색·컬러 배지나 제목(PART, CHAPTER, 1.1 등)은 type="heading"으로, 인용/콜아웃 박스는 type="quote"로, 일반 본문은 자연스러운 문단 단위로 합쳐 type="body"로 반환합니다. ' +
  '(4) 이미지에 없는 내용은 절대 지어내지 말고, 텍스트가 전혀 없는 그림 전용 페이지라면 paragraphs를 빈 배열로 반환하세요.';

const TOC_OCR_SYSTEM_INSTRUCTION =
  '당신은 한국어·영문 도서의 인쇄 목차를 구조화하는 전문 비전 파서입니다. ' +
  '규칙: (1) 대각선 숫자 워터마크(예: 993713)와 점선 리더(......)는 완전히 무시합니다. ' +
  '(2) 로마 숫자 페이지(x, xiii, xv 등)로 표시된 서문·베타리더 후기·이 책에 대하여 항목은 isFrontmatter=true, printedPage=null로 표시합니다. ' +
  '(3) PART 헤더처럼 단독 페이지 번호가 없는 상위 부(Part) 항목은 isPartHeader=true, level=0, printedPage=null로 표시합니다. ' +
  '(4) 아라비아 숫자로 인쇄된 페이지 번호(예: 3, 4, 16, 21)는 printedPage에 정수로 정확히 기록합니다. ' +
  '(5) 한글·영문 철자와 띄어쓰기를 원문 그대로 깨끗하게 유지하고, 목차 항목이 없는 본문 페이지라면 entries를 빈 배열로 반환하세요.';

const PAGE_OCR_SCHEMA = {
  type: 'OBJECT',
  properties: {
    heading: {
      type: 'STRING',
      description: '이 페이지의 최상단 대표 장/절 제목 (없으면 빈 문자열)',
    },
    paragraphs: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          type: {
            type: 'STRING',
            description: 'heading | body | quote 중 하나',
          },
          text: {
            type: 'STRING',
            description: '정확하게 추출된 문단 텍스트',
          },
        },
        required: ['type', 'text'],
      },
    },
  },
  required: ['paragraphs'],
};

const TOC_OCR_SCHEMA = {
  type: 'OBJECT',
  properties: {
    entries: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          title: {
            type: 'STRING',
            description: '목차 항목 제목 (점선 리더 및 끝 페이지 번호 제외)',
          },
          level: {
            type: 'INTEGER',
            description: '0=PART/CHAPTER 대제목, 1=1.1 절, 2=1.1.1 소절',
          },
          printedPage: {
            type: 'INTEGER',
            nullable: true,
            description: '인쇄된 아라비아 페이지 번호 (로마 숫자나 PART 헤더는 null)',
          },
          isFrontmatter: {
            type: 'BOOLEAN',
            description: '로마 숫자 서문/후기/머리말 여부',
          },
          isPartHeader: {
            type: 'BOOLEAN',
            description: 'PART / 제1부 등 상위 부 구분 헤더 여부',
          },
        },
        required: ['title', 'level'],
      },
    },
  },
  required: ['entries'],
};

function decodeEnvFile(buffer) {
  if (!buffer || buffer.length === 0) return '';
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString('utf16le');
  }
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.subarray(3).toString('utf8');
  }
  return buffer.toString('utf8');
}

export function parseEnvContent(content) {
  const result = {};
  const lines = String(content || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const withoutExport = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
    const eqIdx = withoutExport.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = withoutExport.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

    let value = withoutExport.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    } else {
      const commentIdx = value.indexOf(' #');
      if (commentIdx >= 0) {
        value = value.slice(0, commentIdx).trim();
      }
    }
    result[key] = value.trim();
  }
  return result;
}

function readLocalEnvMap(baseDir) {
  const merged = {};
  for (const filename of ['.env', '.env.local']) {
    const filePath = path.join(baseDir, filename);
    if (!fs.existsSync(filePath)) continue;
    try {
      Object.assign(merged, parseEnvContent(decodeEnvFile(fs.readFileSync(filePath))));
    } catch {
      // Ignore unreadable env file
    }
  }
  return merged;
}

function isUsableApiKey(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length < 10) return false;
  const upper = trimmed.toUpperCase();
  if (upper === 'MY_GEMINI_API_KEY' || upper === 'YOUR_API_KEY' || upper === 'YOUR_GEMINI_API_KEY') {
    return false;
  }
  return true;
}

/**
 * Resolves `GEMINI_API_KEY` from process environment or `.env` / `.env.local` in `baseDir`.
 */
export function resolveLocalGeminiConfig(baseDir) {
  const envFromProcess = process.env.GEMINI_API_KEY;
  if (isUsableApiKey(envFromProcess)) {
    return {
      apiKey: envFromProcess.trim(),
      source: 'env',
      hasEnvTxtTypo: false,
    };
  }

  let resolvedKey = '';
  let source = 'none';

  for (const filename of ['.env', '.env.local']) {
    const filePath = path.join(baseDir, filename);
    if (!fs.existsSync(filePath)) continue;
    try {
      const parsed = parseEnvContent(decodeEnvFile(fs.readFileSync(filePath)));
      if (isUsableApiKey(parsed.GEMINI_API_KEY)) {
        resolvedKey = parsed.GEMINI_API_KEY;
        source = filename;
      }
    } catch {
      // Ignore unreadable env file
    }
  }

  const hasEnvFile =
    fs.existsSync(path.join(baseDir, '.env')) || fs.existsSync(path.join(baseDir, '.env.local'));
  const hasEnvTxtTypo = !hasEnvFile && fs.existsSync(path.join(baseDir, '.env.txt'));

  return {
    apiKey: resolvedKey || null,
    source,
    hasEnvTxtTypo,
  };
}

/**
 * Detects an installed Antigravity CLI (`agy`) binary from `.env` (`ANTIGRAVITY_CLI_PATH`),
 * process environment, PATH (`where`/`which`), or standard Windows install paths.
 */
export function resolveAntigravityCliConfig(baseDir) {
  const fileEnv = readLocalEnvMap(baseDir);
  const rawModel = (process.env.ANTIGRAVITY_MODEL || fileEnv.ANTIGRAVITY_MODEL || '').trim();
  const model = SAFE_MODEL_NAME_RE.test(rawModel) ? rawModel : null;

  const configuredPath = (
    process.env.ANTIGRAVITY_CLI_PATH ||
    fileEnv.ANTIGRAVITY_CLI_PATH ||
    ''
  ).trim();

  if (configuredPath) {
    const resolved = path.resolve(baseDir, configuredPath);
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
      return { available: true, cliPath: resolved, model, source: 'configured' };
    }
  }

  // Probe system PATH for `agy`
  try {
    const probeCmd = process.platform === 'win32' ? 'where' : 'which';
    const probe = spawnSync(probeCmd, ['agy'], {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true,
    });
    if (probe.status === 0 && probe.stdout) {
      const candidates = probe.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && fs.existsSync(line));

      if (candidates.length > 0) {
        let best = candidates[0];
        if (process.platform === 'win32') {
          best =
            candidates.find((c) => /\.exe$/i.test(c)) ||
            candidates.find((c) => /\.cmd$/i.test(c)) ||
            candidates.find((c) => /\.bat$/i.test(c)) ||
            candidates[0];
        }
        return { available: true, cliPath: best, model, source: 'PATH' };
      }
    }
  } catch {
    // PATH lookup unavailable
  }

  // Common Windows user-space fallback locations
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || '';
    const appData = process.env.APPDATA || '';
    const winCandidates = [
      localAppData && path.join(localAppData, 'Programs', 'Antigravity', 'bin', 'agy.exe'),
      localAppData && path.join(localAppData, 'Programs', 'Antigravity', 'bin', 'agy.cmd'),
      appData && path.join(appData, 'npm', 'agy.cmd'),
    ].filter(Boolean);

    for (const candidate of winCandidates) {
      if (fs.existsSync(candidate)) {
        return { available: true, cliPath: candidate, model, source: 'windows-default' };
      }
    }
  }

  return { available: false, cliPath: null, model, source: 'none' };
}

export function validateOcrImagePayload(imageBase64, mimeType) {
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

/**
 * Extracts the first balanced JSON object from CLI stdout (tolerating markdown fences
 * or brief status preamble lines emitted by headless CLI tools).
 */
export function extractJsonObjectFromText(rawText) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return null;

  const strippedFence = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const direct = JSON.parse(strippedFence);
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      return strippedFence;
    }
  } catch {
    // Continue scanning for embedded JSON object
  }

  // Also check fenced json block anywhere inside stdout
  const fenceMatch = trimmed.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/i);
  if (fenceMatch) {
    try {
      const parsed = JSON.parse(fenceMatch[1]);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return fenceMatch[1];
      }
    } catch {
      // Fall through to balanced brace scanner
    }
  }

  for (let start = 0; start < trimmed.length; start++) {
    if (trimmed[start] !== '{') continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let end = start; end < trimmed.length; end++) {
      const ch = trimmed[end];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          const candidate = trimmed.slice(start, end + 1);
          try {
            const parsed = JSON.parse(candidate);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              return candidate;
            }
          } catch {
            // Try next opening brace
          }
          break;
        }
      }
    }
  }

  return null;
}

function classifyGeminiError(err) {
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
        'Gemini API 키가 유효하지 않거나 권한이 없습니다. 프로젝트 폴더의 .env 파일에 입력한 GEMINI_API_KEY를 확인해 주세요.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      status: 429,
      message: 'Gemini API 호출 한도를 초과했습니다. 잠시 후 다시 시도해 주세요.',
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

let cachedGenAiModule = undefined;
async function tryLoadGenAiSdk() {
  if (cachedGenAiModule !== undefined) return cachedGenAiModule;
  try {
    cachedGenAiModule = await import('@google/genai');
  } catch {
    cachedGenAiModule = null;
  }
  return cachedGenAiModule;
}

async function generateWithRetry(fn, maxAttempts = 3) {
  let lastErr;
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

async function callGeminiStructured({ apiKey, parts, systemInstruction, responseSchema, forceRest = false }) {
  const sdk = forceRest ? null : await tryLoadGenAiSdk();

  if (sdk && sdk.GoogleGenAI) {
    const ai = new sdk.GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const response = await generateWithRetry(() =>
      ai.models.generateContent({
        model: OCR_MODEL,
        contents: { parts },
        config: {
          thinkingConfig: { thinkingLevel: sdk.ThinkingLevel?.MINIMAL ?? 'MINIMAL' },
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema,
        },
      })
    );
    return (response.text ?? '').trim();
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(OCR_MODEL)}:generateContent`;
  const payload = {
    systemInstruction: {
      parts: [{ text: systemInstruction }],
    },
    contents: [
      {
        role: 'user',
        parts,
      },
    ],
    generationConfig: {
      thinkingConfig: { thinkingLevel: 'MINIMAL' },
      responseMimeType: 'application/json',
      responseSchema,
    },
  };

  return generateWithRetry(async () => {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
        'User-Agent': 'aistudio-build',
      },
      body: JSON.stringify(payload),
    });

    const bodyText = await res.text();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${bodyText.slice(0, 300)}`);
    }

    const parsed = JSON.parse(bodyText);
    const candidateParts = parsed?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(candidateParts)) return '';
    return candidateParts
      .map((p) => (typeof p?.text === 'string' ? p.text : ''))
      .join('')
      .trim();
  });
}

function quoteWinCmdArg(arg, forceQuote = false) {
  const str = String(arg ?? '');
  if (/[\r\n"]/.test(str)) {
    throw new Error('Antigravity CLI 실행 인자에 허용되지 않는 문자가 포함되어 있습니다.');
  }
  if (forceQuote || /[\s=&|<>^()%!]/.test(str)) {
    return `"${str}"`;
  }
  return str;
}

/**
 * Builds the Antigravity CLI (`agy`) spawn invocation.
 *
 * Antigravity CLI requires `--mode auto` (and optional `--model <id>`) BEFORE `-p=...`,
 * with the prompt value attached directly to `-p=<prompt>` rather than passing `-p` before
 * `--mode` (which causes `agy` to treat `"--mode"` as the prompt string and exit with code 2).
 *
 * Full multi-line Korean OCR instructions are written to `./prompt.txt` in the isolated temp
 * working directory so Windows `cmd.exe` (CP949 / batch wrappers) never mangles Korean text,
 * newlines, quotes, or JSON braces.
 */
export function buildAntigravityCliInvocation({
  cliPath,
  model,
  savedFiles,
  platform = process.platform,
  comSpec = process.env.ComSpec || 'cmd.exe',
}) {
  const fileList = (savedFiles || [])
    .map((f) => f.fileName)
    .filter((name) => typeof name === 'string' && /^\.\/page-\d+\.[a-z0-9]+$/i.test(name));

  const filesClause =
    fileList.length > 0 ? ` and ${fileList.join(', ')}` : '';

  const inlinePrompt =
    `Read ./prompt.txt${filesClause} in the current directory, follow every instruction in ./prompt.txt exactly, and print only the requested JSON.`;

  const cliArgs = ['--mode', 'auto'];
  if (model && SAFE_MODEL_NAME_RE.test(model)) {
    cliArgs.push('--model', model);
  }
  cliArgs.push(`-p=${inlinePrompt}`);

  const isWinBatch = platform === 'win32' && /\.(cmd|bat)$/i.test(cliPath);
  if (isWinBatch) {
    const quotedExe = quoteWinCmdArg(cliPath, true);
    const quotedArgs = cliArgs.map((arg) => quoteWinCmdArg(arg, false));
    const commandLine = `${quotedExe} ${quotedArgs.join(' ')}`;
    return {
      spawnExe: comSpec || 'cmd.exe',
      spawnArgs: ['/d', '/s', '/c', `"${commandLine}"`],
      cliArgs,
      inlinePrompt,
      windowsVerbatimArguments: true,
    };
  }

  return {
    spawnExe: cliPath,
    spawnArgs: cliArgs,
    cliArgs,
    inlinePrompt,
    windowsVerbatimArguments: false,
  };
}

/**
 * Safely executes the installed Antigravity CLI (`agy`) in headless mode (`--mode auto -p=...`)
 * with full instructions written to `./prompt.txt` and validated page images written to an
 * isolated temporary directory that is always deleted in `finally`.
 */
export async function callAntigravityCli({
  cliPath,
  model,
  images,
  promptBuilder,
  timeoutMs = CLI_TIMEOUT_MS,
}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'seojae-agy-'));
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(tmpDir, 0o700);
    } catch {
      // Ignore chmod errors on non-POSIX filesystems
    }
  }

  try {
    const savedFiles = [];
    for (let i = 0; i < images.length; i++) {
      const img = images[i];
      const ext = MIME_TO_EXT[img.mimeType] || '.jpg';
      const fileName = `page-${i + 1}${ext}`;
      const fullPath = path.join(tmpDir, fileName);
      fs.writeFileSync(fullPath, Buffer.from(img.base64, 'base64'));
      savedFiles.push({
        fileName: `./${fileName}`,
        pageNumber: img.pageNumber,
      });
    }

    const promptText = promptBuilder(savedFiles);
    fs.writeFileSync(path.join(tmpDir, 'prompt.txt'), promptText, 'utf8');

    const invocation = buildAntigravityCliInvocation({
      cliPath,
      model,
      savedFiles,
    });

    return await new Promise((resolve, reject) => {
      const child = spawn(invocation.spawnExe, invocation.spawnArgs, {
        cwd: tmpDir,
        shell: false,
        windowsHide: true,
        windowsVerbatimArguments: invocation.windowsVerbatimArguments,
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      const stdoutChunks = [];
      const stderrChunks = [];
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let finished = false;

      const timer = setTimeout(() => {
        if (finished) return;
        finished = true;
        child.kill('SIGTERM');
        setTimeout(() => child.kill('SIGKILL'), 1500).unref();
        reject(new Error('Antigravity CLI 응답 시간이 초과되었습니다(120초).'));
      }, timeoutMs);

      child.stdout.on('data', (chunk) => {
        stdoutBytes += chunk.length;
        if (stdoutBytes <= CLI_MAX_OUTPUT_BYTES) {
          stdoutChunks.push(chunk);
        }
      });

      child.stderr.on('data', (chunk) => {
        stderrBytes += chunk.length;
        if (stderrBytes <= 64 * 1024) {
          stderrChunks.push(chunk);
        }
      });

      child.on('error', (err) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        reject(new Error(`Antigravity CLI 실행 실패: ${err.message}`));
      });

      child.on('close', (code) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        const stdout = Buffer.concat(stdoutChunks).toString('utf8').trim();
        const stderr = Buffer.concat(stderrChunks).toString('utf8').trim();
        if (code !== 0) {
          const hint = stderr ? ` (${stderr.slice(0, 300)})` : '';
          reject(new Error(`Antigravity CLI가 오류 코드 ${code}로 종료되었습니다.${hint}`));
          return;
        }
        if (!stdout) {
          reject(
            new Error(
              'Antigravity CLI에서 출력이 비어 있습니다. 최신 버전(v1.4.4+)인지 또는 로그인 상태를 확인해 주세요.'
            )
          );
          return;
        }
        resolve(stdout);
      });

      child.stdin.on('error', () => {
        // Ignore EPIPE if process exits early
      });
      child.stdin.end();
    });
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Best-effort temp cleanup
    }
  }
}

function readJsonBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        const err = new Error('요청 크기가 허용 한도(24MB)를 초과했습니다.');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        const err = new Error('올바른 JSON 요청 형식이 아닙니다.');
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function resolveRequestedProvider(rawProvider) {
  if (rawProvider === undefined || rawProvider === null || rawProvider === '') {
    return { ok: true, provider: 'gemini' };
  }
  if (typeof rawProvider === 'string' && ALLOWED_PROVIDERS.has(rawProvider)) {
    return { ok: true, provider: rawProvider };
  }
  return { ok: false, error: '지원하지 않는 OCR 엔진입니다. (gemini 또는 antigravity만 허용)' };
}

/**
 * Handles `/api/ocr/*` requests for `run-local.mjs`.
 * Strictly honors the client's explicitly selected `provider` without silent fallback.
 */
export async function handleLocalOcrApi(req, res, baseDir) {
  const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
  const pathname = urlObj.pathname;
  if (!pathname.startsWith('/api/ocr')) {
    return false;
  }

  const method = (req.method || 'GET').toUpperCase();

  if (pathname === '/api/ocr/status' && method === 'GET') {
    const geminiCfg = resolveLocalGeminiConfig(baseDir);
    const agyCfg = resolveAntigravityCliConfig(baseDir);
    sendJson(res, 200, {
      geminiAvailable: Boolean(geminiCfg.apiKey),
      antigravityAvailable: Boolean(agyCfg.available),
      model: OCR_MODEL,
      antigravityModel: agyCfg.model,
    });
    return true;
  }

  if (pathname === '/api/ocr/page' && method === 'POST') {
    let body;
    try {
      body = await readJsonBody(req, MAX_REQUEST_BODY_BYTES);
    } catch (err) {
      sendJson(res, err?.statusCode || 400, {
        error: err instanceof Error ? err.message : '요청을 읽지 못했습니다.',
      });
      return true;
    }

    const providerCheck = resolveRequestedProvider(body?.provider);
    if (!providerCheck.ok) {
      sendJson(res, 400, { error: providerCheck.error });
      return true;
    }
    const provider = providerCheck.provider;

    const validated = validateOcrImagePayload(body?.imageBase64, body?.mimeType);
    if (!validated.ok) {
      sendJson(res, 400, { error: validated.error });
      return true;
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
      const agyCfg = resolveAntigravityCliConfig(baseDir);
      if (!agyCfg.available || !agyCfg.cliPath) {
        sendJson(res, 503, {
          error:
            'Antigravity CLI(agy)를 찾을 수 없습니다. agy를 설치하거나 .env 파일에 ANTIGRAVITY_CLI_PATH를 지정해 주세요.',
        });
        return true;
      }

      try {
        const stdout = await callAntigravityCli({
          cliPath: agyCfg.cliPath,
          model: agyCfg.model,
          images: [{ base64: validated.base64, mimeType: validated.mimeType, pageNumber }],
          promptBuilder: (files) =>
            [
              PAGE_OCR_SYSTEM_INSTRUCTION,
              `첨부 이미지 파일 ${files[0].fileName} (PDF ${pageNumber}쪽)의 모든 본문과 제목을 정확히 OCR 추출하세요. ${langHint}`,
              '다른 설명이나 코드펜스 없이 반드시 아래 JSON 형식만 단독으로 출력하세요:',
              '{"heading":"대표 장/절 제목 또는 빈 문자열","paragraphs":[{"type":"heading|body|quote","text":"추출 문단"}]}',
            ].join('\n\n'),
        });

        const extractedJson = extractJsonObjectFromText(stdout);
        sendJson(res, 200, { rawText: extractedJson ?? stdout });
      } catch (err) {
        sendJson(res, 502, {
          error:
            err instanceof Error
              ? err.message
              : 'Antigravity CLI 문자 인식 처리 중 오류가 발생했습니다.',
        });
      }
      return true;
    }

    // Explicit Gemini API provider
    const { apiKey } = resolveLocalGeminiConfig(baseDir);
    if (!apiKey) {
      sendJson(res, 503, {
        error:
          'GEMINI_API_KEY가 설정되지 않았습니다. 프로젝트 폴더의 .env 파일에 GEMINI_API_KEY를 입력하거나 다른 OCR 엔진을 선택해 주세요.',
      });
      return true;
    }

    try {
      const rawText = await callGeminiStructured({
        apiKey,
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
        systemInstruction: PAGE_OCR_SYSTEM_INSTRUCTION,
        responseSchema: PAGE_OCR_SCHEMA,
      });

      sendJson(res, 200, { rawText });
    } catch (err) {
      const classified = classifyGeminiError(err);
      sendJson(res, classified.status, { error: classified.message });
    }
    return true;
  }

  if (pathname === '/api/ocr/toc' && method === 'POST') {
    let body;
    try {
      body = await readJsonBody(req, MAX_REQUEST_BODY_BYTES);
    } catch (err) {
      sendJson(res, err?.statusCode || 400, {
        error: err instanceof Error ? err.message : '요청을 읽지 못했습니다.',
      });
      return true;
    }

    const providerCheck = resolveRequestedProvider(body?.provider);
    if (!providerCheck.ok) {
      sendJson(res, 400, { error: providerCheck.error });
      return true;
    }
    const provider = providerCheck.provider;

    const rawPages = Array.isArray(body?.pages) ? body.pages : [];
    if (rawPages.length === 0 || rawPages.length > 8) {
      sendJson(res, 400, {
        error: '목차 추출에는 1~8쪽의 페이지 이미지가 필요합니다.',
      });
      return true;
    }

    const validatedPages = [];
    for (const item of rawPages) {
      const validated = validateOcrImagePayload(item?.imageBase64, item?.mimeType);
      if (!validated.ok) {
        sendJson(res, 400, { error: validated.error });
        return true;
      }
      const pNum =
        typeof item?.pageNumber === 'number' && Number.isInteger(item.pageNumber)
          ? item.pageNumber
          : 1;
      validatedPages.push({
        base64: validated.base64,
        mimeType: validated.mimeType,
        pageNumber: pNum,
      });
    }

    if (provider === 'antigravity') {
      const agyCfg = resolveAntigravityCliConfig(baseDir);
      if (!agyCfg.available || !agyCfg.cliPath) {
        sendJson(res, 503, {
          error:
            'Antigravity CLI(agy)를 찾을 수 없습니다. agy를 설치하거나 .env 파일에 ANTIGRAVITY_CLI_PATH를 지정해 주세요.',
        });
        return true;
      }

      try {
        const stdout = await callAntigravityCli({
          cliPath: agyCfg.cliPath,
          model: agyCfg.model,
          images: validatedPages,
          promptBuilder: (files) =>
            [
              TOC_OCR_SYSTEM_INSTRUCTION,
              '아래 목차 이미지 파일들을 순서대로 읽고 모든 목차 항목을 추출하세요:',
              files.map((f) => `- ${f.fileName} (PDF ${f.pageNumber}페이지)`).join('\n'),
              'PART와 CHAPTER 배지는 제목과 합쳐서 level=0으로, 1.1/1.2 절은 level=1로, 1.1.1 소절은 level=2로 분류하세요.',
              '다른 설명이나 코드펜스 없이 반드시 아래 JSON 형식만 단독으로 출력하세요:',
              '{"entries":[{"title":"항목 제목","level":0,"printedPage":3,"isFrontmatter":false,"isPartHeader":false}]}',
            ].join('\n\n'),
        });

        const extractedJson = extractJsonObjectFromText(stdout);
        let parsed = { entries: [] };
        if (extractedJson) {
          try {
            parsed = JSON.parse(extractedJson);
          } catch {
            parsed = { entries: [] };
          }
        }

        sendJson(res, 200, { entries: Array.isArray(parsed.entries) ? parsed.entries : [] });
      } catch (err) {
        sendJson(res, 502, {
          error:
            err instanceof Error
              ? err.message
              : 'Antigravity CLI 목차 추출 중 오류가 발생했습니다.',
        });
      }
      return true;
    }

    // Explicit Gemini API provider
    const { apiKey } = resolveLocalGeminiConfig(baseDir);
    if (!apiKey) {
      sendJson(res, 503, {
        error:
          'GEMINI_API_KEY가 설정되지 않았습니다. 프로젝트 폴더의 .env 파일에 GEMINI_API_KEY를 입력하거나 다른 OCR 엔진을 선택해 주세요.',
      });
      return true;
    }

    const parts = [];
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
      const rawText = await callGeminiStructured({
        apiKey,
        parts,
        systemInstruction: TOC_OCR_SYSTEM_INSTRUCTION,
        responseSchema: TOC_OCR_SCHEMA,
      });

      let parsed = { entries: [] };
      try {
        const cleaned = rawText
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/\s*```$/i, '')
          .trim();
        parsed = JSON.parse(cleaned || '{}');
      } catch {
        parsed = { entries: [] };
      }

      sendJson(res, 200, { entries: Array.isArray(parsed.entries) ? parsed.entries : [] });
    } catch (err) {
      const classified = classifyGeminiError(err);
      sendJson(res, classified.status, { error: classified.message });
    }
    return true;
  }

  sendJson(res, 404, { error: 'Unknown OCR endpoint' });
  return true;
}

export { callGeminiStructured };
