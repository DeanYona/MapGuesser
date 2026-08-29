// Text normalisation, fuzzy matching and small geo/format helpers.

// Generic road/place words that may be omitted by the player.
// Kept deliberately conservative: dropping too much creates collisions.
const GENERIC = new Set([
  // English
  'street','st','road','rd','avenue','ave','av','boulevard','blvd','lane','ln','drive','dr',
  'court','ct','place','pl','way','terrace','ter','close','crescent','cres','square','sq',
  'highway','hwy','parkway','pkwy','circle','cir','alley','walk','row','path','mews','quay',
  // Hebrew
  'רחוב','רח','שדרות','שד','סמטת','סמטה','דרך','כיכר','ככר','כביש','שביל','מעלה',
  // Arabic
  'شارع','طريق','ميدان',
  // Spanish / Portuguese
  'calle','avenida','avda','camino','carretera','plaza','paseo','ronda','travesia','rua','praca',
  // French
  'rue','boulevard','bd','chemin','route','impasse','allee','quai','cours','sentier',
  // Italian
  'via','viale','vicolo','corso','piazza','largo','strada','contrada',
  // German / Dutch / Nordic
  'strasse','straße','str','weg','gasse','allee','platz','ring','damm','straat','laan','plein',
  'gata','gatan','vei','veien','vej','gade',
  // Slavic
  'ulica','ul','ulitsa','prospekt','pereulok','namesti','trida',
]);

// Any combining mark left after NFD: Latin accents, Hebrew niqqud, Arabic hamza
// and tashkil. They must be deleted, not turned into a space.
const MARKS = /\p{M}+/gu;

// Letters NFD cannot decompose, but that players routinely type the "plain" way.
const FOLD = { 'ß':'ss','ø':'o','æ':'ae','œ':'oe','đ':'d','ð':'d','þ':'th','ł':'l','ı':'i','ŋ':'n' };
const FOLD_RE = /[ßøæœđðþłıŋ]/g;

/** Lowercase, strip marks/punctuation, collapse whitespace. */
export function normalize(s) {
  if (!s) return '';
  return String(s)
    .toLowerCase()
    .replace(FOLD_RE, c => FOLD[c])
    .normalize('NFD')
    .replace(MARKS, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Drop generic road words so "Main" can match "Main Street". */
export function stripGeneric(normalized) {
  const toks = normalized.split(' ').filter(Boolean);
  const kept = [];
  for (let t of toks) {
    if (GENERIC.has(t)) continue;
    // German-style compounds: Hauptstraße -> haupt
    const de = t.replace(/(strasse|straße|strase|str|weg|gasse|platz|allee)$/u, '');
    if (de !== t && de.length >= 4) t = de;
    kept.push(t);
  }
  const out = kept.join(' ').trim();
  return out || normalized;
}

/** Levenshtein distance with an early bail-out at `max`. */
export function editDistance(a, b, max = 3) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = new Array(n + 1);
  let cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    let best = cur[0];
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (cur[j] < best) best = cur[j];
    }
    if (best > max) return max + 1;
    const t = prev; prev = cur; cur = t;
  }
  return prev[n];
}

/** How many typos we forgive, by answer length. */
export function typoBudget(len) {
  if (len <= 4) return 0;
  if (len <= 8) return 1;
  return 2;
}

export function fmtTime(ms) {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

/** Rough area of a [s,w,n,e] bbox in km². */
export function bboxAreaKm2([s, w, n, e]) {
  const latKm = (n - s) * 110.574;
  const lonKm = (e - w) * 111.32 * Math.cos(((n + s) / 2) * Math.PI / 180);
  return Math.abs(latKm * lonKm);
}

export function fmtArea(km2) {
  if (km2 < 10) return `${km2.toFixed(1)} km²`;
  if (km2 < 10000) return `${Math.round(km2).toLocaleString()} km²`;
  return `${Math.round(km2 / 1000).toLocaleString()}k km²`;
}

export function bboxKey(bbox) {
  return bbox.map(v => v.toFixed(3)).join(',');
}

/** Midpoint (by vertex count) of a polyline — good enough for label anchoring. */
export function midpoint(line) {
  return line[Math.floor(line.length / 2)];
}

export function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
