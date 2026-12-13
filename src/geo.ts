// Distance, bearing and GPX. Pure functions.
import type { TrackPoint } from './store';

export type LonLat = [number, number];
export interface Waypoint {
  id: string;
  name: string;
  lon: number;
  lat: number;
  time: number;
}

const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in nautical miles. */
export function distanceNm(a: LonLat, b: LonLat): number {
  const h =
    Math.sin(rad(b[1] - a[1]) / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(rad(b[0] - a[0]) / 2) ** 2;
  return (2 * 6371.0088 * Math.asin(Math.sqrt(h))) / 1.852;
}

/** Initial true bearing from a to b, 0–360°. */
export function bearing(a: LonLat, b: LonLat): number {
  const dLon = rad(b[0] - a[0]);
  const y = Math.sin(dLon) * Math.cos(rad(b[1]));
  const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export const degMin = (v: number, pos: string, neg: string) => {
  // Round in whole thousandths of a minute so 59.9999′ carries into the next degree.
  const total = Math.round(Math.abs(v) * 60000);
  return `${Math.floor(total / 60000)}° ${((total % 60000) / 1000).toFixed(3)}′ ${v >= 0 ? pos : neg}`;
};

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const iso = (t: number) => new Date(t).toISOString();

export function toGpx(waypoints: Waypoint[], tracks: { name: string; points: TrackPoint[] }[]): string {
  const wpts = waypoints.map(
    (w) => `<wpt lat="${w.lat.toFixed(6)}" lon="${w.lon.toFixed(6)}"><time>${iso(w.time)}</time><name>${escape(w.name)}</name></wpt>`,
  );
  const trks = tracks
    .filter((t) => t.points.length > 1)
    .map((t) => {
      // A gap of over 5 minutes (screen locked, app closed) starts a new segment.
      const segments: string[][] = [];
      let last = -Infinity;
      for (const [lon, lat, time] of t.points) {
        if (time - last > 300_000) segments.push([]);
        last = time;
        segments[segments.length - 1].push(`<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><time>${iso(time)}</time></trkpt>`);
      }
      return `<trk><name>${escape(t.name)}</name>${segments.map((s) => `<trkseg>${s.join('')}</trkseg>`).join('')}</trk>`;
    });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Breakline" xmlns="http://www.topografix.com/GPX/1/1">\n${[...wpts, ...trks].join('\n')}\n</gpx>\n`;
}
