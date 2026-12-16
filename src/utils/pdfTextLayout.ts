import type { Chapter, Paragraph, TocEntry } from '../types/ebook';

export interface PdfTextFragment {
  str: string;
  x: number;
  y: number;
  height: number;
  width?: number;
  hasEOL?: boolean;
  a?: number;
  b?: number;
  c?: number;
  d?: number;
}

interface PositionedToken {
  x: number;
  y: number;
  height: number;
  width?: number;
  text: string;
  leadingSpace: boolean;
  trailingSpace: boolean;
}

export interface TextLine {
  y: number;
  x: number;
  endX: number;
  height: number;
  text: string;
}

export const EMPTY_PDF_PAGE_PLACEHOLDER =
  '이 페이지에는 추출 가능한 텍스트가 없습니다. 상단의 "원본 PDF" 보기로 전환하면 페이지 이미지를 그대로 확인할 수 있습니다.';

function estimateTokenWidth(token: PositionedToken): number {
  if (typeof token.width === 'number' && token.width > 0) {
    return token.width;
  }
  return Math.max(token.height * 0.5, token.text.length * token.height * 0.55);
}

/**
 * Joins horizontally sorted tokens on a single visual baseline using actual horizontal
 * gaps when token widths are known. Eliminates bogus inter-syllable spaces common in
 * Korean/CJK PDFs (e.g. "하 늘 과" -> "하늘과") while preserving true word spaces.
 * Falls back to single-space joining when `width` metadata is unavailable.
 */
export function joinLineTokensWithSpacing(tokens: PositionedToken[]): string {
  if (tokens.length === 0) return '';
  const sorted = [...tokens].sort((a, b) => a.x - b.x);

  let out = sorted[0].text;
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const next = sorted[i];

    if (!next.text) continue;

    if (prev.trailingSpace || next.leadingSpace) {
      out += ' ' + next.text;
      continue;
    }

    if (typeof prev.width === 'number' && prev.width > 0) {
      const gap = next.x - (prev.x + prev.width);
      const prevLen = Math.max(1, prev.text.length);
      const avgCharWidth = Math.max(prev.height * 0.45, prev.width / prevLen);
      const spaceThreshold = Math.max(1.4, Math.min(avgCharWidth * 0.28, prev.height * 0.24));

      if (gap <= spaceThreshold) {
        out += next.text;
      } else {
        out += ' ' + next.text;
      }
    } else {
      out += ' ' + next.text;
    }
  }

  return out.replace(/\s+/g, ' ').trim();
}

function toPositionedTokens(items: PdfTextFragment[]): PositionedToken[] {
  const result: PositionedToken[] = [];
  for (const item of items) {
    const cleaned = item.str.replace(/\u0000/g, '');
    const trimmed = cleaned.trim();
    if (!trimmed) continue;
    result.push({
      x: item.x,
      y: item.y,
      height: Math.max(6, item.height || 12),
      width: typeof item.width === 'number' && item.width > 0 ? item.width : undefined,
      text: trimmed,
      leadingSpace: /^\s/.test(cleaned),
      trailingSpace: /\s$/.test(cleaned),
    });
  }
  return result;
}

interface YRow {
  y: number;
  height: number;
  tokens: PositionedToken[];
}

function groupTokensIntoVisualRows(tokens: PositionedToken[]): YRow[] {
  if (tokens.length === 0) return [];
  // Sort top-to-bottom (PDF y decreases downward), then left-to-right
  const sorted = [...tokens].sort((a, b) => {
    const tol = Math.max(3, Math.min(a.height, b.height) * 0.4);
    if (Math.abs(a.y - b.y) <= tol) {
      return a.x - b.x;
    }
    return b.y - a.y;
  });

  const rows: YRow[] = [];
  for (const tok of sorted) {
    let matched: YRow | null = null;
    for (let i = rows.length - 1; i >= Math.max(0, rows.length - 4); i--) {
      const candidate = rows[i];
      const tol = Math.max(4, Math.max(candidate.height, tok.height) * 0.45);
      if (Math.abs(candidate.y - tok.y) <= tol) {
        matched = candidate;
        break;
      }
    }
    if (matched) {
      matched.tokens.push(tok);
      if (tok.height > matched.height) {
        matched.height = tok.height;
      }
    } else {
      rows.push({
        y: tok.y,
        height: tok.height,
        tokens: [tok],
      });
    }
  }

  rows.sort((a, b) => b.y - a.y);
  for (const row of rows) {
    row.tokens.sort((a, b) => a.x - b.x);
  }
  return rows;
}

function rowsToTextLines(rows: YRow[]): TextLine[] {
  const lines: TextLine[] = [];
  for (const row of rows) {
    if (row.tokens.length === 0) continue;
    const text = joinLineTokensWithSpacing(row.tokens);
    if (!text) continue;
    const first = row.tokens[0];
    const last = row.tokens[row.tokens.length - 1];
    lines.push({
      y: row.y,
      x: first.x,
      endX: last.x + estimateTokenWidth(last),
      height: Math.max(8, row.height),
      text,
    });
  }
  return lines;
}

