/**
 * Zero-dependency icon generator for 서재 — E-Book 리더.
 * Generates:
 * - build/icon.svg
 * - build/icon.png (512x512 RGBA PNG)
 * - build/icon.ico (multi-size 16..256 Windows ICO embedding PNG frames)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const BUILD_DIR = path.join(ROOT_DIR, 'build');

const COLORS = {
  bgTop: [46, 79, 65, 255],        // #2E4F41
  bgBottom: [31, 56, 46, 255],     // #1F382E
  coverBorder: [64, 102, 85, 255], // #406655
  pageMain: [247, 244, 236, 255],  // #F7F4EC
  pageShade: [230, 223, 209, 255], // #E6DFD1
  spine: [195, 185, 168, 255],     // #C3B9A8
  inkLine: [98, 118, 109, 255],    // #62766D
  ribbon: [200, 125, 85, 255],     // #C87D55
  ribbonShade: [176, 103, 66, 255],
};

function buildSvgSource() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#2E4F41" />
      <stop offset="100%" stop-color="#1F382E" />
    </linearGradient>
    <linearGradient id="ribbonGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#D4885F" />
      <stop offset="100%" stop-color="#B06742" />
    </linearGradient>
  </defs>
  <rect x="24" y="24" width="464" height="464" rx="104" fill="url(#bgGrad)" stroke="#406655" stroke-width="6" />
  <!-- Book outer board shadow -->
  <rect x="92" y="138" width="328" height="248" rx="18" fill="#172A22" opacity="0.55" />
  <!-- Left & Right open pages -->
  <rect x="96" y="130" width="158" height="236" rx="14" fill="#F7F4EC" />
  <rect x="258" y="130" width="158" height="236" rx="14" fill="#EFEAE0" />
  <!-- Center spine crease -->
  <rect x="248" y="130" width="16" height="236" fill="#D8CFBE" />
  <line x1="256" y1="130" x2="256" y2="366" stroke="#B6AB98" stroke-width="2" />
  <!-- Left page typography lines -->
  <rect x="124" y="176" width="96" height="12" rx="6" fill="#62766D" />
  <rect x="124" y="206" width="104" height="10" rx="5" fill="#7D8F87" />
  <rect x="124" y="232" width="92" height="10" rx="5" fill="#7D8F87" />
  <rect x="124" y="258" width="100" height="10" rx="5" fill="#7D8F87" />
  <rect x="124" y="284" width="76" height="10" rx="5" fill="#7D8F87" />
  <!-- Right page typography lines -->
  <rect x="284" y="176" width="104" height="10" rx="5" fill="#7D8F87" />
  <rect x="284" y="202" width="96" height="10" rx="5" fill="#7D8F87" />
  <rect x="284" y="228" width="102" height="10" rx="5" fill="#7D8F87" />
  <rect x="284" y="254" width="84" height="10" rx="5" fill="#7D8F87" />
  <!-- Bookmark ribbon -->
  <path d="M332 114 H378 V224 L355 202 L332 224 Z" fill="url(#ribbonGrad)" />
</svg>
`;
}

function insideRoundedRect(x, y, rx, ry, rw, rh, radius) {
  if (x < rx || x > rx + rw || y < ry || y > ry + rh) return false;
  const cx = Math.min(Math.max(x, rx + radius), rx + rw - radius);
  const cy = Math.min(Math.max(y, ry + radius), ry + rh - radius);
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= radius * radius;
}

function lerpColor(c1, c2, t) {
  const k = Math.max(0, Math.min(1, t));
  return [
    Math.round(c1[0] + (c2[0] - c1[0]) * k),
    Math.round(c1[1] + (c2[1] - c1[1]) * k),
    Math.round(c1[2] + (c2[2] - c1[2]) * k),
    Math.round(c1[3] + (c2[3] - c1[3]) * k),
  ];
}

function samplePixel(nx, ny) {
  // Normalized coordinates in [0, 512]
  const x = nx * 512;
  const y = ny * 512;

  if (!insideRoundedRect(x, y, 24, 24, 464, 464, 104)) {
    return [0, 0, 0, 0];
  }

  // Border ring
  const inInnerBg = insideRoundedRect(x, y, 30, 30, 452, 452, 98);
  let color = inInnerBg
    ? lerpColor(COLORS.bgTop, COLORS.bgBottom, (y - 24) / 464)
    : COLORS.coverBorder;

  // Ribbon bookmark (drawn over page top edge)
  if (x >= 332 && x <= 378 && y >= 114 && y <= 224) {
    const distFromCenter = Math.abs(x - 355);
    const notchY = 202 + distFromCenter * (22 / 23);
    if (y <= notchY) {
      return lerpColor(COLORS.ribbon, COLORS.ribbonShade, (y - 114) / 110);
    }
  }

  // Book shadow
  if (insideRoundedRect(x, y, 92, 140, 328, 246, 18) && !insideRoundedRect(x, y, 96, 130, 320, 236, 14)) {
    color = [21, 39, 31, 255];
  }

  // Left page & Right page
  const onLeftPage = insideRoundedRect(x, y, 96, 130, 160, 236, 14);
  const onRightPage = insideRoundedRect(x, y, 256, 130, 160, 236, 14);

  if (onLeftPage || onRightPage) {
    if (x >= 249 && x <= 263) {
      color = Math.abs(x - 256) < 1.3 ? COLORS.spine : [220, 212, 196, 255];
    } else if (onLeftPage) {
      color = COLORS.pageMain;
    } else {
      color = COLORS.pageShade;
    }

    // Text lines on left page
    const leftLines = [
      [124, 176, 96, 12],
      [124, 206, 104, 10],
      [124, 232, 92, 10],
      [124, 258, 100, 10],
      [124, 284, 76, 10],
    ];
    for (const [lx, ly, lw, lh] of leftLines) {
      if (insideRoundedRect(x, y, lx, ly, lw, lh, lh / 2)) {
        color = COLORS.inkLine;
        break;
      }
    }

    // Text lines on right page
    const rightLines = [
      [284, 176, 104, 10],
      [284, 202, 96, 10],
      [284, 228, 102, 10],
      [284, 254, 84, 10],
    ];
    for (const [rx, ry, rw, rh] of rightLines) {
      if (insideRoundedRect(x, y, rx, ry, rw, rh, rh / 2)) {
        color = COLORS.inkLine;
        break;
      }
    }
  }

  return color;
}

function renderRgbaIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const samples = size <= 64 ? 4 : 2;
  const invTotal = 1 / (samples * samples);

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;

      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const nx = (px + (sx + 0.5) / samples) / size;
          const ny = (py + (sy + 0.5) / samples) / size;
          const [r, g, b, a] = samplePixel(nx, ny);
          const weight = a / 255;
          rSum += r * weight;
          gSum += g * weight;
          bSum += b * weight;
          aSum += a;
        }
      }

      const avgA = aSum * invTotal;
      const idx = (py * size + px) * 4;
      if (avgA > 0.5) {
        const norm = 255 / avgA;
        buf[idx] = Math.min(255, Math.round(rSum * invTotal * norm));
        buf[idx + 1] = Math.min(255, Math.round(gSum * invTotal * norm));
        buf[idx + 2] = Math.min(255, Math.round(bSum * invTotal * norm));
        buf[idx + 3] = Math.min(255, Math.round(avgA));
      } else {
        buf[idx] = 0;
        buf[idx + 1] = 0;
        buf[idx + 2] = 0;
        buf[idx + 3] = 0;
      }
    }
  }
  return buf;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(size, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter None
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function encodeIco(frames) {
  const count = frames.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(count, 4);

  const entries = Buffer.alloc(count * 16);
  let offset = 6 + count * 16;

  for (let i = 0; i < count; i++) {
    const { size, png } = frames[i];
    const base = i * 16;
    entries[base] = size >= 256 ? 0 : size;
    entries[base + 1] = size >= 256 ? 0 : size;
    entries[base + 2] = 0;
    entries[base + 3] = 0;
    entries.writeUInt16LE(1, base + 4);  // color planes
    entries.writeUInt16LE(32, base + 6); // bpp
    entries.writeUInt32LE(png.length, base + 8);
    entries.writeUInt32LE(offset, base + 12);
    offset += png.length;
  }

  return Buffer.concat([header, entries, ...frames.map((f) => f.png)]);
}

fs.mkdirSync(BUILD_DIR, { recursive: true });
fs.writeFileSync(path.join(BUILD_DIR, 'icon.svg'), buildSvgSource(), 'utf-8');

const icoSizes = [16, 32, 48, 64, 128, 256];
const icoFrames = icoSizes.map((size) => ({
  size,
  png: encodePng(size, renderRgbaIcon(size)),
}));
fs.writeFileSync(path.join(BUILD_DIR, 'icon.ico'), encodeIco(icoFrames));

const png512 = encodePng(512, renderRgbaIcon(512));
fs.writeFileSync(path.join(BUILD_DIR, 'icon.png'), png512);

console.log('[icon:generate] Generated build/icon.svg, build/icon.png (512x512), and build/icon.ico (16..256).');
