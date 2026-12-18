#!/usr/bin/env node
/**
 * Zero-dependency supersampled icon generator for TinyDisk.
 * Generates:
 *  - src-tauri/icons/icon.png (1024x1024)
 *  - src-tauri/icons/32x32.png, 64x64.png, 128x128.png, 128x128@2x.png
 *  - src-tauri/icons/Square*Logo.png, StoreLogo.png
 *  - src-tauri/icons/icon.ico (multi-resolution PNG-compressed ICO: 16..256)
 *  - src-tauri/icons/icon.icns (macOS ICNS: 16..1024)
 *  - src-tauri/icons/nsis-header.bmp (150x57 24-bit BMP)
 *  - src-tauri/icons/nsis-sidebar.bmp (164x314 24-bit BMP)
 *  - public/favicon.svg
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = process.cwd();
const ICONS_DIR = path.join(ROOT, 'src-tauri', 'icons');
const PUBLIC_DIR = path.join(ROOT, 'public');

// --- CRC32 & PNG Encoder ---
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * (stride + 1);
    raw[rowOff] = 0; // filter None
    rgba.copy(raw, rowOff + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// --- 24-bit Uncompressed Windows BMP Encoder (NSIS compatible) ---
function encodeBmp24(width, height, rgba) {
  const rowBytes = width * 3;
  const paddedRow = (rowBytes + 3) & ~3;
  const pixelDataSize = paddedRow * height;
  const fileSize = 54 + pixelDataSize;
  const buf = Buffer.alloc(fileSize);

  // BITMAPFILEHEADER
  buf.write('BM', 0, 2, 'ascii');
  buf.writeUInt32LE(fileSize, 2);
  buf.writeUInt32LE(0, 6);
  buf.writeUInt32LE(54, 10);

  // BITMAPINFOHEADER
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22); // positive = bottom-up
  buf.writeUInt16LE(1, 26); // planes
  buf.writeUInt16LE(24, 28); // bpp
  buf.writeUInt32LE(0, 30); // BI_RGB
  buf.writeUInt32LE(pixelDataSize, 34);
  buf.writeInt32LE(2835, 38); // 72 dpi
  buf.writeInt32LE(2835, 42);

  for (let y = 0; y < height; y++) {
    const srcY = height - 1 - y;
    const dstRow = 54 + y * paddedRow;
    for (let x = 0; x < width; x++) {
      const si = (srcY * width + x) * 4;
      const di = dstRow + x * 3;
      buf[di] = rgba[si + 2];     // B
      buf[di + 1] = rgba[si + 1]; // G
      buf[di + 2] = rgba[si];     // R
    }
  }
  return buf;
}

// --- Multi-size Windows ICO Encoder (PNG-compressed entries) ---
function encodeIco(entries) {
  const count = entries.length;
  const header = Buffer.alloc(6 + count * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // icon type
  header.writeUInt16LE(count, 4);

  let offset = header.length;
  for (let i = 0; i < count; i++) {
    const { size, png } = entries[i];
    const base = 6 + i * 16;
    header[base] = size >= 256 ? 0 : size;
    header[base + 1] = size >= 256 ? 0 : size;
    header[base + 2] = 0;
    header[base + 3] = 0;
    header.writeUInt16LE(1, base + 4);
    header.writeUInt16LE(32, base + 6);
    header.writeUInt32LE(png.length, base + 8);
    header.writeUInt32LE(offset, base + 12);
    offset += png.length;
  }
  return Buffer.concat([header, ...entries.map((e) => e.png)]);
}

// --- macOS ICNS Encoder ---
function encodeIcns(chunks) {
  const parts = chunks.map(({ type, png }) => {
    const h = Buffer.alloc(8);
    h.write(type, 0, 4, 'ascii');
    h.writeUInt32BE(8 + png.length, 4);
    return Buffer.concat([h, png]);
  });
  const totalLen = 8 + parts.reduce((acc, p) => acc + p.length, 0);
  const head = Buffer.alloc(8);
  head.write('icns', 0, 4, 'ascii');
  head.writeUInt32BE(totalLen, 4);
  return Buffer.concat([head, ...parts]);
}

// --- Analytical Rounded-Rect SDF & Color Helpers ---
function sdfRoundedRect(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - (hw - r);
  const qy = Math.abs(py - cy) - (hh - r);
  const outDist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inDist = Math.min(Math.max(qx, qy), 0);
  return outDist + inDist - r;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpColor(c1, c2, t) {
  const k = clamp01(t);
  return [
    lerp(c1[0], c2[0], k),
    lerp(c1[1], c2[1], k),
    lerp(c1[2], c2[2], k),
  ];
}

function blendOver(dst, srcRgb, srcAlpha) {
  const a = clamp01(srcAlpha);
  if (a <= 0) return;
  const inv = 1 - a;
  const outA = a + dst[3] * inv;
  if (outA <= 0) return;
  dst[0] = (srcRgb[0] * a + dst[0] * dst[3] * inv) / outA;
  dst[1] = (srcRgb[1] * a + dst[1] * dst[3] * inv) / outA;
  dst[2] = (srcRgb[2] * a + dst[2] * dst[3] * inv) / outA;
  dst[3] = outA;
}

/**
 * Evaluates TinyDisk's unified modern treemap squircle emblem at normalized coordinates (u, v) in [0, 1].
 * Matches the TinyDisk brand identity: deep midnight slate squircle + crisp indigo, teal, sky-blue, and cool-slate treemap blocks.
 */
