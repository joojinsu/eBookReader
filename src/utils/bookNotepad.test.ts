import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampPopupRect,
  computeDraggedRect,
  computeNoteStats,
  computeResizedRect,
  createBookNote,
  deleteBookNote,
  getDefaultNotepadRect,
  htmlToMarkdown,
  htmlToPlainText,
  mergeBookNotes,
  sanitizeNoteHtml,
  upsertBookNote,
} from './bookNotepad';

test('clampPopupRect, computeDraggedRect, and computeResizedRect preserve bounds and opposite anchors', () => {
  const viewport = { width: 1440, height: 900 };
  const initial = getDefaultNotepadRect(viewport);
  assert.ok(initial.width >= 340 && initial.height >= 320);
  assert.ok(initial.x + initial.width <= viewport.width);
  assert.ok(initial.y + initial.height <= viewport.height);

  // Dragging far off-screen clamps cleanly inside viewport
  const dragged = computeDraggedRect(initial, 5000, -5000, viewport);
  assert.equal(dragged.y, 12);
  assert.equal(dragged.x + dragged.width, viewport.width - 12);

  // Resizing southeast grows width/height while keeping top-left fixed
  const start = { x: 400, y: 150, width: 420, height: 460 };
  const resizedSE = computeResizedRect(start, 'se', 140, 90, viewport);
  assert.deepEqual(resizedSE, { x: 400, y: 150, width: 560, height: 550 });

  // Resizing west keeps right edge anchored and enforces min width
  const resizedW = computeResizedRect(start, 'w', -100, 0, viewport);
  assert.equal(resizedW.x, 300);
  assert.equal(resizedW.x + resizedW.width, start.x + start.width);

  const shrunkW = computeResizedRect(start, 'w', 500, 0, viewport);
  assert.equal(shrunkW.width, 360);
  assert.equal(shrunkW.x + shrunkW.width, start.x + start.width);

  // Clamping tiny viewport still yields valid positive dimensions
  const mobileClamp = clampPopupRect(start, { width: 390, height: 844 });
  assert.ok(mobileClamp.width <= 366);
  assert.ok(mobileClamp.x >= 12);
});

test('sanitizeNoteHtml strips scripts and unsafe handlers while preserving rich formatting', () => {
  const dirty =
    '<h2>독서 요약</h2><p><strong onclick="alert(1)">중요</strong> <span style="color: #1E4D3B; position: fixed">문장</span></p><script>evil()</script><img src=x onerror=alert(1)><ul><li><input type="checkbox" checked> 할 일</li></ul>';
  const clean = sanitizeNoteHtml(dirty);

  assert.ok(!clean.includes('<script'));
  assert.ok(!clean.includes('evil()'));
  assert.ok(!clean.includes('onclick'));
  assert.ok(!clean.includes('onerror'));
  assert.ok(!clean.includes('position: fixed'));
  assert.ok(clean.includes('<h2>독서 요약</h2>'));
  assert.ok(clean.includes('<strong>중요</strong>'));
  assert.ok(clean.includes('style="color: #1E4D3B"'));
  assert.ok(clean.includes('type="checkbox"'));
  assert.ok(clean.includes('checked'));
});

test('htmlToPlainText, htmlToMarkdown, and computeNoteStats convert and count accurately', () => {
  const html =
    '<h2>2장 요약</h2><p><strong>별 헤는 밤</strong>과 <em>서시</em></p><ul><li>첫 번째 감상</li><li>두 번째 감상</li></ul>';
  const plain = htmlToPlainText(html);
  assert.ok(plain.includes('2장 요약'));
  assert.ok(plain.includes('별 헤는 밤과 서시'));

  const md = htmlToMarkdown(html);
  assert.ok(md.includes('## 2장 요약'));
  assert.ok(md.includes('**별 헤는 밤**'));
  assert.ok(md.includes('*서시*'));
  assert.ok(md.includes('- 첫 번째 감상'));

  const stats = computeNoteStats('안녕 세상\n두 번째 줄');
  assert.equal(stats.lines, 2);
  assert.equal(stats.words, 5);
  assert.equal(stats.charsNoSpaces, 8);
  assert.deepEqual(computeNoteStats('   '), { chars: 0, charsNoSpaces: 0, words: 0, lines: 0 });
});

test('createBookNote, upsertBookNote, deleteBookNote, and mergeBookNotes manage book notes reliably', () => {
  const n1 = createBookNote('book-1', { chapterTitle: '1장', now: 1000 });
  assert.equal(n1.title, '1장 메모');

  let list = upsertBookNote([], { ...n1, contentHtml: '<p>초안</p>', updatedAt: 1100 });
  assert.equal(list.length, 1);

  const n2 = createBookNote('book-1', { title: '전체 감상', now: 2000 });
  list = upsertBookNote(list, { ...n2, contentHtml: '<p>둘째</p>', updatedAt: 2000 });
  assert.equal(list[0].id, n2.id);

  // Merge picks newer updatedAt for conflicting IDs and adds distinct notes
  const merged = mergeBookNotes(list, [
    { ...n1, contentHtml: '<p>수정본</p>', updatedAt: 3000 },
    createBookNote('book-2', { title: '다른 책', now: 1500 }),
  ]);
  assert.equal(merged.length, 3);
  assert.equal(merged[0].id, n1.id);
  assert.equal(merged[0].contentHtml, '<p>수정본</p>');

  const afterDelete = deleteBookNote(merged, n2.id);
  assert.equal(afterDelete.length, 2);
  assert.ok(!afterDelete.some((n) => n.id === n2.id));
});
