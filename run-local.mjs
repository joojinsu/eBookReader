#!/usr/bin/env node
/**
 * Zero-dependency local launcher for 서재 — E-Book 리더.
 * Runs 100% locally on 127.0.0.1 with no external servers.
 * - Instant zero-install startup using dist/ or prebuilt dist-standalone/ebook-reader.html
 * - Only runs npm install / npm run build if neither build output exists (or --rebuild is passed)
 * - Opens the default browser automatically (pass --no-open to skip)
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startLocalAppServer } from './local-http-server.mjs';
import {
  OCR_MODEL,
  resolveAntigravityCliConfig,
  resolveLocalGeminiConfig,
} from './local-ocr-api.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = path.join(__dirname, 'dist');
const DIST_INDEX = path.join(DIST_DIR, 'index.html');
const STANDALONE_FILE = path.join(__dirname, 'dist-standalone', 'ebook-reader.html');
const NODE_MODULES_DIR = path.join(__dirname, 'node_modules');
const DATA_DIR = process.env.SEOJAE_DATA_DIR
  ? path.resolve(process.env.SEOJAE_DATA_DIR)
  : path.join(__dirname, 'library-data');

const args = process.argv.slice(2);
const shouldOpen = !args.includes('--no-open');
const rebuildFlag = args.includes('--rebuild');
const portArg = args.find((a) => a.startsWith('--port='));
const startPort = portArg ? Number(portArg.split('=')[1]) || 4173 : 4173;

function runNpm(npmArgs) {
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const res = spawnSync(npmCmd, npmArgs, {
    cwd: __dirname,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

/**
 * Resolves serving mode:
 * - 'dist': serves dist/ directory (used when dist/index.html exists or after --rebuild)
 * - 'standalone': serves prebuilt dist-standalone/ebook-reader.html instantly with zero npm install
 */
function resolveServeMode() {
  if (!rebuildFlag) {
    if (fs.existsSync(DIST_INDEX)) {
      return 'dist';
    }
    if (fs.existsSync(STANDALONE_FILE)) {
      return 'standalone';
    }
  }

  if (!fs.existsSync(NODE_MODULES_DIR)) {
    console.log('\n[서재] 필요한 패키지를 설치하는 중입니다...\n');
    runNpm(['install']);
  }
  console.log('\n[서재] 로컬 실행용 앱을 빌드하는 중입니다...\n');
  runNpm(['run', 'build']);
  return 'dist';
}

function openBrowser(url) {
  if (!shouldOpen) return;
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // User can open the printed URL manually
  }
}

const serveMode = resolveServeMode();

startLocalAppServer({
  mode: serveMode,
  distDir: DIST_DIR,
  standaloneFile: STANDALONE_FILE,
  dataDir: DATA_DIR,
  envDir: __dirname,
  startPort,
})
  .then(({ url }) => {
    const ocrConfig = resolveLocalGeminiConfig(__dirname);
    const agyConfig = resolveAntigravityCliConfig(__dirname);
    console.log('\n================================================');
    console.log('  서재 — E-Book 리더 (로컬 단독 실행)');
    console.log(`  브라우저 주소: ${url}`);
    console.log(`  자동 저장 폴더: ${DATA_DIR}`);
    if (ocrConfig.apiKey) {
      console.log(`  Gemini API OCR : 사용 가능 (${OCR_MODEL}, 출처: ${ocrConfig.source})`);
    } else if (ocrConfig.hasEnvTxtTypo) {
      console.log('  Gemini API OCR : 미설정 (.env.txt 파일 감지됨 -> .env 로 이름 변경 필요)');
    } else {
      console.log('  Gemini API OCR : 미설정 (.env에 GEMINI_API_KEY 입력 시 선택 가능)');
    }
    if (agyConfig.available) {
      console.log(`  Antigravity CLI: 사용 가능 (${agyConfig.cliPath})`);
    } else {
      console.log('  Antigravity CLI: 미감지 (agy 설치 또는 .env에 ANTIGRAVITY_CLI_PATH 지정)');
    }
    console.log('  리더 상단 OCR 바에서 사용할 엔진(Gemini API / Antigravity CLI / 로컬)을 직접 선택하세요.');
    console.log('  추가한 PDF·도서와 밑줄·메모(notes/)가 위 폴더에 자동 저장됩니다.');
    console.log('  종료하려면 이 창을 닫거나 Ctrl+C를 누르세요.');
    console.log('================================================\n');
    openBrowser(url);
  })
  .catch((err) => {
    console.error('[서재] 로컬 서버 시작 중 오류:', err);
    process.exit(1);
  });
