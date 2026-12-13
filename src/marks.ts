// Tap for distance and bearing, long-press for a waypoint, and GPX export.
import * as maplibregl from 'maplibre-gl';
import { bearing, degMin, distanceNm, toGpx, type LonLat, type Waypoint } from './geo';
import { boatPosition } from './gps';
import { get, keys, put, type TrackPoint } from './store';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '') => {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
};
const fromBoat = (to: LonLat) => {
  const boat = boatPosition();
  return boat ? `${distanceNm(boat, to).toFixed(2)} nm · ${Math.round(bearing(boat, to)) % 360}°T from you` : 'No GPS position yet';
};

export async function startMarks(map: maplibregl.Map, temperatureAt: (at: LonLat) => string | undefined) {
  let waypoints = (await get<Waypoint[]>('waypoints')) ?? [];
  let popup: maplibregl.Popup | undefined;

  const draw = () =>
    (map.getSource('waypoints') as maplibregl.GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: waypoints.map((w) => ({
        type: 'Feature',
        properties: { id: w.id, name: w.name },
        geometry: { type: 'Point', coordinates: [w.lon, w.lat] },
      })),
    });
  const save = async (next: Waypoint[]) => {
    await put('waypoints', next);
    waypoints = next;
    draw();
  };
  draw();

  const show = (at: LonLat, content: HTMLElement[]) => {
    popup?.remove();
    const box = el('div');
    box.append(...content, el('div', fromBoat(at)), el('div', `${degMin(at[1], 'N', 'S')}  ${degMin(at[0], 'E', 'W')}`));
    popup = new maplibregl.Popup({ maxWidth: '320px', focusAfterOpen: false }).setLngLat(at).setDOMContent(box).addTo(map);
  };

  const showWaypoint = (w: Waypoint) => {
    const name = el('input');
    name.value = w.name;
    name.setAttribute('aria-label', 'Waypoint name');
    name.onchange = () => void save(waypoints.map((o) => (o.id === w.id ? { ...o, name: name.value.trim() || o.name } : o)));
    const remove = el('button', 'Delete');
    remove.onclick = () => {
      // Two taps, so a wet screen cannot delete a mark by accident.
      if (remove.textContent === 'Delete') return void (remove.textContent = 'Tap again to delete');
      popup?.remove();
      void save(waypoints.filter((o) => o.id !== w.id));
    };
    show([w.lon, w.lat], [name, remove]);
  };

  const dropWaypoint = async ({ lng, lat }: maplibregl.LngLat) => {
    let n = waypoints.length + 1;
    while (waypoints.some((w) => w.name === `WP${n}`)) n++;
    const w: Waypoint = { id: crypto.randomUUID(), name: `WP${n}`, lon: lng, lat, time: Date.now() };
    await save([...waypoints, w]);
    showWaypoint(w);
  };

  // iPadOS sends no "contextmenu" event for a long press, so time the touch ourselves.
  let timer: number | undefined;
  let start: maplibregl.Point | undefined;
  let longPressed = false;
  const cancel = () => window.clearTimeout(timer);
  map.on('touchstart', (e) => {
    cancel();
    longPressed = false;
    if (e.originalEvent.touches.length !== 1) return;
    start = e.point;
    const at = e.lngLat;
    timer = window.setTimeout(() => {
      longPressed = true;
      void dropWaypoint(at);
    }, 650);
  });
  map.on('touchmove', (e) => {
    if (start && e.point.dist(start) > 12) cancel();
  });
  map.on('touchend', (e) => {
    cancel();
    // Stop the lift-off from also counting as a tap, which would close the new popup.
    if (longPressed) e.originalEvent.preventDefault();
  });
  map.on('touchcancel', cancel);
  // Right-click on a computer.
  map.on('contextmenu', (e) => {
    if (!longPressed) void dropWaypoint(e.lngLat);
  });

  map.on('click', (e) => {
    if (longPressed) return void (longPressed = false);
    const { x, y } = e.point;
    const hit = map.queryRenderedFeatures([[x - 22, y - 22], [x + 22, y + 22]], { layers: ['waypoints'] })[0];
    const w = hit && waypoints.find((o) => o.id === hit.properties.id);
    if (w) return showWaypoint(w);
    const at: LonLat = [e.lngLat.lng, e.lngLat.lat];
    const line = map.queryRenderedFeatures([[x - 14, y - 14], [x + 14, y + 14]], { layers: ['breaks', 'break-labels'].filter((id) => map.getLayer(id)) })
      .find((f) => f.layer.id === 'breaks');
    if (line) {
      const { jump, warm, cold } = line.properties;
      return show(at, [
        el('strong', `Break +${Number(jump).toFixed(1)}°`),
        el('div', `Warm side ${Number(warm).toFixed(1)} °C · cold side ${Number(cold).toFixed(1)} °C`),
      ]);
    }
    const temp = temperatureAt(at);
    show(at, temp ? [el('strong', temp)] : []);
  });

  // The file is built before the tap, because iPadOS only allows sharing straight from a tap.
  const button = document.getElementById('export') as HTMLButtonElement;
  const note = document.getElementById('export-note')!;
  button.onclick = async () => {
    if (button.dataset.ready !== 'yes') {
      const tracks = [];
      for (const key of await keys('track:')) tracks.push({ name: `Track ${key.slice(6)}`, points: (await get<TrackPoint[]>(key)) ?? [] });
      const points = tracks.filter((t) => t.points.length > 1).length;
      if (!waypoints.length && !points) return void (note.textContent = 'No waypoints or track to export yet.');
      const name = `breakline-${new Date().toLocaleDateString('en-CA')}.gpx`;
      file = new File([toGpx(waypoints, tracks)], name, { type: 'application/gpx+xml' });
      note.textContent = `${waypoints.length} waypoint(s), ${points} day(s) of track.`;
      button.dataset.ready = 'yes';
      button.textContent = 'Save GPX file';
      return;
    }
    reset();
    if (navigator.canShare?.({ files: [file!] })) {
      await navigator.share({ files: [file!] }).catch(() => {});
    } else {
      const link = el('a');
      link.href = URL.createObjectURL(file!);
      link.download = file!.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    }
  };
  let file: File | undefined;
  const reset = () => {
    button.dataset.ready = '';
    button.textContent = 'Export GPX';
  };
  // Closing the panel throws the prepared file away, so it is never out of date.
  document.getElementById('layers-button')!.addEventListener('click', () => {
    reset();
    note.textContent = '';
  });
}
