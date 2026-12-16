import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addManualTocEntry,
  assessTextNoise,
  cleanKoreanPdfText,
  detectScannedPdfPages,
  EMPTY_PDF_PAGE_PLACEHOLDER,
  groupPdfTextItemsIntoParagraphs,
  inferPdfTocFromPages,
  isLowQualityToc,
  parsePrintedTocFromPages,
  removeManualTocEntry,
  shiftTocEntryLevel,
  splitFragmentsIntoReadingColumns,
  updateManualTocEntry,
  type PdfTextFragment,
} from './pdfTextLayout';
import { preprocessOcrImageData } from './pdfWatermark';

test('groupPdfTextItemsIntoParagraphs restores Korean word spacing using fragment width gaps', () => {
  // Simulates a Korean PDF that emits individual glyphs with tight kerning inside words
  // and wider gaps between words
  const fragments: PdfTextFragment[] = [
    { str: '하', x: 40, y: 700, width: 10, height: 11 },
    { str: '늘', x: 50.5, y: 700, width: 10, height: 11 },
    { str: '과', x: 61, y: 700, width: 10, height: 11 },
    // True word space (gap = 75 - 71 = 4pt)
    { str: '바', x: 75, y: 700, width: 10, height: 11 },
    { str: '람', x: 85.4, y: 700, width: 10, height: 11 },
    { str: '과', x: 95.8, y: 700, width: 10, height: 11 },
    // True word space (gap = 110 - 105.8 = 4.2pt)
    { str: '별', x: 110, y: 700, width: 10, height: 11 },
    { str: '과', x: 120.2, y: 700, width: 10, height: 11 },
    { str: '시', x: 134, y: 700, width: 10, height: 11 },
  ];

  const paragraphs = groupPdfTextItemsIntoParagraphs(fragments, 'ch-kr');
  assert.equal(paragraphs.length, 1);
  assert.equal(paragraphs[0].text, '하늘과 바람과 별과 시');
});

test('splitFragmentsIntoReadingColumns reads 2-column layout left column first, then right column', () => {
  const fragments: PdfTextFragment[] = [
    // Full-width top heading spanning the center gutter
    { str: '이단 편집 논문 제목 테스트', x: 120, y: 760, width: 320, height: 16 },
    // Left column (x: 40..240) & Right column (x: 320..520) interleaved in PDF stream order
    { str: '왼쪽 첫 번째 줄입니다.', x: 40, y: 710, width: 180, height: 11 },
    { str: '오른쪽 첫 번째 줄입니다.', x: 320, y: 710, width: 180, height: 11 },
    { str: '왼쪽 두 번째 줄입니다.', x: 40, y: 694, width: 180, height: 11 },
    { str: '오른쪽 두 번째 줄입니다.', x: 320, y: 694, width: 180, height: 11 },
    { str: '왼쪽 세 번째 줄입니다.', x: 40, y: 678, width: 180, height: 11 },
    { str: '오른쪽 세 번째 줄입니다.', x: 320, y: 678, width: 180, height: 11 },
    { str: '왼쪽 네 번째 줄입니다.', x: 40, y: 662, width: 180, height: 11 },
    { str: '오른쪽 네 번째 줄입니다.', x: 320, y: 662, width: 180, height: 11 },
  ];

  const sections = splitFragmentsIntoReadingColumns(fragments);
  assert.equal(sections.length, 3);
  assert.equal(sections[0][0].text, '이단 편집 논문 제목 테스트');
  assert.equal(sections[1].length, 4);
  assert.ok(sections[1].every((l) => l.text.startsWith('왼쪽')));
  assert.equal(sections[2].length, 4);
  assert.ok(sections[2].every((l) => l.text.startsWith('오른쪽')));

  const paragraphs = groupPdfTextItemsIntoParagraphs(fragments, 'ch-2col');
  assert.equal(paragraphs.length, 3);
  assert.ok(paragraphs[1].text.includes('왼쪽 첫 번째') && paragraphs[1].text.includes('왼쪽 네 번째'));
  assert.ok(!paragraphs[1].text.includes('오른쪽'));
  assert.ok(paragraphs[2].text.includes('오른쪽 첫 번째') && paragraphs[2].text.includes('오른쪽 네 번째'));
});

