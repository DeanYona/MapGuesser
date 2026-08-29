// Fetching and parsing OpenStreetMap data through the Overpass API.

import { normalize, stripGeneric, midpoint } from './util.js';
import { classesFor, pointsFor, tierOf } from './levels.js';

// Public Overpass mirrors, in preference order. Every one of these was checked
// to send CORS headers — several popular mirrors do not, and fail instantly in
// a browser however healthy they look from curl.
const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.osm.ch/api/interpreter',
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

const memCache = new Map();

/** Extra tags that may hold a name a player could legitimately type. */
const ALT_TAG = /^(alt_name|int_name|short_name|official_name|loc_name|name:[a-z]{2,3}(-[A-Za-z]+)?)$/;

function buildQuery(mode, level, bbox) {
  const [s, w, n, e] = bbox.map(v => v.toFixed(6));
  const box = `${s},${w},${n},${e}`;
  const cls = classesFor(mode, level).join('|');

  if (mode === 'streets') {
    return `[out:json][timeout:120];
way["highway"~"^(${cls})$"]["name"](${box});
out geom;`;
  }
  return `[out:json][timeout:120];
(
  node["place"~"^(${cls})$"]["name"](${box});
  way["place"~"^(${cls})$"]["name"](${box});
  relation["place"~"^(${cls})$"]["name"](${box});
);
out center;`;
}

// Overpass computes the whole answer before sending a byte, so a heavy query
// can legitimately sit silent for half a minute.
const CONNECT_TIMEOUT = 45000;
const STALL_TIMEOUT = 30000;     // …or has stopped sending mid-download

/**
 * POST a query to the first mirror that answers.
 * Overpass mirrors routinely accept a connection and then never reply, so every
 * attempt is bounded: `CONNECT_TIMEOUT` for the first byte, then `STALL_TIMEOUT`
 * between chunks, before falling through to the next mirror.
 */
async function runQuery(query, { onProgress, onStatus, signal } = {}) {
  let lastErr;
  for (const url of ENDPOINTS) {
    const host = url.split('/')[2];
    const ctrl = new AbortController();
    const cancel = () => ctrl.abort();
    signal?.addEventListener('abort', cancel);
    let timer = setTimeout(cancel, CONNECT_TIMEOUT);

    try {
      onStatus?.(`Asking ${host}…`);
      const res = await fetch(url, {
        method: 'POST',
        body: 'data=' + encodeURIComponent(query),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`${host} returned HTTP ${res.status}`);

      let text;
      if (res.body?.getReader) {
        const reader = res.body.getReader();
        const chunks = [];
        let bytes = 0;
        for (;;) {
          clearTimeout(timer);
          timer = setTimeout(cancel, STALL_TIMEOUT);
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          bytes += value.length;
          onProgress?.(bytes);
        }
        const buf = new Uint8Array(bytes);
        let off = 0;
        for (const c of chunks) { buf.set(c, off); off += c.length; }
        text = new TextDecoder().decode(buf);
      } else {
        text = await res.text();
      }

      const json = JSON.parse(text);
      if (json.remark && /error|timed out|out of memory/i.test(json.remark)) {
        throw new Error(json.remark.replace(/^runtime error:\s*/i, ''));
      }
      return json;
    } catch (err) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      lastErr = err.name === 'AbortError' ? new Error(`${host} stopped responding`) : err;
      onStatus?.(`${lastErr.message} — trying another server…`);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    }
  }
  throw lastErr ?? new Error('Could not reach any Overpass server');
}

function collectNames(tags) {
  const names = new Set();
  const push = v => String(v).split(';').forEach(part => {
    const t = part.trim();
    if (t) names.add(t);
  });
  if (tags.name) push(tags.name);
  for (const k of Object.keys(tags)) if (ALT_TAG.test(k)) push(tags[k]);
  return [...names];
}

