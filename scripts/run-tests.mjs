/**
 * Cross-platform unit test runner for 서재 — E-Book 리더.
 * Runs Node built-in test files and TypeScript utility tests via tsx without relying on shell globs.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function runNode(args) {
  const res = spawnSync(process.execPath, args, {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    shell: false,
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

const nodeTests = [
  'local-ocr-api.test.mjs',
  'local-tts-api.test.mjs',
  path.join('electron', 'paths.test.mjs'),
];
const utilsDir = path.join(ROOT_DIR, 'src', 'utils');
const tsTests = fs
  .readdirSync(utilsDir)
  .filter((name) => name.endsWith('.test.ts'))
  .sort()
  .map((name) => path.join('src', 'utils', name));

console.log(`\n[test] Running ${nodeTests.length} Node test suites...\n`);
runNode(['--test', ...nodeTests]);

console.log(`\n[test] Running ${tsTests.length} TypeScript utility test suites...\n`);
const tsxCli = path.join(ROOT_DIR, 'node_modules', 'tsx', 'dist', 'cli.mjs');
runNode([tsxCli, '--test', ...tsTests]);