function sampleTinyDiskIcon(u, v, pxScale, options = {}) {
  const pad = options.macSquirclePadding ? 0.082 : 0.035;
  const innerSize = 1 - pad * 2;
  const cx = 0.5;
  const cy = 0.5;
  const hw = innerSize / 2;
  const hh = innerSize / 2;
  const radius = innerSize * 0.228;
  const aa = 1.15 / pxScale;

  const out = [0, 0, 0, 0];

  // Soft drop shadow below squircle (when padded)
  if (options.macSquirclePadding) {
    const sdShadow = sdfRoundedRect(u, v, cx, cy + 0.018, hw, hh, radius);
    if (sdShadow < 0.055) {
      const shadowAlpha = clamp01(1 - (sdShadow + 0.01) / 0.055) * 0.22;
      blendOver(out, [10, 15, 30], shadowAlpha * shadowAlpha);
    }
  }

  // Outer squircle background (deep slate-navy gradient)
  const sdBg = sdfRoundedRect(u, v, cx, cy, hw, hh, radius);
  const bgAlpha = clamp01(0.5 - sdBg / aa);
  if (bgAlpha > 0) {
    const gradT = clamp01((v - pad) / innerSize);
    const bgCol = lerpColor([28, 36, 56], [15, 20, 34], gradT);
    // Subtle top specular rim inside squircle
    const rimHighlight = sdBg > -0.012 && sdBg < 0 ? clamp01(1 - gradT * 2.2) * 0.22 : 0;
    const finalBg = lerpColor(bgCol, [148, 163, 184], rimHighlight);
    blendOver(out, finalBg, bgAlpha);

    // Map coordinates into tile grid space [0, 1] inside inner margin
    const tilePad = pad + innerSize * 0.125;
    const gridW = 1 - tilePad * 2;
    const gx = (u - tilePad) / gridW;
    const gy = (v - tilePad) / gridW;

    const tiles = [
      // Top-left hero tile (Indigo -> Violet gradient)
      {
        x: 0.0,
        y: 0.0,
        w: 0.565,
        h: 0.605,
        r: 0.09,
        top: [129, 140, 248],
        bot: [91, 95, 239],
      },
      // Top-right tile (Sky -> Blue gradient)
      {
        x: 0.625,
        y: 0.0,
        w: 0.375,
        h: 0.385,
        r: 0.08,
        top: [96, 165, 250],
        bot: [59, 130, 246],
      },
      // Bottom-right tall tile (Mint -> Teal gradient)
      {
        x: 0.625,
        y: 0.445,
        w: 0.375,
        h: 0.555,
        r: 0.08,
        top: [45, 212, 191],
        bot: [13, 148, 136],
      },
      // Bottom-left bar tile (Crisp frosted light slate)
      {
        x: 0.0,
        y: 0.665,
        w: 0.565,
        h: 0.335,
        r: 0.08,
        top: [226, 232, 240],
        bot: [186, 199, 218],
      },
    ];

    const tileAa = aa / gridW;
    for (const tile of tiles) {
      const tcx = tile.x + tile.w / 2;
      const tcy = tile.y + tile.h / 2;
      const d = sdfRoundedRect(gx, gy, tcx, tcy, tile.w / 2, tile.h / 2, tile.r);
      const ta = clamp01(0.5 - d / tileAa);
      if (ta > 0) {
        const localT = clamp01((gy - tile.y) / tile.h);
        let col = lerpColor(tile.top, tile.bot, localT);
        // Crisp inner top-edge sheen
        if (d > -0.028 && gy < tile.y + 0.06) {
          col = lerpColor(col, [255, 255, 255], 0.16);
        }
        blendOver(out, col, ta * bgAlpha);
      }
    }
  }

  return out;
}