/**
 * Builds baseline-sorted text lines directly without column splitting.
 * Used for printed TOC extraction where left-aligned titles and right-aligned
 * page numbers must remain paired on the same visual row.
 */
export function buildRowTextLines(items: PdfTextFragment[]): TextLine[] {
  const tokens = toPositionedTokens(items);
  return rowsToTextLines(groupTokensIntoVisualRows(tokens));
}

/**
 * Detects 2-column prose layouts on a page and splits lines into natural reading order:
 * [top full-width header] -> [left column top-to-bottom] -> [right column top-to-bottom] -> [bottom full-width footer].
 * Returns an array of reading sections (each section is a list of visual TextLines).
 * Guards against false positives on TOC tables (where right side is just short page numbers).
 */
export function splitFragmentsIntoReadingColumns(items: PdfTextFragment[]): TextLine[][] {
  const tokens = toPositionedTokens(items);
  if (tokens.length === 0) return [];

  const rows = groupTokensIntoVisualRows(tokens);
  if (rows.length < 3) {
    return [rowsToTextLines(rows)];
  }

  let minX = Infinity;
  let maxX = -Infinity;
  for (const tok of tokens) {
    if (tok.x < minX) minX = tok.x;
    const end = tok.x + estimateTokenWidth(tok);
    if (end > maxX) maxX = end;
  }

  const pageSpan = maxX - minX;
  if (pageSpan < 240) {
    return [rowsToTextLines(rows)];
  }

  const gutterHalf = Math.max(6, pageSpan * 0.015);
  const minGutterGap = Math.max(12, pageSpan * 0.03);
  const midX = minX + pageSpan * 0.5;

  let bestGutterX: number | null = null;
  let bestScore = -1;

  for (let step = 0; step <= 14; step++) {
    const gx = minX + pageSpan * (0.38 + (step / 14) * 0.24);
    let dualRows = 0;
    let leftOnlyRows = 0;
    let rightOnlyRows = 0;
    let spanningRows = 0;
    let leftCharTotal = 0;
    let rightCharTotal = 0;
    let rightLineCount = 0;
    let leftLineCount = 0;

    for (const row of rows) {
      let crosses = false;
      const leftToks: PositionedToken[] = [];
      const rightToks: PositionedToken[] = [];

      for (const tok of row.tokens) {
        const end = tok.x + estimateTokenWidth(tok);
        if (tok.x < gx - gutterHalf && end > gx + gutterHalf) {
          crosses = true;
          break;
        }
        if (end <= gx + gutterHalf) {
          leftToks.push(tok);
        } else if (tok.x >= gx - gutterHalf) {
          rightToks.push(tok);
        } else {
          crosses = true;
          break;
        }
      }

      if (crosses) {
        spanningRows++;
        continue;
      }

      if (leftToks.length > 0 && rightToks.length > 0) {
        const leftMax = Math.max(...leftToks.map((t) => t.x + estimateTokenWidth(t)));
        const rightMin = Math.min(...rightToks.map((t) => t.x));
        if (rightMin - leftMax >= minGutterGap) {
          dualRows++;
          leftLineCount++;
          rightLineCount++;
          leftCharTotal += leftToks.reduce((acc, t) => acc + t.text.length, 0);
          rightCharTotal += rightToks.reduce((acc, t) => acc + t.text.length, 0);
        } else {
          spanningRows++;
        }
      } else if (leftToks.length > 0) {
        leftOnlyRows++;
        leftLineCount++;
        leftCharTotal += leftToks.reduce((acc, t) => acc + t.text.length, 0);
      } else if (rightToks.length > 0) {
        rightOnlyRows++;
        rightLineCount++;
        rightCharTotal += rightToks.reduce((acc, t) => acc + t.text.length, 0);
      }
    }

    const avgLeftChars = leftLineCount > 0 ? leftCharTotal / leftLineCount : 0;
    const avgRightChars = rightLineCount > 0 ? rightCharTotal / rightLineCount : 0;
    const totalColRows = dualRows + leftOnlyRows + rightOnlyRows;

    // Require genuine prose columns (both sides have real text, not just page numbers)
    const isValidSplit =
      dualRows >= 3 &&
      leftLineCount >= 3 &&
      rightLineCount >= 3 &&
      avgLeftChars >= 6 &&
      avgRightChars >= 6 &&
      dualRows >= Math.max(3, totalColRows * 0.35) &&
      spanningRows <= rows.length * 0.45;

    if (isValidSplit) {
      const centerBonus = 1 - Math.abs(gx - midX) / pageSpan;
      const score = dualRows * 10 + centerBonus;
      if (score > bestScore) {
        bestScore = score;
        bestGutterX = gx;
      }
    }
  }

  if (bestGutterX === null) {
    return [rowsToTextLines(rows)];
  }

  const gx = bestGutterX;
  const classified = rows.map((row) => {
    let crosses = false;
    const leftToks: PositionedToken[] = [];
    const rightToks: PositionedToken[] = [];

    for (const tok of row.tokens) {
      const end = tok.x + estimateTokenWidth(tok);
      if (tok.x < gx - gutterHalf && end > gx + gutterHalf) {
        crosses = true;
        break;
      }
      if (end <= gx + gutterHalf) {
        leftToks.push(tok);
      } else if (tok.x >= gx - gutterHalf) {
        rightToks.push(tok);
      } else {
        crosses = true;
        break;
      }
    }

    if (!crosses && leftToks.length > 0 && rightToks.length > 0) {
      const leftMax = Math.max(...leftToks.map((t) => t.x + estimateTokenWidth(t)));
      const rightMin = Math.min(...rightToks.map((t) => t.x));
      if (rightMin - leftMax < minGutterGap) {
        crosses = true;
      }
    }

    return { row, crosses, leftToks, rightToks };
  });

  const dualIndices: number[] = [];
  classified.forEach((c, idx) => {
    if (!c.crosses && c.leftToks.length > 0 && c.rightToks.length > 0) {
      dualIndices.push(idx);
    }
  });

  if (dualIndices.length < 3) {
    return [rowsToTextLines(rows)];
  }

  const firstDualIdx = dualIndices[0];
  const lastDualIdx = dualIndices[dualIndices.length - 1];

  const topRows: YRow[] = [];
  const leftRows: YRow[] = [];
  const rightRows: YRow[] = [];
  const bottomRows: YRow[] = [];

  classified.forEach((c, idx) => {
    if (c.crosses && idx < firstDualIdx) {
      topRows.push(c.row);
    } else if (c.crosses && idx > lastDualIdx) {
      bottomRows.push(c.row);
    } else if (c.crosses) {
      // Full-width row inside column band (rare sub-banner): place in left stream before continuation
      leftRows.push(c.row);
    } else {
      if (c.leftToks.length > 0) {
        leftRows.push({ y: c.row.y, height: c.row.height, tokens: c.leftToks });
      }
      if (c.rightToks.length > 0) {
        rightRows.push({ y: c.row.y, height: c.row.height, tokens: c.rightToks });
      }
    }
  });

  const sections: TextLine[][] = [];
  if (topRows.length > 0) sections.push(rowsToTextLines(topRows));
  if (leftRows.length > 0) sections.push(rowsToTextLines(leftRows));
  if (rightRows.length > 0) sections.push(rowsToTextLines(rightRows));
  if (bottomRows.length > 0) sections.push(rowsToTextLines(bottomRows));

  return sections.filter((sec) => sec.length > 0);
}

