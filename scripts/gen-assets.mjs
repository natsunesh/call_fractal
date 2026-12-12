import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const ROOT = path.resolve(import.meta.dirname, "..");

// ── PNG ──────────────────────────────────────────────────────────────────────

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ── рисование с суперсэмплингом ──────────────────────────────────────────────

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function mix(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

class Canvas {
  constructor(size) {
    this.size = size;
    this.buf = Buffer.alloc(size * size * 4);
  }

  set(x, y, r, g, b, a = 255) {
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) return;
    const i = (y * this.size + x) * 4;
    this.buf[i] = Math.max(0, Math.min(255, Math.round(r)));
    this.buf[i + 1] = Math.max(0, Math.min(255, Math.round(g)));
    this.buf[i + 2] = Math.max(0, Math.min(255, Math.round(b)));
    this.buf[i + 3] = Math.max(0, Math.min(255, Math.round(a)));
  }

  blend(x, y, r, g, b, alpha = 1) {
    if (alpha <= 0) return;
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) return;
    const i = (y * this.size + x) * 4;
    const da = this.buf[i + 3] / 255;
    const outA = alpha + da * (1 - alpha);
    if (outA <= 0) return;
    this.buf[i] = Math.round((r * alpha + this.buf[i] * da * (1 - alpha)) / outA);
    this.buf[i + 1] = Math.round((g * alpha + this.buf[i + 1] * da * (1 - alpha)) / outA);
    this.buf[i + 2] = Math.round((b * alpha + this.buf[i + 2] * da * (1 - alpha)) / outA);
    this.buf[i + 3] = Math.round(outA * 255);
  }
}

function insideRoundRect(nx, ny, radius) {
  const left = radius;
  const right = 1 - radius;
  const top = radius;
  const bottom = 1 - radius;
  if (nx >= left && nx <= right) return ny >= 0 && ny <= 1;
  if (ny >= top && ny <= bottom) return nx >= 0 && nx <= 1;
  const cx = nx < left ? left : right;
  const cy = ny < top ? top : bottom;
  const dx = nx - cx;
  const dy = ny - cy;
  return dx * dx + dy * dy <= radius * radius;
}

function fillTriangle(canvas, p1, p2, p3, colorAt) {
  const s = canvas.size;
  const x1 = p1[0] * s;
  const y1 = p1[1] * s;
  const x2 = p2[0] * s;
  const y2 = p2[1] * s;
  const x3 = p3[0] * s;
  const y3 = p3[1] * s;
  const minX = Math.max(0, Math.floor(Math.min(x1, x2, x3)));
  const maxX = Math.min(s - 1, Math.ceil(Math.max(x1, x2, x3)));
  const minY = Math.max(0, Math.floor(Math.min(y1, y2, y3)));
  const maxY = Math.min(s - 1, Math.ceil(Math.max(y1, y2, y3)));
  const area = (x2 - x1) * (y3 - y1) - (y2 - y1) * (x3 - x1);
  if (Math.abs(area) < 1e-9) return;
  const sign = area > 0 ? 1 : -1;

  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;
      const w0 = ((x2 - px) * (y3 - py) - (y2 - py) * (x3 - px)) * sign;
      const w1 = ((x3 - px) * (y1 - py) - (y3 - py) * (x1 - px)) * sign;
      const w2 = ((x1 - px) * (y2 - py) - (y1 - py) * (x2 - px)) * sign;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const color = colorAt(px / s, py / s);
      canvas.blend(x, y, color[0], color[1], color[2], color[3] ?? 1);
    }
  }
}

function sierpinski(canvas, levels, a, b, c, colorAt, gap = 0.05) {
  const recurse = (level, p1, p2, p3) => {
    if (level === 0) {
      const cx = (p1[0] + p2[0] + p3[0]) / 3;
      const cy = (p1[1] + p2[1] + p3[1]) / 3;
      const shrink = (p) => [p[0] + (cx - p[0]) * gap, p[1] + (cy - p[1]) * gap];
      fillTriangle(canvas, shrink(p1), shrink(p2), shrink(p3), colorAt);
      return;
    }
    const m12 = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
    const m23 = [(p2[0] + p3[0]) / 2, (p2[1] + p3[1]) / 2];
    const m31 = [(p3[0] + p1[0]) / 2, (p3[1] + p1[1]) / 2];
    recurse(level - 1, p1, m12, m31);
    recurse(level - 1, m12, p2, m23);
    recurse(level - 1, m31, m23, p3);
  };
  recurse(levels, a, b, c);
}