test('parsePrintedTocFromPages parses Korean TOC page and calibrates printed-to-PDF page offset', () => {
  const pages: PdfTextFragment[][] = [
    // PDF Page 1: Cover
    [{ str: '디자인과 타이포그래피', x: 100, y: 700, width: 220, height: 22 }],
    // PDF Page 2: Printed TOC (printed page 1 corresponds to PDF page 4 => offset +3)
    [
      { str: '차례', x: 50, y: 740, width: 40, height: 18 },
      { str: '제 1장 여백의 구조', x: 50, y: 700, width: 140, height: 12 },
      { str: '.......', x: 200, y: 700, width: 260, height: 12 },
      { str: '1', x: 480, y: 700, width: 10, height: 12 },
      { str: '1.1 그리드 비례', x: 70, y: 680, width: 120, height: 11 },
      { str: '.......', x: 200, y: 680, width: 260, height: 11 },
      { str: '2', x: 480, y: 680, width: 10, height: 11 },
      { str: '제 2장 활자의 리듬', x: 50, y: 660, width: 140, height: 12 },
      { str: '.......', x: 200, y: 660, width: 260, height: 12 },
      { str: '3', x: 480, y: 660, width: 10, height: 12 },
    ],
    // PDF Page 3: Preface
    [{ str: '머리말', x: 50, y: 740, width: 60, height: 16 }],
    // PDF Page 4 (Printed page 1): Chapter 1
    [
      { str: '제 1장 여백의 구조', x: 50, y: 740, width: 180, height: 18 },
      { str: '여백은 문장의 호흡을 만든다.', x: 50, y: 700, width: 200, height: 12 },
    ],
    // PDF Page 5 (Printed page 2): Section 1.1
    [
      { str: '1.1 그리드 비례', x: 50, y: 740, width: 140, height: 14 },
      { str: '비례는 안정감을 준다.', x: 50, y: 700, width: 180, height: 12 },
    ],
    // PDF Page 6 (Printed page 3): Chapter 2
    [
      { str: '제 2장 활자의 리듬', x: 50, y: 740, width: 180, height: 18 },
      { str: '행간과 자간을 조절한다.', x: 50, y: 700, width: 190, height: 12 },
    ],
  ];

  const parsed = parsePrintedTocFromPages(pages);
  assert.deepEqual(parsed.tocPageIndices, [1]);
  assert.equal(parsed.detectedOffset, 3);
  assert.equal(parsed.entries.length, 3);

  assert.equal(parsed.entries[0].title, '제 1장 여백의 구조');
  assert.equal(parsed.entries[0].pageNumber, 4);
  assert.equal(parsed.entries[0].chapterIndex, 3);
  assert.equal(parsed.entries[0].level, 0);

  assert.equal(parsed.entries[1].title, '1.1 그리드 비례');
  assert.equal(parsed.entries[1].pageNumber, 5);
  assert.equal(parsed.entries[1].level, 1);

  assert.equal(parsed.entries[2].title, '제 2장 활자의 리듬');
  assert.equal(parsed.entries[2].pageNumber, 6);
  assert.equal(parsed.entries[2].level, 0);

  // Also ensure inferPdfTocFromPages can skip printed TOC pages cleanly
  const inferredSkippingToc = inferPdfTocFromPages(pages, parsed.tocPageIndices);
  assert.ok(!inferredSkippingToc.some((e) => e.chapterIndex === 1));
});

test('detectScannedPdfPages flags placeholder/empty pages and computes scanned ratio', () => {
  const chapters = [
    {
      id: 'p1',
      title: '1페이지',
      paragraphs: [{ id: 'p1-p-empty', text: EMPTY_PDF_PAGE_PLACEHOLDER, type: 'body' as const }],
    },
    {
      id: 'p2',
      title: '2페이지',
      paragraphs: [{ id: 'p2-p-1', text: '정상적으로 추출된 충분한 길이의 한국어 본문 문단입니다.', type: 'body' as const }],
    },
    {
      id: 'p3',
      title: '3페이지',
      paragraphs: [{ id: 'p3-p-1', text: '3', type: 'body' as const }],
    },
  ];

  const status = detectScannedPdfPages(chapters);
  assert.deepEqual(status.emptyPageIndices, [0, 2]);
  assert.equal(status.hasEmptyPages, true);
  assert.equal(status.isLikelyScannedPdf, true);
});

