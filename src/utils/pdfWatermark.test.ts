import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cleanRasterWatermarkPixels,
  filterPdfWatermarkFragments,
  isDiagonalMatrix,
  isWatermarkKeyword,
  parseCssColorLuminance,
  shouldSuppressCanvasGraphicOp,
  shouldSuppressCanvasTextOp,
} from './pdfWatermark';
import type { PdfTextFragment } from './pdfTextLayout';

test('isDiagonalMatrix distinguishes rotated watermark transforms from normal horizontal/vertical text', () => {
  // Normal horizontal scale (0 deg)
  assert.equal(isDiagonalMatrix(1, 0, 0, 1), false);
  // Vertical 90 deg rotation
  assert.equal(isDiagonalMatrix(0, 1, -1, 0), false);
  // 45 deg diagonal watermark
  const c45 = Math.cos(Math.PI / 4);
  const s45 = Math.sin(Math.PI / 4);
  assert.equal(isDiagonalMatrix(c45, s45, -s45, c45), true);
  // -35 deg diagonal watermark
  const c35 = Math.cos((-35 * Math.PI) / 180);
  const s35 = Math.sin((-35 * Math.PI) / 180);
  assert.equal(isDiagonalMatrix(c35, s35, -s35, c35), true);
});

test('shouldSuppressCanvasTextOp suppresses diagonal, semi-transparent, pale oversized, and keyword watermarks while preserving normal dark body text', () => {
  // Normal dark body text -> preserved
  assert.equal(
    shouldSuppressCanvasTextOp({
      text: 'This is normal body text in a chapter.',
      a: 2,
      b: 0,
      c: 0,
      d: 2,
      globalAlpha: 1,
      style: '#1a1a1a',
      font: '12px sans-serif',
      viewportScale: 2,
    }),
    false
  );

  // Normal dark chapter heading (22pt) -> preserved
  assert.equal(
    shouldSuppressCanvasTextOp({
      text: 'Chapter 1. Architecture of Light',
      a: 2,
      b: 0,
      c: 0,
      d: 2,
      globalAlpha: 1,
      style: 'rgb(20, 20, 20)',
      font: '22px serif',
      viewportScale: 2,
    }),
    false
  );

  // Diagonal rotated watermark -> suppressed
  assert.equal(
    shouldSuppressCanvasTextOp({
      text: 'CONFIDENTIAL',
      a: 1.4,
      b: 1.4,
      c: -1.4,
      d: 1.4,
      globalAlpha: 1,
      style: '#cccccc',
      font: '48px sans-serif',
      viewportScale: 2,
    }),
    true
  );

  // Semi-transparent overlay text -> suppressed
  assert.equal(
    shouldSuppressCanvasTextOp({
      text: 'Internal Draft',
      a: 2,
      b: 0,
      c: 0,
      d: 2,
      globalAlpha: 0.25,
      style: '#000000',
      font: '16px sans-serif',
      viewportScale: 2,
    }),
    true
  );

  // Large pale gray horizontal watermark -> suppressed
  assert.equal(
    shouldSuppressCanvasTextOp({
      text: 'ACME CORP',
      a: 2,
      b: 0,
      c: 0,
      d: 2,
      globalAlpha: 1,
      style: 'rgb(205, 205, 205)',
      font: '38px sans-serif',
      viewportScale: 2,
    }),
    true
  );

  // Korean watermark keyword -> suppressed
  assert.equal(isWatermarkKeyword('무단배포금지 · 대외비'), true);
  assert.equal(
    shouldSuppressCanvasTextOp({
      text: '대외비 - 무단복제 금지',
      a: 2,
      b: 0,
      c: 0,
      d: 2,
      globalAlpha: 1,
      style: '#888888',
      font: '14px sans-serif',
      viewportScale: 2,
    }),
    true
  );
});

test('shouldSuppressCanvasGraphicOp suppresses semi-transparent images and diagonal vector stamps while keeping normal opaque images', () => {
  assert.equal(
    shouldSuppressCanvasGraphicOp({
      kind: 'image',
      a: 1,
      b: 0,
      c: 0,
      d: 1,
      globalAlpha: 1,
      style: null,
    }),
    false
  );

  assert.equal(
    shouldSuppressCanvasGraphicOp({
      kind: 'image',
      a: 1,
      b: 0,
      c: 0,
      d: 1,
      globalAlpha: 0.2,
      style: null,
    }),
    true
  );

  assert.equal(
    shouldSuppressCanvasGraphicOp({
      kind: 'path',
      a: 0.7,
      b: 0.7,
      c: -0.7,
      d: 0.7,
      globalAlpha: 1,
      style: 'rgb(210, 210, 210)',
    }),
    true
  );
});

