import { describe, expect, it } from 'vitest';
import { findBreaks, isotherm, smooth } from '../src/fronts';
import { kmPerPixel, latToY, lonToX, makeDecoder, parseColormap, xToLon, yToLat } from '../src/sst';

const W = 60;
const H = 60;
const grid = (f: (x: number, y: number) => number) =>
  Float32Array.from({ length: W * H }, (_, i) => f(i % W, Math.floor(i / W)));
const opt = { strong: 0.3, weak: 0.1, minLengthKm: 5, sigma: 1.2 };
const km = () => 1;

describe('breaks', () => {
  it('finds a known front within one pixel', () => {
    // 18 °C left of x = 30, 20 °C right of it.
    const lines = findBreaks(grid((x) => (x < 30 ? 18 : 20)), W, H, km, opt);
    expect(lines.length).toBeGreaterThan(40);
    for (const [[x]] of lines) expect(Math.abs(x - 30)).toBeLessThanOrEqual(1);
  });
  it('finds nothing in uniform water', () => {
    expect(findBreaks(grid(() => 19), W, H, km, opt)).toEqual([]);
  });
  it('makes no false break around land or gaps', () => {
    const holed = grid((x, y) => (Math.hypot(x - 30, y - 30) < 8 || x < 5 ? NaN : 19));
    expect(findBreaks(holed, W, H, km, opt)).toEqual([]);
  });
  it('measures gradient per km, not per pixel', () => {
    const ramp = grid((x) => 18 + 0.2 * x); // 0.2 °C per pixel
    const peaked = grid((x) => 18 + 3 * Math.tanh((x - 30) / 10)); // 0.3 °C per pixel at most
    expect(findBreaks(ramp, W, H, km, opt)).toEqual([]);
    expect(findBreaks(peaked, W, H, () => 0.5, opt).length).toBeGreaterThan(0); // 0.6 °C/km
    expect(findBreaks(peaked, W, H, () => 2, opt)).toEqual([]); // 0.15 °C/km
  });
});

describe('isotherms and smoothing', () => {
  it('puts the 19 °C line where the ramp crosses 19', () => {
    const lines = isotherm(grid((x) => 18 + 0.1 * x), W, H, 19.05);
    expect(lines.length).toBe(H - 1);
    for (const [[x]] of lines) expect(x).toBeCloseTo(11, 4);
  });
  it('keeps land as land', () => {
    const s = smooth(grid((x) => (x < 10 ? NaN : 19)), W, H, 1.5);
    expect(s[0]).toBeNaN();
    expect(s[10]).toBeCloseTo(19, 5);
  });
});

describe('units and colours', () => {
  it('converts between degrees and pixels', () => {
    expect(xToLon(lonToX(174.7))).toBeCloseTo(174.7, 8);
    expect(yToLat(latToY(-36.8))).toBeCloseTo(-36.8, 8);
  });
  it('gives about 1 km pixels off Auckland', () => {
    const g = { width: 1, height: 1, x0: 0, y0: latToY(-36), temps: new Float32Array(1) };
    expect(kmPerPixel(g, 0)).toBeGreaterThan(0.95);
    expect(kmPerPixel(g, 0)).toBeLessThan(1.02);
  });
  it('turns a table colour back into its temperature', () => {
    const rows = Array.from({ length: 120 }, (_, n) => {
      const lo = (n * 0.15).toFixed(2);
      return `<ColorMapEntry rgb="${n},${2 * n},9" transparent="false" sourceValue="[${lo},x)" value="[${lo},${(n * 0.15 + 0.15).toFixed(2)})" ref="${n}"/>`;
    });
    const decode = makeDecoder(parseColormap(rows.join('\n')));
    expect(decode(100, 200, 9, 255)).toBeCloseTo(15.075, 3);
    expect(decode(100, 200, 9, 0)).toBeNaN();
    expect(decode(255, 0, 255, 255)).toBeNaN();
  });
});