test('manual TOC editor helpers add, update, shift level, and remove entries in page order', () => {
  const res1 = addManualTocEntry([], { title: '2장 전개', pageNumber: 12, level: 0 }, 30);
  assert.ok(!res1.error);
  const res2 = addManualTocEntry(res1.entries, { title: '1장 서막', pageNumber: 3, level: 0 }, 30);
  assert.equal(res2.entries.length, 2);
  assert.equal(res2.entries[0].title, '1장 서막');
  assert.equal(res2.entries[0].chapterIndex, 2);
  assert.equal(res2.entries[1].title, '2장 전개');

  const shifted = shiftTocEntryLevel(res2.entries, res2.entries[1].id, 1);
  assert.equal(shifted[1].level, 1);

  const updated = updateManualTocEntry(
    shifted,
    shifted[0].id,
    { title: '1장 새로운 제목', pageNumber: 5 },
    30
  );
  assert.equal(updated[0].title, '1장 새로운 제목');
  assert.equal(updated[0].pageNumber, 5);
  assert.equal(updated[0].chapterIndex, 4);

  const removed = removeManualTocEntry(updated, updated[1].id);
  assert.equal(removed.length, 1);
});

test('cleanKoreanPdfText repairs Korean OCR glitches and syllable spacing while assessTextNoise flags garbled OCR', () => {
  assert.equal(cleanKoreanPdfText('LLMz} RAG 기초'), 'LLM과 RAG 기초');
  assert.equal(cleanKoreanPdfText('1.1 LLM9| 개념과 작동 원리'), '1.1 LLM의 개념과 작동 원리');
  assert.equal(cleanKoreanPdfText('LangChaino| 유연한 스택 구성'), 'LangChain이 유연한 스택 구성');
  assert.equal(cleanKoreanPdfText('프롬프트 엔지 니 어 링 기법'), '프롬프트 엔지니어링 기법');
  assert.equal(cleanKoreanPdfText('허깅 페 이 스와 비 용 최 적 화'), '허깅페이스와 비용최적화');

  assert.equal(assessTextNoise('嘩諺語霧滅 三可및 2 丞 入入LIM 22: Ollamag}').isGarbled, true);
  assert.equal(assessTextNoise('回SEE 엔지 니 어 링 刁圣').isGarbled, true);
  assert.equal(assessTextNoise('1.1 LLM의 개념과 작동 원리').isGarbled, false);

  // inferPdfTocFromPages should reject garbled OCR noise headings
  const inferred = inferPdfTocFromPages([
    [
      { str: '嘩諺語霧滅 三可및 2 丞 入入LIM 22: Ollamag}', x: 50, y: 740, width: 300, height: 18 },
      { str: '정상적인 본문 문단입니다.', x: 50, y: 700, width: 200, height: 11 },
    ],
    [
      { str: 'CHAPTER 1 LLM과 RAG 기초', x: 50, y: 740, width: 220, height: 18 },
      { str: '본문 설명입니다.', x: 50, y: 700, width: 150, height: 11 },
    ],
  ]);
  assert.equal(inferred.length, 1);
  assert.equal(inferred[0].title, 'CHAPTER 1 LLM과 RAG 기초');

  // isLowQualityToc detects TOC polluted by garbled OCR lines
  assert.equal(
    isLowQualityToc([
      { id: '1', title: '嘩諺語霧滅 三可및 2 丞 入入LIM', chapterIndex: 10, pageNumber: 11, level: 0 },
      { id: '2', title: '回SEE 엔지 니 어 링 刁圣', chapterIndex: 20, pageNumber: 21, level: 1 },
      { id: '3', title: 'LangChain 입문', chapterIndex: 30, pageNumber: 31, level: 0 },
    ]),
    true
  );
});

