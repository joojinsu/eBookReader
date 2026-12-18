import assert from 'node:assert/strict';
import test from 'node:test';
import type { Book } from '../types/ebook';
import { EMPTY_PDF_PAGE_PLACEHOLDER } from './pdfTextLayout';
import {
  buildBookTtsQueue,
  buildSelectionTtsQueue,
  coalesceShortTtsItems,
  detectSessionSpeechLang,
  detectSpeechLang,
  pickPreferredBrowserVoice,
  splitTextIntoTtsChunks,
} from './readerTts';

function makeSampleBook(): Book {
  return {
    id: 'book-tts-1',
    title: '테스트 도서',
    author: '작가',
    category: '산문',
    year: '2026',
    description: '',
    coverTone: '#284438',
    source: 'imported',
    format: 'EPUB',
    addedAt: 1,
    chapters: [
      {
        id: 'ch-1',
        title: '1장',
        paragraphs: [
          { id: 'c1-p1', text: '첫 번째 문단입니다. 아주 짧습니다.' },
          { id: 'c1-p2', text: '두 번째 문단 앞부분. 여기서부터 읽어야 합니다.' },
          { id: 'c1-p3', text: '세 번째 문단입니다.' },
        ],
      },
      {
        id: 'ch-2',
        title: '2장',
        paragraphs: [
          { id: 'c2-p1', text: '두 번째 장의 첫 문단입니다.' },
        ],
      },
    ],
  };
}

test('splitTextIntoTtsChunks groups sentences cleanly and splits overly long sentences', () => {
  const short = splitTextIntoTtsChunks('첫 문장입니다. 두 번째 문장입니다! 세 번째 문장일까요?', 100);
  assert.deepEqual(short, ['첫 문장입니다. 두 번째 문장입니다! 세 번째 문장일까요?']);

  const longSentence = '가나다라마바사 아자차카타파하 '.repeat(20).trim();
  const split = splitTextIntoTtsChunks(longSentence, 120);
  assert.ok(split.length >= 3);
  assert.ok(split.every((chunk) => chunk.length <= 120));
});

test('buildBookTtsQueue supports continuous reading, current scope, and mid-paragraph offset', () => {
  const book = makeSampleBook();

  // Continuous from chapter 0, paragraph c1-p2 at "여기서부터"
  const startOffset = book.chapters[0].paragraphs[1].text.indexOf('여기서부터');
  const continuous = buildBookTtsQueue(book, {
    startChapterIndex: 0,
    startParagraphId: 'c1-p2',
    startOffset,
    scope: 'continuous',
  });
  assert.equal(continuous.items.length, 3);
  assert.equal(continuous.items[0].text, '여기서부터 읽어야 합니다.');
  assert.equal(continuous.items[1].paragraphId, 'c1-p3');
  assert.equal(continuous.items[2].chapterIndex, 1);
  assert.equal(continuous.items[2].paragraphId, 'c2-p1');

  // Current scope with paginated visibleParagraphIds
  const currentOnly = buildBookTtsQueue(book, {
    startChapterIndex: 0,
    scope: 'current',
    visibleParagraphIds: ['c1-p2'],
  });
  assert.equal(currentOnly.items.length, 1);
  assert.equal(currentOnly.items[0].paragraphId, 'c1-p2');
});

test('buildBookTtsQueue skips unscanned PDF placeholder pages and tracks pdfPageNumber', () => {
  const pdfBook: Book = {
    ...makeSampleBook(),
    format: 'PDF',
    chapters: [
      {
        id: 'pdf-p1',
        title: '1쪽',
        paragraphs: [{ id: 'pdf-p1-empty', text: EMPTY_PDF_PAGE_PLACEHOLDER }],
      },
      {
        id: 'pdf-p2',
        title: '2쪽',
        paragraphs: [{ id: 'pdf-p2-1', text: '실제 본문 텍스트가 있는 페이지입니다.' }],
      },
    ],
  };

  const queue = buildBookTtsQueue(pdfBook, {
    startChapterIndex: 0,
    scope: 'continuous',
  });
  assert.equal(queue.skippedEmptyChapters, 1);
  assert.equal(queue.items.length, 1);
  assert.equal(queue.items[0].pdfPageNumber, 2);
});

