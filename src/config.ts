export const AREA = { west: 171.5, south: -39, east: 179, north: -33 };

// NASA GIBS: MUR sea-surface temperature (checked against the capabilities document, 13 Dec 2026).
export const SST_LAYER = 'GHRSST_L4_MUR_Sea_Surface_Temperature';
export const SST_ZOOM = 7;
/** One picture of any box. (NASA's tile service returns 404 for the column east of 177.2°, so tiles are not used.) */
export const SST_WMS = 'https://gibs.earthdata.nasa.gov/wms/epsg3857/best/wms.cgi';
export const SST_COLORMAP = 'https://gibs.earthdata.nasa.gov/colormaps/v1.3/GHRSST_Sea_Surface_Temperature.xml';

export const BASEMAP_URL = 'basemap.pmtiles';
export const BASEMAP_VERSION = '20261212';
export const DAYS = 3;
