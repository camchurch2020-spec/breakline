import type * as maplibregl from 'maplibre-gl';
import { registerSW } from 'virtual:pwa-register';
import './style.css';
import { BASEMAP_URL, BASEMAP_VERSION, DAYS, SST_COLORMAP } from './config';
import { findBreaks, isotherm, smooth, type Line } from './fronts';
import { createMap } from './map';
import { startGps } from './gps';
import { startMarks } from './marks';
import { fetchDay, kmPerPixel, latToY, lonToX, makeDecoder, parseColormap, xToLon, yToLat, type Grid } from './sst';
import { get, put, type Trip } from './store';

registerSW({ immediate: true });

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const DAY_MS = 86_400_000;
const STRENGTH: Record<string, number> = { strong: 0.12, normal: 0.07, faint: 0.04 }; // °C per km
const RAMP = ['#30123b', '#4454c4', '#4490fe', '#1fc8de', '#29efa2', '#7dff56', '#c1f334', '#f1ca3a', '#fe922a', '#ea4f0d', '#7a0403'];
const RGB = RAMP.map((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)));
const dateLabel = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-NZ', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

let trip = await get<Trip>('trip');
let day = 0;
let range: [number, number] = [14, 22];
const savedBase = await get<{ version: string; data: ArrayBuffer }>('basemap');
const map = createMap(savedBase?.data);

/** One colour scale for all downloaded days, stretched to what is actually there. */
function stretch() {
  const all: number[] = [];
  for (const d of trip?.days ?? []) for (let i = 0; i < d.grid.temps.length; i += 7) if (!Number.isNaN(d.grid.temps[i])) all.push(d.grid.temps[i]);
  if (!all.length) return;
  all.sort((a, b) => a - b);
  const lo = Math.floor(all[Math.floor(all.length * 0.01)] * 2) / 2;
  const hi = Math.ceil(all[Math.floor(all.length * 0.99)] * 2) / 2;
  range = [lo, Math.max(hi, lo + 1)];
  $('legend').hidden = false;
  $('ramp').style.background = `linear-gradient(90deg, ${RAMP.join(',')})`;
  $('lo').textContent = `${range[0]}°`;
  $('mid').textContent = `${(range[0] + range[1]) / 2} °C`;
  $('hi').textContent = `${range[1]}°`;
}

function paintSst(grid: Grid) {
  const canvas = document.createElement('canvas');
  canvas.width = grid.width;
  canvas.height = grid.height;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(grid.width, grid.height);
  for (let i = 0; i < grid.temps.length; i++) {
    const t = grid.temps[i];
    if (Number.isNaN(t)) continue;
    const f = Math.min(1, Math.max(0, (t - range[0]) / (range[1] - range[0]))) * (RGB.length - 1);
    const n = Math.min(RGB.length - 2, Math.floor(f));
    for (let c = 0; c < 3; c++) img.data[i * 4 + c] = RGB[n][c] + (f - n) * (RGB[n + 1][c] - RGB[n][c]);
    img.data[i * 4 + 3] = 255;
  }
  // Spread colour two pixels under the coastline so there is no gap between sea and land.
  for (let pass = 0; pass < 2; pass++) {
    const prev = img.data.slice();
    for (let i = 0; i < grid.temps.length; i++) {
      if (prev[i * 4 + 3]) continue;
      for (const j of [i - 1, i + 1, i - grid.width, i + grid.width])
        if (prev[j * 4 + 3]) {
          img.data.set(prev.subarray(j * 4, j * 4 + 4), i * 4);
          break;
        }
    }
  }
  ctx.putImageData(img, 0, 0);
  const w = xToLon(grid.x0);
  const e = xToLon(grid.x0 + grid.width);
  const n = yToLat(grid.y0);
  const s = yToLat(grid.y0 + grid.height);
  const image = { url: canvas.toDataURL(), coordinates: [[w, n], [e, n], [e, s], [w, s]] as maplibregl.Coordinates };
  const source = map.getSource('sst') as maplibregl.ImageSource | undefined;
  if (source) return void source.updateImage(image);
  // Added only once there is a picture, just above the sea colour and below the land.
  map.addSource('sst', { type: 'image', ...image });
  map.addLayer(
    {
      id: 'sst', type: 'raster', source: 'sst',
      paint: { 'raster-fade-duration': 0, 'raster-opacity': Number($<HTMLInputElement>('sst-opacity').value) },
    },
    map.getStyle().layers[1].id,
  );
}

