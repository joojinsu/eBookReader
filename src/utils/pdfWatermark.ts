import type { PdfTextFragment } from './pdfTextLayout';

export type WatermarkRemovalMode = 'off' | 'standard' | 'strong';

const WATERMARK_KEYWORD_REGEX =
  /\b(watermark|confidential|draft|sample|preview|do\s+not\s+(copy|distribute|reproduce)|for\s+review\s+only|internal\s+use\s+only|copyright\s+protected|demo\s+version|trial\s+version|unregistered|evaluation\s+copy|proof\s+only)\b|(워터마크|대외비|무단\s*복제|무단\s*배포|복제\s*금지|배포\s*금지|열람\s*전용|보안\s*문서|견본|샘플|시안|초안|사본|유출\s*금지|저작권\s*보호)/i;

/**
 * Returns true if an affine 2D transform matrix [a, b, c, d] is rotated diagonally
 * (between 8° and 82° off orthogonal 0°/90°/180°/270° axes).
 */
export function isDiagonalMatrix(a: number, b: number, c: number, d: number): boolean {
  const lenX = Math.hypot(a, b);
  const lenY = Math.hypot(c, d);
  if (lenX < 1e-4 && lenY < 1e-4) return false;

  if (lenX >= 1e-4) {
    const degX = Math.abs((Math.atan2(b, a) * 180) / Math.PI) % 90;
    if (degX >= 8 && degX <= 82) return true;
  }
  if (lenY >= 1e-4) {
    const degY = Math.abs((Math.atan2(c, d) * 180) / Math.PI) % 90;
    if (degY >= 8 && degY <= 82) return true;
  }
  return false;
}

export function isWatermarkKeyword(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return WATERMARK_KEYWORD_REGEX.test(trimmed);
}

export interface ParsedCssColor {
  r: number;
  g: number;
  b: number;
  a: number;
  luminance: number;
}

/**
 * Parses standard CSS color strings produced by CanvasRenderingContext2D.fillStyle
 * (#rgb, #rrggbb, #rrggbbaa, rgb(), rgba()) into RGB, alpha, and perceived luminance (0..255).
 */
export function parseCssColorLuminance(
  color: unknown
): ParsedCssColor | null {
  if (typeof color !== 'string') return null;
  const s = color.trim().toLowerCase();

  let r = 0;
  let g = 0;
  let b = 0;
  let a = 1;

  const rgbMatch = s.match(
    /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/
  );
  if (rgbMatch) {
    r = Math.min(255, Math.max(0, Number(rgbMatch[1])));
    g = Math.min(255, Math.max(0, Number(rgbMatch[2])));
    b = Math.min(255, Math.max(0, Number(rgbMatch[3])));
    if (rgbMatch[4] !== undefined) {
      a = rgbMatch[4].endsWith('%')
        ? parseFloat(rgbMatch[4]) / 100
        : parseFloat(rgbMatch[4]);
    }
  } else if (s.startsWith('#')) {
    const hex = s.slice(1);
    if (hex.length === 3) {
      r = parseInt(hex[0] + hex[0], 16);
      g = parseInt(hex[1] + hex[1], 16);
      b = parseInt(hex[2] + hex[2], 16);
    } else if (hex.length === 6 || hex.length === 8) {
      r = parseInt(hex.slice(0, 2), 16);
      g = parseInt(hex.slice(2, 4), 16);
      b = parseInt(hex.slice(4, 6), 16);
      if (hex.length === 8) {
        a = parseInt(hex.slice(6, 8), 16) / 255;
      }
    } else {
      return null;
    }
  } else {
    return null;
  }

  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(a)) {
    return null;
  }

  const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
  return { r, g, b, a: Math.min(1, Math.max(0, a)), luminance };
}

function parseFontPx(font: string): number {
  const m = font.match(/([\d.]+)px/i);
  return m ? Number(m[1]) || 12 : 12;
}

export interface CanvasTextOpCheck {
  text: string;
  a: number;
  b: number;
  c: number;
  d: number;
  globalAlpha: number;
  style: unknown;
  font: string;
  viewportScale: number;
}

/**
 * Decides whether a PDF canvas fillText/strokeText call represents a watermark overlay.
 */
