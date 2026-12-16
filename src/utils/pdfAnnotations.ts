import type { AnnotationStyle, Highlight, PdfHighlightRect } from '../types/ebook';
import { isDiagonalMatrix, isWatermarkKeyword, type WatermarkRemovalMode } from './pdfWatermark';

export interface RawPdfTextItem {
  str: string;
  transform: number[];
  width?: number;
  height?: number;
  hasEOL?: boolean;
}

export interface PdfTextSpan {
  id: string;
  text: string;
  left: number; // px in viewport coordinates
  top: number; // px in viewport coordinates
  width: number; // px in viewport coordinates
  height: number; // px in viewport coordinates
  fontSize: number; // px
  angleDeg: number;
}

export interface BoxRectLike {
  left: number;
  top: number;
  width: number;
  height: number;
  right?: number;
  bottom?: number;
}

export const ANNOTATION_STYLE_META: Record<
  AnnotationStyle,
  { label: string; shortLabel: string; description: string }
> = {
  highlight: {
    label: '형광펜',
    shortLabel: '형광펜',
    description: '선택한 문장에 형광펜을 칠합니다',
  },
  underline: {
    label: '밑줄',
    shortLabel: '밑줄',
    description: '선택한 문장 아래에 선명한 밑줄을 긋습니다',
  },
  important: {
    label: '중요표시',
    shortLabel: '중요',
    description: '핵심 문장을 별표와 함께 강조합니다',
  },
};

/**
 * Multiplies two 2D affine PDF transform matrices [a, b, c, d, e, f].
 * Pure implementation matching pdfjs-dist Util.transform so unit tests run without DOM/pdfjs.
 */
export function multiplyPdfMatrices(m1: readonly number[], m2: readonly number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

/**
 * Converts pdf.js TextContent items into positioned transparent spans aligned with
 * the rendered PDF viewport. Automatically omits diagonal/keyword watermark text
 * when watermark removal is enabled so users do not accidentally select watermarks.
 */
export function buildPdfTextSpans(
  items: RawPdfTextItem[],
  viewportTransform: readonly number[],
  viewportScale: number,
  watermarkMode: WatermarkRemovalMode = 'standard'
): PdfTextSpan[] {
  const spans: PdfTextSpan[] = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item || typeof item.str !== 'string' || item.str.length === 0) continue;
    if (!Array.isArray(item.transform) || item.transform.length < 6) continue;

    // Filter out diagonal or known watermark keyword text when watermark removal is active
    if (watermarkMode !== 'off') {
      const [a, b, c, d] = item.transform;
      if (isDiagonalMatrix(a, b, c, d)) continue;
      if (isWatermarkKeyword(item.str) && item.str.trim().length <= 80) continue;
    }

    const tx = multiplyPdfMatrices(viewportTransform, item.transform);
    const fontHeight = Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]) || 12;
    const clampedFontSize = Math.max(6, Math.min(180, fontHeight));
    const angleRad = Math.atan2(tx[1], tx[0]);
    const angleDeg = (angleRad * 180) / Math.PI;

    const rawWidth =
      typeof item.width === 'number' && item.width > 0
        ? item.width * viewportScale
        : Math.max(clampedFontSize * 0.55 * item.str.length, clampedFontSize * 0.4);

    // Baseline is at tx[5]; shift top up by ascent (~0.84 * fontHeight)
    const top = tx[5] - clampedFontSize * 0.84;
    const left = tx[4];

    spans.push({
      id: `span-${i}`,
      text: item.str,
      left: Number(left.toFixed(2)),
      top: Number(top.toFixed(2)),
      width: Number(Math.max(2, rawWidth).toFixed(2)),
      height: Number((clampedFontSize * 1.12).toFixed(2)),
      fontSize: Number(clampedFontSize.toFixed(2)),
      angleDeg: Math.abs(angleDeg) < 0.8 ? 0 : Number(angleDeg.toFixed(2)),
    });
  }

  return spans;
}