function renderIconRgba(size, options = {}) {
  const rgba = Buffer.alloc(size * size * 4);
  const ss = size <= 64 ? 4 : 2;
  const invSs2 = 1 / (ss * ss);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const s = sampleTinyDiskIcon(u, v, size, options);
          r += s[0] * s[3];
          g += s[1] * s[3];
          b += s[2] * s[3];
          a += s[3];
        }
      }
      const outA = a * invSs2;
      const idx = (y * size + x) * 4;
      if (outA > 0.0001) {
        rgba[idx] = Math.round(clamp01((r * invSs2) / outA / 255) * 255);
        rgba[idx + 1] = Math.round(clamp01((g * invSs2) / outA / 255) * 255);
        rgba[idx + 2] = Math.round(clamp01((b * invSs2) / outA / 255) * 255);
        rgba[idx + 3] = Math.round(clamp01(outA) * 255);
      }
    }
  }
  return rgba;
}

/**
 * Generates NSIS Header (150x57) with crisp light surface, indigo accent bar, and right-aligned TinyDisk emblem.
 */
function renderNsisHeaderRgba(w = 150, h = 57) {
  const rgba = Buffer.alloc(w * h * 4);
  const iconSize = 40;
  const iconX = w - iconSize - 10;
  const iconY = Math.floor((h - iconSize) / 2);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let col = lerpColor([248, 250, 252], [238, 242, 248], y / h);
      if (y === h - 1) col = [214, 222, 234];
      if (y < 3) col = lerpColor([99, 102, 241], [20, 184, 166], x / w);

      const dst = [col[0], col[1], col[2], 1];

      if (x >= iconX && x < iconX + iconSize && y >= iconY && y < iconY + iconSize) {
        const u = (x - iconX + 0.5) / iconSize;
        const v = (y - iconY + 0.5) / iconSize;
        const s = sampleTinyDiskIcon(u, v, iconSize, { macSquirclePadding: false });
        blendOver(dst, [s[0], s[1], s[2]], s[3]);
      }

      const idx = (y * w + x) * 4;
      rgba[idx] = Math.round(dst[0]);
      rgba[idx + 1] = Math.round(dst[1]);
      rgba[idx + 2] = Math.round(dst[2]);
      rgba[idx + 3] = 255;
    }
  }
  return rgba;
}

/**
 * Generates NSIS Sidebar (164x314) with dark slate architectural backdrop, geometric treemap grid accents, and centered TinyDisk emblem.
 */
function renderNsisSidebarRgba(w = 164, h = 314) {
  const rgba = Buffer.alloc(w * h * 4);
  const iconSize = 84;
  const iconX = Math.floor((w - iconSize) / 2);
  const iconY = 44;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gradT = y / h;
      const base = lerpColor([22, 28, 45], [14, 18, 30], gradT);
      const dst = [base[0], base[1], base[2], 1];

      // Subtle right border accent
      if (x === w - 1) {
        blendOver(dst, [51, 65, 85], 0.8);
      }

      // Subtle decorative treemap tiles along lower section
      const blocks = [
        { x: 18, y: 168, bw: 76, bh: 66, c: [99, 102, 241], a: 0.16 },
        { x: 100, y: 168, bw: 46, bh: 40, c: [59, 130, 246], a: 0.16 },
        { x: 100, y: 214, bw: 46, bh: 56, c: [20, 184, 166], a: 0.18 },
        { x: 18, y: 240, bw: 76, bh: 30, c: [148, 163, 184], a: 0.14 },
        { x: 18, y: 276, bw: 128, bh: 18, c: [99, 102, 241], a: 0.1 },
      ];
      for (const b of blocks) {
        const d = sdfRoundedRect(x, y, b.x + b.bw / 2, b.y + b.bh / 2, b.bw / 2, b.bh / 2, 6);
        const a = clamp01(0.5 - d);
        if (a > 0) blendOver(dst, b.c, a * b.a);
      }

      // Hero TinyDisk app icon at upper center
      if (x >= iconX && x < iconX + iconSize && y >= iconY && y < iconY + iconSize) {
        const u = (x - iconX + 0.5) / iconSize;
        const v = (y - iconY + 0.5) / iconSize;
        const s = sampleTinyDiskIcon(u, v, iconSize, { macSquirclePadding: false });
        blendOver(dst, [s[0], s[1], s[2]], s[3]);
      }

      const idx = (y * w + x) * 4;
      rgba[idx] = Math.round(dst[0]);
      rgba[idx + 1] = Math.round(dst[1]);
      rgba[idx + 2] = Math.round(dst[2]);
      rgba[idx + 3] = 255;
    }
  }
  return rgba;
}