test('cleanRasterWatermarkPixels removes pale gray and pastel washes while preserving dark ink and rich illustrations', () => {
  const pixels = new Uint8ClampedArray([
    20, 20, 20, 255, // dark ink -> keep
    215, 215, 215, 255, // pale gray watermark -> white
    235, 195, 195, 255, // faint pink watermark -> white
    30, 95, 65, 255, // rich forest green photo pixel -> keep
  ]);

  const cleaned = cleanRasterWatermarkPixels(pixels);
  assert.equal(cleaned, 2);
  // Dark ink unchanged
  assert.deepEqual(Array.from(pixels.slice(0, 4)), [20, 20, 20, 255]);
  // Pale gray lifted to white
  assert.deepEqual(Array.from(pixels.slice(4, 8)), [255, 255, 255, 255]);
  // Faint pink lifted to white
  assert.deepEqual(Array.from(pixels.slice(8, 12)), [255, 255, 255, 255]);
  // Rich green unchanged
  assert.deepEqual(Array.from(pixels.slice(12, 16)), [30, 95, 65, 255]);
});

test('filterPdfWatermarkFragments removes rotated, keyword, and repeated stamp fragments from multi-page PDF text', () => {
  const c45 = Math.cos(Math.PI / 4) * 48;
  const s45 = Math.sin(Math.PI / 4) * 48;

  const pages: PdfTextFragment[][] = [
    [
      { str: 'CONFIDENTIAL', x: 180, y: 400, height: 48, a: c45, b: s45, c: -s45, d: c45 },
      { str: 'Chapter 1. Morning Light', x: 72, y: 720, height: 20, a: 20, b: 0, c: 0, d: 20 },
      { str: 'Natural daylight shapes the quiet reading room.', x: 72, y: 680, height: 12, a: 12, b: 0, c: 0, d: 12 },
      { str: 'ACME PREVIEW', x: 200, y: 300, height: 26, a: 26, b: 0, c: 0, d: 26 },
    ],
    [
      { str: 'CONFIDENTIAL', x: 180, y: 400, height: 48, a: c45, b: s45, c: -s45, d: c45 },
      { str: 'Chapter 2. Timber and Shadow', x: 72, y: 720, height: 20, a: 20, b: 0, c: 0, d: 20 },
      { str: 'Warm timber absorbs glare across the desk.', x: 72, y: 680, height: 12, a: 12, b: 0, c: 0, d: 12 },
      { str: 'ACME PREVIEW', x: 200, y: 300, height: 26, a: 26, b: 0, c: 0, d: 26 },
    ],
  ];

  const { cleanedPages, removedCount } = filterPdfWatermarkFragments(pages);
  assert.equal(removedCount, 4);
  assert.equal(cleanedPages[0].length, 2);
  assert.equal(cleanedPages[1].length, 2);
  assert.equal(cleanedPages[0][0].str, 'Chapter 1. Morning Light');
  assert.equal(cleanedPages[1][0].str, 'Chapter 2. Timber and Shadow');

  // Verify color parser utility edge cases
  const parsedHex = parseCssColorLuminance('#c8c8c8');
  assert.ok(parsedHex && Math.round(parsedHex.luminance) === 200);
});

