// Map rendering, on MapLibre GL.
//
// Everything the player sees is drawn by the GPU from vector data: the basemap,
// and the target streets/places as GeoJSON layers on top. That is what makes
// zooming continuous — there are no fixed zoom steps to snap between and no
// thousands of canvas paths to redraw on every step.
//
// Target appearance is driven by *feature state*, so revealing a name is a
// state flip on one feature rather than a re-render of the whole layer.

import { labelFreeStyle, isLabelFree, BASEMAP_ATTRIB } from './basemap.js';

const COLOR = {
  unfound: '#6fa8ff',   // blue: still in play
  found: '#35d39a',
  missed: '#ff6b6b',
  selected: '#ffb020',
};
const BG = { dark: '#12161c', light: '#eeece7', blank: '#12161c' };
const MAX_LABELS = 160;
// How far a tap may miss a hairline street. Fingers are blunter than mice.
const CLICK_SLOP = matchMedia('(pointer: coarse)').matches ? 30 : 22;

/** Paint expression: pick a value by feature state, newest state winning. */
const byState = (selected, found, missed, base) => [
  'case',
  ['boolean', ['feature-state', 'selected'], false], selected,
  ['boolean', ['feature-state', 'found'], false], found,
  ['boolean', ['feature-state', 'missed'], false], missed,
  base,
];

export class MapView {
  constructor(container, { onTargetClick } = {}) {
    this.onTargetClick = onTargetClick;
    this.targets = [];
    this.mode = 'streets';
    this.theme = 'dark';
    this._appliedTheme = 'dark';
    this.labels = new Map();
    this.showLabels = true;
    this._ready = false;
    this._geojson = { lines: empty(), points: empty() };

    this.map = new maplibregl.Map({
      container,
      style: labelFreeStyle('dark'),
      center: [8, 30],
      zoom: 2,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      renderWorldCopies: true,
      fadeDuration: 120,
    });

    // A north-up map: rotation only ever disorients you in a naming game.
    this.map.touchZoomRotate.disableRotation();
    this.map.addControl(new maplibregl.AttributionControl({
      compact: true, customAttribution: BASEMAP_ATTRIB,
    }), 'bottom-right');
    this.map.addControl(new maplibregl.NavigationControl({
      showCompass: false, visualizePitch: false,
    }), 'bottom-left');

    this.map.on('style.load', () => { this._installLayers(); this._ready = true; });
    this.map.on('moveend', () => this.refreshLabels());
    this.map.on('click', e => this._onClick(e));
    this.map.on('mousemove', e => {
      this.map.getCanvas().style.cursor = this._hit(e.point) ? 'pointer' : '';
    });
  }

  /** True once the style is applied and the target layers exist. */
  get ready() { return !!this._ready; }

  get bbox() {
    const b = this.map.getBounds();
    return [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()];
  }

  // ── basemap ────────────────────────────────────────────────────────────

  setBasemap(name) {
    this.theme = name;
    const el = this.map.getContainer();
    if (el) el.style.background = BG[name] ?? BG.dark;
    if (name === this._appliedTheme) return;

    // Swapping the style before the first one has loaded leaves the map in
    // limbo, so a change requested during startup waits for load.
    const apply = () => {
      if (this.theme === this._appliedTheme) return;
      const style = this.theme === 'blank' ? blankStyle(BG.blank) : labelFreeStyle(this.theme);
      if (!isLabelFree(style)) throw new Error('basemap style would draw names');
      this._appliedTheme = this.theme;
      // Layers live in the style, so they are reinstalled by the style.load hook.
      this.map.setStyle(style, { diff: false });
    };
    if (this.map.isStyleLoaded()) apply(); else this.map.once('load', apply);
  }

  /** (Re)create the target layers — also runs after any basemap change. */
  _installLayers() {
    if (this.map.getSource('targets')) return;

    this.map.addSource('targets', { type: 'geojson', data: this._geojson.lines });
    this.map.addSource('places', { type: 'geojson', data: this._geojson.points });

    // Streets. Width scales with zoom, with the road's importance, and with
    // state. A "zoom" expression has to stay top-level, so the state multiplier
    // is folded into each interpolation stop rather than wrapping the whole.
    const wide = byState(2, 1.5, 1.3, 1);
    this.map.addLayer({
      id: 'targets-line',
      type: 'line',
      source: 'targets',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': byState(COLOR.selected, COLOR.found, COLOR.missed, COLOR.unfound),
        'line-opacity': byState(1, 1, 0.95, 0.9),
        'line-width': ['interpolate', ['linear'], ['zoom'],
          8, ['*', ['get', 'w'], 0.45, wide],
          12, ['*', ['get', 'w'], 0.9, wide],
          16, ['*', ['get', 'w'], 2.4, wide],
          19, ['*', ['get', 'w'], 7, wide]],
      },
    });

