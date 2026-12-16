import test from 'node:test';
import assert from 'node:assert/strict';
import type { Book } from '../types/ebook';
import {
  applyBookTitleOverrides,
  assignBookToFolder,
  countBooksByFolder,
  createBookFolder,
  deleteBookFolder,
  filterBooksByFolder,
  filterSupportedEbookFiles,
  renameBookFolder,
  toggleFavoriteBook,
  validateBookTitle,
} from './libraryOrganization';

function makeBook(id: string, title: string): Book {
  return {
    id,
    title,
    author: '저자',
    category: '분류',
    year: '2025',
    description: '',
    coverTone: '#1E4D3B',
    source: 'curated',
    format: 'EDITION',
    addedAt: 1700000000000,
    chapters: [{ id: `${id}-ch1`, title: '1장', paragraphs: [{ id: `${id}-p1`, text: '본문' }] }],
  };
}

test('createBookFolder, renameBookFolder, and deleteBookFolder manage folders cleanly', () => {
  const r1 = createBookFolder([], '  한국 문학  ', 1000);
  assert.equal(r1.error, undefined);
  assert.equal(r1.folders.length, 1);
  assert.equal(r1.created?.name, '한국 문학');

  // Reject duplicate name (case-insensitive)
  const dup = createBookFolder(r1.folders, '한국 문학', 1001);
  assert.ok(dup.error);
  assert.equal(dup.folders.length, 1);

  // Reject empty name
  const empty = createBookFolder(r1.folders, '   ', 1002);
  assert.ok(empty.error);

  const folderId = r1.created!.id;
  const renamed = renameBookFolder(r1.folders, folderId, '한국 고전');
  assert.equal(renamed.error, undefined);
  assert.equal(renamed.folders[0].name, '한국 고전');

  const assignedMap = assignBookToFolder({}, 'book-1', folderId);
  assert.equal(assignedMap['book-1'], folderId);

  // Deleting folder unassigns its books cleanly without losing books
  const deleted = deleteBookFolder(renamed.folders, assignedMap, folderId);
  assert.equal(deleted.folders.length, 0);
  assert.equal(deleted.bookFolderMap['book-1'], undefined);
});

test('toggleFavoriteBook, filterBooksByFolder, and countBooksByFolder compute accurate shelves', () => {
  const books = [makeBook('b1', '책1'), makeBook('b2', '책2'), makeBook('b3', '책3')];
  const fRes = createBookFolder([], '개발 서적', 2000);
  const folders = fRes.folders;
  const devId = fRes.created!.id;

  let folderMap = assignBookToFolder({}, 'b1', devId);
  folderMap = assignBookToFolder(folderMap, 'b2', devId);

  let favs = toggleFavoriteBook([], 'b2');
  favs = toggleFavoriteBook(favs, 'b3');
  assert.deepEqual(favs, ['b3', 'b2']);
  favs = toggleFavoriteBook(favs, 'b2');
  assert.deepEqual(favs, ['b3']);

  const counts = countBooksByFolder(books, folders, folderMap, favs);
  assert.equal(counts.all, 3);
  assert.equal(counts.favorites, 1);
  assert.equal(counts.unassigned, 1);
  assert.equal(counts.byFolder[devId], 2);

  assert.deepEqual(
    filterBooksByFolder(books, devId, folders, folderMap).map((b) => b.id),
    ['b1', 'b2']
  );
  assert.deepEqual(
    filterBooksByFolder(books, 'unassigned', folders, folderMap).map((b) => b.id),
    ['b3']
  );
});

test('validateBookTitle and applyBookTitleOverrides validate and rename books cleanly', () => {
  assert.ok(validateBookTitle('   ').error);
  assert.ok(validateBookTitle('가'.repeat(121)).error);

  const ok = validateBookTitle('  새로운   책 제목  ');
  assert.equal(ok.error, undefined);
  assert.equal(ok.title, '새로운 책 제목');

  const books = [makeBook('b1', '원래 제목'), makeBook('b2', '그대로')];
  const updated = applyBookTitleOverrides(books, { b1: '새로운 책 제목' });
  assert.equal(updated[0].title, '새로운 책 제목');
  assert.equal(updated[1].title, '그대로');
});

test('filterSupportedEbookFiles filters folder contents, sorts naturally, and detects root folder name', () => {
  const res = filterSupportedEbookFiles([
    { name: 'chapter10.pdf', webkitRelativePath: '전공 자료/chapter10.pdf' },
    { name: '.DS_Store', webkitRelativePath: '전공 자료/.DS_Store' },
    { name: '~$temp.pdf', webkitRelativePath: '전공 자료/~$temp.pdf' },
    { name: 'cover.png', webkitRelativePath: '전공 자료/cover.png' },
    { name: 'chapter2.epub', webkitRelativePath: '전공 자료/chapter2.epub' },
    { name: 'notes.MD', webkitRelativePath: '전공 자료/sub/notes.MD' },
    { name: 'readme.txt', webkitRelativePath: '전공 자료/readme.txt' },
  ]);

  assert.equal(res.detectedFolderName, '전공 자료');
  assert.equal(res.skippedCount, 3);
  assert.deepEqual(
    res.supported.map((f) => f.name),
    ['chapter2.epub', 'chapter10.pdf', 'readme.txt', 'notes.MD']
  );
});

test('formatBookMoveFeedback formats folder move and unassign messages cleanly', async () => {
  const {
    assignBooksToFolder,
    computeMarqueeRect,
    doRectsIntersect,
    formatBookMoveFeedback,
    formatBooksMoveFeedback,
    resolveDraggedBookIds,
  } = await import('./libraryOrganization');

  assert.equal(
    formatBookMoveFeedback('어린 왕자', '소설'),
    "'어린 왕자' 도서를 '소설' 폴더로 이동했습니다."
  );
  assert.equal(
    formatBookMoveFeedback('어린 왕자', null),
    "'어린 왕자' 도서를 미분류로 이동했습니다."
  );
  assert.equal(
    formatBooksMoveFeedback(3, '어린 왕자', '소설'),
    "3권의 도서를 '소설' 폴더로 이동했습니다."
  );
  assert.equal(
    formatBooksMoveFeedback(2, undefined, null),
    '2권의 도서를 미분류로 이동했습니다.'
  );

  const batchMap = assignBooksToFolder({ b3: 'old' }, ['b1', 'b2'], 'folder-a');
  assert.deepEqual(batchMap, { b3: 'old', b1: 'folder-a', b2: 'folder-a' });
  const cleared = assignBooksToFolder(batchMap, ['b1', 'b3'], null);
  assert.deepEqual(cleared, { b2: 'folder-a' });

  assert.deepEqual(resolveDraggedBookIds('b2', ['b1', 'b2', 'b3']), ['b1', 'b2', 'b3']);
  assert.deepEqual(resolveDraggedBookIds('b4', ['b1', 'b2']), ['b4']);

  const box = computeMarqueeRect({ x: 200, y: 300 }, { x: 100, y: 150 });
  assert.deepEqual(box, { left: 100, top: 150, right: 200, bottom: 300, width: 100, height: 150 });
  assert.equal(doRectsIntersect(box, { left: 180, top: 250, right: 260, bottom: 340 }), true);
  assert.equal(doRectsIntersect(box, { left: 210, top: 150, right: 300, bottom: 300 }), false);
});