function resizeArea(source, sourceSize, targetSize) {
  const out = Buffer.alloc(targetSize * targetSize * 4);
  const scale = sourceSize / targetSize;
  for (let y = 0; y < targetSize; y += 1) {
    const y0 = Math.floor(y * scale);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * scale));
    for (let x = 0; x < targetSize; x += 1) {
      const x0 = Math.floor(x * scale);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * scale));
      let sumA = 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let count = 0;
      for (let sy = y0; sy < y1 && sy < sourceSize; sy += 1) {
        for (let sx = x0; sx < x1 && sx < sourceSize; sx += 1) {
          const i = (sy * sourceSize + sx) * 4;
          const a = source[i + 3];
          sumA += a;
          sumR += source[i] * a;
          sumG += source[i + 1] * a;
          sumB += source[i + 2] * a;
          count += 1;
        }
      }
      if (count === 0) continue;
      const o = (y * targetSize + x) * 4;
      const alpha = sumA / count;
      out[o + 3] = Math.round(alpha);
      if (sumA > 0) {
        out[o] = Math.round(sumR / sumA);
        out[o + 1] = Math.round(sumG / sumA);
        out[o + 2] = Math.round(sumB / sumA);
      }
    }
  }
  return out;
}

function renderIcon(size = 2048) {
  const canvas = new Canvas(size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const nx = (x + 0.5) / size;
      const ny = (y + 0.5) / size;
      if (!insideRoundRect(nx, ny, 0.22)) continue;
      const base = mix([16, 30, 24], [5, 10, 8], ny);
      const dx = nx - 0.5;
      const dy = ny - 0.42;
      const distance = Math.sqrt(dx * dx + dy * dy);
      const glow = Math.max(0, 1 - distance / 0.62) ** 2 * 0.34;
      canvas.set(
        x,
        y,
        base[0] + 90 * glow,
        base[1] + 240 * glow,
        base[2] + 170 * glow,
        255,
      );
    }
  }

  const colorAt = (nx, ny) => {
    const t = Math.max(0, Math.min(1, (ny - 0.14) / 0.7));
    const color = mix([130, 255, 208], [28, 186, 255], t);
    return [color[0], color[1], color[2], 1];
  };
  sierpinski(
    canvas,
    4,
    [0.5, 0.14],
    [0.16, 0.84],
    [0.84, 0.84],
    colorAt,
    0.05,
  );
  return canvas.buf;
}

function renderTray(size = 768) {
  const canvas = new Canvas(size);
  const dark = [4, 12, 9, 0.82];
  fillTriangle(
    canvas,
    [0.5, 0.07],
    [0.05, 0.92],
    [0.95, 0.92],
    () => dark,
  );
  const colorAt = (nx, ny) => {
    const t = Math.max(0, Math.min(1, (ny - 0.08) / 0.84));
    const color = mix([140, 255, 214], [38, 205, 255], t);
    return [color[0], color[1], color[2], 1];
  };
  sierpinski(canvas, 2, [0.5, 0.16], [0.17, 0.84], [0.83, 0.84], colorAt, 0.09);
  return canvas.buf;
}

function renderBadge(size = 256) {
  const canvas = new Canvas(size);
  const center = size / 2;
  const radius = size * 0.46;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = x + 0.5 - center;
      const dy = y + 0.5 - center;
      const distance = Math.sqrt(dx * dx + dy * dy);
      if (distance <= radius - size * 0.07) {
        canvas.set(x, y, 255, 77, 109, 255);
      } else if (distance <= radius) {
        canvas.set(x, y, 255, 255, 255, 255);
      }
    }
  }
  return canvas.buf;
}

// ── ICO ──────────────────────────────────────────────────────────────────────

function buildIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + images.length * 16;
  for (const image of images) {
    const entry = Buffer.alloc(16);
    entry[0] = image.size >= 256 ? 0 : image.size;
    entry[1] = image.size >= 256 ? 0 : image.size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(image.buffer.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += image.buffer.length;
    entries.push(entry);
  }
  return Buffer.concat([header, ...entries, ...images.map((image) => image.buffer)]);
}

