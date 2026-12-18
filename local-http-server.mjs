/**
 * Shared zero-dependency loopback HTTP server for 서재 — E-Book 리더.
 * Used by both `run-local.mjs` (CLI/browser mode) and `electron/main.mjs` (desktop mode).
 * Serves static `dist/` (or standalone HTML), `/api/local-storage/*`, and `/api/ocr/*` on 127.0.0.1.
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createLocalDiskStore, handleLocalStorageApi } from './local-storage-store.mjs';
import { handleLocalOcrApi } from './local-ocr-api.mjs';
import { handleLocalTtsApi } from './local-tts-api.mjs';

export const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.pdf': 'application/pdf',
  '.epub': 'application/epub+zip',
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
};

/**
 * Creates a loopback HTTP server handling local storage, OCR APIs, and static app assets.
 */
export function createLocalAppHttpServer({
  mode = 'dist',
  distDir,
  standaloneFile = null,
  diskStore,
  envDir,
}) {
  const resolvedDist = path.resolve(distDir);
  const distIndex = path.join(resolvedDist, 'index.html');
  const standaloneHtml =
    mode === 'standalone' && standaloneFile && fs.existsSync(standaloneFile)
      ? fs.readFileSync(standaloneFile)
      : null;

  return http.createServer(async (req, res) => {
    if (req.url && req.url.startsWith('/api/local-storage')) {
      const handled = await handleLocalStorageApi(req, res, diskStore);
      if (handled) return;
    }

    if (req.url && req.url.startsWith('/api/ocr')) {
      const handled = await handleLocalOcrApi(req, res, envDir);
      if (handled) return;
    }

    if (req.url && req.url.startsWith('/api/tts')) {
      const handled = await handleLocalTtsApi(req, res, envDir);
      if (handled) return;
    }

    if (mode === 'standalone' && standaloneHtml) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      res.end(standaloneHtml);
      return;
    }

    const rawUrl = (req.url || '/').split('?')[0];
    let decodedPath;
    try {
      decodedPath = decodeURIComponent(rawUrl);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    const relativePath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
    const candidatePath = path.resolve(resolvedDist, relativePath);

    // Prevent path traversal outside dist/
    if (candidatePath !== resolvedDist && !candidatePath.startsWith(`${resolvedDist}${path.sep}`)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    const filePath =
      fs.existsSync(candidatePath) && fs.statSync(candidatePath).isFile()
        ? candidatePath
        : distIndex;

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    fs.readFile(filePath, (err, content) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Internal Server Error');
        return;
      }
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
      });
      res.end(content);
    });
  });
}

/**
 * Binds `server` strictly on 127.0.0.1 starting at `startPort`, probing consecutive ports on EADDRINUSE.
 */
export function listenOnLoopback(server, startPort = 4173, maxAttempts = 25) {
  return new Promise((resolve, reject) => {
    let attemptsLeft = maxAttempts;
    let currentPort = startPort;

    const onError = (err) => {
      if (err && err.code === 'EADDRINUSE' && attemptsLeft > 0) {
        attemptsLeft -= 1;
        currentPort += 1;
        server.listen(currentPort, '127.0.0.1');
        return;
      }
      server.off('listening', onListening);
      reject(err);
    };

    const onListening = () => {
      server.off('error', onError);
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : currentPort;
      resolve({
        port,
        url: `http://127.0.0.1:${port}`,
      });
    };

    server.on('error', onError);
    server.once('listening', onListening);
    server.listen(currentPort, '127.0.0.1');
  });
}

/**
 * Initializes the local disk store and starts the loopback HTTP server.
 */
export async function startLocalAppServer({
  mode = 'dist',
  distDir,
  standaloneFile = null,
  dataDir,
  envDir,
  startPort = 4173,
}) {
  const diskStore = createLocalDiskStore(dataDir);
  diskStore.getStatus();

  const server = createLocalAppHttpServer({
    mode,
    distDir,
    standaloneFile,
    diskStore,
    envDir,
  });

  const { port, url } = await listenOnLoopback(server, startPort);

  const close = () =>
    new Promise((resolve) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close(() => resolve());
    });

  return {
    server,
    port,
    url,
    diskStore,
    close,
  };
}