const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="64" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#1C2438"/>
      <stop offset="100%" stop-color="#0F1422"/>
    </linearGradient>
    <linearGradient id="indigo" x1="0" y1="10" x2="0" y2="38" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#818CF8"/>
      <stop offset="100%" stop-color="#5B5FEF"/>
    </linearGradient>
    <linearGradient id="sky" x1="0" y1="10" x2="0" y2="28" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#60A5FA"/>
      <stop offset="100%" stop-color="#3B82F6"/>
    </linearGradient>
    <linearGradient id="teal" x1="0" y1="30" x2="0" y2="54" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#2DD4BF"/>
      <stop offset="100%" stop-color="#0D9488"/>
    </linearGradient>
    <linearGradient id="slate" x1="0" y1="40" x2="0" y2="54" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#E2E8F0"/>
      <stop offset="100%" stop-color="#BAC7DA"/>
    </linearGradient>
  </defs>
  <rect x="2" y="2" width="60" height="60" rx="14" fill="url(#bg)"/>
  <rect x="10" y="10" width="24.5" height="26.5" rx="4.2" fill="url(#indigo)"/>
  <rect x="37.5" y="10" width="16.5" height="17" rx="3.8" fill="url(#sky)"/>
  <rect x="37.5" y="30" width="16.5" height="24" rx="3.8" fill="url(#teal)"/>
  <rect x="10" y="39.5" width="24.5" height="14.5" rx="3.8" fill="url(#slate)"/>
</svg>
`;

function main() {
  fs.mkdirSync(ICONS_DIR, { recursive: true });
  fs.mkdirSync(PUBLIC_DIR, { recursive: true });

  console.log('[generate-icons] Generating TinyDisk icons...');

  // 1. Web favicon
  fs.writeFileSync(path.join(PUBLIC_DIR, 'favicon.svg'), FAVICON_SVG, 'utf8');

  // 2. Standard & Store PNGs (desktop crisp padding)
  const pngSpecs = [
    { file: '32x32.png', size: 32, macPad: false },
    { file: '64x64.png', size: 64, macPad: false },
    { file: '128x128.png', size: 128, macPad: false },
    { file: '128x128@2x.png', size: 256, macPad: false },
    { file: 'icon.png', size: 512, macPad: false },
    { file: 'StoreLogo.png', size: 50, macPad: false },
    { file: 'Square30x30Logo.png', size: 30, macPad: false },
    { file: 'Square44x44Logo.png', size: 44, macPad: false },
    { file: 'Square71x71Logo.png', size: 71, macPad: false },
    { file: 'Square89x89Logo.png', size: 89, macPad: false },
    { file: 'Square107x107Logo.png', size: 107, macPad: false },
    { file: 'Square142x142Logo.png', size: 142, macPad: false },
    { file: 'Square150x150Logo.png', size: 150, macPad: false },
    { file: 'Square284x284Logo.png', size: 284, macPad: false },
    { file: 'Square310x310Logo.png', size: 310, macPad: false },
  ];

  const pngCache = new Map();
  const getPng = (size, macPad) => {
    const key = `${size}:${macPad ? 'm' : 'w'}`;
    if (!pngCache.has(key)) {
      const rgba = renderIconRgba(size, { macSquirclePadding: macPad });
      pngCache.set(key, encodePng(size, size, rgba));
    }
    return pngCache.get(key);
  };

  for (const spec of pngSpecs) {
    fs.writeFileSync(path.join(ICONS_DIR, spec.file), getPng(spec.size, spec.macPad));
  }

  // 3. Windows multi-resolution icon.ico (16, 24, 32, 48, 64, 128, 256)
  const icoSizes = [16, 24, 32, 48, 64, 128, 256];
  const icoBuf = encodeIco(
    icoSizes.map((size) => ({ size, png: getPng(size, false) }))
  );
  fs.writeFileSync(path.join(ICONS_DIR, 'icon.ico'), icoBuf);

  // 4. macOS multi-resolution icon.icns (with Apple HIG squircle margin & soft shadow)
  const icnsChunks = [
    { type: 'icp4', size: 16 },
    { type: 'icp5', size: 32 },
    { type: 'icp6', size: 64 },
    { type: 'ic07', size: 128 },
    { type: 'ic08', size: 256 },
    { type: 'ic09', size: 512 },
    { type: 'ic10', size: 1024 },
  ].map(({ type, size }) => ({
    type,
    png: getPng(size, true),
  }));
  fs.writeFileSync(path.join(ICONS_DIR, 'icon.icns'), encodeIcns(icnsChunks));

  // 5. Windows NSIS Installer BMP banners
  fs.writeFileSync(
    path.join(ICONS_DIR, 'nsis-header.bmp'),
    encodeBmp24(150, 57, renderNsisHeaderRgba(150, 57))
  );
  fs.writeFileSync(
    path.join(ICONS_DIR, 'nsis-sidebar.bmp'),
    encodeBmp24(164, 314, renderNsisSidebarRgba(164, 314))
  );

  console.log('[generate-icons] All TinyDisk app, web, macOS, and Windows NSIS icons generated.');
}

main();
