import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Pure-Node 256x256 PNG generator for BridgeDeck app icon (zero native deps)
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function createIconPng(size = 256) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const rCorner = size * 0.22;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < size; x++) {
      const idx = rowStart + 1 + x * 4;
      // Rounded square mask
      const dx = Math.max(0, Math.max(rCorner - x, x - (size - 1 - rCorner)));
      const dy = Math.max(0, Math.max(rCorner - y, y - (size - 1 - rCorner)));
      const dist = Math.hypot(dx, dy);
      if (dist > rCorner) {
        raw[idx] = 0; raw[idx + 1] = 0; raw[idx + 2] = 0; raw[idx + 3] = 0;
        continue;
      }

      // Gradient background: midnight slate -> deep indigo
      const t = (x + y) / (2 * size);
      let r = Math.round(15 + t * 28);
      let g = Math.round(23 + t * 35);
      let b = Math.round(48 + t * 72);

      // Draw stylized monitor frame + glowing link dot + arrow
      const nx = x / size;
      const ny = y / size;
      const inOuterRect = nx >= 0.18 && nx <= 0.82 && ny >= 0.24 && ny <= 0.68;
      const inInnerRect = nx >= 0.24 && nx <= 0.76 && ny >= 0.30 && ny <= 0.62;
      const inStand = nx >= 0.34 && nx <= 0.66 && ny >= 0.74 && ny <= 0.79;
      const inDot = Math.hypot(nx - 0.38, ny - 0.46) <= 0.06;
      const inBar = nx >= 0.49 && nx <= 0.68 && Math.abs(ny - 0.46) <= 0.025;
      const inArrowUp = nx >= 0.58 && nx <= 0.68 && Math.abs((ny - 0.46) + (nx - 0.68)) <= 0.024 && ny <= 0.46;
      const inArrowDn = nx >= 0.58 && nx <= 0.68 && Math.abs((ny - 0.46) - (nx - 0.68)) <= 0.024 && ny >= 0.46;

      if (inOuterRect && !inInnerRect) {
        r = Math.round(99 - nx * 40);
        g = Math.round(102 + nx * 90);
        b = 241;
      } else if (inStand) {
        r = 56; g = 189; b = 248;
      } else if (inDot) {
        r = 52; g = 211; b = 153;
      } else if (inBar || inArrowUp || inArrowDn) {
        r = 248; g = 250; b = 252;
      }

      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const png256 = createIconPng(256);

const targets = [
  path.join(root, 'packages/desktop-app/assets/icon.png'),
  path.join(root, 'packages/mobile-ui/public/icon-256.png'),
];

for (const t of targets) {
  fs.mkdirSync(path.dirname(t), { recursive: true });
  fs.writeFileSync(t, png256);
  console.log('Generated icon:', t);
}