// ── звуки ────────────────────────────────────────────────────────────────────

const SAMPLE_RATE = 44100;

function wavFromPcm(pcm) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function renderNotes(notes) {
  const duration = Math.max(...notes.map((note) => note.start + note.dur)) + 0.16;
  const total = Math.ceil(duration * SAMPLE_RATE);
  const data = new Float32Array(total);
  for (const note of notes) {
    const start = Math.floor(note.start * SAMPLE_RATE);
    const count = Math.floor(note.dur * SAMPLE_RATE);
    for (let i = 0; i < count; i += 1) {
      const t = i / SAMPLE_RATE;
      const attack = Math.min(1, t / 0.008);
      const decay = Math.exp(-t * (note.decay ?? 5.5));
      const release = Math.min(1, (count - i) / (SAMPLE_RATE * 0.04));
      const phase = 2 * Math.PI * note.freq * t;
      const sample =
        Math.sin(phase) +
        0.28 * Math.sin(2 * phase) +
        0.09 * Math.sin(3 * phase);
      data[start + i] += sample * attack * decay * release * 0.32 * (note.gain ?? 1);
    }
  }
  let peak = 0;
  for (const value of data) peak = Math.max(peak, Math.abs(value));
  const normalize = peak > 0 ? 0.82 / peak : 1;
  const pcm = Buffer.alloc(total * 2);
  const fade = Math.floor(SAMPLE_RATE * 0.03);
  for (let i = 0; i < total; i += 1) {
    let value = data[i] * normalize;
    if (i > total - fade) value *= (total - i) / fade;
    pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value)) * 32767), i * 2);
  }
  return wavFromPcm(pcm);
}

// ── запись файлов ────────────────────────────────────────────────────────────

function write(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  console.log(`${path.relative(ROOT, file)} (${data.length} B)`);
}

const iconMaster = renderIcon(2048);
const icon512 = resizeArea(iconMaster, 2048, 512);
const icon192 = resizeArea(iconMaster, 2048, 192);
const icon64 = resizeArea(iconMaster, 2048, 64);
const trayMaster = renderTray(768);
const tray32 = resizeArea(trayMaster, 768, 32);
const badgeMaster = renderBadge(256);
const badge16 = resizeArea(badgeMaster, 256, 16);

write(path.join(ROOT, "build", "icon.ico"), buildIco(
  [16, 24, 32, 48, 64, 128, 256].map((size) => ({
    size,
    buffer: encodePng(size, size, resizeArea(iconMaster, 2048, size)),
  })),
));
write(path.join(ROOT, "resources", "icon.png"), encodePng(512, 512, icon512));
write(path.join(ROOT, "resources", "tray.png"), encodePng(32, 32, tray32));
write(path.join(ROOT, "resources", "badge.png"), encodePng(16, 16, badge16));
write(path.join(ROOT, "public", "favicon.png"), encodePng(64, 64, icon64));
write(path.join(ROOT, "public", "icon-192.png"), encodePng(192, 192, icon192));
write(path.join(ROOT, "public", "icon-512.png"), encodePng(512, 512, icon512));

write(path.join(ROOT, "resources", "sounds", "normal.wav"), renderNotes([
  { freq: 880, start: 0, dur: 0.22, decay: 6 },
  { freq: 1174.66, start: 0.11, dur: 0.3, decay: 5 },
]));
write(path.join(ROOT, "resources", "sounds", "important.wav"), renderNotes([
  { freq: 659.25, start: 0, dur: 0.2, decay: 6 },
  { freq: 880, start: 0.1, dur: 0.22, decay: 5.5 },
  { freq: 1174.66, start: 0.22, dur: 0.34, decay: 4.5 },
]));
write(path.join(ROOT, "resources", "sounds", "urgent.wav"), renderNotes([
  { freq: 1046.5, start: 0, dur: 0.16, decay: 8 },
  { freq: 1318.51, start: 0.1, dur: 0.16, decay: 8 },
  { freq: 1567.98, start: 0.2, dur: 0.2, decay: 7 },
  { freq: 1318.51, start: 0.34, dur: 0.34, decay: 5 },
]));

console.log("Готово.");
