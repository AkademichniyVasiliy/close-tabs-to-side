// Generates the extension icons as PNG files (no dependencies).
// The design: a rounded blue tile with five "tabs"; the current tab in the
// middle is bright, the ones on either side fade out.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'icons');

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

function insideRoundedRect(x, y, cx, cy, hw, hh, r) {
  const dx = Math.abs(x - cx) - (hw - r);
  const dy = Math.abs(y - cy) - (hh - r);
  if (dx <= 0 && dy <= 0) return true;
  const ox = Math.max(dx, 0);
  const oy = Math.max(dy, 0);
  return ox * ox + oy * oy <= r * r;
}

function mix(base, top, alpha) {
  return base * (1 - alpha) + top * alpha;
}

// Returns [r, g, b, a] in 0..1 for a point in unit coordinates.
function shade(x, y) {
  // tile background: vertical gradient
  let r = 0, g = 0, b = 0, a = 0;
  if (insideRoundedRect(x, y, 0.5, 0.5, 0.5, 0.5, 0.23)) {
    const t = Math.min(1, Math.max(0, (x + y) / 2));
    r = mix(0x60 / 255, 0x1d / 255, t);
    g = mix(0x9a / 255, 0x4e / 255, t);
    b = mix(0xfb / 255, 0xd8 / 255, t);
    a = 1;
  }

  const bars = [
    { cx: 0.5, half: 0.27, alpha: 0.98 },
    { cx: 0.5 - 0.165, half: 0.2, alpha: 0.62 },
    { cx: 0.5 + 0.165, half: 0.2, alpha: 0.62 },
    { cx: 0.5 - 0.33, half: 0.14, alpha: 0.34 },
    { cx: 0.5 + 0.33, half: 0.14, alpha: 0.34 }
  ];
  for (const bar of bars) {
    if (insideRoundedRect(x, y, bar.cx, 0.5, 0.062, bar.half, 0.035)) {
      r = mix(r, 1, bar.alpha);
      g = mix(g, 1, bar.alpha);
      b = mix(b, 1, bar.alpha);
    }
  }
  return [r, g, b, a];
}

function renderIcon(size) {
  const ss = 4;
  const W = size * ss;
  const out = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const x = (px + (sx + 0.5) / ss) / size;
          const y = (py + (sy + 0.5) / ss) / size;
          const [pr, pg, pb, pa] = shade(x, y);
          r += pr * pa; g += pg * pa; b += pb * pa; a += pa;
        }
      }
      const n = ss * ss;
      const alpha = a / n;
      const i = (py * size + px) * 4;
      if (alpha > 0) {
        out[i] = Math.round((r / a) * 255);
        out[i + 1] = Math.round((g / a) * 255);
        out[i + 2] = Math.round((b / a) * 255);
      }
      out[i + 3] = Math.round(alpha * 255);
    }
  }
  return encodePng(size, size, out);
}

mkdirSync(outDir, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  writeFileSync(join(outDir, `icon${size}.png`), renderIcon(size));
  console.log(`icons/icon${size}.png`);
}