/**
 * Converts client-space DOMRects from a user's PDF text selection into clean,
 * line-merged normalized [0..1] page coordinates so annotations remain aligned
 * across zoom changes, screen sizes, and backup/restore across devices.
 */
export function normalizePdfSelectionRects(
  clientRects: readonly BoxRectLike[],
  containerRect: BoxRectLike
): PdfHighlightRect[] {
  if (!containerRect || containerRect.width <= 0 || containerRect.height <= 0) {
    return [];
  }

  const raw: PdfHighlightRect[] = [];
  for (const r of clientRects) {
    if (r.width < 2 || r.height < 2) continue;

    const relLeft = (r.left - containerRect.left) / containerRect.width;
    const relTop = (r.top - containerRect.top) / containerRect.height;
    const relRight = (r.left + r.width - containerRect.left) / containerRect.width;
    const relBottom = (r.top + r.height - containerRect.top) / containerRect.height;

    const left = Math.max(0, Math.min(1, relLeft));
    const top = Math.max(0, Math.min(1, relTop));
    const right = Math.max(0, Math.min(1, relRight));
    const bottom = Math.max(0, Math.min(1, relBottom));

    const width = right - left;
    const height = bottom - top;
    if (width < 0.002 || height < 0.002) continue;

    raw.push({
      left: Number(left.toFixed(5)),
      top: Number(top.toFixed(5)),
      width: Number(width.toFixed(5)),
      height: Number(height.toFixed(5)),
    });
  }

  return mergePdfLineRects(raw);
}

/**
 * Merges horizontally adjacent or overlapping normalized rects that lie on the same text line.
 */
export function mergePdfLineRects(rects: readonly PdfHighlightRect[]): PdfHighlightRect[] {
  if (rects.length <= 1) return [...rects];

  const sorted = [...rects].sort((a, b) => {
    const midA = a.top + a.height / 2;
    const midB = b.top + b.height / 2;
    const sameLineTol = Math.min(a.height, b.height) * 0.55;
    if (Math.abs(midA - midB) <= sameLineTol) {
      return a.left - b.left;
    }
    return a.top - b.top;
  });

  const merged: PdfHighlightRect[] = [sorted[0]];

  for (let i = 1; i < sorted.length; i++) {
    const curr = sorted[i];
    const prev = merged[merged.length - 1];

    const prevMid = prev.top + prev.height / 2;
    const currMid = curr.top + curr.height / 2;
    const lineTol = Math.max(prev.height, curr.height) * 0.55;
    const prevRight = prev.left + prev.width;
    const currRight = curr.left + curr.width;

    // Same visual line and horizontally overlapping or separated by at most a single word space
    const horizontalGapTol = Math.max(0.018, Math.min(prev.height, curr.height) * 0.9);
    if (Math.abs(prevMid - currMid) <= lineTol && curr.left <= prevRight + horizontalGapTol) {
      const nextLeft = Math.min(prev.left, curr.left);
      const nextTop = Math.min(prev.top, curr.top);
      const nextRight = Math.max(prevRight, currRight);
      const nextBottom = Math.max(prev.top + prev.height, curr.top + curr.height);
      merged[merged.length - 1] = {
        left: Number(nextLeft.toFixed(5)),
        top: Number(nextTop.toFixed(5)),
        width: Number((nextRight - nextLeft).toFixed(5)),
        height: Number((nextBottom - nextTop).toFixed(5)),
      };
    } else {
      merged.push(curr);
    }
  }

  return merged;
}

/**
 * Finds the topmost PDF annotation whose normalized rects contain point (normX, normY).
 */
export function hitTestPdfAnnotation(
  annotations: readonly Highlight[],
  normX: number,
  normY: number,
  padding = 0.004
): Highlight | null {
  for (let i = annotations.length - 1; i >= 0; i--) {
    const hl = annotations[i];
    if (!hl.pdfRects || hl.pdfRects.length === 0) continue;
    for (const r of hl.pdfRects) {
      if (
        normX >= r.left - padding &&
        normX <= r.left + r.width + padding &&
        normY >= r.top - padding &&
        normY <= r.top + r.height + padding
      ) {
        return hl;
      }
    }
  }
  return null;
}