function groupSectionLinesIntoParagraphs(
  lines: TextLine[],
  chapterId: string,
  startIndex: number
): Paragraph[] {
  if (lines.length === 0) return [];

  const paragraphs: Paragraph[] = [];
  let buffer: string[] = [lines[0].text];
  let prevLine = lines[0];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const gap = Math.abs(prevLine.y - line.y);
    const threshold = Math.max(prevLine.height, line.height) * 1.75;
    const prevEndedSentence = /[.!?。…:]$/.test(prevLine.text);

    if (gap > threshold || (gap > prevLine.height * 1.55 && prevEndedSentence)) {
      paragraphs.push({
        id: `${chapterId}-p-${startIndex + paragraphs.length + 1}`,
        text: buffer.join(' ').replace(/\s+/g, ' ').trim(),
        type: 'body',
      });
      buffer = [line.text];
    } else {
      buffer.push(line.text);
    }
    prevLine = line;
  }

  if (buffer.length > 0) {
    paragraphs.push({
      id: `${chapterId}-p-${startIndex + paragraphs.length + 1}`,
      text: buffer.join(' ').replace(/\s+/g, ' ').trim(),
      type: 'body',
    });
  }

  return paragraphs
    .map((p) => ({ ...p, text: cleanKoreanPdfText(p.text) }))
    .filter((p) => p.text.length > 0);
}

/**
 * Repairs common Korean OCR & broken PDF text-layer artifacts:
 * - ASCII jamo lookalikes after words (e.g. "LLMz}" -> "LLM과", "LLM9|" -> "LLM의", "LangChaino|" -> "LangChain이")
 * - Bogus spaces inserted between Hangul syllables (e.g. "엔지 니 어 링" -> "엔지니어링", "비 용 최 적 화" -> "비용최적화")
 */