test('buildSelectionTtsQueue and pickPreferredBrowserVoice behave deterministically', () => {
  const selItems = buildSelectionTtsQueue('선택한 첫 문장.\n\n선택한 두 번째 문장.', {
    chapterIndex: 2,
    chapterId: 'ch-3',
    chapterTitle: '3장',
    paragraphId: 'p-1',
  });
  assert.equal(selItems.length, 1);
  assert.equal(selItems[0].isSelection, true);
  assert.equal(selItems[0].chapterIndex, 2);

  const voices = [
    { voiceURI: 'en-1', name: 'Microsoft David', lang: 'en-US', localService: true },
    { voiceURI: 'ko-1', name: 'Microsoft Heami', lang: 'ko-KR', localService: true },
    { voiceURI: 'ko-2', name: 'Microsoft SunHi Online (Natural)', lang: 'ko-KR', localService: false },
  ];

  assert.equal(detectSpeechLang('한글 테스트'), 'ko-KR');
  assert.equal(detectSpeechLang('English sample'), 'en-US');
  assert.equal(pickPreferredBrowserVoice(voices, '', '안녕하세요')?.voiceURI, 'ko-2');
  assert.equal(pickPreferredBrowserVoice(voices, 'ko-1', '안녕하세요')?.voiceURI, 'ko-1');
  assert.equal(pickPreferredBrowserVoice(voices, '', 'Hello world')?.voiceURI, 'en-1');
  // Session-locked language keeps Korean voice even on pure-English chunks
  assert.equal(pickPreferredBrowserVoice(voices, '', 'ko-KR')?.voiceURI, 'ko-2');
});

test('detectSessionSpeechLang locks Korean for mixed tech books and English for English-only books', () => {
  assert.equal(
    detectSessionSpeechLang([
      { text: 'CHAPTER 1 LLM and RAG Architecture' },
      { text: '1.1 Overview' },
      { text: '이 장에서는 대규모 언어 모델의 핵심 구조를 살펴봅니다.' },
    ]),
    'ko-KR'
  );
  assert.equal(
    detectSessionSpeechLang([
      { text: 'Chapter 1 Introduction' },
      { text: 'This entire book is written in English with clean prose.' },
    ]),
    'en-US'
  );
});

test('coalesceShortTtsItems merges short lines within a chapter and never crosses chapter boundaries', () => {
  const coalesced = coalesceShortTtsItems(
    [
      {
        id: 'c1:p1:0',
        text: 'CHAPTER 1 소개',
        chapterIndex: 0,
        chapterId: 'c1',
        chapterTitle: '1장',
        paragraphId: 'p1',
        paragraphIds: ['p1'],
      },
      {
        id: 'c1:p2:0',
        text: '첫 번째 본문 문장입니다.',
        chapterIndex: 0,
        chapterId: 'c1',
        chapterTitle: '1장',
        paragraphId: 'p2',
        paragraphIds: ['p2'],
      },
      {
        id: 'c2:p3:0',
        text: '두 번째 장의 첫 문장입니다.',
        chapterIndex: 1,
        chapterId: 'c2',
        chapterTitle: '2장',
        paragraphId: 'p3',
        paragraphIds: ['p3'],
      },
    ],
    550
  );

  assert.equal(coalesced.length, 2);
  assert.equal(coalesced[0].text, 'CHAPTER 1 소개\n첫 번째 본문 문장입니다.');
  assert.deepEqual(coalesced[0].paragraphIds, ['p1', 'p2']);
  assert.equal(coalesced[0].paragraphId, 'p1');
  assert.equal(coalesced[1].chapterIndex, 1);
  assert.deepEqual(coalesced[1].paragraphIds, ['p3']);
});
