// Live position, heading, screen wake lock and the day's track.
import * as maplibregl from 'maplibre-gl';
import { get, put, type TrackPoint } from './store';

const $ = (id: string) => document.getElementById(id)!;
const metres = (a: [number, number, ...number[]], b: [number, number, ...number[]]) =>
  Math.hypot((b[1] - a[1]) * 111_195, (b[0] - a[0]) * 111_195 * Math.cos((a[1] * Math.PI) / 180));
const degMin = (v: number, pos: string, neg: string) => {
  const abs = Math.abs(v);
  const deg = Math.floor(abs);
  return `${deg}° ${((abs - deg) * 60).toFixed(3)}′ ${v >= 0 ? pos : neg}`;
};
const trackKey = () => `track:${new Date().toLocaleDateString('en-CA')}`;

export async function startGps(map: maplibregl.Map) {
  const el = document.createElement('div');
  el.className = 'boat';
  el.innerHTML = '<svg viewBox="-12 -12 24 24"><circle r="6"/><path d="M0 -11 L5 -3 L-5 -3 Z"/></svg>';
  const marker = new maplibregl.Marker({ element: el, rotationAlignment: 'map' });
  let key = trackKey();
  let track: TrackPoint[] = (await get<TrackPoint[]>(key)) ?? [];
  let here: [number, number] | undefined;
  let compass: number | undefined;
  let course: number | undefined;
  let shown = false;

  const drawTrack = () =>
    (map.getSource('track') as maplibregl.GeoJSONSource).setData({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: track.map(([lon, lat]) => [lon, lat]) },
    });
  const drawHeading = () => {
    const heading = course ?? compass;
    el.classList.toggle('no-heading', heading === undefined);
    marker.setRotation(heading ?? 0);
  };
  drawTrack();

  if (!navigator.geolocation) $('gps').textContent = 'No GPS in this browser';
  else
    navigator.geolocation.watchPosition(
      ({ coords, timestamp }) => {
        here = [coords.longitude, coords.latitude];
        const speed = coords.speed ?? 0;
        // Course over ground only means something while moving.
        course = speed > 0.7 && coords.heading !== null && !Number.isNaN(coords.heading) ? coords.heading : undefined;
        marker.setLngLat(here);
        if (!shown) marker.addTo(map);
        shown = true;
        drawHeading();
        $('gps').textContent =
          `${degMin(coords.latitude, 'N', 'S')}  ${degMin(coords.longitude, 'E', 'W')}  ·  ` +
          `SOG ${(speed * 1.94384).toFixed(1)} kn  ·  COG ${course === undefined ? '—' : `${Math.round(course)}°`}  ·  ±${Math.round(coords.accuracy)} m`;
        if (trackKey() !== key) {
          key = trackKey();
          track = [];
        }
        const last = track[track.length - 1];
        const point: TrackPoint = [here[0], here[1], timestamp];
        if (coords.accuracy < 50 && (!last || metres(last, point) > 20)) {
          track.push(point);
          drawTrack();
          void put(key, track);
        }
      },
      (err) => {
        $('gps').textContent = err.code === err.PERMISSION_DENIED ? 'Location is turned off for this app' : 'Waiting for GPS…';
      },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 },
    );

  const onOrientation = (e: DeviceOrientationEvent & { webkitCompassHeading?: number }) => {
    if (e.webkitCompassHeading === undefined) return;
    compass = (e.webkitCompassHeading + (screen.orientation?.angle ?? 0)) % 360;
    drawHeading();
  };
  let compassAsked = false;
  /** iPadOS only gives compass access after a tap. */
  const askCompass = async () => {
    if (compassAsked) return;
    compassAsked = true;
    const api = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
    if (api.requestPermission && (await api.requestPermission().catch(() => 'denied')) !== 'granted') return;
    window.addEventListener('deviceorientation', onOrientation);
  };

  $('centre').addEventListener('click', () => {
    void askCompass();
    if (here) map.easeTo({ center: here, zoom: Math.max(map.getZoom(), 10) });
    else $('gps').textContent = 'No GPS position yet';
  });

  let wanted = false;
  let lock: WakeLockSentinel | undefined;
  const awake = $('awake') as HTMLButtonElement;
  const paint = () => {
    awake.classList.toggle('on', !!lock && !lock.released);
    awake.textContent = lock && !lock.released ? 'Screen stays on' : 'Keep screen on';
  };
  const acquire = async () => {
    try {
      lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', paint);
    } catch {
      $('gps').textContent = 'This iPad would not keep the screen on; set Auto-Lock to Never';
    }
    paint();
  };
  awake.addEventListener('click', () => {
    void askCompass();
    wanted = !(lock && !lock.released);
    if (wanted) void acquire();
    else void lock?.release();
  });
  document.addEventListener('visibilitychange', () => {
    if (wanted && document.visibilityState === 'visible') void acquire();
  });
}