test('parsePrintedTocFromPages detects TOC past page 15 with Roman frontmatter, PART header, and CHAPTER hierarchy', () => {
  // Build 26-page book: pages 0..16 frontmatter, page 17 printed TOC, page 22 (PDF 23p) = printed page 3 (+20 offset)
  const pages: PdfTextFragment[][] = Array.from({ length: 28 }, (_, i) => [
    { str: `앞표지 또는 서문 ${i + 1}`, x: 50, y: 720, width: 160, height: 11 },
  ]);

  pages[17] = [
    { str: '베타리더 후기 ................. x', x: 200, y: 740, width: 280, height: 11 },
    { str: '시작하며 ...................... xiii', x: 200, y: 722, width: 280, height: 11 },
    { str: '이 책에 대하여 ................ xv', x: 200, y: 704, width: 280, height: 11 },
    { str: 'PART 1 개발 전 필요한 배경지식', x: 60, y: 650, width: 260, height: 16 },
    { str: 'CHAPTER 1 LLM과 RAG 기초 3', x: 140, y: 620, width: 260, height: 15 },
    { str: '1.1 LLM의 개념과 작동 원리 .......... 4', x: 140, y: 595, width: 340, height: 11 },
    { str: '1.2 LLM의 주요 특징 ................. 6', x: 140, y: 575, width: 340, height: 11 },
  ];

  // Printed page 3 -> PDF page 23 (index 22), offset = +20
  pages[22] = [
    { str: 'CHAPTER 1 LLM과 RAG 기초', x: 60, y: 740, width: 240, height: 18 },
  ];
  // Printed page 4 -> PDF page 24 (index 23)
  pages[23] = [
    { str: '1.1 LLM의 개념과 작동 원리', x: 60, y: 740, width: 240, height: 15 },
  ];
  // Printed page 6 -> PDF page 26 (index 25)
  pages[25] = [
    { str: '1.2 LLM의 주요 특징', x: 60, y: 740, width: 220, height: 15 },
  ];

  const parsed = parsePrintedTocFromPages(pages);
  assert.deepEqual(parsed.tocPageIndices, [17]);
  assert.equal(parsed.detectedOffset, 20);
  assert.equal(parsed.entries.length, 4);
  assert.equal(parsed.entries[0].title, 'PART 1 개발 전 필요한 배경지식');
  assert.equal(parsed.entries[0].level, 0);
  assert.equal(parsed.entries[0].pageNumber, 23);
  assert.equal(parsed.entries[1].title, 'CHAPTER 1 LLM과 RAG 기초');
  assert.equal(parsed.entries[1].level, 0);
  assert.equal(parsed.entries[1].pageNumber, 23);
  assert.equal(parsed.entries[2].title, '1.1 LLM의 개념과 작동 원리');
  assert.equal(parsed.entries[2].level, 1);
  assert.equal(parsed.entries[2].pageNumber, 24);
  assert.equal(parsed.entries[3].title, '1.2 LLM의 주요 특징');
  assert.equal(parsed.entries[3].level, 1);
  assert.equal(parsed.entries[3].pageNumber, 26);
});

test('preprocessOcrImageData whitens watermarks/tinted paper while darkening green headings for OCR', () => {
  const pixels = new Uint8ClampedArray([
    240, 246, 236, 255, // pale sage paper background -> pure white
    212, 215, 212, 255, // pale gray 993713 watermark -> pure white
    46, 160, 67, 255, // vivid green Korean heading ink -> dark ink (< 70)
    24, 24, 24, 255, // crisp black body text -> near black (< 20)
  ]);

  preprocessOcrImageData(pixels);
  assert.equal(pixels[0], 255);
  assert.equal(pixels[4], 255);
  assert.ok(pixels[8] < 70, `expected darkened green heading ink, got ${pixels[8]}`);
  assert.ok(pixels[12] < 20, `expected dark black ink, got ${pixels[12]}`);
});