export function shouldSuppressCanvasTextOp(op: CanvasTextOpCheck): boolean {
  const trimmed = op.text.trim();
  if (!trimmed) return false;

  // 1. Diagonal/tilted text (standard 30°–60° watermarks)
  if (isDiagonalMatrix(op.a, op.b, op.c, op.d)) {
    return true;
  }

  const parsedColor = parseCssColorLuminance(op.style);
  const effectiveAlpha = op.globalAlpha * (parsedColor?.a ?? 1);

  // 2. Semi-transparent overlay text (ExtGState /ca < 0.62)
  if (effectiveAlpha > 0 && effectiveAlpha < 0.62) {
    return true;
  }

  // Estimate rendered font size in PDF points
  const scaleFactor = Math.max(Math.hypot(op.a, op.b), Math.hypot(op.c, op.d));
  const fontPx = parseFontPx(op.font);
  const effectiveFontPt = (fontPx * scaleFactor) / Math.max(0.5, op.viewportScale);

  // 3. Large washed-out gray/pastel overlay text
  if (parsedColor) {
    if (effectiveFontPt >= 26 && parsedColor.luminance >= 155) {
      return true;
    }
    if (effectiveFontPt >= 46 && parsedColor.luminance >= 115) {
      return true;
    }
  }

  // 4. Explicit watermark keyword stamps (even horizontal)
  if (isWatermarkKeyword(trimmed)) {
    if (
      effectiveFontPt >= 18 ||
      effectiveAlpha < 0.88 ||
      (parsedColor && parsedColor.luminance >= 115) ||
      trimmed.length <= 36
    ) {
      return true;
    }
  }

  // 5. Pale or semi-transparent buyer-ID numeric stamp (e.g. "993713" tiled watermark)
  if (/^\d{5,12}$/.test(trimmed)) {
    if (effectiveAlpha < 0.85 || (parsedColor && parsedColor.luminance >= 165)) {
      return true;
    }
  }

  return false;
}

export interface CanvasGraphicOpCheck {
  kind: 'path' | 'image';
  a: number;
  b: number;
  c: number;
  d: number;
  globalAlpha: number;
  style: unknown;
}

/**
 * Decides whether a PDF vector path fill/stroke or drawImage call is a watermark overlay.
 */
export function shouldSuppressCanvasGraphicOp(op: CanvasGraphicOpCheck): boolean {
  const diagonal = isDiagonalMatrix(op.a, op.b, op.c, op.d);

  if (op.kind === 'image') {
    if (op.globalAlpha > 0 && op.globalAlpha < 0.55) {
      return true;
    }
    if (diagonal && op.globalAlpha < 0.85) {
      return true;
    }
    return false;
  }

  const parsedColor = parseCssColorLuminance(op.style);
  const effectiveAlpha = op.globalAlpha * (parsedColor?.a ?? 1);

  // Semi-transparent vector watermark layer (e.g. outlined text or transparent stamp)
  if (effectiveAlpha > 0 && effectiveAlpha < 0.45) {
    return true;
  }
  if (
    diagonal &&
    (effectiveAlpha < 0.78 || !parsedColor || parsedColor.luminance >= 145)
  ) {
    return true;
  }

  return false;
}

/**
 * Wraps a CanvasRenderingContext2D in a lightweight Proxy that suppresses vector,
 * semi-transparent, diagonal, and keyword watermark drawing operations during pdf.js rendering.
 */
