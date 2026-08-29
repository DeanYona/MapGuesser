// A basemap that cannot show a name.
//
// Raster "no labels" basemaps are a promise you have to trust: CARTO now
// watermarks them without a key, and Esri's Canvas layers still bake in country,
// city and water names. So the basemap is built here from OpenFreeMap's keyless
// vector tiles (OpenMapTiles schema) with a style that declares no `symbol`
// layers whatsoever. No glyphs are ever requested, so no text can be drawn —
// the only names on screen are the ones the game reveals.

const SOURCE = 'https://tiles.openfreemap.org/planet';

// Credit for the game's own data, shown whatever the basemap is (including
// none). The tile source carries its own credit, below — keeping them separate
// stops the attribution bar from saying OpenStreetMap twice.
export const BASEMAP_ATTRIB =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

const TILE_ATTRIB =
  '<a href="https://openfreemap.org/">OpenFreeMap</a> ' +
  '<a href="https://www.openmaptiles.org/">OpenMapTiles</a>';

const PALETTE = {
  dark: {
    bg: '#12161c', water: '#0e2231', green: '#17241b', sand: '#221f18',
    building: '#1b212a', road: '#242b34', roadMajor: '#333c48', rail: '#262b33',
    border: '#39424f', boundaryOpacity: 0.7,
  },
  light: {
    bg: '#eeece7', water: '#c9dcea', green: '#e0e9da', sand: '#eae4d6',
    building: '#e4e0d8', road: '#fbfaf8', roadMajor: '#ffffff', rail: '#d8d4cc',
    border: '#c6c1b8', boundaryOpacity: 0.9,
  },
};

// Zoom -> line width ramps, so the network stays legible at every scale.
const MAJOR_WIDTH = ['interpolate', ['linear'], ['zoom'], 5, 0.5, 10, 1.4, 14, 3.5, 18, 12];
const MINOR_WIDTH = ['interpolate', ['linear'], ['zoom'], 11, 0.4, 14, 1.4, 18, 7];

export function labelFreeStyle(theme = 'dark') {
  const c = PALETTE[theme] ?? PALETTE.dark;

  return {
    version: 8,
    sources: { om: { type: 'vector', url: SOURCE, attribution: TILE_ATTRIB } },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': c.bg } },

      { id: 'landcover', type: 'fill', source: 'om', 'source-layer': 'landcover',
        filter: ['in', 'class', 'wood', 'grass', 'farmland', 'ice'],
        paint: { 'fill-color': c.green, 'fill-opacity': 0.55 } },

      { id: 'sand', type: 'fill', source: 'om', 'source-layer': 'landcover',
        filter: ['==', 'class', 'sand'],
        paint: { 'fill-color': c.sand, 'fill-opacity': 0.6 } },

      { id: 'park', type: 'fill', source: 'om', 'source-layer': 'park',
        paint: { 'fill-color': c.green, 'fill-opacity': 0.45 } },

      { id: 'water', type: 'fill', source: 'om', 'source-layer': 'water',
        filter: ['!=', 'brunnel', 'tunnel'],
        paint: { 'fill-color': c.water } },

      { id: 'waterway', type: 'line', source: 'om', 'source-layer': 'waterway',
        paint: { 'line-color': c.water, 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.5, 16, 3] } },

      { id: 'building', type: 'fill', source: 'om', 'source-layer': 'building', minzoom: 14,
        paint: { 'fill-color': c.building, 'fill-opacity': 0.7 } },

      { id: 'rail', type: 'line', source: 'om', 'source-layer': 'transportation', minzoom: 10,
        filter: ['==', 'class', 'rail'],
        paint: { 'line-color': c.rail, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.4, 16, 1.6] } },

      { id: 'road-minor', type: 'line', source: 'om', 'source-layer': 'transportation', minzoom: 11,
        filter: ['in', 'class', 'minor', 'service', 'track'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': c.road, 'line-width': MINOR_WIDTH } },

      { id: 'road-major', type: 'line', source: 'om', 'source-layer': 'transportation',
        filter: ['in', 'class', 'motorway', 'trunk', 'primary', 'secondary', 'tertiary'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': c.roadMajor, 'line-width': MAJOR_WIDTH } },

      { id: 'boundary', type: 'line', source: 'om', 'source-layer': 'boundary',
        filter: ['<=', 'admin_level', 4],
        paint: { 'line-color': c.border, 'line-opacity': c.boundaryOpacity, 'line-dasharray': [3, 2],
                 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.5, 10, 1.2] } },
    ],
  };
}

/** The guarantee this whole module exists for. */
export function isLabelFree(style) {
  return !style.layers.some(l => l.type === 'symbol') && !style.glyphs;
}