test('suppresses diagonal and repeated numeric buyer-ID watermarks such as 993713', () => {
  // Pale horizontal buyer-ID stamp on canvas -> suppressed
  assert.equal(
    shouldSuppressCanvasTextOp({
      text: '993713',
      a: 2,
      b: 0,
      c: 0,
      d: 2,
      globalAlpha: 1,
      style: 'rgb(210, 215, 210)',
      font: '14px sans-serif',
      viewportScale: 2,
    }),
    true
  );

  // Diagonal pattern-filled vector path (CanvasPattern where style is non-string) -> suppressed
  assert.equal(
    shouldSuppressCanvasGraphicOp({
      kind: 'path',
      a: 1.4,
      b: 1.4,
      c: -1.4,
      d: 1.4,
      globalAlpha: 1,
      style: {} as unknown,
    }),
    true
  );

  // Repeated tiled 993713 stamps across pages at different coordinates -> stripped from extracted text
  const pages: PdfTextFragment[][] = [
    [
      { str: '993713', x: 60, y: 700, height: 12 },
      { str: '993713', x: 260, y: 500, height: 12 },
      { str: '993713', x: 460, y: 300, height: 12 },
      { str: '1.1 LLM의 개념과 작동 원리', x: 72, y: 650, height: 14 },
    ],
    [
      { str: '993713', x: 80, y: 680, height: 12 },
      { str: '993713', x: 280, y: 480, height: 12 },
      { str: '1.2 LLM의 주요 특징', x: 72, y: 650, height: 14 },
    ],
  ];
  const { cleanedPages, removedCount } = filterPdfWatermarkFragments(pages);
  assert.equal(removedCount, 5);
  assert.deepEqual(
    cleanedPages.map((p) => p.map((f) => f.str)),
    [['1.1 LLM의 개념과 작동 원리'], ['1.2 LLM의 주요 특징']]
  );
});

test('cleanRasterWatermarkPixels standard mode removes baked-in pale gray watermark stamps while preserving green headings and borders', () => {
  const pixels = new Uint8ClampedArray([
    195, 202, 195, 255, // darkest 993713 baked watermark pixel (lum 199, chroma 7) -> white
    221, 228, 220, 255, // median 993713 baked watermark pixel (lum 225, chroma 8) -> white
    240, 248, 240, 255, // pale greenish scan background (lum 244, chroma 8) -> white
    50, 182, 95, 255, // green PART/CHAPTER heading ink (lum 133, chroma 132) -> keep
    155, 219, 165, 255, // green hairline border / anti-alias edge (lum 194, chroma 64) -> keep
    18, 18, 18, 255, // black body text -> keep
  ]);

  const cleaned = cleanRasterWatermarkPixels(pixels, 'standard');
  assert.equal(cleaned, 3);
  assert.deepEqual(Array.from(pixels.slice(0, 4)), [255, 255, 255, 255]);
  assert.deepEqual(Array.from(pixels.slice(4, 8)), [255, 255, 255, 255]);
  assert.deepEqual(Array.from(pixels.slice(8, 12)), [255, 255, 255, 255]);
  assert.deepEqual(Array.from(pixels.slice(12, 16)), [50, 182, 95, 255]);
  assert.deepEqual(Array.from(pixels.slice(16, 20)), [155, 219, 165, 255]);
  assert.deepEqual(Array.from(pixels.slice(20, 24)), [18, 18, 18, 255]);
});

test('cleanRasterWatermarkPixels 2D ink-halo protection preserves anti-aliased glyph edges and thin gray English text while erasing isolated watermarks', () => {
  const width = 12;
  const height = 12;
  const data = new Uint8ClampedArray(width * height * 4);
  // Fill entire 12x12 patch with pale greenish paper rgb(241, 249, 240)
  for (let p = 0; p < width * height; p++) {
    data[p * 4] = 241;
    data[p * 4 + 1] = 249;
    data[p * 4 + 2] = 240;
    data[p * 4 + 3] = 255;
  }

  const setPx = (x: number, y: number, r: number, g: number, b: number) => {
    const i = (y * width + x) * 4;
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
  };
  const getPx = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    return [data[i], data[i + 1], data[i + 2]];
  };

  // Thin light-gray English stroke at (2,2) (lum = 178) with anti-aliased neighbor at (3,2) (lum = 212)
  setPx(2, 2, 178, 178, 178);
  setPx(3, 2, 212, 212, 212);

  // Isolated baked 993713 watermark pixel far from text at (9,9) (lum = 218, chroma = 8)
  setPx(9, 9, 214, 222, 214);

  const cleaned = cleanRasterWatermarkPixels(data, 'standard', width, height);
  assert.equal(cleaned, 1);
  // Thin English stroke and its anti-aliased halo pixel are 100% untouched
  assert.deepEqual(getPx(2, 2), [178, 178, 178]);
  assert.deepEqual(getPx(3, 2), [212, 212, 212]);
  // Isolated watermark pixel is cleanly restored to native paper tone rgb(241, 249, 240)
  assert.deepEqual(getPx(9, 9), [241, 249, 240]);
});