export function createWatermarkFilterContext(
  ctx: CanvasRenderingContext2D,
  options: {
    mode: WatermarkRemovalMode;
    viewportScale: number;
    onSuppress?: () => void;
  }
): CanvasRenderingContext2D {
  if (options.mode === 'off') return ctx;

  const notify = () => {
    options.onSuppress?.();
  };

  return new Proxy(ctx, {
    get(target, prop) {
      if (prop === 'fillText' || prop === 'strokeText') {
        return (text: string, x: number, y: number, maxWidth?: number) => {
          const m = target.getTransform();
          const style = prop === 'fillText' ? target.fillStyle : target.strokeStyle;
          if (
            shouldSuppressCanvasTextOp({
              text: String(text),
              a: m.a,
              b: m.b,
              c: m.c,
              d: m.d,
              globalAlpha: target.globalAlpha,
              style,
              font: target.font,
              viewportScale: options.viewportScale,
            })
          ) {
            notify();
            return;
          }
          if (maxWidth !== undefined) {
            target[prop](text, x, y, maxWidth);
          } else {
            target[prop](text, x, y);
          }
        };
      }

      if (prop === 'fill' || prop === 'stroke' || prop === 'fillRect') {
        return (...args: unknown[]) => {
          const m = target.getTransform();
          const style = prop === 'stroke' ? target.strokeStyle : target.fillStyle;
          if (
            shouldSuppressCanvasGraphicOp({
              kind: 'path',
              a: m.a,
              b: m.b,
              c: m.c,
              d: m.d,
              globalAlpha: target.globalAlpha,
              style,
            })
          ) {
            notify();
            return;
          }
          return (target[prop] as (...fnArgs: unknown[]) => unknown).apply(target, args);
        };
      }

      if (prop === 'drawImage') {
        return (...args: unknown[]) => {
          const m = target.getTransform();
          if (
            shouldSuppressCanvasGraphicOp({
              kind: 'image',
              a: m.a,
              b: m.b,
              c: m.c,
              d: m.d,
              globalAlpha: target.globalAlpha,
              style: null,
            })
          ) {
            notify();
            return;
          }
          return (target.drawImage as (...fnArgs: unknown[]) => unknown).apply(target, args);
        };
      }

      const value = Reflect.get(target, prop, target);
      if (typeof value === 'function') {
        return value.bind(target);
      }
      return value;
    },
    set(target, prop, value) {
      return Reflect.set(target, prop, value, target);
    },
  });
}

/**
 * Post-render pixel pass for scanned, rasterized, or flattened-XObject PDFs whose watermarks
 * (such as tiled pale gray buyer-ID stamps) are baked into the page bitmap.
 *
 * When `width` and `height` are supplied, uses a 2D ink-halo protection mask (radius 2px around
 * any genuine dark/colored ink pixel) and restores non-protected watermark pixels to the page's
 * native paper background tone. This preserves 100% of native font anti-aliasing, thin English
 * strokes, light-gray code comments, and colored borders without jaggedness or fading.
 */
