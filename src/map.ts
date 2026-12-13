// The chart: offline base map, temperature image, breaks, isotherms, seamarks, track and boat.
import * as maplibregl from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { PMTiles, Protocol, type Source } from 'pmtiles';
import { layers, namedFlavor } from '@protomaps/basemaps';
import { AREA, BASEMAP_URL, DATA } from './config';

maplibregl.setWorkerUrl(workerUrl);

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
const asset = (path: string) => new URL(path, document.baseURI).href;

/** Serve the base map from the downloaded copy if there is one, otherwise from the web. */
function addBasemapProtocol(saved: ArrayBuffer | undefined) {
  const protocol = new Protocol();
  const source: Source | string = saved
    ? { getKey: () => 'basemap', getBytes: async (o, n) => ({ data: saved.slice(o, o + n) }) }
    : asset(BASEMAP_URL);
  const archive = new PMTiles(source);
  protocol.add(archive);
  maplibregl.addProtocol('pmtiles', protocol.tile);
  return archive.source.getKey();
}

function style(key: string): maplibregl.StyleSpecification {
  const flavor = namedFlavor('dark');
  const base = (layers('base', flavor, { lang: 'en' }) as maplibregl.LayerSpecification[])
    // No icon sheet is bundled: drop icon-only layers, and show town names as plain text.
    .filter((l) => l.id !== 'pois' && !(l.type === 'symbol' && !l.layout?.['text-field']))
    .map((l) => {
      if (l.type !== 'symbol') return l;
      const { 'icon-image': _image, 'icon-size': _size, ...layout } = l.layout ?? {};
      return { ...l, layout };
    })
    // The sea comes from the background, so the temperature image can sit between it and the land.
    .map((l) => (l.id === 'water' ? { ...l, filter: ['!=', ['get', 'kind'], 'ocean'] } : l))
    .filter((l) => l.id !== 'background') as maplibregl.LayerSpecification[];
  const firstLabel = base.findIndex((l) => l.type === 'symbol');
  const geo = (data: GeoJSON.GeoJSON | string = EMPTY): maplibregl.SourceSpecification => ({ type: 'geojson', data });

  return {
    version: 8,
    glyphs: asset('fonts/') + '{fontstack}/{range}.pbf',
    sources: {
      base: {
        type: 'vector',
        url: `pmtiles://${key}`,
        attribution: '© OpenStreetMap, Protomaps · SST: NASA JPL MUR via NOAA ERDDAP',
      },
      breaks: geo(),
      isotherms: geo(),
      seamarks: geo(asset('seamarks.geojson')),
      track: geo(),
      waypoints: geo(),
    },
    layers: [
      { id: 'sea', type: 'background', paint: { 'background-color': '#0d2230' } },
      ...base.slice(0, firstLabel),
      { id: 'isotherms', type: 'line', source: 'isotherms', paint: { 'line-color': '#ffffff', 'line-width': 1.5, 'line-dasharray': [3, 2] } },
      {
        id: 'breaks-casing', type: 'line', source: 'breaks', layout: { 'line-cap': 'round' },
        paint: { 'line-color': '#000000', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 2.5, 12, 7] },
      },
      {
        id: 'breaks', type: 'line', source: 'breaks', layout: { 'line-cap': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1, 12, 3.5] },
      },
      ...base.slice(firstLabel),
      {
        id: 'seamarks', type: 'circle', source: 'seamarks', minzoom: 9,
        filter: ['in', ['get', 'type'], ['literal', [
          'rock', 'wreck', 'obstruction', 'marine_farm', 'harbour',
          'light_major', 'light_minor', 'buoy_lateral', 'buoy_cardinal', 'buoy_isolated_danger', 'buoy_safe_water',
          'buoy_special_purpose', 'beacon_lateral', 'beacon_cardinal', 'beacon_isolated_danger',
        ]]],
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 2, 13, 6],
          'circle-color': [
            'match', ['get', 'type'],
            ['rock', 'wreck', 'obstruction'], '#ff5d5d',
            ['light_major', 'light_minor'], '#ffe45c',
            'marine_farm', '#c79cff',
            '#7ee0a0',
          ],
          'circle-stroke-color': '#000000',
          'circle-stroke-width': 1,
        },
      },
      {
        id: 'seamark-names', type: 'symbol', source: 'seamarks', minzoom: 11,
        layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-offset': [0, 1], 'text-anchor': 'top' },
        paint: { 'text-color': '#cfe3ea', 'text-halo-color': '#000000', 'text-halo-width': 1 },
      },
      { id: 'track', type: 'line', source: 'track', paint: { 'line-color': '#ff9f1c', 'line-width': 2.5 } },
      {
        id: 'waypoints', type: 'circle', source: 'waypoints',
        paint: { 'circle-radius': 9, 'circle-color': '#ff3df0', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 },
      },
      {
        id: 'waypoint-names', type: 'symbol', source: 'waypoints',
        layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Medium'], 'text-size': 14, 'text-offset': [0, 1], 'text-anchor': 'top', 'text-allow-overlap': true },
        paint: { 'text-color': '#ffffff', 'text-halo-color': '#000000', 'text-halo-width': 1.5 },
      },
    ],
  };
}

export function createMap(saved: ArrayBuffer | undefined) {
  const key = addBasemapProtocol(saved);
  const map = new maplibregl.Map({
    container: 'map',
    style: style(key),
    bounds: [AREA.west, AREA.south, AREA.east, AREA.north],
    // The view can never leave the downloaded data, so there are no empty edges.
    maxBounds: [DATA.west, DATA.south, DATA.east, DATA.north],
    maxZoom: 13,
    dragRotate: false,
    pitchWithRotate: false,
    attributionControl: { compact: true },
  });
  map.touchZoomRotate.disableRotation();
  map.addControl(new maplibregl.ScaleControl({ unit: 'nautical' }), 'bottom-left');
  return map;
}
