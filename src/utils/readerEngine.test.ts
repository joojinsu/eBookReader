import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateBookProgress,
  computeCharsPerPage,
  filterAndSortBooks,
  getFirstSentenceRange,
  paginateChapter,
  searchBookContent,
  segmentParagraphWithHighlights,
  splitTextBySearchQuery,
} from './readerEngine';
import { SAMPLE_BOOKS } from '../data/sampleBooks';
import type { Highlight, ReadingProgress } from '../types/ebook';

test('segmentParagraphWithHighlights splits non-overlapping and overlapping highlights cleanly', () => {
  const text = '하늘과 바람과 별과 시를 노래한다.';
  const highlights: Highlight[] = [
    {
      id: 'h1',
      bookId: 'b1',
      chapterId: 'c1',
      paragraphId: 'p1',
      startOffset: 0,
      endOffset: 7,
      selectedText: '하늘과 바람과',
      color: 'amber',
      note: '첫 메모',
      createdAt: 100,
      updatedAt: 100,
    },
    {
      id: 'h2',
      bookId: 'b1',
      chapterId: 'c1',
      paragraphId: 'p1',
      startOffset: 4,
      endOffset: 12,
      selectedText: '바람과 별과 시',
      color: 'sky',
      note: '겹친 메모',
      createdAt: 200,
      updatedAt: 200,
    },
  ];

  const segments = segmentParagraphWithHighlights(text, highlights);
  assert.equal(segments.map((s) => s.text).join(''), text);
  assert.equal(segments.length, 3);
  assert.equal(segments[0].text, '하늘과 ');
  assert.equal(segments[0].highlight?.id, 'h1');
  assert.equal(segments[1].text, '바람과 별과 시');
  assert.equal(segments[1].highlight?.id, 'h2');
  assert.equal(segments[2].text, '를 노래한다.');
  assert.equal(segments[2].highlight, undefined);
});

test('paginateChapter splits paragraphs into multiple pages respecting budget', () => {
  const paragraphs = Array.from({ length: 10 }, (_, idx) => ({
    id: `p-${idx}`,
    text: '가나다라마바사아자차카타파하 '.repeat(12),
  }));

  const pages = paginateChapter(paragraphs, 500);
  assert.ok(pages.length >= 3);
  const flattened = pages.flatMap((pg) => pg.paragraphs.map((p) => p.id));
  assert.deepEqual(
    flattened,
    paragraphs.map((p) => p.id)
  );
});

test('computeCharsPerPage decreases as fontSize increases', () => {
  const smallBudget = computeCharsPerPage(14, 1.8);
  const largeBudget = computeCharsPerPage(26, 1.8);
  assert.ok(smallBudget > largeBudget);
});

test('calculateBookProgress computes accurate bounds and remaining reading time', () => {
  const book = SAMPLE_BOOKS[0];
  const start = calculateBookProgress(book, 0, 0);
  assert.equal(start.percent, 0);
  assert.ok(start.remainingMinutes >= 1);

  const end = calculateBookProgress(book, book.chapters.length - 1, 1);
  assert.equal(end.percent, 100);
  assert.equal(end.remainingMinutes, 0);
});

test('searchBookContent finds exact passages across chapters with snippets', () => {
  const book = SAMPLE_BOOKS[0];
  const results = searchBookContent(book, '우물');
  assert.ok(results.length >= 2);
  assert.equal(results[0].chapterIndex, 0);
  assert.ok(results[0].snippet.includes('우물'));
});

test('filterAndSortBooks filters by reading status and search query', () => {
  const progress: Record<string, ReadingProgress> = {
    'book-starry-night': {
      bookId: 'book-starry-night',
      chapterIndex: 1,
      pageIndex: 0,
      scrollRatio: 0.4,
      percent: 45,
      lastReadAt: 500,
    },
    'book-buckwheat': {
      bookId: 'book-buckwheat',
      chapterIndex: 2,
      pageIndex: 0,
      scrollRatio: 1,
      percent: 100,
      lastReadAt: 300,
    },
  };

  const reading = filterAndSortBooks(SAMPLE_BOOKS, progress, 'reading', '', 'recent');
  assert.deepEqual(
    reading.map((b) => b.id),
    ['book-starry-night']
  );

  const completed = filterAndSortBooks(SAMPLE_BOOKS, progress, 'completed', '', 'recent');
  assert.deepEqual(
    completed.map((b) => b.id),
    ['book-buckwheat']
  );

  const searched = filterAndSortBooks(SAMPLE_BOOKS, progress, 'all', '김유정', 'title');
  assert.deepEqual(
    searched.map((b) => b.id),
    ['book-camellia-spring']
  );
});

test('getFirstSentenceRange extracts clean opening sentence offsets', () => {
  const text = '계절이 지나가는 하늘에는 가을로 가득 차 있습니다. 두 번째 문장입니다.';
  const range = getFirstSentenceRange(text);
  assert.equal(range.text, '계절이 지나가는 하늘에는 가을로 가득 차 있습니다.');
  assert.equal(text.slice(range.start, range.end), range.text);
});

test('searchBookContent assigns accurate pageIndex across paginated chapters', () => {
  const book = SAMPLE_BOOKS[0];
  const results = searchBookContent(book, '우물', 320);
  assert.ok(results.length >= 2);
  assert.ok(results.every((r) => r.chapterTotalPages >= 2));
  assert.ok(results.some((r) => r.pageIndex >= 1));
});

test('splitTextBySearchQuery highlights all case-insensitive matches safely', () => {
  const parts = splitTextBySearchQuery('Star light, star bright (STAR)', 'star');
  const matches = parts.filter((p) => p.isMatch);
  assert.equal(matches.length, 3);
  assert.equal(parts.map((p) => p.text).join(''), 'Star light, star bright (STAR)');
});
