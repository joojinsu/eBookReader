import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  extractParagraphsFromXhtml,
  parseEpubArchive,
  parseEpubNavToc,
  parseEpubNcxToc,
  parseMarkdownBook,
  parsePlainTextBook,
} from './ebookParser';
import { groupPdfTextItemsIntoParagraphs, inferPdfTocFromPages } from './pdfTextLayout';

test('parsePlainTextBook splits chapters by Korean chapter headers', () => {
  const sample = [
    '제 1장 시작의 기록',
    '',
    '첫 번째 문단입니다. 천천히 읽기 시작합니다.',
    '',
    '두 번째 문단입니다.',
    '',
    '제 2장 두 번째 이야기',
    '',
    '새로운 장의 첫 문장입니다.',
  ].join('\n');

  const book = parsePlainTextBook('my_notes.txt', sample);
  assert.equal(book.title, 'my notes');
  assert.equal(book.format, 'TXT');
  assert.equal(book.chapters.length, 2);
  assert.equal(book.chapters[0].title, '제 1장 시작의 기록');
  assert.equal(book.chapters[0].paragraphs.length, 2);
  assert.equal(book.chapters[1].title, '제 2장 두 번째 이야기');
});

test('parseMarkdownBook parses H1 title, H2 chapters, and blockquotes', () => {
  const md = [
    '# 새벽 독서 노트',
    '',
    '## 첫 번째 메모',
    '',
    '고요한 아침에 문장을 읽는다.',
    '',
    '> 여백은 생각이 숨 쉬는 자리다.',
    '',
    '## 두 번째 메모',
    '',
    '강조된 **핵심 문구**를 저장한다.',
  ].join('\n');

  const book = parseMarkdownBook('reading.md', md);
  assert.equal(book.title, '새벽 독서 노트');
  assert.equal(book.chapters.length, 2);
  assert.equal(book.chapters[0].paragraphs[1].type, 'quote');
  assert.equal(book.chapters[1].paragraphs[0].text, '강조된 핵심 문구를 저장한다.');
});

test('extractParagraphsFromXhtml decodes entities and extracts headings', () => {
  const xhtml = `
    <html><head><title>Ignored</title></head>
    <body>
      <h1>제1장 빛과 그림자</h1>
      <p>문단 &amp; 기호 테스트입니다.</p>
      <blockquote>인용문 블록입니다.</blockquote>
    </body></html>
  `;
  const parsed = extractParagraphsFromXhtml(xhtml, 'ch-1');
  assert.equal(parsed.heading, '제1장 빛과 그림자');
  assert.equal(parsed.paragraphs.length, 2);
  assert.equal(parsed.paragraphs[0].text, '문단 & 기호 테스트입니다.');
  assert.equal(parsed.paragraphs[1].type, 'quote');
});

test('parseEpubArchive reads real zipped EPUB container, OPF metadata, and spine chapters', async () => {
  const zip = new JSZip();
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0"?>
     <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
       <rootfiles>
         <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
       </rootfiles>
     </container>`
  );
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="utf-8"?>
     <package xmlns="http://www.idpf.org/2007/opf" version="3.0">
       <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
         <dc:title>테스트 전자책</dc:title>
         <dc:creator>홍길동</dc:creator>
       </metadata>
       <manifest>
         <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
       </manifest>
       <spine>
         <itemref idref="ch1"/>
       </spine>
     </package>`
  );
  zip.file(
    'OEBPS/ch1.xhtml',
    `<html><body><h2>첫 장</h2><p>실제 EPUB 파싱 본문입니다.</p></body></html>`
  );

  const bytes = await zip.generateAsync({ type: 'uint8array' });
  const book = await parseEpubArchive('sample.epub', bytes);

  assert.equal(book.title, '테스트 전자책');
  assert.equal(book.author, '홍길동');
  assert.equal(book.format, 'EPUB');
  assert.equal(book.chapters.length, 1);
  assert.equal(book.chapters[0].title, '첫 장');
  assert.equal(book.chapters[0].paragraphs[0].text, '실제 EPUB 파싱 본문입니다.');
});

test('groupPdfTextItemsIntoParagraphs groups lines and splits paragraphs by vertical gap', () => {
  const paragraphs = groupPdfTextItemsIntoParagraphs(
    [
      { str: '첫 번째', x: 40, y: 700, height: 12 },
      { str: '문장의 시작입니다.', x: 90, y: 700, height: 12, hasEOL: true },
      { str: '이어지는 둘째 줄입니다.', x: 40, y: 685, height: 12, hasEOL: true },
      { str: '큰 여백 뒤 새 문단입니다.', x: 40, y: 650, height: 12, hasEOL: true },
    ],
    'pdf-ch-1'
  );

  assert.equal(paragraphs.length, 2);
  assert.equal(paragraphs[0].text, '첫 번째 문장의 시작입니다. 이어지는 둘째 줄입니다.');
  assert.equal(paragraphs[1].text, '큰 여백 뒤 새 문단입니다.');
});

