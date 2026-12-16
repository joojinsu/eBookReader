import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFitWidthZoom,
  isPageWithinRenderWindow,
  PDF_MAX_ZOOM,
  PDF_MIN_ZOOM,
} from './pdfLayout';

test('computeFitWidthZoom fills available container generously without horizontal overflow', () => {
  // Standard US Letter PDF (612pt) inside a 1100px desktop stage (1440px viewport minus TOC sidebar)
  const desktopZoom = computeFitWidthZoom(612, 1100);
  assert.ok(desktopZoom > 1.5, `Expected generous zoom > 1.5, got ${desktopZoom}`);
  assert.ok(
    612 * desktopZoom <= 1100 - 24,
    'Rendered width must stay within available container width to prevent horizontal scroll'
  );

  // Narrow mobile viewport (390px) fits without horizontal overflow
  const mobileZoom = computeFitWidthZoom(612, 390);
  assert.ok(mobileZoom >= PDF_MIN_ZOOM && mobileZoom < 0.7);
  assert.ok(612 * mobileZoom <= 390 - 24);

  // Landscape wide PDF (1000pt) inside 1000px container scales down cleanly to prevent horizontal scroll
  const landscapeZoom = computeFitWidthZoom(1000, 1000);
  assert.ok(1000 * landscapeZoom <= 1000 - 24);

  // Ultrawide desktop caps cleanly at comfortable max width and PDF_MAX_ZOOM
  const ultrawideZoom = computeFitWidthZoom(612, 2400);
  assert.ok(ultrawideZoom <= PDF_MAX_ZOOM);
  assert.ok(612 * ultrawideZoom <= 1220);
});

test('isPageWithinRenderWindow keeps active and neighboring pages rendered', () => {
  assert.equal(isPageWithinRenderWindow(1, 1, 10, 2), true);
  assert.equal(isPageWithinRenderWindow(3, 1, 10, 2), true);
  assert.equal(isPageWithinRenderWindow(4, 1, 10, 2), false);
  assert.equal(isPageWithinRenderWindow(5, 5, 10, 2), true);
  assert.equal(isPageWithinRenderWindow(7, 5, 10, 2), true);
  assert.equal(isPageWithinRenderWindow(8, 5, 10, 2), false);
  assert.equal(isPageWithinRenderWindow(0, 1, 10, 2), false);
  assert.equal(isPageWithinRenderWindow(11, 10, 10, 2), false);
});