export function cleanKoreanPdfText(raw: string): string {
  if (!raw) return '';
  let text = raw.replace(/\u0000/g, '').replace(/\s+/g, ' ').trim();

  // Fix high-confidence Korean particle OCR lookalikes attached to alphanumeric/Hangul stems
  text = text
    .replace(/([A-Za-z0-9가-힣])9\|/g, '$1의')
    .replace(/([A-Za-z0-9가-힣])o\|/g, '$1이')
    .replace(/([A-Za-z0-9가-힣])z\}/g, '$1과')
    .replace(/([A-Za-z0-9가-힣])g\}/g, '$1와');

  const STANDALONE_KO_WORDS = new Set([
    '큰', '새', '뒤', '앞', '위', '속', '안', '밖', '옆', '끝', '전', '후', '중', '내', '외',
    '더', '잘', '못', '다', '또', '꼭', '참', '곧', '늘', '및', '등', '때', '곳', '말', '일',
    '책', '글', '줄', '쪽', '값', '수', '것', '이', '그', '저', '한', '두', '세', '네', '몇',
    '각', '매', '총', '약', '만', '뿐', '채', '듯', '편', '번', '개', '명', '권', '집', '길',
  ]);

  // 1. Collapse a 2-syllable Hangul head (not ending in a Korean particle) followed by 3+ fragmented Hangul pieces:
  //    either 3+ single syllables ("엔지 니 어 링" -> "엔지니어링")
  //    or 2+ single syllables + 2-char stem+particle ("허깅 페 이 스와" -> "허깅페이스와")
  text = text.replace(
    /(^|[\s([{"'·,])([가-힣][가-힣])(?<![은는이가을를와과의에로도])\s+((?:[가-힣]\s+){2,}[가-힣](?:\s+[가-힣][은는이가을를와과의에로도])?|(?:[가-힣]\s+){2,}[가-힣][은는이가을를와과의에로도])(?=$|[\s)\]}"'.,!?:;·])/g,
    (full, lead: string, head: string, tail: string) => {
      const pieces = tail.split(/\s+/);
      const standaloneCount = pieces.filter((p) => STANDALONE_KO_WORDS.has(p)).length;
      if (pieces.length <= 3 && standaloneCount >= 2) return full;
      return `${lead}${head}${tail.replace(/\s+/g, '')}`;
    }
  );

  // 2. Collapse Tesseract-style spaced single-syllable Hangul runs (3+ single syllables in a row)
  //    e.g. "비 용 최 적 화" -> "비용최적화", "분 할 정 복" -> "분할정복"
  //    Skip short 3-syllable runs made mostly of common standalone Korean words (e.g. "더 큰 새").
  text = text.replace(
    /(^|[\s([{"'·,])([가-힣](?:\s+[가-힣]){2,})(?=$|[\s)\]}"'.,!?:;·])/g,
    (full, lead: string, run: string) => {
      const pieces = run.split(/\s+/);
      const standaloneCount = pieces.filter((p) => STANDALONE_KO_WORDS.has(p)).length;
      if (pieces.length === 3 && standaloneCount >= 2) return full;
      return `${lead}${run.replace(/\s+/g, '')}`;
    }
  );

  // Strip excessive dotted/dashed TOC leader runs inside extracted lines
  text = text.replace(/\s*[.·…‧•\-_]{5,}\s*/g, ' ').replace(/\s+/g, ' ').trim();

  return text;
}

export interface TextNoiseAssessment {
  isGarbled: boolean;
  noiseScore: number;
}

/**
 * Evaluates whether a line or page of PDF text shows signs of corrupted font encoding
 * or low-quality pre-baked OCR (e.g. replacement chars, stray Hanja mixed into Korean/English,
 * ASCII-jamo glitches like "LLMz}"/"LLM9|", or excessive single-syllable Hangul fragmentation).
 */
export function assessTextNoise(raw: string): TextNoiseAssessment {
  const text = raw.replace(/\s+/g, ' ').trim();
  const compact = text.replace(/\s+/g, '');
  if (compact.length === 0) return { isGarbled: false, noiseScore: 0 };

  const hangulCount = (compact.match(/[가-힣]/g) ?? []).length;
  const latinCount = (compact.match(/[A-Za-z]/g) ?? []).length;
  const hanjaCount = (compact.match(/[\u4E00-\u9FFF]/g) ?? []).length;
  const replacementCount = (compact.match(/[\uFFFD\uE000-\uF8FF]/g) ?? []).length;
  const ocrGlitchMatches = (text.match(/[A-Za-z0-9가-힣](?:[z9og][}|]|S\||니\|)|\$[a-z]\b/g) ?? []).length;
  const brokenHangulRuns = (text.match(/(?:^|\s)[가-힣](?:\s+[가-힣]){2,}(?=\s|$|[.,!?:;])/g) ?? []).length;
  const weirdSymbols = (compact.match(/[|{}【】「」『』_=\\^~`$]/g) ?? []).length;

  let score = 0;

  if (replacementCount > 0) {
    score += Math.min(0.8, (replacementCount / compact.length) * 3 + 0.35);
  }

  // Stray Hanja embedded inside Korean/English technical text is a strong OCR-error signal
  if (hanjaCount > 0 && (hangulCount + latinCount) >= 3) {
    const hanjaRatio = hanjaCount / compact.length;
    if (hanjaCount >= 2 || hanjaRatio >= 0.08) {
      score += Math.min(0.65, hanjaRatio * 2.2 + hanjaCount * 0.08);
    }
  }

  if (ocrGlitchMatches > 0) {
    score += Math.min(0.55, ocrGlitchMatches * 0.25);
  }

  if (brokenHangulRuns > 0) {
    score += Math.min(0.45, brokenHangulRuns * 0.18);
  }

  if (weirdSymbols >= 2 && weirdSymbols / compact.length >= 0.08) {
    score += Math.min(0.4, (weirdSymbols / compact.length) * 1.8);
  }

  const clamped = Math.min(1, Number(score.toFixed(3)));
  return {
    isGarbled: clamped >= 0.35,
    noiseScore: clamped,
  };
}

/**
 * Pure layout reconstructor that groups positioned PDF text items into natural lines
 * and paragraphs, restoring Korean/CJK word spacing and handling 2-column reading order.
 */
export function groupPdfTextItemsIntoParagraphs(
  items: PdfTextFragment[],
  chapterId: string
): Paragraph[] {
  const sections = splitFragmentsIntoReadingColumns(items);
  if (sections.length === 0) return [];

  const paragraphs: Paragraph[] = [];
  for (const sectionLines of sections) {
    const secParagraphs = groupSectionLinesIntoParagraphs(sectionLines, chapterId, paragraphs.length);
    paragraphs.push(...secParagraphs);
  }
  return paragraphs;
}

const TOC_PAGE_HEADER_REGEX =
  /^(?:목\s*차|차\s*례|contents|table\s+of\s+contents|목\s*록|index)\s*[:：\-–—]*$/i;

const PRINTED_TOC_LINE_REGEX =
  /^(.+?)\s*(?:[.·…‧•\-_]{2,}|\s+)\s*(\d{1,4})\s*(?:p|쪽|페이지)?$/i;

const PRINTED_TOC_ROMAN_LINE_REGEX =
  /^(.+?)\s*(?:[.·…‧•\-_]{2,}|\s+)\s*([ivxlcdm]{1,6})\s*$/i;

const PRINTED_PART_HEADER_REGEX =
  /^(?:part\s+[\divx]+|제\s*\d+\s*[부편]|chapter\s+\d+)\b/i;

const CHAPTER_HEADING_REGEX =
  /^(제\s*\d+\s*[장편부화절]|\d+\s*장[.\s:]|chapter\s+\d+|part\s+[\divx]+|\d+\.\s+\S+|부록|서문|머리말|프롤로그|에필로그|prologue|epilogue|introduction|appendix)/i;

const SUBSECTION_HEADING_REGEX = /^(\d+\.\d+\.?\s+\S+|\(\d+\)\s+\S+)/;

interface RawPrintedTocItem {
  title: string;
  printedPage: number;
  x: number;
  sourcePageIndex: number;
  forcedLevel?: number;
}

function normalizeMatchText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s\-–—·…•.,:;'"()[\]{}]/g, '')
    .trim();
}

function stripLeadingNumbering(title: string): string {
  return title
    .replace(/^(?:제\s*\d+\s*[장편부화절]|chapter\s+\d+|part\s+[\divx]+|\d+(?:\.\d+)*\.?)\s*[:.\-–—]?\s*/i, '')
    .trim();
}

function parseSinglePrintedTocLine(
  line: TextLine,
  totalPages: number,
  sourcePageIndex: number
): RawPrintedTocItem | null {
  const text = line.text.trim();
  if (text.length < 3 || text.length > 130) return null;
  if (TOC_PAGE_HEADER_REGEX.test(text)) return null;
  if (/^[-–—\s]*\d+[-–—\s]*$/.test(text)) return null;

  const match = text.match(PRINTED_TOC_LINE_REGEX);
  if (!match) return null;

  const rawTitle = cleanKoreanPdfText(
    match[1]
      .replace(/[.·…‧•\-_\s]+$/, '')
      .replace(/\s+/g, ' ')
      .trim()
  );
  const printedPage = Number.parseInt(match[2], 10);

  if (!rawTitle || rawTitle.length < 2 || rawTitle.length > 90) return null;
  if (/^\d+$/.test(rawTitle)) return null;
  if (/^(?:page|p|쪽|페이지)$/i.test(rawTitle)) return null;
  if (!Number.isFinite(printedPage) || printedPage < 1 || printedPage > totalPages + 80) {
    return null;
  }

  // Skip severely garbled OCR noise lines
  if (assessTextNoise(rawTitle).noiseScore >= 0.55) {
    return null;
  }

  const forcedLevel = PRINTED_PART_HEADER_REGEX.test(rawTitle) ? 0 : undefined;

  return {
    title: rawTitle,
    printedPage,
    x: line.x,
    sourcePageIndex,
    forcedLevel,
  };
}

export interface PrintedTocResult {
  entries: TocEntry[];
  tocPageIndices: number[];
  detectedOffset: number;
}

/**
 * Scans the opening pages of a PDF (up to the first 35 pages) for a printed
 * "목차 / 차례 / Contents" table, extracts chapter titles and printed page numbers,
 * supports PART/CHAPTER banners and Roman-numeral frontmatter cues,
 * and calibrates the printed-page-to-PDF-page offset by matching headings in the body.
 */
export function parsePrintedTocFromPages(pagesFragments: PdfTextFragment[][]): PrintedTocResult {
  const totalPages = pagesFragments.length;
  if (totalPages < 2) {
    return { entries: [], tocPageIndices: [], detectedOffset: 0 };
  }

  const scanLimit = Math.min(35, totalPages);
  const pageRowLines = pagesFragments.map((frags) => buildRowTextLines(frags));

  const tocPageIndices: number[] = [];
  const rawItems: RawPrintedTocItem[] = [];

  for (let pageIdx = 0; pageIdx < scanLimit; pageIdx++) {
    const lines = pageRowLines[pageIdx];
    if (lines.length === 0) continue;

    const hasTocHeader = lines
      .slice(0, 5)
      .some((l) => TOC_PAGE_HEADER_REGEX.test(l.text.trim()));

    let romanTocRows = 0;
    const parsedOnPage: RawPrintedTocItem[] = [];
    let pendingPartTitle: { title: string; x: number } | null = null;

    for (const line of lines) {
      const trimmed = line.text.trim();
      if (PRINTED_TOC_ROMAN_LINE_REGEX.test(trimmed) && trimmed.length <= 90) {
        romanTocRows++;
        continue;
      }

      const parsed = parseSinglePrintedTocLine(line, totalPages, pageIdx);
      if (parsed) {
        if (pendingPartTitle) {
          parsedOnPage.push({
            title: pendingPartTitle.title,
            printedPage: parsed.printedPage,
            x: pendingPartTitle.x,
            sourcePageIndex: pageIdx,
            forcedLevel: 0,
          });
          pendingPartTitle = null;
        }
        parsedOnPage.push(parsed);
      } else if (
        /^(?:part\s+[\divx]+|제\s*\d+\s*[부편])\s+\S+/i.test(trimmed) &&
        trimmed.length <= 72 &&
        !assessTextNoise(trimmed).isGarbled
      ) {
        pendingPartTitle = { title: cleanKoreanPdfText(trimmed), x: line.x };
      }
    }

    const isContinuation =
      tocPageIndices.length > 0 && tocPageIndices[tocPageIndices.length - 1] === pageIdx - 1;

    // Check monotonic-ish page progression to avoid matching tables of numbers
    let nonDecreasingPairs = 0;
    for (let i = 1; i < parsedOnPage.length; i++) {
      if (parsedOnPage[i].printedPage >= parsedOnPage[i - 1].printedPage) {
        nonDecreasingPairs++;
      }
    }
    const progressionOk =
      parsedOnPage.length <= 2 || nonDecreasingPairs >= Math.floor((parsedOnPage.length - 1) * 0.65);

    const qualifies =
      progressionOk &&
      (((hasTocHeader || romanTocRows >= 2) && parsedOnPage.length >= 2) ||
        (isContinuation && parsedOnPage.length >= 2) ||
        parsedOnPage.length >= 4);

    if (qualifies) {
      tocPageIndices.push(pageIdx);
      rawItems.push(...parsedOnPage);
    } else if (tocPageIndices.length > 0 && pageIdx > tocPageIndices[tocPageIndices.length - 1] + 1) {
      // Stop scanning once we passed the TOC block
      break;
    }
  }

  if (rawItems.length < 2) {
    return { entries: [], tocPageIndices: [], detectedOffset: 0 };
  }

  // Repair occasional single out-of-order misread page numbers sandwiched between monotonic neighbors
  for (let i = 1; i < rawItems.length - 1; i++) {
    const prevP = rawItems[i - 1].printedPage;
    const currP = rawItems[i].printedPage;
    const nextP = rawItems[i + 1].printedPage;
    if (prevP <= nextP && (currP < prevP || currP > nextP)) {
      rawItems[i].printedPage = prevP;
    }
  }

  // Calibrate printed-page -> PDF-page offset by matching TOC titles in body pages
  const tocPageSet = new Set(tocPageIndices);
  const bodyTopTextByPage = pageRowLines.map((lines, idx) => {
    if (tocPageSet.has(idx)) return '';
    return normalizeMatchText(
      lines
        .slice(0, 10)
        .map((l) => cleanKoreanPdfText(l.text))
        .join(' ')
    );
  });

  const offsetVotes = new Map<number, number>();
  for (const item of rawItems) {
    const fullNorm = normalizeMatchText(item.title);
    const strippedNorm = normalizeMatchText(stripLeadingNumbering(item.title));
    const searchKey = fullNorm.length >= 4 ? fullNorm : strippedNorm;
    if (searchKey.length < 2) continue;

    for (let pIdx = 0; pIdx < totalPages; pIdx++) {
      if (tocPageSet.has(pIdx)) continue;
      const bodyTop = bodyTopTextByPage[pIdx];
      if (!bodyTop) continue;

      if (
        bodyTop.includes(fullNorm) ||
        (strippedNorm.length >= 4 && bodyTop.includes(strippedNorm))
      ) {
        const delta = pIdx + 1 - item.printedPage;
        if (delta >= -5 && delta <= 80) {
          offsetVotes.set(delta, (offsetVotes.get(delta) ?? 0) + 1);
        }
      }
    }
  }

  let detectedOffset = 0;
  let bestVotes = 0;
  for (const [delta, votes] of offsetVotes.entries()) {
    if (
      votes > bestVotes ||
      (votes === bestVotes && Math.abs(delta) < Math.abs(detectedOffset))
    ) {
      bestVotes = votes;
      detectedOffset = delta;
    }
  }

  // Determine indentation baseline for level hierarchy
  const xs = rawItems.map((it) => it.x).sort((a, b) => a - b);
  const minX = xs[0] ?? 0;

  const entries: TocEntry[] = rawItems.map((item, idx) => {
    const resolvedPdfPage = Math.max(1, Math.min(totalPages, item.printedPage + detectedOffset));
    const indentDelta = item.x - minX;
    let level = 0;
    if (item.forcedLevel !== undefined) {
      level = item.forcedLevel;
    } else if (/^\d+\.\d+\.\d+/.test(item.title)) {
      level = 2;
    } else if (SUBSECTION_HEADING_REGEX.test(item.title)) {
      level = 1;
    } else if (CHAPTER_HEADING_REGEX.test(item.title)) {
      level = 0;
    } else if (indentDelta >= 28) {
      level = 2;
    } else if (indentDelta >= 14) {
      level = 1;
    }

    return {
      id: `pdf-toc-printed-${idx + 1}`,
      title: item.title,
      chapterIndex: resolvedPdfPage - 1,
      pageNumber: resolvedPdfPage,
      level,
    };
  });

  // Deduplicate identical consecutive entries pointing to the same page
  const deduped: TocEntry[] = [];
  for (const entry of entries) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.chapterIndex === entry.chapterIndex && prev.title === entry.title) {
      continue;
    }
    deduped.push(entry);
  }

  return {
    entries: deduped,
    tocPageIndices,
    detectedOffset,
  };
}

/**
 * Automatically infers a structured TOC from per-page PDF text fragments when a PDF
 * lacks both an embedded outline/bookmark tree and a printed TOC page.
 * Detects explicit chapter/section patterns and visually larger heading lines.
 */
export function inferPdfTocFromPages(
  pagesFragments: PdfTextFragment[][],
  skipPageIndices: number[] = []
): TocEntry[] {
  const skipSet = new Set(skipPageIndices);
  const pageLines = pagesFragments.map((frags) =>
    splitFragmentsIntoReadingColumns(frags).flat()
  );

  // Estimate document median body font height across all lines
  const allHeights = pageLines
    .flat()
    .map((l) => l.height)
    .filter((h) => h > 0)
    .sort((a, b) => a - b);
  const medianHeight =
    allHeights.length > 0 ? allHeights[Math.floor(allHeights.length / 2)] : 12;

  const entries: TocEntry[] = [];

  pageLines.forEach((lines, pageIndex) => {
    if (lines.length === 0 || skipSet.has(pageIndex)) return;

    let foundOnPage = false;
    lines.forEach((line, lineIdx) => {
      const rawText = line.text.trim();
      const text = cleanKoreanPdfText(rawText);
      if (text.length < 2 || text.length > 84) return;
      // Ignore pure page numbers like "- 12 -" or "12"
      if (/^[-–—\s]*\d+[-–—\s]*$/.test(text)) return;
      // Skip garbled OCR / mojibake noise lines (e.g. "嘩諺語霧滅...", "回SEE...")
      if (assessTextNoise(rawText).isGarbled || assessTextNoise(text).isGarbled) return;

      const isExplicitChapter = CHAPTER_HEADING_REGEX.test(text);
      const isExplicitSub = SUBSECTION_HEADING_REGEX.test(text);
      const isProminentHeading =
        lineIdx <= 2 &&
        line.height >= medianHeight * 1.25 &&
        !/[.!?]$/.test(text);

      if (isExplicitChapter || isProminentHeading) {
        entries.push({
          id: `pdf-toc-inferred-${pageIndex + 1}-${lineIdx}`,
          title: text,
          chapterIndex: pageIndex,
          pageNumber: pageIndex + 1,
          level: 0,
        });
        foundOnPage = true;
      } else if (isExplicitSub) {
        entries.push({
          id: `pdf-toc-inferred-${pageIndex + 1}-${lineIdx}`,
          title: text,
          chapterIndex: pageIndex,
          pageNumber: pageIndex + 1,
          level: 1,
        });
        foundOnPage = true;
      }
    });

    // If first page has a short clean title line and nothing matched yet, include it as opening entry
    if (!foundOnPage && pageIndex === 0) {
      const cleanedFirst = cleanKoreanPdfText(lines[0].text);
      if (cleanedFirst.length >= 2 && cleanedFirst.length <= 68 && !assessTextNoise(cleanedFirst).isGarbled) {
        entries.push({
          id: `pdf-toc-inferred-1-0`,
          title: cleanedFirst,
          chapterIndex: 0,
          pageNumber: 1,
          level: 0,
        });
      }
    }
  });

  // Deduplicate identical consecutive titles on the same page
  const deduped: TocEntry[] = [];
  for (const entry of entries) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.chapterIndex === entry.chapterIndex && prev.title === entry.title) {
      continue;
    }
    deduped.push(entry);
  }

  return deduped;
}

export interface ScannedPdfStatus {
  emptyPageIndices: number[];
  lowQualityPageIndices: number[];
  needsOcrPageIndices: number[];
  totalPages: number;
  emptyRatio: number;
  hasEmptyPages: boolean;
  hasLowQualityPages: boolean;
  isLikelyScannedPdf: boolean;
}

/**
 * Inspects a PDF book's extracted chapters to identify both image-only / scanned pages
 * and pages with corrupted / low-quality embedded OCR text layers.
 */
export function detectScannedPdfPages(chapters: Chapter[]): ScannedPdfStatus {
  const emptyPageIndices: number[] = [];
  const lowQualityPageIndices: number[] = [];

  chapters.forEach((ch, idx) => {
    const meaningfulParas = ch.paragraphs.filter(
      (p) =>
        !p.id.endsWith('-p-empty') &&
        p.text.trim() !== EMPTY_PDF_PAGE_PLACEHOLDER &&
        !p.text.includes('추출 가능한 텍스트가 없습니다')
    );

    const joined = meaningfulParas.map((p) => p.text).join(' ');
    const compactLen = joined.replace(/\s+/g, '').length;

    if (compactLen < 12) {
      emptyPageIndices.push(idx);
    } else if (assessTextNoise(joined).isGarbled) {
      lowQualityPageIndices.push(idx);
    }
  });

  const needsOcrPageIndices = Array.from(
    new Set([...emptyPageIndices, ...lowQualityPageIndices])
  ).sort((a, b) => a - b);

  const totalPages = chapters.length;
  const emptyRatio = totalPages > 0 ? emptyPageIndices.length / totalPages : 0;

  return {
    emptyPageIndices,
    lowQualityPageIndices,
    needsOcrPageIndices,
    totalPages,
    emptyRatio,
    hasEmptyPages: emptyPageIndices.length > 0,
    hasLowQualityPages: lowQualityPageIndices.length > 0,
    isLikelyScannedPdf: totalPages > 0 && (emptyRatio >= 0.5 || needsOcrPageIndices.length / totalPages >= 0.5),
  };
}

/**
 * Checks whether a TOC list is just the generic "1페이지 / 2페이지 ..." fallback.
 */
export function isGenericPageToc(toc: TocEntry[] | undefined): boolean {
  if (!toc || toc.length === 0) return true;
  return toc.every((entry) => entry.id.startsWith('pdf-toc-page-') || /^\d+\s*페이지$/.test(entry.title.trim()));
}

/**
 * Checks whether an existing TOC is generic or contains substantial OCR noise / mojibake.
 */
export function isLowQualityToc(toc: TocEntry[] | undefined): boolean {
  if (isGenericPageToc(toc)) return true;
  if (!toc || toc.length === 0) return true;
  const garbledCount = toc.filter((entry) => assessTextNoise(entry.title).isGarbled).length;
  return garbledCount / toc.length >= 0.25;
}

/**
 * Pure manual TOC editor helpers
 */
export function addManualTocEntry(
  entries: TocEntry[],
  draft: { title: string; pageNumber: number; level?: number },
  maxPages: number
): { entries: TocEntry[]; added?: TocEntry; error?: string } {
  const cleanedTitle = draft.title.replace(/\s+/g, ' ').trim();
  if (!cleanedTitle) {
    return { entries, error: '목차 제목을 입력해 주세요.' };
  }
  const safeMax = Math.max(1, maxPages);
  const clampedPage = Math.max(1, Math.min(safeMax, Math.round(draft.pageNumber || 1)));
  const safeLevel = Math.max(0, Math.min(2, draft.level ?? 0));

  const added: TocEntry = {
    id: `manual-toc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: cleanedTitle,
    chapterIndex: clampedPage - 1,
    pageNumber: clampedPage,
    level: safeLevel,
  };

  // Insert in page order while preserving order among items on the same page
  const next = [...entries];
  let insertIdx = next.length;
  for (let i = 0; i < next.length; i++) {
    if (next[i].chapterIndex > added.chapterIndex) {
      insertIdx = i;
      break;
    }
  }
  next.splice(insertIdx, 0, added);
  return { entries: next, added };
}

export function updateManualTocEntry(
  entries: TocEntry[],
  id: string,
  patch: { title?: string; pageNumber?: number; level?: number },
  maxPages: number
): TocEntry[] {
  const safeMax = Math.max(1, maxPages);
  return entries.map((entry) => {
    if (entry.id !== id) return entry;
    const nextTitle =
      patch.title !== undefined ? patch.title.replace(/\s+/g, ' ').trim() || entry.title : entry.title;
    const nextPage =
      patch.pageNumber !== undefined
        ? Math.max(1, Math.min(safeMax, Math.round(patch.pageNumber || 1)))
        : entry.pageNumber ?? entry.chapterIndex + 1;
    const nextLevel =
      patch.level !== undefined ? Math.max(0, Math.min(2, patch.level)) : entry.level;

    return {
      ...entry,
      title: nextTitle,
      chapterIndex: nextPage - 1,
      pageNumber: nextPage,
      level: nextLevel,
    };
  });
}

export function removeManualTocEntry(entries: TocEntry[], id: string): TocEntry[] {
  return entries.filter((entry) => entry.id !== id);
}

export function shiftTocEntryLevel(entries: TocEntry[], id: string, delta: 1 | -1): TocEntry[] {
  return entries.map((entry) =>
    entry.id === id
      ? { ...entry, level: Math.max(0, Math.min(2, entry.level + delta)) }
      : entry
  );
}
