import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildBatchOcrTargetPages,
  calibrateGeminiTocEntries,
  getOcrCompletedPageIndices,
  getRemainingOcrPageIndices,
  mergeOcrCompletedPageIndices,
  parseGeminiPageOcrJson,
  validateOcrImagePayload,
} from './geminiOcrHelper';
import type { Chapter } from '../types/ebook';

test('validateOcrImagePayload allows valid JPEG/PNG base64 and rejects unsupported MIME or oversized payloads', () => {
  const sampleBase64 = Buffer.from('fake-jpeg-binary-payload-with-enough-length').toString('base64');

  const ok = validateOcrImagePayload(`data:image/jpeg;base64,${sampleBase64}`, 'image/jpeg');
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.base64, sampleBase64);
    assert.equal(ok.mimeType, 'image/jpeg');
  }

  const badMime = validateOcrImagePayload(sampleBase64, 'image/svg+xml');
  assert.equal(badMime.ok, false);

  const badEncoding = validateOcrImagePayload('not!valid@base64#chars$%^&*()_+{}|', 'image/png');
  assert.equal(badEncoding.ok, false);
});

test('parseGeminiPageOcrJson parses structured Korean+English paragraphs and falls back cleanly on plain text', () => {
  const json = JSON.stringify({
    heading: 'CHAPTER 1 LLM과 RAG 기초',
    paragraphs: [
      { type: 'heading', text: '1.1 LLM의 개념과 작동 원리' },
      {
        type: 'body',
        text: '대규모 언어 모델(LLM)은 Transformer 아키텍처를 기반으로 다음 토큰을 예측합니다.',
      },
      { type: 'quote', text: 'RAG 파이프라인은 외부 문서 검색을 통해 환각을 줄입니다.' },
    ],
  });

  const parsed = parseGeminiPageOcrJson(json, 'pdf-page-23');
  assert.equal(parsed.paragraphs.length, 4);
  assert.equal(parsed.paragraphs[0].type, 'subheading');
  assert.equal(parsed.paragraphs[0].text, 'CHAPTER 1 LLM과 RAG 기초');
  assert.equal(parsed.paragraphs[2].text.includes('Transformer'), true);
  assert.equal(parsed.paragraphs[3].type, 'quote');
  assert.ok(parsed.extractedCharCount > 50);

  // Markdown-fenced JSON should also parse cleanly
  const fenced = '```json\n' + json + '\n```';
  const parsedFenced = parseGeminiPageOcrJson(fenced, 'pdf-page-24');
  assert.equal(parsedFenced.paragraphs.length, 4);

  // Heading already appearing mid-page in paragraphs should not be duplicated at top
  const midPageHeadingJson = JSON.stringify({
    heading: 'PART 1 개발 전 필요한 배경지식',
    paragraphs: [
      { type: 'body', text: '베타리더 후기 x' },
      { type: 'heading', text: 'PART 1 개발 전 필요한 배경지식' },
      { type: 'heading', text: 'CHAPTER 1 LLM과 RAG 기초 3' },
    ],
  });
  const deduped = parseGeminiPageOcrJson(midPageHeadingJson, 'pdf-page-16');
  assert.equal(deduped.paragraphs.length, 3);
  assert.equal(
    deduped.paragraphs.filter((p) => p.text === 'PART 1 개발 전 필요한 배경지식').length,
    1
  );
});

test('calibrateGeminiTocEntries drops Roman frontmatter, links PART headers, and calibrates printed-to-PDF page offset', () => {
  const chapters: Chapter[] = Array.from({ length: 45 }, (_, idx) => {
    const p = idx + 1;
    let text = `본문 ${p}페이지`;
    if (p === 23) text = 'CHAPTER 1 LLM과 RAG 기초';
    if (p === 24) text = '1.1 LLM의 개념과 작동 원리';
    if (p === 36) text = '1.2 LLM의 주요 특징';
    return {
      id: `pdf-page-${p}`,
      title: `${p}페이지`,
      paragraphs: [{ id: `p-${p}`, text, type: 'body' }],
    };
  });

  const { entries, offset } = calibrateGeminiTocEntries(
    [
      { title: '베타리더 후기', level: 0, printedPage: null, isFrontmatter: true },
      { title: '시작하며', level: 0, printedPage: null, isFrontmatter: true },
      { title: 'PART 1 개발 전 필요한 배경지식', level: 0, printedPage: null, isPartHeader: true },
      { title: 'CHAPTER 1 LLM과 RAG 기초', level: 0, printedPage: 3 },
      { title: '1.1 LLM의 개념과 작동 원리', level: 1, printedPage: 4 },
      { title: '1.2 LLM의 주요 특징', level: 1, printedPage: 16 },
    ],
    45,
    [16, 17],
    chapters
  );

  assert.equal(offset, 20);
  assert.equal(entries.length, 4);
  assert.equal(entries[0].title, 'PART 1 개발 전 필요한 배경지식');
  assert.equal(entries[0].level, 0);
  assert.equal(entries[0].chapterIndex, 22); // PDF page 23
  assert.equal(entries[1].title, 'CHAPTER 1 LLM과 RAG 기초');
  assert.equal(entries[1].level, 0);
  assert.equal(entries[1].chapterIndex, 22); // PDF page 23
  assert.equal(entries[2].title, '1.1 LLM의 개념과 작동 원리');
  assert.equal(entries[2].level, 1);
  assert.equal(entries[2].chapterIndex, 23); // PDF page 24
  assert.equal(entries[3].chapterIndex, 35); // PDF page 36
});