export function cleanRasterWatermarkPixels(
  data: Uint8ClampedArray,
  mode: 'standard' | 'strong' = 'strong',
  width?: number,
  height?: number
): number {
  const isStandard = mode === 'standard';
  const neutralLumMin = isStandard ? 196 : 174;
  const neutralChromaMax = isStandard ? 22 : 44;
  const tintLumMin = isStandard ? 218 : 176;
  const tintChannelMin = isStandard ? 200 : 138;
  const tintChromaMax = isStandard ? 32 : 98;

  // 2D spatial ink-halo protected pass (used for live PDF canvas & cover rendering)
  if (
    typeof width === 'number' &&
    typeof height === 'number' &&
    width > 4 &&
    height > 4 &&
    width * height * 4 === data.length
  ) {
    const total = width * height;

    // 1. Estimate dominant paper background color from bright low-chroma pixels
    let bgRSum = 0;
    let bgGSum = 0;
    let bgBSum = 0;
    let bgCount = 0;
    const sampleStep = Math.max(1, Math.floor(total / 25000)) * 4;
    for (let i = 0; i < data.length; i += sampleStep) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum >= 232 && max - min <= 20) {
        bgRSum += r;
        bgGSum += g;
        bgBSum += b;
        bgCount++;
      }
    }

    const minBgSamples = Math.min(60, Math.max(8, Math.floor(total * 0.2)));
    const bgR = isStandard && bgCount >= minBgSamples ? Math.round(bgRSum / bgCount) : 255;
    const bgG = isStandard && bgCount >= minBgSamples ? Math.round(bgGSum / bgCount) : 255;
    const bgB = isStandard && bgCount >= minBgSamples ? Math.round(bgBSum / bgCount) : 255;

    // 2. Seed real ink pixels (Korean/English text, thin gray strokes, colored headings & borders)
    //    Standard mode protects strokes down to lum < 192 (above typical thin gray English text,
    //    below pale tiled watermarks like 993713 at lum 199..235).
    const inkSeedLum = isStandard ? 192 : 162;
    const inkSeedChroma = isStandard ? 26 : 44;

    const seed = new Uint8Array(total);
    for (let p = 0; p < total; p++) {
      const i = p * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const chroma = max - min;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum < inkSeedLum || chroma >= inkSeedChroma) {
        seed[p] = 1;
      }
    }

    // 3. Separable radius-2 dilation (H then V) so every glyph keeps its full anti-aliased edge
    const dilH = new Uint8Array(total);
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const idx = row + x;
        if (
          seed[idx] ||
          (x > 0 && seed[idx - 1]) ||
          (x > 1 && seed[idx - 2]) ||
          (x + 1 < width && seed[idx + 1]) ||
          (x + 2 < width && seed[idx + 2])
        ) {
          dilH[idx] = 1;
        }
      }
    }

    const protectedMask = new Uint8Array(total);
    const w2 = width * 2;
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const idx = row + x;
        if (
          dilH[idx] ||
          (y > 0 && dilH[idx - width]) ||
          (y > 1 && dilH[idx - w2]) ||
          (y + 1 < height && dilH[idx + width]) ||
          (y + 2 < height && dilH[idx + w2])
        ) {
          protectedMask[idx] = 1;
        }
      }
    }

    // 4. Replace ONLY non-protected watermark pixels with the native paper tone
    let cleanedPixels = 0;
    for (let p = 0; p < total; p++) {
      if (protectedMask[p]) continue;
      const i = p * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];

      if (Math.abs(r - bgR) <= 4 && Math.abs(g - bgG) <= 4 && Math.abs(b - bgB) <= 4) {
        continue;
      }

      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const chroma = max - min;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;

      const isPaleGrayWatermark = lum >= neutralLumMin && chroma <= neutralChromaMax;
      const isFaintTintWatermark =
        lum >= tintLumMin && min >= tintChannelMin && chroma <= tintChromaMax;

      if (isPaleGrayWatermark || isFaintTintWatermark) {
        data[i] = bgR;
        data[i + 1] = bgG;
        data[i + 2] = bgB;
        cleanedPixels++;
      }
    }

    return cleanedPixels;
  }

  // Fallback 1D pixel pass (for OCR preprocessing or flat pixel buffers without 2D dimensions)
  let cleanedPixels = 0;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];

    if (r >= 250 && g >= 250 && b >= 250) continue;

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const chroma = max - min;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;

    const isPaleGrayWatermark = lum >= neutralLumMin && chroma <= neutralChromaMax;
    const isFaintTintWatermark =
      lum >= tintLumMin && min >= tintChannelMin && chroma <= tintChromaMax;

    if (isPaleGrayWatermark || isFaintTintWatermark) {
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
      cleanedPixels++;
    }
  }

  return cleanedPixels;
}

/**
 * Pure pixel preprocessor run before Tesseract OCR:
 * 1. Strips pale gray / pastel watermarks and light tinted paper backgrounds to pure white.
 * 2. Converts saturated colored ink (e.g. green Korean headings like "CHAPTER 1", "LLM과 RAG 기초")
 *    into high-contrast dark grayscale strokes so Tesseract does not misread them as Hanja noise.
 */
export function preprocessOcrImageData(data: Uint8ClampedArray): void {
  cleanRasterWatermarkPixels(data);

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const chroma = max - min;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;

    // Colored ink (e.g. green/blue/red headings) has moderate luminance but low min-channel:
    // anchor tone toward the darkest RGB channel so colored text becomes crisp black ink.
    let tone = lum;
    if (chroma >= 30 && lum < 218) {
      tone = Math.min(lum, min * 0.7 + lum * 0.3);
    }

    // Soft S-curve contrast stretch preserving anti-aliased Hangul jamo edges
    let out: number;
    if (tone >= 220) {
      out = 255;
    } else if (tone <= 95) {
      out = Math.round(tone * 0.35);
    } else {
      const t = (tone - 95) / (220 - 95);
      out = Math.round(33 + t * t * (255 - 33));
    }

    data[i] = out;
    data[i + 1] = out;
    data[i + 2] = out;
    data[i + 3] = 255;
  }
}

