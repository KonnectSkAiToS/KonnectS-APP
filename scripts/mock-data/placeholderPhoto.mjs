/**
 * Placeholder portfolio photos for the mock-data seed, with no image library.
 *
 * Each photo is drawn on a grid of 8x8-pixel cells, so every JPEG block is a
 * single flat colour. A flat block has only a DC coefficient, which lets this
 * file write a small but valid baseline JPEG (4:4:4, quality table of 1s,
 * custom Huffman tables) in a few dozen lines. The result looks like pixel
 * art: a coloured gradient with the trade, the shot (BEFORE / AFTER / PHOTO n)
 * and "MOCK DATA" written on it, so test photos can never pass for real work.
 */

const CELL = 8;

// ---------- JPEG writer for images made of flat 8x8 blocks ----------

class BitWriter {
  constructor() { this.bytes = []; this.acc = 0; this.n = 0; }
  write(value, length) {
    for (let i = length - 1; i >= 0; i--) {
      this.acc = (this.acc << 1) | ((value >> i) & 1);
      if (++this.n === 8) this.flushByte();
    }
  }
  flushByte() {
    this.bytes.push(this.acc);
    if (this.acc === 0xff) this.bytes.push(0x00); // byte stuffing
    this.acc = 0;
    this.n = 0;
  }
  finish() {
    while (this.n !== 0) this.write(1, 1); // pad the last byte with 1s
    return this.bytes;
  }
}

const u16 = (v) => [(v >> 8) & 0xff, v & 0xff];
const segment = (marker, body) => [0xff, marker, ...u16(body.length + 2), ...body];

/**
 * Encodes a width x height image (both multiples of 8) where cellColor(cx, cy)
 * gives the [r, g, b] colour of the 8x8 cell at column cx, row cy.
 */
export function encodeCellJpeg(width, height, cellColor) {
  if (width % CELL || height % CELL) throw new Error('Size must be a multiple of 8');
  const cols = width / CELL;
  const rows = height / CELL;

  const jfif = segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const dqt = segment(0xdb, [0x00, ...new Array(64).fill(1)]);
  const sof = segment(0xc0, [8, ...u16(height), ...u16(width), 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]);
  // DC table: categories 0-11, each a 4-bit code equal to the category.
  // AC table: one symbol, EOB (0x00), with the 1-bit code "0".
  const dcCounts = new Array(16).fill(0); dcCounts[3] = 12;
  const acCounts = new Array(16).fill(0); acCounts[0] = 1;
  const dht = segment(0xc4, [
    0x00, ...dcCounts, ...Array.from({ length: 12 }, (_, i) => i),
    0x10, ...acCounts, 0x00,
  ]);
  const sos = segment(0xda, [3, 1, 0x00, 2, 0x00, 3, 0x00, 0, 63, 0]);

  const bits = new BitWriter();
  const previousDc = [0, 0, 0];
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      const [r, g, b] = cellColor(cx, cy);
      const ycc = [
        0.299 * r + 0.587 * g + 0.114 * b,
        128 - 0.168736 * r - 0.331264 * g + 0.5 * b,
        128 + 0.5 * r - 0.418688 * g - 0.081312 * b,
      ];
      for (let c = 0; c < 3; c++) {
        const level = Math.max(0, Math.min(255, Math.round(ycc[c])));
        const dc = 8 * (level - 128); // DCT DC term of a flat block
        const diff = dc - previousDc[c];
        previousDc[c] = dc;
        const category = diff === 0 ? 0 : Math.floor(Math.log2(Math.abs(diff))) + 1;
        bits.write(category, 4);
        if (category > 0) bits.write(diff >= 0 ? diff : diff + (1 << category) - 1, category);
        bits.write(0, 1); // EOB: every AC coefficient is zero
      }
    }
  }

  return new Uint8Array([0xff, 0xd8, ...jfif, ...dqt, ...sof, ...dht, ...sos, ...bits.finish(), 0xff, 0xd9]);
}

// ---------- 5x7 pixel font, one font pixel per cell ----------

