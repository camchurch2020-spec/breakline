# Breakline

Sea temperature, temperature breaks and your GPS position on an iPad, working with no reception. **Not for navigation.**

App: https://camchurch2020-spec.github.io/breakline/

## Put it on the iPad (once)
1. Open the link above in **Safari**.
2. Share button → **Add to Home Screen** → Add.
3. Open **Breakline from the home screen**. It keeps its own storage, separate from Safari.
4. Allow location when asked.

## Before every trip (needs internet)
1. Open Breakline from the home screen.
2. Tap **Download for trip** and wait for **✓ Ready for offline**. The first time is about 35 MB (map and temperatures); after that about 4 MB.

Tap **Centre on me** once to allow the compass, and **Keep screen on** while fishing. A locked screen stops the GPS and the track.

## On the water
- **Tap** the chart: temperature, distance and true bearing from you.
- **Press and hold**: drop a waypoint. Tap it to rename or delete it.
- **Layers → Night mode** dims the screen.
- **Layers → Export GPX → Save GPX file** shares your waypoints and tracks, for Files, AirDrop or your chartplotter.

## Test it offline
Flight mode on → close the app completely (swipe it away) → reopen from the home screen. The map, three days of temperature and the breaks should all be there.

## What the data is
- Temperature: NASA JPL MUR values from NOAA ERDDAP, daily, 0.01° (about 1 km), **about 2 days behind**. It fills cloud gaps, so it is smoothed.
- NOAA's server only allows a browser to read it by running a small script from NOAA. The app does that in a sealed frame with no access to your saved data.
- Breaks: worked out in the app from that temperature when you download. The figure on a line is the warm side minus the cold side, each about 8 km out. Strong is 1 °C or more, medium 0.5–1 °C. Lines under 3 nm are dropped. Sharp or weak fronts can be softened or missed.
- Map and seamarks: © OpenStreetMap contributors (ODbL), map tiles by Protomaps. Seamarks are not an official chart.

## Change the app
```bash
npm install
```
```bash
npm test
```
```bash
npm run deploy
```
Refresh the seamarks with `node scripts/seamarks.mjs`. The full spec and its Python work are on the local `full-version` branch.
