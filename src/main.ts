import type * as maplibregl from 'maplibre-gl';
import { registerSW } from 'virtual:pwa-register';
import './style.css';
import { BASEMAP_URL, BASEMAP_VERSION, DAYS } from './config';
import { BREAKS_VERSION, detectBreaks, type BreakCollection } from './breaks';
import { isotherm, smooth } from './fronts';
import { createMap } from './map';
import { startGps } from './gps';
import { startMarks } from './marks';
import { fetchGrid, latestTime } from './noaa';
import { toCelsius, toLonLat, underCoast, valueAt, visibleRange, type Grid } from './sst';
import { PALETTE, SstLayer } from './sstLayer';
import { get, put, type Trip } from './store';

registerSW({ immediate: true });

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const DAY_MS = 86_400_000;
const dateLabel = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-NZ', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

const saved = await get<Trip>('trip');
let trip = saved?.format === 2 ? saved : undefined;
let day = 0;
const savedBase = await get<{ version: string; data: ArrayBuffer }>('basemap');
const map = createMap(savedBase?.data);
const sstLayer = new SstLayer();

/** Stretch the colours to the water on screen. */
function stretch() {
  const current = trip?.days[day];
  if (!current) return;
  const b = map.getBounds();
  const range = visibleRange(current.grid, { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() });
  if (!range) return;
  sstLayer.setRange(range);
  $('legend').hidden = false;
  $('ramp').style.background = `linear-gradient(90deg, ${PALETTE.join(',')})`;
  $('lo').textContent = `${range[0].toFixed(1)}°`;
  $('mid').textContent = `${((range[0] + range[1]) / 2).toFixed(1)} °C`;
  $('hi').textContent = `${range[1].toFixed(1)}°`;
}

function paintSst(grid: Grid) {
  sstLayer.setData(grid, underCoast(toCelsius(grid), grid.width, grid.height));
  stretch();
}

type Day = NonNullable<typeof trip>['days'][number];

/** Days saved by an earlier version have no break lines yet, or out-of-date ones. */
async function ensureBreaks() {
  if (!trip || trip.days.every((d) => d.breaksVersion === BREAKS_VERSION)) return;
  for (const d of trip.days) {
    d.breaks = detectBreaks(d.grid);
    d.breaksVersion = BREAKS_VERSION;
  }
  await put('trip', trip);
}

const strength = () => $<HTMLSelectElement>('strength').value;
const shown = (kind: string) => strength() === 'all' || kind === 'strong' || (strength() === 'medium' && kind === 'medium');

function filterBreaks() {
  const filter: maplibregl.FilterSpecification | null =
    strength() === 'all' ? null : strength() === 'strong' ? ['==', ['get', 'class'], 'strong'] : ['!=', ['get', 'class'], 'weak'];
  for (const id of ['breaks', 'breaks-casing']) map.setFilter(id, filter);
  labelBreaks();
}

/** One label for each strong break, in the middle of the part of it that is on screen. */
function labelBreaks() {
  const lines: BreakCollection['features'] = trip?.days[day]?.breaks?.features ?? [];
  const { clientWidth: width, clientHeight: height } = map.getContainer();
  const features: GeoJSON.Feature[] = [];
  for (const line of lines) {
    if (line.properties.class !== 'strong' || !shown('strong')) continue;
    const visible = line.geometry.coordinates.filter((c) => {
      const p = map.project(c as [number, number]);
      // Stay clear of the bars along the top and bottom.
      return p.x > 40 && p.x < width - 40 && p.y > 100 && p.y < height - 110;
    });
    if (!visible.length) continue;
    features.push({
      type: 'Feature',
      properties: { label: `+${line.properties.jump.toFixed(1)}°` },
      geometry: { type: 'Point', coordinates: visible[visible.length >> 1] },
    });
  }
  (map.getSource('break-labels') as maplibregl.GeoJSONSource).setData({ type: 'FeatureCollection', features });
}

function drawBreaks(breaks: Day['breaks']) {
  (map.getSource('breaks') as maplibregl.GeoJSONSource).setData(breaks ?? { type: 'FeatureCollection', features: [] });
  filterBreaks();
}