const toGeo = (grid: Grid, lines: Line[]): GeoJSON.Feature => ({
  type: 'Feature',
  properties: {},
  geometry: {
    type: 'MultiLineString',
    coordinates: lines.map((l) => l.map(([x, y]) => [xToLon(grid.x0 + x), yToLat(grid.y0 + y)])),
  },
});

function drawBreaks(grid: Grid) {
  const strong = STRENGTH[$<HTMLSelectElement>('strength').value];
  const lines = findBreaks(grid.temps, grid.width, grid.height, (row) => kmPerPixel(grid, row), {
    strong, weak: strong / 2, minLengthKm: 8, sigma: 1.5,
  });
  (map.getSource('breaks') as maplibregl.GeoJSONSource).setData(toGeo(grid, lines));
}

function drawIsotherms(grid: Grid) {
  const levels = $<HTMLInputElement>('levels').value.split(/[,\s]+/).map(Number).filter((n) => n > 0);
  const soft = smooth(grid.temps, grid.width, grid.height, 1);
  const lines = levels.flatMap((level) => isotherm(soft, grid.width, grid.height, level));
  (map.getSource('isotherms') as maplibregl.GeoJSONSource).setData(toGeo(grid, lines));
}

function showDay() {
  const current = trip?.days[day];
  document.querySelectorAll<HTMLButtonElement>('#days button').forEach((b, i) => b.classList.toggle('on', i === day));
  $('date').textContent = current ? `Sea temperature: ${dateLabel(current.date)}` : 'No temperature data yet';
  if (!current) return;
  paintSst(current.grid);
  map.setLayoutProperty('sst', 'visibility', $<HTMLInputElement>('sst-on').checked ? 'visible' : 'none');
  drawBreaks(current.grid);
  drawIsotherms(current.grid);
}

/** True once the app itself is saved for offline. Without that, saved data is no use. */
async function appSaved(waitMs: number) {
  if (!import.meta.env.PROD) return true;
  if (!('serviceWorker' in navigator)) return false;
  return Promise.race([
    navigator.serviceWorker.ready.then(() => true),
    new Promise<boolean>((r) => setTimeout(() => r(false), waitMs)),
  ]);
}

async function showStatus() {
  const status = $('status');
  status.className = '';
  $('days').replaceChildren(
    ...(trip?.days ?? []).map((d, i) => {
      const b = document.createElement('button');
      b.textContent = dateLabel(d.date);
      b.onclick = () => ((day = i), showDay());
      return b;
    }),
  );
  if (!trip) {
    status.textContent = 'Not ready for offline. Tap “Download for trip” while you have internet.';
    status.className = 'warn';
    return;
  }
  if (!(await appSaved(8000))) {
    status.textContent = '⚠ NOT ready for offline: the app itself is not saved. Close it, reopen it with internet and download again.';
    status.className = 'warn';
    return;
  }
  const age = Math.floor((Date.now() - trip.downloadedAt) / DAY_MS);
  const dataAge = Math.floor((Date.now() - Date.parse(`${trip.days[0].date}T09:00:00Z`)) / DAY_MS);
  if (age > 2 || dataAge > 4) {
    status.textContent = `⚠ Old data: newest is ${dateLabel(trip.days[0].date)}, downloaded ${age} day(s) ago. Download again.`;
    status.className = 'warn';
  } else status.textContent = `✓ Ready for offline: data from ${dateLabel(trip.days[0].date)} (${mb(trip.bytes)} saved)`;
}

