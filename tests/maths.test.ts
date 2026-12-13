import { describe, expect, it } from 'vitest';
import { findBreaks, isotherm, smooth } from '../src/fronts';
import { cellKm, NODATA, toCelsius, toLonLat, underCoast, valueAt, visibleRange, type Grid } from '../src/sst';

const W = 60;
const H = 60;
const grid = (f: (x: number, y: number) => number) =>
  Float32Array.from({ length: W * H }, (_, i) => f(i % W, Math.floor(i / W)));
const opt = { strong: 0.3, weak: 0.1, minLengthKm: 5, sigma: 1.2 };
const km = (): [number, number] => [1, 1];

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
    expect(findBreaks(peaked, W, H, () => [0.5, 0.5], opt).length).toBeGreaterThan(0); // 0.6 °C/km
    expect(findBreaks(peaked, W, H, () => [2, 2], opt)).toEqual([]); // 0.15 °C/km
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

describe('the stored grid', () => {
  // 3 x 2 points from 175°E, 36°S; the last one is land.
  const g: Grid = { width: 3, height: 2, west: 175, north: -36, step: 0.01, values: Int16Array.from([18000, 18500, 19000, 19500, 19828, NODATA]) };
  it('reads back the exact value at the nearest point', () => {
    expect(valueAt(g, 175.01, -36.01)).toBe(19.828);
    expect(valueAt(g, 175.0149, -36)).toBe(18.5);
    expect(valueAt(g, 175.02, -36.01)).toBeUndefined();
    expect(valueAt(g, 176, -36)).toBeUndefined();
  });
  it('places pixel centres on the data points', () => {
    expect(toLonLat(g, 1.5, 1.5)).toEqual([175.01, -36.01]);
  });
  it('has cells about 0.9 km wide and 1.1 km tall off Auckland', () => {
    const [dx, dy] = cellKm(g, 0);
    expect(dy).toBeCloseTo(1.112, 3);
    expect(dx).toBeCloseTo(0.9, 2);
  });
  it('spreads colour under the coast without changing sea values', () => {
    const filled = underCoast(toCelsius(g), 3, 2);
    expect(filled[5]).toBeCloseTo((19.828 + 19) / 2, 3);
    expect(filled[0]).toBe(18);
  });
  it('stretches the colours to what is on screen', () => {
    expect(visibleRange(g, { west: 175, south: -36.01, east: 175.02, north: -36 })).toEqual([18, expect.closeTo(19.5, 3)]);
    const [lo, hi] = visibleRange(g, { west: 175, south: -36, east: 175, north: -36 })!;
    expect(hi - lo).toBeCloseTo(0.6, 5);
  });
});