export function resolveAnnotationStyle(hl: Pick<Highlight, 'style' | 'important'>): AnnotationStyle {
  if (hl.style) return hl.style;
  if (hl.important) return 'important';
  return 'highlight';
}

export interface PdfSearchMatchGroup {
  matchOrdinal: number;
  rects: PdfHighlightRect[];
}

/**
 * Finds all occurrences of a search word or multi-word phrase across a PDF page's
 * positioned text spans and projects each matched slice into normalized [0..1] page
 * rectangles for crisp visual search highlighting directly on the PDF canvas.
 */
export function findPdfSearchMatchRects(
  spans: readonly PdfTextSpan[],
  rawQuery: string,
  pageWidth: number,
  pageHeight: number,
  caseSensitive = false
): PdfSearchMatchGroup[] {
  const query = rawQuery.trim().replace(/\s+/g, ' ');
  if (!query || spans.length === 0 || pageWidth <= 0 || pageHeight <= 0) {
    return [];
  }

  // Concatenate spans into a unified searchable string while tracking each span's char interval
  interface SpanSlice {
    span: PdfTextSpan;
    start: number;
    end: number;
  }

  const slices: SpanSlice[] = [];
  let combined = '';

  for (let i = 0; i < spans.length; i++) {
    const span = spans[i];
    if (!span.text) continue;

    // Insert a synthetic space between separate spans when they don't already have whitespace boundary
    if (combined.length > 0 && !/\s$/.test(combined) && !/^\s/.test(span.text)) {
      const prev = slices[slices.length - 1]?.span;
      const sameLine = prev && Math.abs(prev.top - span.top) <= Math.max(prev.height, span.height) * 0.6;
      const gap = prev ? span.left - (prev.left + prev.width) : 999;
      if (!sameLine || gap > Math.max(1.5, span.fontSize * 0.14)) {
        combined += ' ';
      }
    }

    const start = combined.length;
    combined += span.text;
    const end = combined.length;
    slices.push({ span, start, end });
  }

  if (!combined) return [];

  const haystack = caseSensitive ? combined : combined.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();

  const groups: PdfSearchMatchGroup[] = [];
  let cursor = 0;
  let matchOrdinal = 0;

  while (cursor < haystack.length) {
    const found = haystack.indexOf(needle, cursor);
    if (found === -1) break;
    const matchEnd = found + needle.length;
    const rawRects: PdfHighlightRect[] = [];

    for (const slice of slices) {
      if (slice.end <= found) continue;
      if (slice.start >= matchEnd) break;

      const overlapStart = Math.max(slice.start, found);
      const overlapEnd = Math.min(slice.end, matchEnd);
      const spanLen = Math.max(1, slice.span.text.length);
      const localStartRatio = (overlapStart - slice.start) / spanLen;
      const localEndRatio = (overlapEnd - slice.start) / spanLen;

      const pxLeft = slice.span.left + slice.span.width * localStartRatio;
      const pxWidth = Math.max(4, slice.span.width * (localEndRatio - localStartRatio));
      const pxTop = slice.span.top;
      const pxHeight = Math.max(8, slice.span.height);

      const left = Math.max(0, Math.min(1, pxLeft / pageWidth));
      const top = Math.max(0, Math.min(1, pxTop / pageHeight));
      const right = Math.max(0, Math.min(1, (pxLeft + pxWidth) / pageWidth));
      const bottom = Math.max(0, Math.min(1, (pxTop + pxHeight) / pageHeight));

      if (right > left && bottom > top) {
        rawRects.push({
          left: Number(left.toFixed(5)),
          top: Number(top.toFixed(5)),
          width: Number((right - left).toFixed(5)),
          height: Number((bottom - top).toFixed(5)),
        });
      }
    }

    if (rawRects.length > 0) {
      groups.push({
        matchOrdinal: matchOrdinal++,
        rects: mergePdfLineRects(rawRects),
      });
    }

    cursor = matchEnd;
  }

  return groups;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }

  try {
    if (typeof document === 'undefined') return false;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}
