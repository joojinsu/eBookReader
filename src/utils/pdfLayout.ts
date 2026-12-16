/**
 * Pure layout calculations for PDF original-view sizing and continuous scroll rendering.
 */

export const PDF_MIN_ZOOM = 0.5;
export const PDF_MAX_ZOOM = 2.6;
export const PDF_AUTO_FIT_MAX_WIDTH_PX = 1220;

/**
 * Computes a clean fit-to-width zoom factor so the PDF fills the available reading stage
 * generously without introducing horizontal scrollbars.
 */
export function computeFitWidthZoom(
  pageWidthPt: number,
  containerWidthPx: number,
  horizontalPaddingPx = 24,
  maxAutoFitWidthPx = PDF_AUTO_FIT_MAX_WIDTH_PX
): number {
  if (!Number.isFinite(pageWidthPt) || pageWidthPt <= 0) return 1.25;
  if (!Number.isFinite(containerWidthPx) || containerWidthPx <= 0) return 1.25;

  const usableWidth = Math.max(240, containerWidthPx - horizontalPaddingPx);
  const targetWidth = Math.min(usableWidth, maxAutoFitWidthPx);
  const rawZoom = targetWidth / pageWidthPt;
  const clamped = Math.max(PDF_MIN_ZOOM, Math.min(PDF_MAX_ZOOM, rawZoom));
  return Math.floor(clamped * 100) / 100;
}

/**
 * Determines whether a 1-indexed PDF page should actively render its canvas
 * around the current anchor page during continuous scroll mode.
 */
export function isPageWithinRenderWindow(
  pageNumber: number,
  anchorPage: number,
  totalPages: number,
  radius = 2
): boolean {
  if (totalPages <= 0 || pageNumber < 1 || pageNumber > totalPages) return false;
  const safeAnchor = Math.max(1, Math.min(totalPages, anchorPage));
  return Math.abs(pageNumber - safeAnchor) <= Math.max(0, radius);
}