function makeTarget(mode, id, primary, altNames, cls) {
  const keys = new Set();
  const cores = new Set();
  for (const n of altNames) {
    const norm = normalize(n);
    if (!norm) continue;
    keys.add(norm);
    cores.add(stripGeneric(norm));
  }
  return {
    id,
    name: primary,
    cls,
    tier: tierOf(mode, cls),
    points: pointsFor(mode, cls),
    kind: mode === 'streets' ? 'street' : 'place',
    keys: [...keys],
    cores: [...cores],
    lines: [],
    point: null,
    found: false,
    hinted: false,
  };
}

function parseStreets(json) {
  const byName = new Map();
  for (const el of json.elements ?? []) {
    if (el.type !== 'way' || !el.geometry || !el.tags?.name) continue;
    const name = el.tags.name.trim();
    if (!name) continue;
    const cls = el.tags.highway;
    let t = byName.get(name);
    if (!t) {
      t = makeTarget('streets', 's' + el.id, name, collectNames(el.tags), cls);
      byName.set(name, t);
    } else if (pointsFor('streets', cls) < t.points) {
      // Keep the most prominent class of a multi-class street.
      t.cls = cls;
      t.points = pointsFor('streets', cls);
      t.tier = tierOf('streets', cls);
    }
    t.lines.push(el.geometry.map(p => [p.lat, p.lon]));
  }

  for (const t of byName.values()) {
    const mid = midpoint(t.lines.reduce((a, b) => (b.length > a.length ? b : a)));
    t.point = mid;
    t.length = t.lines.reduce((sum, line) => sum + lineLength(line), 0);
  }
  return [...byName.values()];
}

function lineLength(line) {
  let d = 0;
  for (let i = 1; i < line.length; i++) {
    const dy = (line[i][0] - line[i - 1][0]) * 110.574;
    const dx = (line[i][1] - line[i - 1][1]) * 111.32 * Math.cos(line[i][0] * Math.PI / 180);
    d += Math.hypot(dx, dy);
  }
  return d;
}

function parsePlaces(json) {
  // A settlement is often mapped as both a node and an area; nodes carry the
  // better position, so they win.
  const els = (json.elements ?? [])
    .filter(el => el.tags?.name && el.tags.place)
    .sort((a, b) => (a.type === 'node' ? 0 : 1) - (b.type === 'node' ? 0 : 1));

  const out = [];
  const seen = new Map();          // normalised name -> [[lat, lon], ...]
  const NEAR = 0.02;               // ~2 km: same place, not a namesake elsewhere

  for (const el of els) {
    const tags = el.tags;
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (lat == null || lon == null) continue;

    const name = tags.name.trim();
    const key = normalize(name);
    const spots = seen.get(key);
    if (spots?.some(([la, lo]) => Math.abs(la - lat) < NEAR && Math.abs(lo - lon) < NEAR)) continue;
    if (spots) spots.push([lat, lon]); else seen.set(key, [[lat, lon]]);

    const t = makeTarget('places', `p${el.type[0]}${el.id}`, name, collectNames(tags), tags.place);
    t.point = [lat, lon];
    t.population = Number(tags.population) || 0;
    out.push(t);
  }
  return out;
}

/**
 * Load every target for a mode/level/bbox.
 * @returns {Promise<Array>} targets
 */
export async function loadTargets({ mode, level, bbox, onProgress, onStatus, signal }) {
  const query = buildQuery(mode, level, bbox);
  const cacheKey = `${mode}|${level}|${bbox.map(v => v.toFixed(4)).join(',')}`;
  if (memCache.has(cacheKey)) return structuredCloneTargets(memCache.get(cacheKey));

  const json = await runQuery(query, { onProgress, onStatus, signal });
  const targets = mode === 'streets' ? parseStreets(json) : parsePlaces(json);
  targets.sort((a, b) => a.points - b.points || a.name.localeCompare(b.name));
  memCache.set(cacheKey, targets);
  return structuredCloneTargets(targets);
}

/** Fresh, mutable copies so a replay does not inherit the last round's state. */
function structuredCloneTargets(targets) {
  return targets.map(t => ({ ...t, found: false, hinted: false, missed: false, _layer: null }));
}
