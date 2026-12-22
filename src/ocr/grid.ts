// Find a ruled laboratory table from long dark strokes. Lines are fit independently
// so the slopes can vary across a photograph taken at an angle.
export type Gray = { pixels: Uint8Array; width: number; height: number };
type Stroke = { a: number; b: number; from: number; to: number; score: number };
const at = (s: Stroke, x: number) => s.a * x + s.b;
const median = (arr: number[]) => [...arr].sort((a, b) => a - b)[arr.length >> 1];
const clamp = (n: number, l: number, h: number) => Math.min(h, Math.max(l, n));
function strokes(g: Gray, vertical: boolean): Stroke[] {
  const { pixels, width: w, height: h } = g;
  const n = vertical ? h : w,
    d = vertical ? w : h;
  const reach = clamp(Math.round(Math.min(w, h) / 320), 2, 6);
  const pitch = vertical ? 1 : w;
  const step = Math.max(1, Math.round(n / 560));
  const len = Math.floor(n / step);
  const minSpan = vertical ? Math.max(64, h * 0.135) : Math.max(105, w * 0.31);
  const points: number[][] = [];
  const pad = Math.ceil(n * 0.1) + 4;
  const angles = Math.ceil((n * 0.18) / 2.4);
  const bins = new Int32Array(d + 2 * pad);
  const candidates: Stroke[] = [];
  for (let i = 0; i < len; i++) {
    const row: number[] = [];
    const base = i * step * (vertical ? w : 1);
    for (let y = reach; y < d - reach; y++) {
      const j = base + y * pitch,
        c = pixels[j];
      if (c > 190 || c > pixels[j - pitch] || c >= pixels[j + pitch]) continue;
      const l = pixels[j - reach * pitch],
        r = pixels[j + reach * pitch];
      if ((l + r) / 2 - c > 31 && Math.min(l, r) - c > 5) row.push(y);
    }
    points.push(row);
  }
  for (let k = -angles; k <= angles; k++) {
    const a = (k * 0.18) / angles;
    bins.fill(0);
    for (let i = 0; i < len; i++) {
      const dy = pad + Math.round(a * (n / 2 - i * step));
      const row = points[i];
      for (let j = 0; j < row.length; j++) bins[row[j] + dy]++;
    }
    for (let y = 2; y < bins.length - 2; y++) {
      const count = bins[y - 1] + bins[y] + bins[y + 1];
      if (count < (minSpan / step) * 0.36 || bins[y] < bins[y - 1] || bins[y] <= bins[y + 1]) continue;
      candidates.push({ a, b: y - pad - (a * n) / 2, score: count, from: 0, to: 0 });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const found: Stroke[] = [];
  const group = Math.max(5, Math.floor(len / 85));
  for (const l of candidates.slice(0, 600)) {
    if (
      found.some(
        (s) =>
          Math.abs(at(s, (s.from + s.to) / 2) - at(l, (s.from + s.to) / 2)) < reach + 1 &&
          Math.abs(s.a - l.a) * (s.to - s.from) < 10,
      )
    )
      continue;
    // Refine with least squares on the longest continuously supported segment.
    for (let pass = 0; pass < 2; pass++) {
      let start = 0,
        end = 0,
        first = -1,
        last = 0;
      const matches: number[] = [];
      for (let i = 0; i < len; i++) {
        const y = at(l, i * step);
        let best = pass === 0 ? 2.25 : 1.65,
          match = -1;
        for (const p of points[i]) {
          const dist = Math.abs(p - y);
          if (dist < best) {
            best = dist;
            match = p;
          }
        }
        matches.push(match);
      }
      for (let j = 0; j < len; j += group) {
        let count = 0;
        for (let i = j; i < Math.min(j + group, len); i++) if (matches[i] >= 0) count++;
        if (count >= group * 0.4) {
          if (first < 0 || j - last > group) first = j;
          last = Math.min(len, j + group);
          if (last - first > end - start) {
            start = first;
            end = last;
          }
        }
      }
      l.score = 0;
      if ((end - start) * step < minSpan) break;
      let count = 0,
        x = 0,
        y = 0,
        xy = 0,
        xx = 0;
      for (let i = start; i < end; i++)
        if (matches[i] >= 0) {
          const u = i * step,
            v = matches[i];
          count++;
          x += u;
          y += v;
          xy += u * v;
          xx += u * u;
        }
      if (count < (end - start) * 0.5) break;
      l.a = (count * xy - x * y) / (count * xx - x * x);
      l.b = (y - l.a * x) / count;
      l.from = start * step;
      l.to = end * step;
      l.score = count * step;
    }
    if (!l.score) continue;
    if (
      !found.some(
        (s) =>
          Math.abs(at(s, (l.from + l.to) / 2) - at(l, (l.from + l.to) / 2)) < reach * 1.6 &&
          Math.abs(s.a - l.a) * (l.to - l.from) < 14,
      )
    )
      found.push(l);
    if (found.length >= 110) break;
  }
  return found.sort((p, q) => at(p, n / 2) - at(q, n / 2));
}
export type Rect = { left: Stroke; right: Stroke; top: Stroke; bottom: Stroke };
export type GridRow = { cells: Rect[]; box: number[] };
function cross(x: Stroke, y: Stroke) {
  const u = (x.b + x.a * y.b) / (1 - x.a * y.a);
  return [u, at(y, u)];
}
// Pixel corners of just the name, current result and unit, in reading order.
export function rowCorners(row: GridRow) {
  const left = row.cells[0],
    right = row.cells[2];
  return [
    ...cross(left.left, left.top),
    ...cross(right.right, right.top),
    ...cross(left.left, left.bottom),
    ...cross(right.right, right.bottom),
  ];
}
export function detectGrid(g: Gray) {
  const { width: w, height: h } = g;
  if (w < 220 || h < 100) return [];
  const hs = strokes(g, false);
  if (hs.length < 4) return [];
  const vs = strokes(g, true);
  let best = 0,
    grid: GridRow[] = [];
  for (const mid of vs) {
    const cy = (mid.from + mid.to) / 2;
    const cols = vs
      .filter((s) => s.from < cy && s.to > cy && Math.abs(s.a - mid.a) < 0.095)
      .sort((s, t) => at(s, cy) - at(t, cy));
    const idx = cols.indexOf(mid);
    if (idx < 1 || idx + 2 >= cols.length) continue;
    const col = cols.slice(idx - 1, idx + 3);
    const [x0, x1, x2, x3] = col.map((c) => at(c, cy));
    const label = x1 - x0,
      result = x2 - x1,
      unit = x3 - x2;
    if (
      label < w * 0.135 ||
      result < w * 0.05 ||
      unit < w * 0.038 ||
      label / result < 1.42 ||
      label / result > 4.5 ||
      unit / result < 0.48 ||
      unit / result > 1.6
    )
      continue;
    const cx = (x0 + x3) / 2;
    const top = median(col.map((c) => c.from)),
      bottom = median(col.map((c) => c.to));
    const rows = hs
      .filter(
        (s) =>
          s.from < x0 + label * 0.2 &&
          s.to > x3 - unit * 0.3 &&
          at(s, cx) > top - result * 0.26 &&
          at(s, cx) < bottom + result * 0.26,
      )
      .sort((p, q) => at(p, cx) - at(q, cx));
    const clean: Stroke[] = [];
    for (const s of rows) {
      const prev = clean.at(-1);
      if (prev && at(s, cx) - at(prev, cx) < result * 0.11) {
        if (s.score > prev.score) clean[clean.length - 1] = s;
      } else clean.push(s);
    }
    if (clean.length < 4) continue;
    const typical = median(clean.slice(1).map((r, i) => at(r, cx) - at(clean[i], cx)));
    if (typical < 9 || typical > result * 0.65) continue;
    // A dark header may completely hide the top border of the first data row.
    if (at(clean[0], cx) - top > typical * 0.65 && at(clean[0], cx) - top < typical * 1.45) {
      clean.unshift({ ...clean[0], b: clean[0].b - typical });
    }
    const valid: GridRow[] = [];
    for (let i = 1; i < clean.length; i++) {
      const up = clean[i - 1],
        down = clean[i];
      const heights = col.map((v) => cross(v, down)[1] - cross(v, up)[1]);
      if (Math.min(...heights) < typical * 0.55 || Math.max(...heights) > typical * 2.45) continue;
      const cells = col.slice(1).map((right, k) => ({ left: col[k], right, top: up, bottom: down }));
      const x = Math.max(0, Math.min(cross(col[0], up)[0], cross(col[0], down)[0]));
      const y = Math.max(0, Math.min(cross(col[0], up)[1], cross(col[3], up)[1]));
      const endX = Math.min(w, Math.max(cross(col[3], up)[0], cross(col[3], down)[0]));
      const endY = Math.min(h, Math.max(cross(col[0], down)[1], cross(col[3], down)[1]));
      valid.push({ cells, box: [x / w, y / h, (endX - x) / w, (endY - y) / h] });
    }
    const score = valid.length * (label + result + unit);
    if (valid.length >= 3 && score > best) {
      grid = valid;
      best = score;
    }
  }
  return grid;
}
// Rectify each quadrilateral independently. Normalize the foreground against
// the local background. Max-channel luminance retains ink on red/blue fills.
export function rectify(g: Gray, rect: Rect, target: number, numeric = false): Gray {
  const { left, right, top, bottom } = rect;
  const [x0, y0] = cross(left, top),
    [x1, y1] = cross(right, top);
  const [x2, y2] = cross(left, bottom),
    [x3, y3] = cross(right, bottom);
  const dy = (y2 + y3 - y0 - y1) / 2,
    dx = (x3 + x1 - x0 - x2) / 2;
  const scale = Math.min(5, target / dy, 1050 / dx);
  const insetX = clamp(dx * (numeric ? 0.12 : 0.007), 1.6, dx * 0.15),
    insetY = clamp(dy * 0.09, 1.5, dy * 0.15);
  const pad = 12;
  const width = Math.max(1, Math.round((dx - 2 * insetX) * scale)) + 2 * pad;
  const height = Math.max(1, Math.round((dy - 2 * insetY) * scale)) + 2 * pad;
  const pixels = new Uint8Array(width * height).fill(255),
    hist = new Uint32Array(256);
  for (let y = pad; y < height - pad; y++) {
    const v = (insetY + (y - pad + 0.5) / scale) / dy;
    const lx = x0 + (x2 - x0) * v,
      rx = x1 + (x3 - x1) * v,
      ly = y0 + (y2 - y0) * v,
      ry = y1 + (y3 - y1) * v;
    for (let x = pad; x < width - pad; x++) {
      const u = (insetX + (x - pad + 0.5) / scale) / dx;
      const sx = clamp(lx + (rx - lx) * u, 0, g.width - 1.001),
        sy = clamp(ly + (ry - ly) * u, 0, g.height - 1.001);
      const ix = Math.floor(sx),
        iy = Math.floor(sy),
        fx = sx - ix,
        fy = sy - iy,
        i = iy * g.width + ix;
      const p = g.pixels;
      const c = Math.round(
        (p[i] * (1 - fx) + p[i + 1] * fx) * (1 - fy) +
          (p[i + g.width] * (1 - fx) + p[i + g.width + 1] * fx) * fy,
      );
      pixels[y * width + x] = c;
      hist[c]++;
    }
  }
  const size = (width - 2 * pad) * (height - 2 * pad);
  const pct = (percent: number) => {
    let n = 0;
    for (let i = 0; i < 256; i++) {
      n += hist[i];
      if (n >= size * percent) return i;
    }
    return 255;
  };
  const low = pct(0.018),
    high = pct(0.75),
    range = high - low;
  if (range < 30) pixels.fill(255);
  else
    for (let i = 0; i < pixels.length; i++)
      pixels[i] = clamp(((pixels[i] - low) / range - 0.13) * 355, 0, 255);
  return { pixels, width, height };
}
export function preparedCells(g: Gray, rows: GridRow[]) {
  const size = (r: Rect) => cross(r.left, r.bottom)[1] - cross(r.left, r.top)[1];
  const typical = median(rows.map((r) => size(r.cells[0])));
  return rows.map((r) =>
    r.cells.map((rect, i) => rectify(g, rect, clamp((80 * size(rect)) / typical, 56, 160), i !== 0)),
  );
}
