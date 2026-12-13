// Find temperature breaks and isotherms in a grid. Pure maths, no browser needed.

export type Line = [number, number][];

/** Gaussian blur that ignores NaN (land) and leaves NaN where it was. */
export function smooth(v: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const r = Math.ceil(sigma * 2.5);
  const k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
  const sum = new Float64Array(v.length);
  const weight = new Float64Array(v.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let d = -r; d <= r; d++) {
        const xx = x + d;
        if (xx < 0 || xx >= w) continue;
        const s = v[y * w + xx];
        if (Number.isNaN(s)) continue;
        sum[y * w + x] += s * k[d + r];
        weight[y * w + x] += k[d + r];
      }
  const out = new Float32Array(v.length).fill(NaN);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (Number.isNaN(v[y * w + x])) continue;
      let s = 0;
      let n = 0;
      for (let d = -r; d <= r; d++) {
        const yy = y + d;
        if (yy < 0 || yy >= h) continue;
        s += sum[yy * w + x] * k[d + r];
        n += weight[yy * w + x] * k[d + r];
      }
      out[y * w + x] = s / n;
    }
  return out;
}

export interface BreakOptions {
  /** °C per km needed to start a line, and to keep following it. */
  strong: number;
  weak: number;
  minLengthKm: number;
  sigma: number;
}

/**
 * Canny-style breaks: Sobel gradient in °C/km, thinned to the steepest pixel, then linked with two thresholds.
 * Returns lines in pixel coordinates (pixel centres are at +0.5).
 */
export function findBreaks(
  temps: Float32Array,
  w: number,
  h: number,
  cell: (row: number) => [dxKm: number, dyKm: number],
  opt: BreakOptions,
): Line[] {
  const t = smooth(temps, w, h, opt.sigma);
  const gx = new Float32Array(t.length);
  const gy = new Float32Array(t.length);
  const mag = new Float32Array(t.length);
  for (let y = 1; y < h - 1; y++) {
    const [dx, dy] = cell(y);
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const a = t[i - w - 1], b = t[i - w], c = t[i - w + 1];
      const d = t[i - 1], f = t[i + 1];
      const g = t[i + w - 1], k = t[i + w], l = t[i + w + 1];
      // Any land neighbour means no gradient, so coastlines never look like breaks.
      if (Number.isNaN(a + b + c + d + t[i] + f + g + k + l)) continue;
      gx[i] = (c + 2 * f + l - a - 2 * d - g) / (8 * dx);
      gy[i] = (g + 2 * k + l - a - 2 * b - c) / (8 * dy);
      mag[i] = Math.hypot(gx[i], gy[i]);
    }
  }

  // Keep only the ridge of each gradient, and note where the peak sits between pixels.
  const ridge = new Uint8Array(t.length);
  const px = new Float32Array(t.length);
  const py = new Float32Array(t.length);
  for (let y = 2; y < h - 2; y++)
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      const m = mag[i];
      if (m < opt.weak) continue;
      const angle = ((Math.atan2(gy[i], gx[i]) * 180) / Math.PI + 180) % 180;
      const [dx, dy] = angle < 22.5 || angle >= 157.5 ? [1, 0] : angle < 67.5 ? [1, 1] : angle < 112.5 ? [0, 1] : [-1, 1];
      const before = mag[i - dy * w - dx];
      const after = mag[i + dy * w + dx];
      if (m < before || m <= after) continue;
      const shift = (0.5 * (before - after)) / (before - 2 * m + after || 1);
      ridge[i] = 1;
      px[i] = x + 0.5 + shift * dx;
      py[i] = y + 0.5 + shift * dy;
    }

  const lines: Line[] = [];
  const seen = new Uint8Array(t.length);
  const around = [-w, -1, 1, w, -w - 1, -w + 1, w - 1, w + 1];
  for (let start = 0; start < t.length; start++) {
    if (!ridge[start] || seen[start]) continue;
    const group = [start];
    seen[start] = 1;
    let peak = 0;
    for (let n = 0; n < group.length; n++) {
      const i = group[n];
      peak = Math.max(peak, mag[i]);
      for (const o of around)
        if (ridge[i + o] && !seen[i + o]) {
          seen[i + o] = 1;
          group.push(i + o);
        }
    }
    const lengthKm = group.length * cell((start / w) | 0)[1];
    if (peak < opt.strong || lengthKm < opt.minLengthKm) continue;
    const members = new Set(group);
    for (const i of group)
      for (const o of [1, w, w - 1, w + 1]) {
        const j = i + o;
        if (!members.has(j)) continue;
        // Skip a diagonal when two straight steps already join the same pixels.
        if (o === w - 1 && (members.has(i - 1) || members.has(i + w))) continue;
        if (o === w + 1 && (members.has(i + 1) || members.has(i + w))) continue;
        lines.push([[px[i], py[i]], [px[j], py[j]]]);
      }
  }
  return lines;
}

/** Contour segments at one temperature (marching squares), in pixel coordinates. */
export function isotherm(v: Float32Array, w: number, h: number, level: number): Line[] {
  const lines: Line[] = [];
  for (let y = 0; y < h - 1; y++)
    for (let x = 0; x < w - 1; x++) {
      const corners = [
        [x, y, v[y * w + x]],
        [x + 1, y, v[y * w + x + 1]],
        [x + 1, y + 1, v[(y + 1) * w + x + 1]],
        [x, y + 1, v[(y + 1) * w + x]],
      ];
      if (corners.some((c) => Number.isNaN(c[2]))) continue;
      const cuts: [number, number][] = [];
      for (let e = 0; e < 4; e++) {
        const [ax, ay, a] = corners[e];
        const [bx, by, b] = corners[(e + 1) % 4];
        if (a >= level === b >= level) continue;
        const f = (level - a) / (b - a);
        cuts.push([ax + f * (bx - ax) + 0.5, ay + f * (by - ay) + 0.5]);
      }
      for (let c = 0; c + 1 < cuts.length; c += 2) lines.push([cuts[c], cuts[c + 1]]);
    }
  return lines;
}