test('inferPdfTocFromPages detects chapters and subsections from PDF page typography and patterns', () => {
  const toc = inferPdfTocFromPages([
    [
      { str: 'Chapter 1. Introduction to Typography', x: 40, y: 740, height: 20, hasEOL: true },
      { str: 'This is normal body text.', x: 40, y: 700, height: 12, hasEOL: true },
    ],
    [
      { str: '1.1 Grid Proportions', x: 40, y: 740, height: 14, hasEOL: true },
      { str: 'Normal paragraph body line.', x: 40, y: 710, height: 12, hasEOL: true },
    ],
    [
      { str: '제 2장 여백의 구조', x: 40, y: 740, height: 18, hasEOL: true },
      { str: '본문 문장이 이어집니다.', x: 40, y: 700, height: 12, hasEOL: true },
    ],
  ]);

  assert.equal(toc.length, 3);
  assert.equal(toc[0].title, 'Chapter 1. Introduction to Typography');
  assert.equal(toc[0].pageNumber, 1);
  assert.equal(toc[0].level, 0);
  assert.equal(toc[1].title, '1.1 Grid Proportions');
  assert.equal(toc[1].pageNumber, 2);
  assert.equal(toc[1].level, 1);
  assert.equal(toc[2].title, '제 2장 여백의 구조');
  assert.equal(toc[2].pageNumber, 3);
});

test('parseEpubNcxToc and parseEpubNavToc extract nested chapter hierarchy', () => {
  const pathMap = new Map<string, number>([
    ['OEBPS/ch1.xhtml', 0],
    ['OEBPS/ch2.xhtml', 1],
  ]);

  const ncx = `
    <ncx><navMap>
      <navPoint id="p1">
        <navLabel><text>1부 시작</text></navLabel>
        <content src="ch1.xhtml"/>
        <navPoint id="p1-1">
          <navLabel><text>1.1 세부 절</text></navLabel>
          <content src="ch1.xhtml#sec1"/>
        </navPoint>
      </navPoint>
      <navPoint id="p2">
        <navLabel><text>2부 전개</text></navLabel>
        <content src="ch2.xhtml"/>
      </navPoint>
    </navMap></ncx>
  `;
  const ncxEntries = parseEpubNcxToc(ncx, 'OEBPS', pathMap);
  assert.equal(ncxEntries.length, 3);
  assert.equal(ncxEntries[0].level, 0);
  assert.equal(ncxEntries[1].level, 1);
  assert.equal(ncxEntries[2].chapterIndex, 1);

  const nav = `
    <html><body>
      <nav epub:type="toc">
        <ol>
          <li><a href="ch1.xhtml">제1장 서막</a>
            <ol><li><a href="ch1.xhtml#a">소제목 A</a></li></ol>
          </li>
          <li><a href="ch2.xhtml">제2장 결말</a></li>
        </ol>
      </nav>
    </body></html>
  `;
  const navEntries = parseEpubNavToc(nav, 'OEBPS', pathMap);
  assert.equal(navEntries.length, 3);
  assert.equal(navEntries[0].title, '제1장 서막');
  assert.equal(navEntries[1].level, 1);
  assert.equal(navEntries[2].chapterIndex, 1);
});

test('parseMarkdownBook builds nested TOC with H2 chapters and H3 subheadings', () => {
  const md = [
    '# 디자인 핸드북',
    '',
    '## 1장. 빛과 여백',
    '',
    '### 1.1 자연광의 흐름',
    '',
    '빛이 벽을 스칠 때 공간이 깨어난다.',
    '',
    '## 2장. 활자의 호흡',
    '',
    '적절한 행간은 읽기의 리듬을 만든다.',
  ].join('\n');

  const book = parseMarkdownBook('handbook.md', md);
  assert.ok(book.toc && book.toc.length === 3);
  assert.equal(book.toc[0].level, 0);
  assert.equal(book.toc[1].level, 1);
  assert.equal(book.toc[1].title, '1.1 자연광의 흐름');
  assert.ok(book.toc[1].paragraphId);
  assert.equal(book.toc[2].chapterIndex, 1);
});
