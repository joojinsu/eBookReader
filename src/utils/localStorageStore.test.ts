import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLocalDiskStore, sanitizeStorageId } from '../../local-storage-store.mjs';

test('createLocalDiskStore persists books, raw PDF binaries, and reader state to disk atomically', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'seojae-store-test-'));
  try {
    const store = createLocalDiskStore(tmpDir);
    assert.equal(store.getStatus().bookCount, 0);
    assert.equal(store.readState().exists, false);

    // Save book JSON & raw PDF binary
    const sampleBook = {
      id: 'imported-pdf-123',
      title: '로컬 테스트 PDF',
      author: '홍길동',
      format: 'PDF',
      addedAt: 1700000000000,
      chapters: [{ id: 'ch-1', title: '1페이지', paragraphs: [{ id: 'p-1', text: '내용' }] }],
    };
    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj <<>> endobj\n%%EOF', 'utf-8');

    store.saveBook(sampleBook);
    store.savePdf(sampleBook.id, pdfBytes);
    store.writeState({
      settings: { theme: 'sepia', fontSize: 20 },
      highlights: [{ id: 'hl-1', selectedText: '내용', style: 'underline', note: '설명' }],
      bookmarks: [],
      progressMap: { 'imported-pdf-123': { percent: 50 } },
    });

    // Verify physical files exist on disk inside library-data/
    assert.ok(fs.existsSync(path.join(tmpDir, 'state.json')));
    assert.ok(fs.existsSync(path.join(tmpDir, 'books', 'imported-pdf-123.json')));
    assert.ok(fs.existsSync(path.join(tmpDir, 'pdfs', 'imported-pdf-123.pdf')));

    // Save dedicated memo files inside library-data/notes/
    store.saveNote({
      id: 'note-1',
      bookId: 'imported-pdf-123',
      title: '핵심 요약',
      contentHtml: '<p>로컬 폴더에 저장되는 메모</p>',
      createdAt: 1700000001000,
      updatedAt: 1700000002000,
    });
    assert.ok(fs.existsSync(path.join(tmpDir, 'notes', 'note-1.json')));

    // Reload from a brand new store instance pointed at the same folder
    const reopened = createLocalDiskStore(tmpDir);
    const status = reopened.getStatus();
    assert.equal(status.bookCount, 1);
    assert.deepEqual(status.bookIds, ['imported-pdf-123']);
    assert.equal(status.pdfCount, 1);
    assert.equal(status.noteCount, 1);
    assert.equal(status.hasState, true);

    const loadedBooks = reopened.listBooks();
    assert.equal(loadedBooks.length, 1);
    assert.equal(loadedBooks[0].title, '로컬 테스트 PDF');

    const loadedNotes = reopened.listNotes();
    assert.equal(loadedNotes.length, 1);
    assert.equal(loadedNotes[0].title, '핵심 요약');

    reopened.replaceNotes([
      {
        id: 'note-2',
        bookId: 'imported-pdf-123',
        title: '교체된 메모',
        contentHtml: '<p>새 내용</p>',
        createdAt: 1700000003000,
        updatedAt: 1700000004000,
      },
    ]);
    assert.equal(reopened.listNotes().length, 1);
    assert.equal(reopened.listNotes()[0].id, 'note-2');
    assert.equal(fs.existsSync(path.join(tmpDir, 'notes', 'note-1.json')), false);

    reopened.deleteNote('note-2');
    assert.equal(reopened.listNotes().length, 0);

    const loadedPdf = reopened.readPdf('imported-pdf-123');
    assert.ok(Buffer.isBuffer(loadedPdf));
    assert.equal(Buffer.compare(loadedPdf, pdfBytes), 0);

    const loadedState = reopened.readState();
    assert.equal(loadedState.exists, true);
    assert.equal(loadedState.state.settings.theme, 'sepia');
    assert.equal(loadedState.state.highlights[0].note, '설명');

    // Delete removes both JSON and PDF files cleanly
    reopened.deleteBook('imported-pdf-123');
    assert.equal(reopened.listBooks().length, 0);
    assert.equal(reopened.readPdf('imported-pdf-123'), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('sanitizeStorageId blocks path traversal attempts cleanly', () => {
  const safe = sanitizeStorageId('../../etc/passwd');
  assert.ok(!safe.includes('/'));
  assert.ok(!safe.includes('..'));
  assert.equal(safe, '____etc_passwd');
});