async function download() {
  const button = $<HTMLButtonElement>('download');
  const status = $('status');
  button.disabled = true;
  status.className = '';
  let bytes = 0;
  const say = (step: string) => (status.textContent = `Downloading ${step} · ${mb(bytes)}`);
  try {
    await navigator.storage?.persist?.();
    say('app files');
    if (!(await appSaved(30_000))) throw new Error('the app could not be saved for offline; close it, reopen and try again');

    let base = await get<{ version: string; data: ArrayBuffer }>('basemap');
    if (base?.version !== BASEMAP_VERSION) {
      const res = await fetch(BASEMAP_URL, { cache: 'no-store' });
      if (!res.ok || !res.body) throw new Error(`base map: HTTP ${res.status}`);
      const total = Number(res.headers.get('content-length'));
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      const reader = res.body.getReader();
      for (let r = await reader.read(); !r.done; r = await reader.read()) {
        chunks.push(r.value);
        bytes += r.value.length;
        say(`map${total ? ` (${mb(total)})` : ''}`);
      }
      base = { version: BASEMAP_VERSION, data: await new Blob(chunks).arrayBuffer() };
      await put('basemap', base);
    } else bytes += base.data.byteLength;

    say('temperature colour table');
    const table = await fetch(SST_COLORMAP, { cache: 'no-store' });
    if (!table.ok) throw new Error(`NASA colour table: HTTP ${table.status}`);
    const decode = makeDecoder(parseColormap(await table.text()));

    const days: Trip['days'] = [];
    // NASA publishes a day or two late, so walk back from today until we have enough days.
    for (let back = 0; back < 10 && days.length < DAYS; back++) {
      const date = new Date(Date.now() - back * DAY_MS).toISOString().slice(0, 10);
      say(`temperature for ${dateLabel(date)}`);
      // A missing date can also show up as a blocked request, so one failure is not fatal.
      const grid = await fetchDay(date, decode, (n) => (bytes += n)).catch((e) => {
        if (back > 3) throw e;
        return null;
      });
      if (grid) days.push({ date, grid });
    }
    if (days.length < DAYS) throw new Error(`only ${days.length} of ${DAYS} days are available`);

    const next: Trip = { downloadedAt: Date.now(), bytes, days };
    await put('trip', next); // replaces the old download only now that everything arrived
    trip = next;
    day = 0;
    // The first time, reload so the map reads the saved copy instead of the web.
    if (!savedBase) return location.reload();
    stretch();
    void showStatus();
    showDay();
  } catch (e) {
    status.textContent = `Download failed (${e instanceof Error ? e.message : e}). ${trip ? 'Your previous download is still here.' : 'Try again.'}`;
    status.className = 'warn';
  } finally {
    button.disabled = false;
  }
}

/** Temperature under a point on the day being shown. */
function temperatureAt([lon, lat]: [number, number]) {
  const current = trip?.days[day];
  if (!current) return undefined;
  const { grid } = current;
  const col = Math.floor(lonToX(lon) - grid.x0);
  const row = Math.floor(latToY(lat) - grid.y0);
  if (col < 0 || col >= grid.width || row < 0 || row >= grid.height) return undefined;
  const t = grid.temps[row * grid.width + col];
  return Number.isNaN(t) ? undefined : `${t.toFixed(1)} °C on ${dateLabel(current.date)}`;
}

function wireNight() {
  const button = $('night');
  const set = (on: boolean) => {
    document.documentElement.classList.toggle('night', on);
    button.classList.toggle('on', on);
    localStorage.setItem('night', on ? '1' : '');
  };
  set(localStorage.getItem('night') === '1');
  button.addEventListener('click', () => set(!document.documentElement.classList.contains('night')));
}

function wireControls() {
  wireNight();
  const toggle = (box: string, ids: string[]) =>
    $<HTMLInputElement>(box).addEventListener('change', (e) => {
      const visibility = (e.target as HTMLInputElement).checked ? 'visible' : 'none';
      for (const id of ids) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visibility);
    });
  toggle('sst-on', ['sst']);
  toggle('breaks-on', ['breaks', 'breaks-casing']);
  toggle('seamarks-on', ['seamarks', 'seamark-names']);
  const opacity = (slider: string, apply: (v: number) => void) =>
    $<HTMLInputElement>(slider).addEventListener('input', (e) => apply(Number((e.target as HTMLInputElement).value)));
  opacity('sst-opacity', (v) => map.getLayer('sst') && map.setPaintProperty('sst', 'raster-opacity', v));
  opacity('breaks-opacity', (v) => {
    map.setPaintProperty('breaks', 'line-opacity', v);
    map.setPaintProperty('breaks-casing', 'line-opacity', v);
  });
  const redraw = (id: string, draw: (g: Grid) => void) => {
    const input = $<HTMLInputElement>(id);
    input.value = localStorage.getItem(id) ?? input.value;
    input.addEventListener('change', () => {
      localStorage.setItem(id, input.value);
      const current = trip?.days[day];
      if (current) draw(current.grid);
    });
  };
  redraw('strength', drawBreaks);
  redraw('levels', drawIsotherms);
  $('layers-button').addEventListener('click', () => ($('layers').hidden = !$('layers').hidden));
  $('download').addEventListener('click', () => void download());
}

wireControls();
stretch();
void showStatus();
map.on('load', () => {
  showDay();
  void startGps(map);
  void startMarks(map, temperatureAt);
});
