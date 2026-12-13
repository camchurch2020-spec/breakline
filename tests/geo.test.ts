import { describe, expect, it } from 'vitest';
import { bearing, degMin, distanceNm, toGpx } from '../src/geo';

describe('distance and bearing', () => {
  it('gives about 60 nm for one degree of latitude', () => {
    expect(distanceNm([175, -37], [175, -36])).toBeCloseTo(60.04, 1);
  });
  it('shrinks a degree of longitude with latitude', () => {
    expect(distanceNm([175, -36], [176, -36])).toBeCloseTo(60.04 * Math.cos((36 * Math.PI) / 180), 1);
  });
  it('points the right way, including across 180°', () => {
    expect(bearing([175, -37], [175, -36])).toBeCloseTo(0, 5);
    expect(bearing([175, -36], [175, -37])).toBeCloseTo(180, 5);
    expect(bearing([175, 0], [176, 0])).toBeCloseTo(90, 5);
    expect(bearing([179.5, 0], [-179.5, 0])).toBeCloseTo(90, 5);
  });
  it('writes degrees and minutes', () => {
    expect(degMin(-36.5, 'N', 'S')).toBe('36° 30.000′ S');
    expect(degMin(174.99999999, 'E', 'W')).toBe('175° 0.000′ E');
  });
});

describe('GPX', () => {
  const t = Date.UTC(2026, 11, 13, 0, 0, 0);
  const gpx = toGpx(
    [{ id: 'a', name: 'Marlin <1> & co', lon: 175.5, lat: -36.25, time: t }],
    [{ name: 'Track', points: [[175, -36, t], [175.001, -36, t + 60_000], [175.2, -36, t + 3_600_000]] }],
  );
  it('has the waypoint, escaped', () => {
    expect(gpx).toContain('<wpt lat="-36.250000" lon="175.500000">');
    expect(gpx).toContain('<name>Marlin &lt;1&gt; &amp; co</name>');
  });
  it('splits the track where recording stopped', () => {
    expect(gpx.match(/<trkseg>/g)).toHaveLength(2);
    expect(gpx.match(/<trkpt /g)).toHaveLength(3);
  });
});
