/**
 * Zero-dependency local disk persistence store for 서재 — E-Book 리더.
 * Automatically persists imported books, raw PDF binaries, reading progress,
 * highlights/notes, bookmarks, and reader settings into a portable `library-data/`
 * directory inside the application folder.
 */

import fs from 'node:fs';
import path from 'node:path';

const MAX_JSON_BYTES = 30 * 1024 * 1024; // 30 MB
const MAX_PDF_BYTES = 250 * 1024 * 1024; // 250 MB

export function sanitizeStorageId(rawId) {
  const cleaned = String(rawId || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/^\.+/, '');
  return cleaned.slice(0, 160) || 'item';
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeFileAtomic(targetPath, data) {
  ensureDir(path.dirname(targetPath));
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, data);
  fs.renameSync(tmpPath, targetPath);
}

function resolveInside(baseDir, filename) {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, filename);
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(`${resolvedBase}${path.sep}`)) {
    throw new Error('Invalid storage path');
  }
  return resolvedTarget;
}

export function createLocalDiskStore(dataDir) {
  const rootDir = path.resolve(dataDir);
  const booksDir = path.join(rootDir, 'books');
  const pdfsDir = path.join(rootDir, 'pdfs');
  const notesDir = path.join(rootDir, 'notes');
  const stateFile = path.join(rootDir, 'state.json');

  function ensureLayout() {
    ensureDir(rootDir);
    ensureDir(booksDir);
    ensureDir(pdfsDir);
    ensureDir(notesDir);
  }

  function listBooks() {
    if (!fs.existsSync(booksDir)) return [];
    const files = fs.readdirSync(booksDir).filter((f) => f.endsWith('.json'));
    const books = [];
    for (const file of files) {
      try {
        const full = resolveInside(booksDir, file);
        const parsed = JSON.parse(fs.readFileSync(full, 'utf-8'));
        if (parsed && typeof parsed === 'object' && parsed.id) {
          books.push(parsed);
        }
      } catch {
        // Skip unreadable JSON file
      }
    }
    books.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
    return books;
  }

  function listNotes() {
    if (!fs.existsSync(notesDir)) return [];
    const files = fs.readdirSync(notesDir).filter((f) => f.endsWith('.json'));
    const notes = [];
    for (const file of files) {
      try {
        const full = resolveInside(notesDir, file);
        const parsed = JSON.parse(fs.readFileSync(full, 'utf-8'));
        if (
          parsed &&
          typeof parsed === 'object' &&
          typeof parsed.id === 'string' &&
          typeof parsed.bookId === 'string'
        ) {
          notes.push(parsed);
        }
      } catch {
        // Skip unreadable JSON file
      }
    }
    notes.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    return notes;
  }

  function saveNote(note) {
    if (!note || typeof note !== 'object' || !note.id || !note.bookId) {
      throw new Error('Invalid note payload');
    }
    ensureLayout();
    const safeId = sanitizeStorageId(note.id);
    const target = resolveInside(notesDir, `${safeId}.json`);
    writeFileAtomic(target, JSON.stringify(note, null, 2));
    return { ok: true, id: note.id, file: target };
  }

  function deleteNote(noteId) {
    const safeId = sanitizeStorageId(noteId);
    const target = resolveInside(notesDir, `${safeId}.json`);
    if (fs.existsSync(target)) fs.unlinkSync(target);
    return { ok: true };
  }

  function replaceNotes(notes) {
    ensureLayout();
    const keepFiles = new Set();
    for (const note of notes) {
      if (!note || typeof note !== 'object' || !note.id || !note.bookId) continue;
      const safeId = sanitizeStorageId(note.id);
      keepFiles.add(`${safeId}.json`);
      saveNote(note);
    }
    if (fs.existsSync(notesDir)) {
      for (const file of fs.readdirSync(notesDir)) {
        if (file.endsWith('.json') && !keepFiles.has(file)) {
          fs.unlinkSync(resolveInside(notesDir, file));
        }
      }
    }
    return { ok: true, count: keepFiles.size };
  }

  function getStatus() {
    ensureLayout();
    const books = listBooks();
    const notes = listNotes();
    const pdfFiles = fs.existsSync(pdfsDir)
      ? fs.readdirSync(pdfsDir).filter((f) => f.endsWith('.pdf'))
      : [];
    return {
      ok: true,
      mode: 'local-folder',
      dataDir: rootDir,
      hasState: fs.existsSync(stateFile),
      bookCount: books.length,
      bookIds: books.map((b) => b.id),
      pdfCount: pdfFiles.length,
      noteCount: notes.length,
    };
  }

  function readState() {
    if (!fs.existsSync(stateFile)) {
      return { exists: false, state: null };
    }
    try {
      const raw = fs.readFileSync(stateFile, 'utf-8');
      return { exists: true, state: JSON.parse(raw) };
    } catch {
      return { exists: false, state: null };
    }
  }

  function writeState(state) {
    ensureLayout();
    const payload = {
      ...state,
      updatedAt: Date.now(),
    };
    writeFileAtomic(stateFile, JSON.stringify(payload, null, 2));
    return { ok: true };
  }

  function saveBook(book) {
    if (!book || typeof book !== 'object' || !book.id) {
      throw new Error('Invalid book payload');
    }
    ensureLayout();
    const safeId = sanitizeStorageId(book.id);
    const target = resolveInside(booksDir, `${safeId}.json`);
    writeFileAtomic(target, JSON.stringify(book, null, 2));
    return { ok: true, id: book.id, file: target };
  }

  function deleteBook(bookId) {
    const safeId = sanitizeStorageId(bookId);
    const bookTarget = resolveInside(booksDir, `${safeId}.json`);
    const pdfTarget = resolveInside(pdfsDir, `${safeId}.pdf`);
    if (fs.existsSync(bookTarget)) fs.unlinkSync(bookTarget);
    if (fs.existsSync(pdfTarget)) fs.unlinkSync(pdfTarget);
    return { ok: true };
  }

  function savePdf(bookId, buffer) {
    if (!buffer || buffer.length === 0) {
      throw new Error('Empty PDF payload');
    }
    ensureLayout();
    const safeId = sanitizeStorageId(bookId);
    const target = resolveInside(pdfsDir, `${safeId}.pdf`);
    writeFileAtomic(target, buffer);
    return { ok: true, id: bookId, byteLength: buffer.length, file: target };
  }

  function readPdf(bookId) {
    const safeId = sanitizeStorageId(bookId);
    const target = resolveInside(pdfsDir, `${safeId}.pdf`);
    if (!fs.existsSync(target)) return null;
    return fs.readFileSync(target);
  }

  function listPdfIds() {
    if (!fs.existsSync(pdfsDir)) return [];
    const books = listBooks();
    const bySafeId = new Map();
    for (const b of books) {
      bySafeId.set(sanitizeStorageId(b.id), b.id);
    }
    const files = fs.readdirSync(pdfsDir).filter((f) => f.endsWith('.pdf'));
    return files.map((f) => {
      const base = f.slice(0, -4);
      return bySafeId.get(base) || base;
    });
  }

  function replaceBooksAndPrune(books, keepPdfIds) {
    ensureLayout();
    const keepSafeBookFiles = new Set();
    for (const book of books) {
      if (!book || !book.id) continue;
      const safeId = sanitizeStorageId(book.id);
      keepSafeBookFiles.add(`${safeId}.json`);
      saveBook(book);
    }

    if (fs.existsSync(booksDir)) {
      for (const file of fs.readdirSync(booksDir)) {
        if (file.endsWith('.json') && !keepSafeBookFiles.has(file)) {
          fs.unlinkSync(resolveInside(booksDir, file));
        }
      }
    }

    if (Array.isArray(keepPdfIds) && fs.existsSync(pdfsDir)) {
      const keepSafePdfFiles = new Set(keepPdfIds.map((id) => `${sanitizeStorageId(id)}.pdf`));
      for (const file of fs.readdirSync(pdfsDir)) {
        if (file.endsWith('.pdf') && !keepSafePdfFiles.has(file)) {
          fs.unlinkSync(resolveInside(pdfsDir, file));
        }
      }
    }

    return { ok: true };
  }

  return {
    rootDir,
    booksDir,
    pdfsDir,
    notesDir,
    stateFile,
    getStatus,
    readState,
    writeState,
    listBooks,
    saveBook,
    deleteBook,
    listNotes,
    saveNote,
    deleteNote,
    replaceNotes,
    savePdf,
    readPdf,
    listPdfIds,
    replaceBooksAndPrune,
  };
}

function readRequestBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

/**
 * Handles `/api/local-storage/*` requests for `run-local.mjs`.
 * Returns true if the request was handled, false otherwise.
 */
export async function handleLocalStorageApi(req, res, store) {
  const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
  const pathname = urlObj.pathname;
  if (!pathname.startsWith('/api/local-storage')) {
    return false;
  }

  const method = (req.method || 'GET').toUpperCase();

  try {
    if (pathname === '/api/local-storage/status' && method === 'GET') {
      sendJson(res, 200, store.getStatus());
      return true;
    }

    if (pathname === '/api/local-storage/state') {
      if (method === 'GET') {
        sendJson(res, 200, store.readState());
        return true;
      }
      if (method === 'PUT') {
        const body = await readRequestBody(req, MAX_JSON_BYTES);
        const parsed = JSON.parse(body.toString('utf-8'));
        sendJson(res, 200, store.writeState(parsed));
        return true;
      }
    }

    if (pathname === '/api/local-storage/books' && method === 'GET') {
      sendJson(res, 200, { books: store.listBooks() });
      return true;
    }

    if (pathname === '/api/local-storage/books/replace' && method === 'POST') {
      const body = await readRequestBody(req, MAX_JSON_BYTES);
      const parsed = JSON.parse(body.toString('utf-8'));
      const books = Array.isArray(parsed.books) ? parsed.books : [];
      const keepPdfIds = Array.isArray(parsed.keepPdfIds) ? parsed.keepPdfIds : [];
      sendJson(res, 200, store.replaceBooksAndPrune(books, keepPdfIds));
      return true;
    }

    const bookMatch = pathname.match(/^\/api\/local-storage\/books\/([^/]+)$/);
    if (bookMatch) {
      const bookId = decodeURIComponent(bookMatch[1]);
      if (method === 'PUT') {
        const body = await readRequestBody(req, MAX_JSON_BYTES);
        const parsed = JSON.parse(body.toString('utf-8'));
        sendJson(res, 200, store.saveBook({ ...parsed, id: parsed.id || bookId }));
        return true;
      }
      if (method === 'DELETE') {
        sendJson(res, 200, store.deleteBook(bookId));
        return true;
      }
    }

    if (pathname === '/api/local-storage/notes' && method === 'GET') {
      sendJson(res, 200, { notes: store.listNotes() });
      return true;
    }

    if (pathname === '/api/local-storage/notes/replace' && method === 'POST') {
      const body = await readRequestBody(req, MAX_JSON_BYTES);
      const parsed = JSON.parse(body.toString('utf-8'));
      const notes = Array.isArray(parsed.notes) ? parsed.notes : [];
      sendJson(res, 200, store.replaceNotes(notes));
      return true;
    }

    const noteMatch = pathname.match(/^\/api\/local-storage\/notes\/([^/]+)$/);
    if (noteMatch) {
      const noteId = decodeURIComponent(noteMatch[1]);
      if (method === 'PUT') {
        const body = await readRequestBody(req, MAX_JSON_BYTES);
        const parsed = JSON.parse(body.toString('utf-8'));
        sendJson(res, 200, store.saveNote({ ...parsed, id: parsed.id || noteId }));
        return true;
      }
      if (method === 'DELETE') {
        sendJson(res, 200, store.deleteNote(noteId));
        return true;
      }
    }

    if (pathname === '/api/local-storage/pdfs' && method === 'GET') {
      sendJson(res, 200, { pdfIds: store.listPdfIds() });
      return true;
    }

    const pdfMatch = pathname.match(/^\/api\/local-storage\/pdfs\/([^/]+)$/);
    if (pdfMatch) {
      const bookId = decodeURIComponent(pdfMatch[1]);
      if (method === 'GET') {
        const buf = store.readPdf(bookId);
        if (!buf) {
          sendJson(res, 404, { error: 'PDF not found' });
          return true;
        }
        res.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Length': String(buf.length),
          'Cache-Control': 'no-store',
        });
        res.end(buf);
        return true;
      }
      if (method === 'PUT') {
        const body = await readRequestBody(req, MAX_PDF_BYTES);
        sendJson(res, 200, store.savePdf(bookId, body));
        return true;
      }
    }

    sendJson(res, 404, { error: 'Unknown local storage endpoint' });
    return true;
  } catch (err) {
    sendJson(res, 400, {
      error: err instanceof Error ? err.message : 'Local storage request failed',
    });
    return true;
  }
}
