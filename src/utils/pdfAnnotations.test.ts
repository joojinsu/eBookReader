import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPdfTextSpans,
  findPdfSearchMatchRects,
  hitTestPdfAnnotation,
  mergePdfLineRects,
  normalizePdfSelectionRects,
  resolveAnnotationStyle,
} from './pdfAnnotations';
import type { Highlight } from '../types/ebook';

test('buildPdfTextSpans transforms PDF text coordinates and filters diagonal/keyword watermarks', () => {
  // Standard pdf.js viewport transform for 600x800 page at scale 1: [1, 0, 0, -1, 0, 800]
  const viewportTransform = [1, 0, 0, -1, 0, 800];
  const items = [
    { str: 'Chapter 1. Introduction', transform: [18, 0, 0, 18, 72, 720], width: 210 },
    { str: 'CONFIDENTIAL', transform: [34, 34, -34, 34, 180, 400], width: 280 },
    { str: 'SAMPLE COPY', transform: [16, 0, 0, 16, 100, 650], width: 120 },
    { str: '   ', transform: [12, 0, 0, 12, 72, 600], width: 12 },
    { str: 'Architecture of light.', transform: [12, 0, 0, 12, 72, 680], width: 140 },
  ];

  const cleanSpans = buildPdfTextSpans(items, viewportTransform, 1, 'standard');
  assert.equal(cleanSpans.length, 3);
  assert.equal(cleanSpans[0].text, 'Chapter 1. Introduction');
  assert.equal(cleanSpans[0].left, 72);
  assert.ok(cleanSpans[0].top > 60 && cleanSpans[0].top < 80);
  assert.equal(cleanSpans[0].width, 210);
  assert.equal(cleanSpans[2].text, 'Architecture of light.');

  // With watermark removal off, diagonal & keyword text remains selectable
  const allSpans = buildPdfTextSpans(items, viewportTransform, 1, 'off');
  assert.equal(allSpans.length, 5);
});

test('normalizePdfSelectionRects clamps to [0..1] and merges adjacent spans on the same line', () => {
  const container = { left: 100, top: 200, width: 500, height: 1000 };
  const rects = [
    // Two adjacent words on line 1
    { left: 150, top: 300, width: 80, height: 20 },
    { left: 232, top: 301, width: 90, height: 19 },
    // Degenerate 1px artifact should be ignored
    { left: 322, top: 300, width: 1, height: 20 },
    // Line 2
    { left: 150, top: 340, width: 160, height: 20 },
  ];

  const normalized = normalizePdfSelectionRects(rects, container);
  assert.equal(normalized.length, 2);

  // Line 1 merged: x from 150..322 -> left=0.1, right=0.444 -> width=0.344
  assert.equal(normalized[0].left, 0.1);
  assert.equal(normalized[0].top, 0.1);
  assert.ok(Math.abs(normalized[0].width - 0.344) < 0.001);

  // Line 2 separate
  assert.equal(normalized[1].left, 0.1);
  assert.equal(normalized[1].top, 0.14);
  assert.equal(normalized[1].width, 0.32);
});

test('mergePdfLineRects keeps separate columns on same vertical band distinct', () => {
  const rects = [
    { left: 0.1, top: 0.2, width: 0.25, height: 0.02 },
    { left: 0.6, top: 0.2, width: 0.25, height: 0.02 },
  ];
  const merged = mergePdfLineRects(rects);
  assert.equal(merged.length, 2);
});

test('hitTestPdfAnnotation finds matching annotation and resolves style accurately', () => {
  const annotations: Highlight[] = [
    {
      id: 'hl-1',
      bookId: 'pdf-1',
      chapterId: 'ch-1',
      paragraphId: 'pdf-p-1',
      startOffset: 0,
      endOffset: 10,
      selectedText: 'First note',
      color: 'amber',
      style: 'underline',
      note: '설명 1',
      pdfPageNumber: 1,
      pdfRects: [{ left: 0.1, top: 0.2, width: 0.4, height: 0.03 }],
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'hl-2',
      bookId: 'pdf-1',
      chapterId: 'ch-1',
      paragraphId: 'pdf-p-1',
      startOffset: 0,
      endOffset: 12,
      selectedText: 'Important line',
      color: 'rose',
      style: 'important',
      important: true,
      note: '핵심 설명',
      pdfPageNumber: 1,
      pdfRects: [{ left: 0.1, top: 0.35, width: 0.5, height: 0.03 }],
      createdAt: 2,
      updatedAt: 2,
    },
  ];

  assert.equal(hitTestPdfAnnotation(annotations, 0.25, 0.21)?.id, 'hl-1');
  assert.equal(hitTestPdfAnnotation(annotations, 0.4, 0.36)?.id, 'hl-2');
  assert.equal(hitTestPdfAnnotation(annotations, 0.9, 0.9), null);
  assert.equal(resolveAnnotationStyle(annotations[0]), 'underline');
  assert.equal(resolveAnnotationStyle(annotations[1]), 'important');
  assert.equal(resolveAnnotationStyle({}), 'highlight');
});

test('findPdfSearchMatchRects projects sub-span words and cross-span phrases into normalized rects', () => {
  const spans = [
    {
      id: 's0',
      text: 'Chapter 2. Architecture',
      left: 50,
      top: 100,
      width: 230,
      height: 24,
      fontSize: 20,
      angleDeg: 0,
    },
    {
      id: 's1',
      text: 'of Light',
      left: 288,
      top: 100,
      width: 80,
      height: 24,
      fontSize: 20,
      angleDeg: 0,
    },
    {
      id: 's2',
      text: 'Natural light fills the quiet room.',
      left: 50,
      top: 160,
      width: 320,
      height: 16,
      fontSize: 14,
      angleDeg: 0,
    },
  ];

  // Case-insensitive word match across two lines ("light")
  const lightMatches = findPdfSearchMatchRects(spans, 'light', 500, 1000, false);
  assert.equal(lightMatches.length, 2);
  // First match is "Light" inside span s1 -> starts past x=288
  assert.ok(lightMatches[0].rects[0].left > 0.58);
  assert.ok(lightMatches[0].rects[0].top === 0.1);
  // Second match is "light" inside span s2
  assert.ok(lightMatches[1].rects[0].top === 0.16);

  // Case-sensitive search ("Light") only matches span s1
  const exactMatches = findPdfSearchMatchRects(spans, 'Light', 500, 1000, true);
  assert.equal(exactMatches.length, 1);

  // Cross-span multi-word phrase ("Architecture of Light") merges cleanly on line 1
  const phraseMatches = findPdfSearchMatchRects(spans, 'Architecture of Light', 500, 1000, false);
  assert.equal(phraseMatches.length, 1);
  assert.equal(phraseMatches[0].rects.length, 1);
  assert.ok(phraseMatches[0].rects[0].width > 0.35);
});