function drawIsotherms(grid: Grid) {
  const levels = $<HTMLInputElement>('levels').value.split(/[,\s]+/).map(Number).filter((n) => n > 0);
  const soft = levels.length ? smooth(toCelsius(grid), grid.width, grid.height, 1.5) : undefined;
  (map.getSource('isotherms') as maplibregl.GeoJSONSource).setData({
    type: 'FeatureCollection',
    features: levels.map((level) => ({
      type: 'Feature',
      properties: { label: `${level}°` },
      geometry: {
        type: 'MultiLineString',
        coordinates: isotherm(soft!, grid.width, grid.height, level).map((l) => l.map(([x, y]) => toLonLat(grid, x, y))),
      },
    })),
  });
}

function showDay() {
  const current = trip?.days[day];
  document.querySelectorAll<HTMLButtonElement>('#days button').forEach((b, i) => b.classList.toggle('on', i === day));
  $('date').textContent = current ? `Sea temperature: ${dateLabel(current.date)}` : 'No temperature data yet';
  if (!current) return;
  paintSst(current.grid);
  drawBreaks(current.breaks);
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
    status.textContent = saved ? 'This update stores real temperatures. Tap “Download for trip” again.' : 'Not ready for offline. Tap “Download for trip” while you have internet.';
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

    say('the latest date from NOAA');
    const newest = Date.parse(await latestTime());
    const days: Trip['days'] = [];
    for (let back = 0; back < DAYS; back++) {
      const time = new Date(newest - back * DAY_MS).toISOString().replace('.000Z', 'Z');
      const date = time.slice(0, 10);
      say(`temperature for ${dateLabel(date)} (${back + 1} of ${DAYS})`);
      const grid = await fetchGrid(time);
      bytes += grid.values.byteLength;
      say(`break lines for ${dateLabel(date)}`);
      days.push({ date, grid, breaks: detectBreaks(grid), breaksVersion: BREAKS_VERSION });
    }

    const next: Trip = { format: 2, downloadedAt: Date.now(), bytes, days };
    await put('trip', next); // replaces the old download only now that everything arrived
    trip = next;
    day = 0;
    // The first time, reload so the map reads the saved copy instead of the web.
    if (!savedBase) return location.reload();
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
  const t = current && valueAt(current.grid, lon, lat);
  return current && t !== undefined ? `${t.toFixed(2)} °C on ${dateLabel(current.date)}` : undefined;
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

const applySstOpacity = () =>
  sstLayer.setOpacity($<HTMLInputElement>('sst-on').checked ? Number($<HTMLInputElement>('sst-opacity').value) : 0);

function wireControls() {
  wireNight();
  const toggle = (box: string, ids: string[]) =>
    $<HTMLInputElement>(box).addEventListener('change', (e) => {
      const visibility = (e.target as HTMLInputElement).checked ? 'visible' : 'none';
      for (const id of ids) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visibility);
    });
  $<HTMLInputElement>('sst-on').addEventListener('change', applySstOpacity);
  toggle('breaks-on', ['breaks', 'breaks-casing', 'break-labels']);
  toggle('seamarks-on', ['seamarks', 'seamark-names']);
  const opacity = (slider: string, apply: (v: number) => void) =>
    $<HTMLInputElement>(slider).addEventListener('input', (e) => apply(Number((e.target as HTMLInputElement).value)));
  opacity('sst-opacity', applySstOpacity);
  opacity('breaks-opacity', (v) => {
    map.setPaintProperty('breaks', 'line-opacity', v);
    map.setPaintProperty('breaks-casing', 'line-opacity', 0.7 * v);
    map.setPaintProperty('break-labels', 'text-opacity', v);
    map.setPaintProperty('break-labels', 'icon-opacity', v);
  });
  const remembered = (id: string, apply: () => void) => {
    const input = $<HTMLInputElement | HTMLSelectElement>(id);
    input.value = localStorage.getItem(`setting-${id}`) ?? input.value;
    input.addEventListener('change', () => {
      localStorage.setItem(`setting-${id}`, input.value);
      apply();
    });
  };
  remembered('strength', filterBreaks);
  remembered('levels', () => {
    const current = trip?.days[day];
    if (current) drawIsotherms(current.grid);
  });
  $('layers-button').addEventListener('click', () => ($('layers').hidden = !$('layers').hidden));
  $('download').addEventListener('click', () => void download());
}

wireControls();
void showStatus();
map.on('load', async () => {
  // Above the sea colour, below the land.
  map.addLayer(sstLayer, map.getStyle().layers[1].id);
  map.on('moveend', () => {
    stretch();
    labelBreaks();
  });
  await ensureBreaks();
  showDay();
  void startGps(map);
  void startMarks(map, temperatureAt);
});
