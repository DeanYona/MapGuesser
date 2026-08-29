// Small localStorage helper for settings and personal bests.

const P = 'mapguesser:';

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(P + key);
    return raw ? JSON.parse(raw) : fallback;
  } catch { return fallback; }
}

function write(key, value) {
  try { localStorage.setItem(P + key, JSON.stringify(value)); } catch { /* quota / private mode */ }
}

export const settings = {
  load() {
    const defaults = { mode: 'streets', level: 1, style: 'free', basemap: 'dark', bbox: null, areaName: '' };
    return { ...defaults, ...read('settings', {}) };
  },
  save(s) { write('settings', s); },
};

export const bests = {
  key({ mode, level, style, bbox }) {
    return [mode, level, style, bbox.map(v => v.toFixed(2)).join(',')].join('|');
  },
  get(cfg) { return read('best:' + this.key(cfg), null); },
  set(cfg, record) {
    const prev = this.get(cfg);
    if (!prev || record.score > prev.score) { write('best:' + this.key(cfg), record); return true; }
    return false;
  },
};