test('buildBatchOcrTargetPages selects all pages across the entire PDF without artificial caps', () => {
  const geminiAll = buildBatchOcrTargetPages({
    totalPages: 100,
    currentPageIndex: 15,
    engine: 'gemini',
    scannedNeedsOcrIndices: [0, 1, 2, 48, 72],
  });
  assert.equal(geminiAll.length, 100);
  assert.equal(geminiAll[0], 0);
  assert.equal(geminiAll[99], 99);

  const agyAll = buildBatchOcrTargetPages({
    totalPages: 42,
    currentPageIndex: 10,
    engine: 'antigravity',
  });
  assert.equal(agyAll.length, 42);

  const fromCurrent = buildBatchOcrTargetPages({
    totalPages: 20,
    currentPageIndex: 17,
    engine: 'gemini',
    scope: 'from-current',
  });
  assert.deepEqual(fromCurrent, [17, 18, 19]);
});

test('parseGeminiPageOcrJson recovers prose-wrapped and truncated JSON without dumping raw braces', () => {
  const wrapped =
    'Here is the extracted text:\n{"heading":"2장","paragraphs":[{"type":"body","text":"깨끗하게 복원된 본문입니다."}]}\nDone.';
  const parsedWrapped = parseGeminiPageOcrJson(wrapped, 'pdf-page-10');
  assert.equal(parsedWrapped.paragraphs.length, 2);
  assert.equal(parsedWrapped.paragraphs[1].text, '깨끗하게 복원된 본문입니다.');

  const truncated =
    '{"heading":"3장","paragraphs":[{"type":"body","text":"첫 번째 완전한 문단입니다."},{"type":"body","text":"잘린 두 번째 문단';
  const parsedTruncated = parseGeminiPageOcrJson(truncated, 'pdf-page-11');
  assert.equal(parsedTruncated.paragraphs.length, 2);
  assert.equal(parsedTruncated.paragraphs[0].text, '3장');
  assert.equal(parsedTruncated.paragraphs[1].text, '첫 번째 완전한 문단입니다.');
  assert.equal(parsedTruncated.paragraphs.some((p) => p.text.includes('{"heading"')), false);
});

test('OCR resume & restart helpers track completed pages, honor explicit reset, and infer legacy OCR chapters', () => {
  const chapters: Chapter[] = [
    { id: 'pdf-page-1', title: '1페이지', paragraphs: [{ id: 'pdf-page-1-ai-1', text: '1쪽 본문' }] },
    { id: 'pdf-page-2', title: '2페이지', paragraphs: [{ id: 'pdf-page-2-p-1', text: '원본 텍스트' }] },
    { id: 'pdf-page-3', title: '3페이지', paragraphs: [{ id: 'pdf-page-3-ocr-1', text: '3쪽 로컬 OCR' }] },
    { id: 'pdf-page-4', title: '4페이지', paragraphs: [{ id: 'pdf-page-4-p-empty', text: '' }] },
  ];

  // Legacy book without ocrCompletedPageIndices infers from -ai- / -ocr- paragraph IDs
  assert.deepEqual(getOcrCompletedPageIndices({ chapters }), [0, 2]);
  assert.deepEqual(getRemainingOcrPageIndices({ chapters }), [1, 3]);

  // Explicit empty array after "새로하기" overrides legacy paragraph IDs so restart is clean
  assert.deepEqual(getOcrCompletedPageIndices({ chapters, ocrCompletedPageIndices: [] }), []);
  assert.deepEqual(getRemainingOcrPageIndices({ chapters, ocrCompletedPageIndices: [] }), [0, 1, 2, 3]);

  // Merging newly completed pages deduplicates, sorts, and clamps to totalPages
  const merged = mergeOcrCompletedPageIndices([0, 2], [1, 2, 99, -1], 4);
  assert.deepEqual(merged, [0, 1, 2]);

  // Resume batch target returns only uncompleted pages
  const resumeTargets = buildBatchOcrTargetPages({
    totalPages: 4,
    currentPageIndex: 0,
    engine: 'gemini',
    scope: 'resume',
    completedPageIndices: [0, 2],
  });
  assert.deepEqual(resumeTargets, [1, 3]);
});


