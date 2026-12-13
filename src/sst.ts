// Turn NASA's coloured temperature tiles back into temperatures.
import { AREA, SST_LAYER, SST_WMS, SST_ZOOM } from './config';

/** A temperature grid in Web Mercator pixels. NaN = land or no data. */
export interface Grid {
  width: number;
  height: number;
  /** Pixel position of the left and top edges, counted from the world's top-left at SST_ZOOM. */
  x0: number;
  y0: number;
  temps: Float32Array;
}

const WORLD = 256 * 2 ** SST_ZOOM;

export const lonToX = (lon: number) => ((lon + 180) / 360) * WORLD;
export const latToY = (lat: number) => ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * WORLD;
export const xToLon = (x: number) => (x / WORLD) * 360 - 180;
export const yToLat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / WORLD))) * 180) / Math.PI;
/** Ground size of one pixel at a given row (square in Web Mercator). */
export const kmPerPixel = (grid: Grid, row: number) =>
  (40075.016686 * Math.cos((yToLat(grid.y0 + row + 0.5) * Math.PI) / 180)) / WORLD;

export interface ColorEntry {
  rgb: [number, number, number];
  temp: number;
}

/** Read the GIBS colour table: each colour stands for a 0.15 °C bin; we use the middle of the bin. */
export function parseColormap(xml: string): ColorEntry[] {
  const out: ColorEntry[] = [];
  for (const [tag] of xml.matchAll(/<ColorMapEntry [^>]*>/g)) {
    if (/nodata="true"|transparent="true"/.test(tag)) continue;
    const rgb = /rgb="(\d+),(\d+),(\d+)"/.exec(tag);
    const range = / value="[[(]([^,]+),([^\])]+)[\])]"/.exec(tag);
    if (!rgb || !range) continue;
    const lo = Number(range[1]);
    const hi = Number(range[2]);
    // The first and last bins are open-ended.
    const temp = Number.isFinite(lo) && Number.isFinite(hi) ? (lo + hi) / 2 : Number.isFinite(lo) ? lo : hi;
    out.push({ rgb: [+rgb[1], +rgb[2], +rgb[3]], temp });
  }
  if (out.length < 100) throw new Error('NASA colour table could not be read');
  return out;
}

export function makeDecoder(entries: ColorEntry[]) {
  const cache = new Map<number, number>();
  return (r: number, g: number, b: number, a: number): number => {
    if (a < 128) return NaN;
    const key = (r << 16) | (g << 8) | b;
    let temp = cache.get(key);
    if (temp === undefined) {
      let best = Infinity;
      temp = NaN;
      for (const e of entries) {
        const d = (e.rgb[0] - r) ** 2 + (e.rgb[1] - g) ** 2 + (e.rgb[2] - b) ** 2;
        if (d < best) {
          best = d;
          temp = e.temp;
        }
      }
      if (best > 12) temp = NaN; // not a colour from the table
      cache.set(key, temp);
    }
    return temp;
  };
}

async function pixels(blob: Blob): Promise<ImageData> {
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/** Download one day for the whole area. Returns null if NASA has not published that date. */
export async function fetchDay(
  date: string,
  decode: ReturnType<typeof makeDecoder>,
  onBytes: (n: number) => void,
): Promise<Grid | null> {
  const x0 = Math.floor(lonToX(AREA.west));
  const x1 = Math.ceil(lonToX(AREA.east));
  const y0 = Math.floor(latToY(AREA.north));
  const y1 = Math.ceil(latToY(AREA.south));
  const width = x1 - x0;
  const height = y1 - y0;
  // Web Mercator metres of the pixel edges, so each returned pixel is one grid cell.
  const size = 40075016.685578488;
  const mx = (x: number) => (x / WORLD - 0.5) * size;
  const my = (y: number) => (0.5 - y / WORLD) * size;
  const query = new URLSearchParams({
    SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetMap', LAYERS: SST_LAYER, STYLES: '', CRS: 'EPSG:3857',
    BBOX: [mx(x0), my(y1), mx(x1), my(y0)].join(','), WIDTH: String(width), HEIGHT: String(height),
    FORMAT: 'image/png', TRANSPARENT: 'TRUE', TIME: date,
  });
  const res = await fetch(`${SST_WMS}?${query}`, { cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok || !res.headers.get('content-type')?.startsWith('image/png')) throw new Error(`NASA image ${date}: HTTP ${res.status}`);
  const blob = await res.blob();
  onBytes(blob.size);
  const img = await pixels(blob);
  const temps = new Float32Array(width * height).fill(NaN);
  let sea = 0;
  for (let i = 0; i < temps.length; i++) {
    temps[i] = decode(img.data[i * 4], img.data[i * 4 + 1], img.data[i * 4 + 2], img.data[i * 4 + 3]);
    if (!Number.isNaN(temps[i])) sea++;
  }
  // A published but empty day is no use to anyone.
  return sea > temps.length * 0.2 ? { width, height, x0, y0, temps } : null;
}
