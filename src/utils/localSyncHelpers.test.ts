import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_READER_SETTINGS, type Book, type BookNote } from '../types/ebook';
import {
  buildNotesArchiveFilename,
  buildSingleBookArchiveFilename,
  collectSingleBookArchivePayload,
  isBookBrowserOnly,
  mergeBookCollections,
  parseNotesArchive,
  serializeNotesArchive,
} from './localSyncHelpers';
import { createLibraryBackupArchive, parseLibraryBackupArchive } from './libraryBackup';

function makeBook(overrides: Partial<Book>): Book {
  return {
    id: overrides.id ?? 'book-1',
    title: overrides.title ?? '테스트 도서',
    author: overrides.author ?? '작가',
    category: overrides.category ?? '에세이',
    year: overrides.year ?? '2026',
    description: overrides.description ?? '설명',
    coverTone: overrides.coverTone ?? '#1E4D3B',
    source: overrides.source ?? 'imported',
    format: overrides.format ?? 'TXT',
    addedAt: overrides.addedAt ?? 1700000000000,
    chapters: overrides.chapters ?? [
      { id: 'ch-1', title: '1장', paragraphs: [{ id: 'p-1', text: '본문' }] },
    ],
  };
}

test('mergeBookCollections preserves browser-only books alongside disk books without loss', () => {
  const diskBook = makeBook({ id: 'disk-1', title: '디스크 책', addedAt: 1000 });
  const sharedDisk = makeBook({ id: 'shared-1', title: '공유 책 (디스크 최신)', addedAt: 2000 });
  const sharedBrowser = makeBook({ id: 'shared-1', title: '공유 책 (브라우저 구버전)', addedAt: 1500 });
  const browserOnly = makeBook({ id: 'browser-1', title: '브라우저 전용 책', addedAt: 3000 });

  const res = mergeBookCollections([diskBook, sharedDisk], [sharedBrowser, browserOnly]);
  assert.deepEqual(res.diskBookIds.sort(), ['disk-1', 'shared-1']);
  assert.deepEqual(res.browserOnlyBookIds, ['browser-1']);
  assert.equal(res.mergedBooks.length, 3);
  assert.equal(res.mergedBooks[0].id, 'browser-1');
  assert.equal(
    res.mergedBooks.find((b) => b.id === 'shared-1')?.title,
    '공유 책 (디스크 최신)'
  );
});

test('isBookBrowserOnly distinguishes browser-only imported books from disk-synced and curated books', () => {
  const curated = makeBook({ id: 'curated-1', source: 'curated' });
  const importedSaved = makeBook({ id: 'imp-1', source: 'imported' });
  const importedUnsaved = makeBook({ id: 'imp-2', source: 'imported' });
  const diskIds = new Set(['imp-1']);

  assert.equal(isBookBrowserOnly(curated, diskIds, 'browser-only'), false);
  assert.equal(isBookBrowserOnly(curated, diskIds, 'local-server'), false);
  assert.equal(isBookBrowserOnly(importedSaved, diskIds, 'local-server'), false);
  assert.equal(isBookBrowserOnly(importedUnsaved, diskIds, 'local-server'), true);
  assert.equal(isBookBrowserOnly(importedSaved, diskIds, 'browser-only'), true);
});

test('collectSingleBookArchivePayload packages only the target book, PDF, highlights, and notes into a valid .seojae.zip', async () => {
  const targetBook = makeBook({ id: 'pdf-1', title: '딥러닝: 핵심/입문', format: 'PDF' });
  const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]).buffer;
  const note1: BookNote = {
    id: 'n-1',
    bookId: 'pdf-1',
    title: '1장 요약',
    contentHtml: '<p>핵심 메모</p>',
    createdAt: 100,
    updatedAt: 200,
  };
  const otherNote: BookNote = {
    id: 'n-2',
    bookId: 'other-book',
    title: '다른 책 메모',
    contentHtml: '<p>제외되어야 함</p>',
    createdAt: 100,
    updatedAt: 200,
  };

  assert.equal(buildSingleBookArchiveFilename(targetBook), '딥러닝 핵심 입문_로컬보관.seojae.zip');

  const payload = collectSingleBookArchivePayload(targetBook, {
    settings: DEFAULT_READER_SETTINGS,
    progressMap: {
      'pdf-1': {
        bookId: 'pdf-1',
        chapterIndex: 0,
        pageIndex: 0,
        scrollRatio: 0.4,
        percent: 40,
        lastReadAt: 500,
      },
      'other-book': {
        bookId: 'other-book',
        chapterIndex: 0,
        pageIndex: 0,
        scrollRatio: 0,
        percent: 10,
        lastReadAt: 400,
      },
    },
    highlights: [],
    bookmarks: [],
    bookTitleOverrides: { 'pdf-1': '딥러닝 수정 제목' },
    bookTocOverrides: {},
    bookNotes: [note1, otherNote],
    pdfBuffer: pdfBytes,
  });

  const archiveBytes = await createLibraryBackupArchive(payload);
  const parsed = await parseLibraryBackupArchive(archiveBytes);

  assert.equal(parsed.summary.importedBookCount, 1);
  assert.equal(parsed.summary.pdfCount, 1);
  assert.equal(parsed.summary.bookNoteCount, 1);
  assert.equal(parsed.payload.importedBooks[0].id, 'pdf-1');
  assert.equal(parsed.payload.bookNotes?.[0].title, '1장 요약');
  assert.ok(parsed.payload.pdfBlobs['pdf-1']);
});

test('serializeNotesArchive and parseNotesArchive round-trip sanitized notes safely', () => {
  const books = [makeBook({ id: 'b-1', title: '서시' })];
  const notes: BookNote[] = [
    {
      id: 'note-1',
      bookId: 'b-1',
      title: '첫 독서 메모',
      contentHtml: '<p>좋은 문장</p><script>alert(1)</script>',
      chapterTitle: '1장',
      createdAt: 1000,
      updatedAt: 2000,
    },
  ];

  const filename = buildNotesArchiveFilename(new Date(2026, 11, 15, 9, 5));
  assert.equal(filename, 'seojae-notes-20261215-0905.json');

  const json = serializeNotesArchive(notes, books);
  assert.ok(json.includes('"bookTitle": "서시"'));
  assert.ok(!json.includes('<script>'));

  const restored = parseNotesArchive(json);
  assert.equal(restored.length, 1);
  assert.equal(restored[0].id, 'note-1');
  assert.equal(restored[0].bookId, 'b-1');
  assert.equal(restored[0].contentHtml, '<p>좋은 문장</p>');
});