    const big = byState(1.5, 1.15, 1, 1);
    this.map.addLayer({
      id: 'targets-point',
      type: 'circle',
      source: 'places',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'],
          6, ['*', ['get', 'r'], 0.5, big],
          11, ['*', ['get', 'r'], 1, big],
          16, ['*', ['get', 'r'], 1.8, big]],
        'circle-color': byState('#8a5c00', '#14503c', '#4d1f1f', '#2c343f'),
        'circle-stroke-width': 2,
        'circle-stroke-color': byState(COLOR.selected, COLOR.found, COLOR.missed, COLOR.unfound),
        'circle-opacity': 0.92,
      },
    });

    for (const t of this.targets) this._pushState(t);
    this.refreshLabels();
  }

  // ── targets ────────────────────────────────────────────────────────────

  clearTargets() {
    this.targets = [];
    this._geojson = { lines: empty(), points: empty() };
    this._setData();
    this._clearLabels();
  }

  setTargets(targets, mode) {
    this.targets = targets;
    this.mode = mode;
    this._clearLabels();

    const lines = empty();
    const points = empty();
    targets.forEach((t, i) => {
      t._fid = i + 1;                    // feature-state needs a numeric id
      if (mode === 'streets') {
        lines.features.push({
          type: 'Feature',
          id: t._fid,
          properties: { w: weightFor(t) },
          geometry: { type: 'MultiLineString', coordinates: t.lines.map(toLngLats) },
        });
      } else {
        points.features.push({
          type: 'Feature',
          id: t._fid,
          properties: { r: radiusFor(t) },
          geometry: { type: 'Point', coordinates: [t.point[1], t.point[0]] },
        });
      }
    });

    this._geojson = { lines, points };
    this._setData();
    for (const t of targets) this._pushState(t);
  }

  _setData() {
    if (!this.map.getSource('targets')) return;
    this.map.getSource('targets').setData(this._geojson.lines);
    this.map.getSource('places').setData(this._geojson.points);
  }

  _pushState(t) {
    if (!t._fid || !this.map.getSource('targets')) return;
    const source = t.kind === 'street' ? 'targets' : 'places';
    this.map.setFeatureState({ source, id: t._fid }, {
      found: !!t.found, missed: !!t.missed, selected: !!t._selected,
    });
  }

  /** Re-style one target after its state changed. */
  update(t, { highlight = false } = {}) {
    if (!t) return;
    t._selected = highlight;
    this._pushState(t);
    this.refreshLabels();
  }

  revealAll(targets) {
    for (const t of targets) {
      if (!t.found) t.missed = true;
      t._selected = false;
      this._pushState(t);
    }
    this.refreshLabels();
  }

  // ── interaction ────────────────────────────────────────────────────────

  /** The target nearest a screen point, within CLICK_SLOP pixels. */
  _hit(point) {
    if (!this.targets.length || !this.map.getLayer('targets-line')) return null;
    const box = [
      [point.x - CLICK_SLOP, point.y - CLICK_SLOP],
      [point.x + CLICK_SLOP, point.y + CLICK_SLOP],
    ];
    const layers = ['targets-line', 'targets-point'].filter(l => this.map.getLayer(l));
    const feats = this.map.queryRenderedFeatures(box, { layers });
    if (!feats.length) return null;

    const byFid = new Map(this.targets.map(t => [t._fid, t]));
    let best = null;
    let bestDist = Infinity;
    for (const f of feats) {
      const t = byFid.get(f.id);
      if (!t) continue;
      const d = this._screenDistance(f.geometry, point);
      // On a tie an unnamed feature beats one that is already done.
      if (d < bestDist || (d === bestDist && best?.found && !t.found)) {
        bestDist = d;
        best = t;
      }
    }
    return best;
  }

  _screenDistance(geometry, point) {
    const lines = geometry.type === 'MultiLineString' ? geometry.coordinates
                : geometry.type === 'LineString' ? [geometry.coordinates]
                : null;
    if (!lines) {
      const p = this.map.project(geometry.coordinates);
      return Math.hypot(p.x - point.x, p.y - point.y);
    }
    let best = Infinity;
    for (const line of lines) {
      let prev = null;
      for (const c of line) {
        const p = this.map.project(c);
        if (prev) best = Math.min(best, segmentDistance(point, prev, p));
        prev = p;
      }
      if (line.length === 1) best = Math.min(best, Math.hypot(prev.x - point.x, prev.y - point.y));
    }
    return best;
  }

  _onClick(e) {
    const t = this._hit(e.point);
    if (t) this.onTargetClick?.(t);
  }

  // ── camera ─────────────────────────────────────────────────────────────

  fitBbox(bbox, { animate = true } = {}) {
    this.map.fitBounds([[bbox[1], bbox[0]], [bbox[3], bbox[2]]], {
      padding: 30, animate, duration: 600,
    });
  }

  boundsOf(t) {
    if (t.kind !== 'street') {
      return [[t.point[1], t.point[0]], [t.point[1], t.point[0]]];
    }
    let s = Infinity, w = Infinity, n = -Infinity, e = -Infinity;
    for (const line of t.lines) {
      for (const [lat, lng] of line) {
        if (lat < s) s = lat;
        if (lat > n) n = lat;
        if (lng < w) w = lng;
        if (lng > e) e = lng;
      }
    }
    return [[w, s], [e, n]];
  }

  /**
   * Bring a target into view without throwing the player's bearings away:
   * never zooms in past where they already are, only out far enough to fit,
   * and keeps it clear of the HUD.
   */
  ensureVisible(target, { force = false, maxZoom = 15 } = {}) {
    if (!target?.point) return;
    const b = this.boundsOf(target);
    const view = this.map.getBounds();
    const inside = b[0][0] >= view.getWest() && b[1][0] <= view.getEast() &&
                   b[0][1] >= view.getSouth() && b[1][1] <= view.getNorth();
    if (inside && !force) return;
    if (inside && force && this._comfortablyVisible(b)) return;

    const camera = this.map.cameraForBounds([b[0], b[1]], { padding: 80 });
    const zoom = Math.min(camera?.zoom ?? this.map.getZoom(), maxZoom,
                          Math.max(this.map.getZoom(), 11));
    this.map.easeTo({
      center: camera?.center ?? [target.point[1], target.point[0]],
      zoom,
      offset: [0, -70],          // sit above the answer panel
      duration: 600,
    });
  }

  /** Is the feature inside the comfortable middle of the screen? */
  _comfortablyVisible([[w, s], [e, n]]) {
    const size = this.map.getContainer().getBoundingClientRect();
    const a = this.map.project([w, n]);
    const b = this.map.project([e, s]);
    const margin = 60;
    return a.x > margin && b.x < size.width - margin &&
           a.y > margin && b.y < size.height - 220;
  }

  focus(target) { this.ensureVisible(target, { force: true }); }

  highlight(target, previous) {
    if (previous) this.update(previous);
    if (!target) return;
    this.update(target, { highlight: true });
    this.ensureVisible(target, { force: true });
  }

  // ── labels ─────────────────────────────────────────────────────────────

  setLabelsVisible(on) {
    this.showLabels = on;
    this.refreshLabels();
  }

  _clearLabels() {
    for (const marker of this.labels.values()) marker.remove();
    this.labels.clear();
  }

  /**
   * Revealed names are DOM markers, never map symbols: the basemap style has no
   * symbol layers and fetches no glyphs, so the only text that can appear is
   * text this game put there.
   */
  refreshLabels() {
    const view = this.map.getBounds();
    const wanted = new Map();
    if (this.showLabels) {
      const visible = this.targets
        .filter(t => (t.found || t.missed) && t.point &&
                     view.contains([t.point[1], t.point[0]]))
        .sort((a, b) => a.points - b.points);
      for (const t of visible.slice(0, MAX_LABELS)) wanted.set(t.id, t);
    }

    for (const [id, marker] of this.labels) {
      if (!wanted.has(id)) { marker.remove(); this.labels.delete(id); }
    }
    for (const [id, t] of wanted) {
      if (this.labels.has(id)) continue;
      const el = document.createElement('div');
      el.className = 'lbl-tip' + (t.missed ? ' miss' : '');
      el.textContent = t.name;
      const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([t.point[1], t.point[0]])
        .addTo(this.map);
      this.labels.set(id, marker);
    }
  }

  /** Floating "+12" over a target. */
  popScore(target, text) {
    if (!target?.point) return;
    const p = this.map.project([target.point[1], target.point[0]]);
    const el = document.createElement('div');
    el.className = 'score-pop';
    el.textContent = text;
    el.style.left = `${p.x}px`;
    el.style.top = `${p.y}px`;
    this.map.getContainer().appendChild(el);
    setTimeout(() => el.remove(), 1200);
  }
}

// ── helpers ──────────────────────────────────────────────────────────────

const empty = () => ({ type: 'FeatureCollection', features: [] });
const toLngLats = line => line.map(([lat, lng]) => [lng, lat]);

function blankStyle(bg) {
  return { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': bg } }] };
}

function segmentDistance(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  let t = len ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / len : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function weightFor(t) {
  return { motorway: 4, trunk: 4, primary: 3.5, secondary: 3, tertiary: 2.5 }[t.cls] ?? 2;
}

function radiusFor(t) {
  return { city: 8, town: 6, village: 4.5, suburb: 5, hamlet: 3.5 }[t.cls] ?? 3;
}
