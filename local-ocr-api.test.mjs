import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildAntigravityCliInvocation,
  extractJsonObjectFromText,
  handleLocalOcrApi,
  OCR_MODEL,
  parseEnvContent,
  resolveAntigravityCliConfig,
  resolveLocalGeminiConfig,
  validateOcrImagePayload,
} from './local-ocr-api.mjs';

test('parseEnvContent parses CRLF, quotes, export prefix, and inline comments', () => {
  const parsed = parseEnvContent(
    [
      '# comment line',
      'GEMINI_API_KEY="AIzaSyTestKeyValue1234567890"',
      "OTHER='hello'",
      'export EXTRA=plain_value # trailing comment',
    ].join('\r\n')
  );
  assert.equal(parsed.GEMINI_API_KEY, 'AIzaSyTestKeyValue1234567890');
  assert.equal(parsed.OTHER, 'hello');
  assert.equal(parsed.EXTRA, 'plain_value');
});

test('extractJsonObjectFromText extracts clean JSON from raw, fenced, and preamble-wrapped CLI output', () => {
  const direct = extractJsonObjectFromText('{"heading":"1장","paragraphs":[]}');
  assert.equal(JSON.parse(direct).heading, '1장');

  const fenced = extractJsonObjectFromText(
    'Reading ./page-1.jpg...\n```json\n{"entries":[{"title":"CHAPTER 1","level":0,"printedPage":3}]}\n```\nDone.'
  );
  assert.equal(JSON.parse(fenced).entries[0].title, 'CHAPTER 1');

  const embedded = extractJsonObjectFromText(
    'Status: ok\n{"heading":"PART 1","paragraphs":[{"type":"body","text":"내용 {중괄호} 포함"}]}\nFinished'
  );
  assert.equal(JSON.parse(embedded).paragraphs[0].text, '내용 {중괄호} 포함');
});

test('resolveLocalGeminiConfig handles UTF-8 BOM, UTF-16LE BOM, placeholder rejection, and .env.txt typo detection', () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'seojae-env-test-'));
  try {
    fs.writeFileSync(path.join(tmpDir, '.env.txt'), 'GEMINI_API_KEY=AIzaSyTypoKey123456\n');
    const typoCfg = resolveLocalGeminiConfig(tmpDir);
    assert.equal(typoCfg.apiKey, null);
    assert.equal(typoCfg.hasEnvTxtTypo, true);

    fs.writeFileSync(path.join(tmpDir, '.env'), 'GEMINI_API_KEY="MY_GEMINI_API_KEY"\n');
    const placeholderCfg = resolveLocalGeminiConfig(tmpDir);
    assert.equal(placeholderCfg.apiKey, null);
    assert.equal(placeholderCfg.hasEnvTxtTypo, false);

    const utf8Bom = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from('GEMINI_API_KEY="AIzaSyUtf8BomKey12345"\r\n', 'utf8'),
    ]);
    fs.writeFileSync(path.join(tmpDir, '.env'), utf8Bom);
    const bomCfg = resolveLocalGeminiConfig(tmpDir);
    assert.equal(bomCfg.apiKey, 'AIzaSyUtf8BomKey12345');
    assert.equal(bomCfg.source, '.env');

    const utf16Bom = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from('GEMINI_API_KEY=AIzaSyUtf16Key987654\r\n', 'utf16le'),
    ]);
    fs.writeFileSync(path.join(tmpDir, '.env.local'), utf16Bom);
    const utf16Cfg = resolveLocalGeminiConfig(tmpDir);
    assert.equal(utf16Cfg.apiKey, 'AIzaSyUtf16Key987654');
    assert.equal(utf16Cfg.source, '.env.local');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  }
});

test('buildAntigravityCliInvocation puts --mode auto before -p=<prompt> and quotes Windows .cmd safely', () => {
  const posix = buildAntigravityCliInvocation({
    cliPath: '/usr/local/bin/agy',
    model: 'gemini-3.1-pro',
    savedFiles: [{ fileName: './page-1.jpg', pageNumber: 1 }],
    platform: 'linux',
  });
  assert.equal(posix.spawnExe, '/usr/local/bin/agy');
  assert.equal(posix.windowsVerbatimArguments, false);
  assert.deepEqual(posix.spawnArgs.slice(0, 4), ['--mode', 'auto', '--model', 'gemini-3.1-pro']);
  assert.match(posix.spawnArgs[4], /^-p=Read \.\/prompt\.txt and \.\/page-1\.jpg/);
  assert.equal(posix.spawnArgs.includes('-p'), false);

  const winCmd = buildAntigravityCliInvocation({
    cliPath: 'C:\\Program Files\\Antigravity\\bin\\agy.cmd',
    model: null,
    savedFiles: [
      { fileName: './page-1.jpg', pageNumber: 15 },
      { fileName: './page-2.jpg', pageNumber: 16 },
    ],
    platform: 'win32',
    comSpec: 'C:\\Windows\\System32\\cmd.exe',
  });
  assert.equal(winCmd.spawnExe, 'C:\\Windows\\System32\\cmd.exe');
  assert.equal(winCmd.windowsVerbatimArguments, true);
  assert.deepEqual(winCmd.spawnArgs.slice(0, 3), ['/d', '/s', '/c']);
  assert.ok(winCmd.spawnArgs[3].startsWith('""C:\\Program Files\\Antigravity\\bin\\agy.cmd" --mode auto "-p='));
  assert.ok(winCmd.spawnArgs[3].includes('./page-1.jpg, ./page-2.jpg'));
  assert.ok(winCmd.spawnArgs[3].endsWith('""'));
});

