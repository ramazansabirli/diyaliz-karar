import { type Gray } from './grid';
import { cellLine, labKey, tableRows } from './table';
import type { Line } from './parser';

// Reject empty cells, including faint shadows of a bordering line.
export function hasInk(g: Gray) {
  const { pixels, width, height } = g;
  let n = 0;
  for (let y = 15; y < height - 15; y++) {
    for (let x = 14; x < width - 14; x++) if (pixels[y * width + x] < 145) n++;
  }
  return n > Math.max(9, (width - 24) * (height - 24) * 0.006);
}
// Small sans-serif "I" can be fused with U by OCR. Require a real separate
// upright stroke and three following glyphs, including the slash, in the image.
export function unitGlyphs(g: Gray, raw: string) {
  if (!/^(?:[Il(1]?U[\/AL]?L|IAL)$/i.test(raw.trim())) return raw;
  for (const threshold of [126, 94, 70, 55]) {
    const { pixels, width, height } = g;
    const runs: { x: number; end: number; top: number; bottom: number; n: number }[] = [];
    for (let x = 12; x < width - 12; x++) {
      let top = height,
        bottom = 0,
        n = 0;
      for (let y = 16; y < height - 16; y++)
        if (pixels[y * width + x] < threshold) {
          top = Math.min(top, y);
          bottom = y;
          n++;
        }
      if (n < 2) continue;
      const last = runs.at(-1);
      if (!last || x > last.end + 1) runs.push({ x, end: x, top, bottom, n });
      else {
        last.end = x;
        last.top = Math.min(last.top, top);
        last.bottom = Math.max(last.bottom, bottom);
        last.n += n;
      }
    }
    if (runs.length === 4) {
      const [a, b, c, d] = runs;
      const h = b.bottom - b.top + 1;
      const slashWidth = c.end - c.x + 1;
      if (
        slashWidth > h * 0.18 &&
        slashWidth < h * 0.61 &&
        d.end - d.x > h * 0.34 &&
        a.end - a.x + 1 < h * 0.32 &&
        a.n > (a.end - a.x + 1) * h * 0.55 &&
        a.bottom - a.top >= h * 0.72 &&
        c.bottom - c.top >= h * 0.75 &&
        d.bottom - d.top >= h * 0.72 &&
        b.end - b.x >= h * 0.43
      )
        return 'IU/L';
    }
  }
  return raw;
}
export function usableGrid(rows: Line[]) {
  const known = rows.filter((r) => labKey(r.text.split('|')[0]));
  const fields = tableRows(known.map((r) => r.text).join('\n'));
  return fields.filter((r) => r.value && r.unit).length >= 2;
}
export function gridLine(cells: string[], images: Gray[], box: number[]) {
  const [name, value, unit] = cells;
  const source = cells.join(' | ');
  const line = cellLine([name, value, unitGlyphs(images[2], unit)], box);
  return { ...line, source };
}

// Suppress residual borders and increase local contrast before a second OCR pass.
export function sharpen(g: Gray) {
  const { width: w, height: h, pixels: p } = g;
  const pixels = new Uint8Array(p.length).fill(255);
  const integral = new Uint32Array(p.length);
  for (let y = 0; y < h; y++) {
    let sum = 0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      sum += p[i];
      integral[i] = sum + (y === 0 ? 0 : integral[i - w]);
    }
  }
  const rad = Math.max(3, Math.min(8, Math.round(h * 0.055)));
  const area = (2 * rad + 1) ** 2;
  for (let y = 16; y < h - 16; y++)
    for (let x = 14; x < w - 14; x++) {
      const i = y * w + x,
        a = (y - rad - 1) * w,
        b = (y + rad) * w;
      const bg =
        (integral[b + x + rad] -
          integral[b + x - rad - 1] -
          integral[a + x + rad] +
          integral[a + x - rad - 1]) /
        area;
      pixels[i] = Math.min(255, Math.max(0, p[i] * 1.2 + 1.5 * (p[i] - bg) + 20));
    }
  return { width: w, height: h, pixels };
}

// A disagreement is deliberately non-numeric. It must not reach the engine.
export function compareReadings(first: string, second: string) {
  if (!first || !second) return first || second;
  return first.replace(',', '.') === second.replace(',', '.') ? first : first + ' ↔ ' + second;
}

// Thin merged strokes only for a second reading of an unrecognized unit.
export function separateUnitInk(g: Gray) {
  const { width, height, pixels } = g;
  const copy = pixels.slice();
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      copy[i] = Math.max(pixels[i], pixels[i - 1], pixels[i + 1], pixels[i - width], pixels[i + width]);
    }
  return { width, height, pixels: copy };
}
