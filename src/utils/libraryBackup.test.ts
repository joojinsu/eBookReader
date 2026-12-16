import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_READER_SETTINGS, type Book } from '../types/ebook';
import {
  buildBackupFilename,
  createLibraryBackupArchive,
  mergeLibraryState,
  parseLibraryBackupArchive,
  type LibraryBackupPayload,
} from './libraryBackup';

const sampleImportedPdf: Book = {
  id: 'imported-pdf-101',
  title: '테스트 건축 PDF',
  author: '김건축',
  category: 'PDF 도서',
  year: '2026',
  description: 'PDF 테스트 문서',
  coverTone: '#284438',
  source: 'imported',
  format: 'PDF',
  pdfPageCount: 2,
  addedAt: 1700000000000,
  chapters: [
    {
      id: 'imported-pdf-101-page-1',
      title: '1장. 빛의 구조',
      paragraphs: [{ id: 'p1', text: '창으로 들어오는 아침 햇살.' }],
    },
  ],
  toc: [{ id: 'toc-1', title: '1장. 빛의 구조', chapterIndex: 0, pageNumber: 1, level: 0 }],
};

test('createLibraryBackupArchive and parseLibraryBackupArchive round-trip books, PDF binaries, highlights, bookmarks, progress, and settings losslessly', async () => {
  const rawPdfBytes = new TextEncoder().encode('%PDF-1.4\n%binary-sample-content\n%%EOF');
  const pdfBuffer = rawPdfBytes.buffer.slice(
    rawPdfBytes.byteOffset,
    rawPdfBytes.byteOffset + rawPdfBytes.byteLength
  );

  const payload: LibraryBackupPayload = {
    settings: {
      ...DEFAULT_READER_SETTINGS,
      theme: 'sepia',
      fontSize: 22,
      layoutMode: 'paginated',
    },
    progressMap: {
      'imported-pdf-101': {
        bookId: 'imported-pdf-101',
        chapterIndex: 0,
        pageIndex: 1,
        scrollRatio: 0.45,
        percent: 50,
        lastReadAt: 1700000500000,
      },
    },
    highlights: [
      {
        id: 'hl-1',
        bookId: 'imported-pdf-101',
        chapterId: 'imported-pdf-101-page-1',
        paragraphId: 'p1',
        startOffset: 0,
        endOffset: 10,
        selectedText: '창으로 들어오는 아',
        color: 'sage',
        note: '중요한 문구 메모',
        createdAt: 1700000100000,
        updatedAt: 1700000200000,
      },
    ],
    bookmarks: [
      {
        id: 'bm-1',
        bookId: 'imported-pdf-101',
        chapterId: 'imported-pdf-101-page-1',
        chapterIndex: 0,
        chapterTitle: '1장. 빛의 구조',
        excerpt: '창으로 들어오는 아침 햇살.',
        createdAt: 1700000300000,
      },
    ],
    importedBooks: [sampleImportedPdf],
    pdfBlobs: {
      'imported-pdf-101': pdfBuffer,
    },
  };

  const archiveBytes = await createLibraryBackupArchive(payload);
  assert.ok(archiveBytes.byteLength > 100);
  // Standard ZIP header PK
  assert.equal(archiveBytes[0], 0x50);
  assert.equal(archiveBytes[1], 0x4b);

  const { payload: restored, summary } = await parseLibraryBackupArchive(archiveBytes);

  assert.equal(summary.importedBookCount, 1);
  assert.equal(summary.pdfCount, 1);
  assert.equal(summary.highlightCount, 1);
  assert.equal(summary.bookmarkCount, 1);
  assert.equal(summary.progressCount, 1);

  assert.equal(restored.settings.theme, 'sepia');
  assert.equal(restored.settings.fontSize, 22);
  assert.equal(restored.settings.layoutMode, 'paginated');
  assert.equal(restored.importedBooks[0].title, '테스트 건축 PDF');
  assert.equal(restored.highlights[0].note, '중요한 문구 메모');
  assert.equal(restored.bookmarks[0].chapterTitle, '1장. 빛의 구조');
  assert.equal(restored.progressMap['imported-pdf-101'].percent, 50);

  const restoredPdfBytes = new Uint8Array(restored.pdfBlobs['imported-pdf-101']);
  assert.deepEqual(Array.from(restoredPdfBytes), Array.from(rawPdfBytes));
});

test('mergeLibraryState preserves existing books and newer progress while adding backup records', () => {
  const existingBook: Book = {
    ...sampleImportedPdf,
    id: 'imported-txt-1',
    title: '기존 텍스트 책',
    format: 'TXT',
    addedAt: 1700000100000,
  };

  const current: LibraryBackupPayload = {
    settings: DEFAULT_READER_SETTINGS,
    progressMap: {
      'book-starry-night': {
        bookId: 'book-starry-night',
        chapterIndex: 2,
        pageIndex: 0,
        scrollRatio: 0.8,
        percent: 90,
        lastReadAt: 2000,
      },
    },
    highlights: [],
    bookmarks: [],
    importedBooks: [existingBook],
    pdfBlobs: {},
  };

  const incoming: LibraryBackupPayload = {
    settings: { ...DEFAULT_READER_SETTINGS, theme: 'dark' },
    progressMap: {
      'book-starry-night': {
        bookId: 'book-starry-night',
        chapterIndex: 0,
        pageIndex: 0,
        scrollRatio: 0.1,
        percent: 10,
        lastReadAt: 1000, // older than current
      },
      'imported-pdf-101': {
        bookId: 'imported-pdf-101',
        chapterIndex: 0,
        pageIndex: 0,
        scrollRatio: 0,
        percent: 40,
        lastReadAt: 1500,
      },
    },
    highlights: [],
    bookmarks: [],
    importedBooks: [sampleImportedPdf],
    pdfBlobs: {
      'imported-pdf-101': new Uint8Array([1, 2, 3, 4]).buffer,
    },
  };

  const merged = mergeLibraryState(current, incoming);
  assert.equal(merged.importedBooks.length, 2);
  // Newer local progress retained
  assert.equal(merged.progressMap['book-starry-night'].percent, 90);
  // Incoming progress added
  assert.equal(merged.progressMap['imported-pdf-101'].percent, 40);
  assert.equal(merged.settings.theme, 'dark');
  assert.ok(merged.pdfBlobs['imported-pdf-101']);

  assert.match(buildBackupFilename(new Date(2026, 10, 26, 9, 5)), /^seojae-backup-20261126-0905\.seojae\.zip$/);
});