test('handleLocalOcrApi enforces explicit provider selection and runs configured Antigravity CLI safely', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevCliPath = process.env.ANTIGRAVITY_CLI_PATH;
  const prevModel = process.env.ANTIGRAVITY_MODEL;
  delete process.env.GEMINI_API_KEY;
  delete process.env.ANTIGRAVITY_CLI_PATH;
  delete process.env.ANTIGRAVITY_MODEL;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'seojae-ocr-http-'));
  const mockMjsPath = path.join(tmpDir, 'mock-agy.mjs');
  fs.writeFileSync(
    mockMjsPath,
    `#!${process.execPath}
import fs from 'node:fs';
const args = process.argv.slice(2);
const barePIdx = args.indexOf('-p');
if (barePIdx !== -1 && args[barePIdx + 1] === '--mode') {
  console.error('Error: -p took "--mode" as its prompt, so the intended prompt was left as an argument and ignored.');
  process.exit(2);
}
const modeIdx = args.indexOf('--mode');
const attachedP = args.find((a) => a.startsWith('-p='));
if (modeIdx === -1 || args[modeIdx + 1] !== 'auto' || !attachedP || attachedP.length <= 3) {
  console.error('invalid cli args: ' + JSON.stringify(args));
  process.exit(2);
}
if (!fs.existsSync('./page-1.jpg') || !fs.existsSync('./prompt.txt')) {
  console.error('missing image or prompt.txt file');
  process.exit(2);
}
const prompt = fs.readFileSync('./prompt.txt', 'utf8');
if (prompt.includes('entries')) {
  console.log('Reading image...\\n' + JSON.stringify({
    entries: [
      { title: 'PART 1 개발 전 필요한 배경지식', level: 0, printedPage: null, isPartHeader: true },
      { title: 'CHAPTER 1 LLM과 RAG 기초', level: 0, printedPage: 3, isFrontmatter: false }
    ]
  }));
} else {
  console.log(JSON.stringify({
    heading: 'CHAPTER 1 LLM과 RAG 기초',
    paragraphs: [{ type: 'body', text: 'Antigravity CLI로 인식된 본문입니다.' }]
  }));
}
`,
    { mode: 0o755 }
  );

  let mockCliPath = mockMjsPath;
  if (process.platform === 'win32') {
    mockCliPath = path.join(tmpDir, 'mock-agy.cmd');
    fs.writeFileSync(mockCliPath, `@echo off\r\n"${process.execPath}" "${mockMjsPath}" %*\r\n`, 'utf-8');
  }

  const server = http.createServer(async (req, res) => {
    const handled = await handleLocalOcrApi(req, res, tmpDir);
    if (!handled) {
      res.writeHead(404);
      res.end('not found');
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const validJpegBase64 = Buffer.from('fake-jpeg-binary-payload-for-antigravity-cli-test').toString(
    'base64'
  );

  try {
    // Configure ONLY Antigravity CLI via .env (no GEMINI_API_KEY)
    fs.writeFileSync(
      path.join(tmpDir, '.env'),
      `ANTIGRAVITY_CLI_PATH="${mockCliPath}"\nANTIGRAVITY_MODEL="gemini-3.1-pro"\n`
    );

    const agyCfg = resolveAntigravityCliConfig(tmpDir);
    assert.equal(agyCfg.available, true);
    assert.equal(agyCfg.model, 'gemini-3.1-pro');

    const status = await fetch(`${baseUrl}/api/ocr/status`).then((r) => r.json());
    assert.equal(status.geminiAvailable, false);
    assert.equal(status.antigravityAvailable, true);
    assert.equal(status.model, OCR_MODEL);

    // Explicit provider='gemini' MUST return 503 (no silent fallback to antigravity!)
    const geminiRes = await fetch(`${baseUrl}/api/ocr/page`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'gemini',
        imageBase64: validJpegBase64,
        mimeType: 'image/jpeg',
        pageNumber: 1,
      }),
    });
    assert.equal(geminiRes.status, 503);

    // Unknown provider returns 400
    const badProviderRes = await fetch(`${baseUrl}/api/ocr/page`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'shell-inject',
        imageBase64: validJpegBase64,
        mimeType: 'image/jpeg',
      }),
    });
    assert.equal(badProviderRes.status, 400);

    // Explicit provider='antigravity' runs page OCR via CLI cleanly
    const agyPageRes = await fetch(`${baseUrl}/api/ocr/page`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'antigravity',
        imageBase64: validJpegBase64,
        mimeType: 'image/jpeg',
        pageNumber: 3,
      }),
    });
    assert.equal(agyPageRes.status, 200);
    const agyPageData = await agyPageRes.json();
    assert.equal(JSON.parse(agyPageData.rawText).heading, 'CHAPTER 1 LLM과 RAG 기초');

    // Explicit provider='antigravity' runs TOC extraction via CLI cleanly
    const agyTocRes = await fetch(`${baseUrl}/api/ocr/toc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'antigravity',
        pages: [{ pageNumber: 16, imageBase64: validJpegBase64, mimeType: 'image/jpeg' }],
      }),
    });
    assert.equal(agyTocRes.status, 200);
    const agyTocData = await agyTocRes.json();
    assert.equal(agyTocData.entries.length, 2);
    assert.equal(agyTocData.entries[1].printedPage, 3);

    assert.equal(validateOcrImagePayload(validJpegBase64, 'image/jpeg').ok, true);
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    if (prevCliPath !== undefined) process.env.ANTIGRAVITY_CLI_PATH = prevCliPath;
    if (prevModel !== undefined) process.env.ANTIGRAVITY_MODEL = prevModel;
  }
});
