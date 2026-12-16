import assert from 'node:assert/strict';
import test from 'node:test';
import type { Book } from '../types/ebook';
import {
  filterMeaningfulParagraphs,
  formatCurrentPageText,
  formatFullBookText,
  sanitizeExportFilename,
} from './bookTextExport';
import { EMPTY_PDF_PAGE_PLACEHOLDER } from './pdfTextLayout';

const sampleBook: Book = {
  id: 'book-1',
  title: 'LLM과 RAG 입문: 실전 가이드?',
  author: '홍길동',
  category: '기술서',
  year: '2026',
  description: '설명',
  coverTone: '#1E4D3B',
  source: 'imported',
  format: 'PDF',
  addedAt: 1700000000000,
  chapters: [
    {
      id: 'pdf-page-1',
      title: '1페이지',
      paragraphs: [
        { id: 'pdf-page-1-p-empty', text: EMPTY_PDF_PAGE_PLACEHOLDER, type: 'body' },
      ],
    },
    {
      id: 'pdf-page-2',
      title: 'CHAPTER 1 LLM과 RAG 기초',
      paragraphs: [
        { id: 'p-2-1', text: '1.1 LLM의 개념', type: 'subheading' },
        { id: 'p-2-2', text: '대규모 언어 모델은 텍스트를 이해하고 생성합니다.', type: 'body' },
        { id: 'p-2-3', text: '핵심 요약 문장입니다.', type: 'quote' },
      ],
    },
    {
      id: 'pdf-page-3',
      title: '3페이지',
      paragraphs: [
        { id: 'p-3-1', text: 'RAG는 검색 증강 생성을 의미합니다.', type: 'body' },
      ],
    },
  ],
};

test('sanitizeExportFilename strips Windows/macOS invalid characters safely', () => {
  assert.equal(sanitizeExportFilename('LLM: 실전/가이드? "2026"*'), 'LLM 실전 가이드 2026');
  assert.equal(sanitizeExportFilename('   ...  ', 'fallback'), 'fallback');
});

test('filterMeaningfulParagraphs drops unscanned PDF placeholder paragraphs', () => {
  const emptyFiltered = filterMeaningfulParagraphs(sampleBook.chapters[0].paragraphs);
  assert.equal(emptyFiltered.length, 0);

  const realFiltered = filterMeaningfulParagraphs(sampleBook.chapters[1].paragraphs);
  assert.equal(realFiltered.length, 3);
});

test('formatCurrentPageText exports clean TXT and Markdown for the active page and detects empty pages', () => {
  const emptyRes = formatCurrentPageText(
    sampleBook,
    sampleBook.chapters[0],
    sampleBook.chapters[0].paragraphs,
    { format: 'txt', pageLabel: '1페이지' }
  );
  assert.equal(emptyRes.hasText, false);
  assert.equal(emptyRes.charCount, 0);

  const txtRes = formatCurrentPageText(
    sampleBook,
    sampleBook.chapters[1],
    sampleBook.chapters[1].paragraphs,
    { format: 'txt', pageLabel: '2페이지', fileSuffix: '2p' }
  );
  assert.equal(txtRes.hasText, true);
  assert.equal(txtRes.filename, 'LLM과 RAG 입문 실전 가이드_2p.txt');
  assert.ok(txtRes.content.includes('대규모 언어 모델은 텍스트를 이해하고 생성합니다.'));
  assert.ok(txtRes.charCount > 30);

  const mdRes = formatCurrentPageText(
    sampleBook,
    sampleBook.chapters[1],
    sampleBook.chapters[1].paragraphs,
    { format: 'md', pageLabel: '2페이지', fileSuffix: '2p' }
  );
  assert.equal(mdRes.filename, 'LLM과 RAG 입문 실전 가이드_2p.md');
  assert.ok(mdRes.content.includes('### 1.1 LLM의 개념'));
  assert.ok(mdRes.content.includes('> 핵심 요약 문장입니다.'));
});

test('formatFullBookText exports all populated chapters/pages and tracks skipped empty PDF pages', () => {
  const fullTxt = formatFullBookText(sampleBook, { format: 'txt' });
  assert.equal(fullTxt.hasText, true);
  assert.equal(fullTxt.exportedSectionCount, 2);
  assert.equal(fullTxt.skippedEmptyCount, 1);
  assert.equal(fullTxt.filename, 'LLM과 RAG 입문 실전 가이드_전체.txt');
  assert.ok(fullTxt.content.includes('추출된 텍스트: 2/3페이지'));
  assert.ok(fullTxt.content.includes('RAG는 검색 증강 생성을 의미합니다.'));
  assert.equal(fullTxt.content.includes(EMPTY_PDF_PAGE_PLACEHOLDER), false);

  const fullMd = formatFullBookText(sampleBook, { format: 'md' });
  assert.equal(fullMd.filename, 'LLM과 RAG 입문 실전 가이드_전체.md');
  assert.ok(fullMd.content.includes('## CHAPTER 1 LLM과 RAG 기초'));
  assert.ok(fullMd.content.includes('---'));
});