const GLYPHS = {
  A: '.###./#...#/#...#/#####/#...#/#...#/#...#',
  B: '####./#...#/#...#/####./#...#/#...#/####.',
  C: '.###./#...#/#..../#..../#..../#...#/.###.',
  D: '####./#...#/#...#/#...#/#...#/#...#/####.',
  E: '#####/#..../#..../####./#..../#..../#####',
  F: '#####/#..../#..../####./#..../#..../#....',
  G: '.###./#...#/#..../#.###/#...#/#...#/.####',
  H: '#...#/#...#/#...#/#####/#...#/#...#/#...#',
  I: '.###./..#../..#../..#../..#../..#../.###.',
  J: '..###/...#./...#./...#./...#./#..#./.##..',
  K: '#...#/#..#./#.#../##.../#.#../#..#./#...#',
  L: '#..../#..../#..../#..../#..../#..../#####',
  M: '#...#/##.##/#.#.#/#.#.#/#...#/#...#/#...#',
  N: '#...#/#...#/##..#/#.#.#/#..##/#...#/#...#',
  O: '.###./#...#/#...#/#...#/#...#/#...#/.###.',
  P: '####./#...#/#...#/####./#..../#..../#....',
  Q: '.###./#...#/#...#/#...#/#.#.#/#..#./.##.#',
  R: '####./#...#/#...#/####./#.#../#..#./#...#',
  S: '.####/#..../#..../.###./....#/....#/####.',
  T: '#####/..#../..#../..#../..#../..#../..#..',
  U: '#...#/#...#/#...#/#...#/#...#/#...#/.###.',
  V: '#...#/#...#/#...#/#...#/#...#/.#.#./..#..',
  W: '#...#/#...#/#...#/#.#.#/#.#.#/#.#.#/.#.#.',
  X: '#...#/#...#/.#.#./..#../.#.#./#...#/#...#',
  Y: '#...#/#...#/.#.#./..#../..#../..#../..#..',
  Z: '#####/....#/...#./..#../.#.../#..../#####',
  0: '.###./#...#/#..##/#.#.#/##..#/#...#/.###.',
  1: '..#../.##../..#../..#../..#../..#../.###.',
  2: '.###./#...#/....#/...#./..#../.#.../#####',
  3: '####./....#/....#/.###./....#/....#/####.',
  4: '...#./..##./.#.#./#..#./#####/...#./...#.',
  5: '#####/#..../####./....#/....#/#...#/.###.',
  6: '.###./#..../#..../####./#...#/#...#/.###.',
  7: '#####/....#/...#./..#../.#.../.#.../.#...',
  8: '.###./#...#/#...#/.###./#...#/#...#/.###.',
  9: '.###./#...#/#...#/.####/....#/....#/.###.',
  '&': '.##../#..#./#.#../.#.../#.#.#/#..#./.##.#',
  '-': '...../...../...../#####/...../...../.....',
  ' ': '...../...../...../...../...../...../.....',
};

const textWidth = (text, scale) => text.length * 6 * scale - scale;

/** Marks the cells covered by `text` (upper case) at cell (x, y). */
function drawText(mask, cols, text, x, y, scale) {
  [...text].forEach((ch, i) => {
    const rows = (GLYPHS[ch] ?? GLYPHS[' ']).split('/');
    rows.forEach((row, gy) => {
      [...row].forEach((on, gx) => {
        if (on !== '#') return;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            const cx = x + i * 6 * scale + gx * scale + sx;
            const cy = y + gy * scale + sy;
            if (cx >= 0 && cx < cols && cy >= 0) mask.add(cy * cols + cx);
          }
        }
      });
    });
  });
}

// ---------- the picture ----------

/** Small deterministic PRNG so the same photo is drawn the same way every run. */
function prng(seedText) {
  let h = 2166136261;
  for (const ch of seedText) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const grey = (c) => { const l = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]; return [l, l, l]; };

/**
 * Draws one placeholder photo and returns JPEG bytes.
 * @param {object} o
 * @param {[number, number, number]} o.color  the trade's colour
 * @param {string} o.trade  label for the top line, e.g. "PLUMBING"
 * @param {'before'|'after'|'photo'} o.kind
 * @param {number} [o.index]  photo number, for kind "photo"
 * @param {string} o.seed  makes each photo's texture different but repeatable
 */
export function placeholderPhoto({ color, trade, kind, index = 1, seed }) {
  const width = 800;
  const height = 600;
  const cols = width / CELL;
  const rows = height / CELL;
  const rand = prng(seed);

  // Background: a bright gradient for finished work, a dull grimy one for "before".
  const top = kind === 'before' ? mix(grey(color), [70, 60, 50], 0.35) : mix(color, [255, 255, 255], 0.35);
  const bottom = kind === 'before' ? mix(grey(color), [20, 18, 15], 0.55) : mix(color, [0, 0, 0], 0.25);
  const stripe = 6 + Math.floor(rand() * 6);
  const grime = new Set();
  if (kind === 'before') {
    for (let blot = 0; blot < 14; blot++) {
      const bx = Math.floor(rand() * cols), by = Math.floor(rand() * rows), r = 2 + Math.floor(rand() * 5);
      for (let y = by - r; y <= by + r; y++) {
        for (let x = bx - r; x <= bx + r; x++) {
          if ((x - bx) ** 2 + (y - by) ** 2 <= r * r && rand() > 0.25) grime.add(y * cols + x);
        }
      }
    }
  }

  const shot = kind === 'photo' ? `PHOTO ${index}` : kind.toUpperCase();
  const text = new Set();
  const label = trade.toUpperCase();
  drawText(text, cols, label, Math.floor((cols - textWidth(label, 1)) / 2), 8, 1);
  const shotScale = textWidth(shot, 2) <= cols - 8 ? 2 : 1;
  drawText(text, cols, shot, Math.floor((cols - textWidth(shot, shotScale)) / 2), Math.floor(rows / 2) - 7, shotScale);
  drawText(text, cols, 'MOCK DATA', Math.floor((cols - textWidth('MOCK DATA', 1)) / 2), rows - 15, 1);

  return encodeCellJpeg(width, height, (cx, cy) => {
    const i = cy * cols + cx;
    if (text.has(i)) return [255, 255, 255];
    if (text.has(i - cols - 1)) return [25, 25, 35]; // drop shadow
    let c = mix(top, bottom, cy / (rows - 1));
    if (kind !== 'before' && (cx + cy) % (stripe * 2) < stripe) c = mix(c, [255, 255, 255], 0.08);
    if (grime.has(i)) c = mix(c, [45, 35, 20], 0.45);
    return c;
  });
}