/**
 * Filters watermark text fragments out of extracted PDF page text before paragraph grouping
 * and automatic TOC inference, so Reflow mode, Search, and TOC stay clean.
 */
export function filterPdfWatermarkFragments(pagesFragments: PdfTextFragment[][]): {
  cleanedPages: PdfTextFragment[][];
  removedCount: number;
} {
  const allHeights = pagesFragments
    .flat()
    .map((f) => f.height)
    .filter((h) => h > 0)
    .sort((a, b) => a - b);
  const medianHeight =
    allHeights.length > 0 ? allHeights[Math.floor(allHeights.length / 2)] : 12;

  // Count how many distinct pages contain the same text at roughly the same position
  const pageFrequency = new Map<string, Set<number>>();
  pagesFragments.forEach((fragments, pageIdx) => {
    for (const frag of fragments) {
      const normalized = frag.str.replace(/\s+/g, ' ').trim().toLowerCase();
      if (!normalized || normalized.length > 60) continue;
      const bucketX = Math.round(frag.x / 24);
      const bucketY = Math.round(frag.y / 24);
      const key = `${normalized}@${bucketX},${bucketY}`;
      let set = pageFrequency.get(key);
      if (!set) {
        set = new Set<number>();
        pageFrequency.set(key, set);
      }
      set.add(pageIdx);
    }
  });

  const totalPages = pagesFragments.length;

  // Count tiled/repeated buyer-ID numeric stamps (5-12 digits appearing repeatedly across pages)
  const numericStampCount = new Map<string, { pages: Set<number>; totalOccurrences: number }>();
  pagesFragments.forEach((fragments, pageIdx) => {
    for (const frag of fragments) {
      const normalized = frag.str.replace(/\s+/g, '').trim();
      if (!/^\d{5,12}$/.test(normalized)) continue;
      let entry = numericStampCount.get(normalized);
      if (!entry) {
        entry = { pages: new Set<number>(), totalOccurrences: 0 };
        numericStampCount.set(normalized, entry);
      }
      entry.pages.add(pageIdx);
      entry.totalOccurrences++;
    }
  });

  const repeatedNumericStamps = new Set<string>();
  for (const [token, info] of numericStampCount.entries()) {
    if (
      (totalPages >= 2 && info.pages.size >= Math.max(2, Math.ceil(totalPages * 0.4)) && info.totalOccurrences >= info.pages.size * 2) ||
      info.totalOccurrences >= Math.max(4, totalPages * 2)
    ) {
      repeatedNumericStamps.add(token);
    }
  }

  let removedCount = 0;

  const cleanedPages = pagesFragments.map((fragments) =>
    fragments.filter((frag) => {
      const text = frag.str.replace(/\u0000/g, '').trim();
      if (!text) return true;

      // 1. Rotated / diagonal watermark text
      if (
        frag.a !== undefined &&
        frag.b !== undefined &&
        frag.c !== undefined &&
        frag.d !== undefined &&
        isDiagonalMatrix(frag.a, frag.b, frag.c, frag.d)
      ) {
        removedCount++;
        return false;
      }

      // 2. Explicit watermark keywords (short stamp / oversized / standalone)
      if (isWatermarkKeyword(text) && (text.length <= 42 || frag.height >= medianHeight * 1.4)) {
        removedCount++;
        return false;
      }

      // 3. Repeated tiled numeric buyer-ID watermark (e.g. "993713")
      if (repeatedNumericStamps.has(text.replace(/\s+/g, ''))) {
        removedCount++;
        return false;
      }

      // 4. Repeated identical oversized stamp across multiple pages at the same position
      if (totalPages >= 2 && text.length <= 60) {
        const key = `${text.toLowerCase()}@${Math.round(frag.x / 24)},${Math.round(frag.y / 24)}`;
        const count = pageFrequency.get(key)?.size ?? 0;
        if (count >= Math.max(2, Math.ceil(totalPages * 0.6)) && frag.height >= medianHeight * 1.6) {
          removedCount++;
          return false;
        }
      }

      // 5. Giant background overlay (> 3.5x body font size and >= 42pt)
      if (frag.height >= 42 && frag.height >= medianHeight * 3.5) {
        removedCount++;
        return false;
      }

      return true;
    })
  );

  return { cleanedPages, removedCount };
}
