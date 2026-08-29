// App controller: setup panel, round lifecycle, HUD and the progress list.

import { MODES, maxAreaFor } from './levels.js';
import { loadTargets } from './overpass.js';
import { searchPlace } from './geocode.js';
import { Game } from './game.js';
import { MapView } from './mapview.js';
import { settings, bests } from './store.js';
import { fmtTime, bboxAreaKm2, fmtArea } from './util.js';

const $ = sel => document.querySelector(sel);
const el = {
  setup: $('#setup'), setupToggle: $('#setupToggle'),
  modeSeg: $('#modeSeg'), styleSeg: $('#styleSeg'), styleDesc: $('#styleDesc'),
  baseSeg: $('#baseSeg'),
  levelRange: $('#levelRange'), levelTicks: $('#levelTicks'),
  levelDesc: $('#levelDesc'), levelHint: $('#levelHint'),
  searchInput: $('#searchInput'), searchBtn: $('#searchBtn'), searchResults: $('#searchResults'),
  useViewBtn: $('#useViewBtn'), areaDesc: $('#areaDesc'),
  startBtn: $('#startBtn'), bestLine: $('#bestLine'),
  hud: $('#hud'), statScore: $('#statScore'), statFound: $('#statFound'),
  statStreak: $('#statStreak'), statTime: $('#statTime'),
  selectBar: $('#selectBar'), selectPill: $('#selectPill'), skipBtn: $('#skipBtn'),
  guessForm: $('#guessForm'), guessInput: $('#guessInput'), feedback: $('#feedback'),
  hintBtn: $('#hintBtn'), listBtn: $('#listBtn'), giveUpBtn: $('#giveUpBtn'),
  listPanel: $('#listPanel'), listBody: $('#listBody'), listClose: $('#listClose'),
  overlay: $('#overlay'), overlayCard: $('#overlayCard'), toast: $('#toast'),
  installBtn: $('#installBtn'),
};

const state = {
  ...settings.load(),
  game: null,
  selected: null,
  timer: null,
  abort: null,
};

const map = new MapView('map', { onTargetClick: onTargetClick });

// ───────────────────────── setup panel ─────────────────────────

function renderLevels() {
  const mode = MODES[state.mode];
  el.levelTicks.innerHTML = mode.levels
    .map((l, i) => `<span class="${i + 1 === state.level ? 'is-on' : ''}">${l.name}</span>`).join('');
  el.levelDesc.textContent = mode.levels[state.level - 1].desc;
  el.levelHint.textContent = `Level ${state.level} of 5`;
  el.levelRange.value = state.level;
}

function renderArea() {
  if (!state.bbox) {
    el.areaDesc.textContent = 'Pan and zoom the map, then pick an area.';
    el.startBtn.disabled = true;
    return;
  }
  const km2 = bboxAreaKm2(state.bbox);
  const cap = maxAreaFor(state.mode, state.level);
  const name = state.areaName || 'Selected area';
  el.areaDesc.innerHTML = km2 > cap
    ? `<b>${name}</b> — ${fmtArea(km2)}. That is large for this level; loading may be slow or time out. Zoom in for a snappier round.`
    : `<b>${name}</b> — ${fmtArea(km2)}. Ready to play.`;
  el.areaDesc.style.color = km2 > cap ? 'var(--warn)' : '';
  el.startBtn.disabled = false;

  const best = bests.get(state);
  el.bestLine.textContent = best
    ? `Best here: ${best.score} pts · ${best.found}/${best.total} found`
    : '';
}

function persist() {
  settings.save({
    mode: state.mode, level: state.level, style: state.style,
    basemap: state.basemap, bbox: state.bbox, areaName: state.areaName,
  });
}

el.modeSeg.addEventListener('click', e => {
  const btn = e.target.closest('[data-mode]');
  if (!btn) return;
  state.mode = btn.dataset.mode;
  [...el.modeSeg.children].forEach(b => b.classList.toggle('is-on', b === btn));
  renderLevels(); renderArea(); persist();
});

el.styleSeg.addEventListener('click', e => {
  const btn = e.target.closest('[data-style]');
  if (!btn) return;
  state.style = btn.dataset.style;
  [...el.styleSeg.children].forEach(b => b.classList.toggle('is-on', b === btn));
  el.styleDesc.textContent = state.style === 'free'
    ? 'Click any street on the map to select it, then type its name.'
    : 'The game highlights one feature at a time. Name it, or skip it for later.';
  persist();
});

el.baseSeg.addEventListener('click', e => {
  const btn = e.target.closest('[data-base]');
  if (!btn) return;
  state.basemap = btn.dataset.base;
  [...el.baseSeg.children].forEach(b => b.classList.toggle('is-on', b === btn));
  map.setBasemap(state.basemap);
  persist();
});

el.levelRange.addEventListener('input', () => {
  state.level = Number(el.levelRange.value);
  renderLevels(); renderArea(); persist();
});

el.useViewBtn.addEventListener('click', () => {
  state.bbox = map.bbox;
  state.areaName = 'Current view';
  el.searchResults.hidden = true;
  renderArea(); persist();
});

let searchAbort = null;
async function doSearch() {
  const q = el.searchInput.value.trim();
  if (!q) return;
  searchAbort?.abort();
  searchAbort = new AbortController();
  el.searchResults.hidden = false;
  el.searchResults.innerHTML = '<button disabled>Searching…</button>';
  try {
    const rows = await searchPlace(q, searchAbort.signal);
    if (!rows.length) { el.searchResults.innerHTML = '<button disabled>Nothing found</button>'; return; }
    el.searchResults.innerHTML = rows.map((r, i) =>
      `<button data-i="${i}"><b>${escapeHtml(r.title)}</b>
       <span class="r-sub">${escapeHtml(r.kind)}${r.subtitle ? ' · ' + escapeHtml(r.subtitle) : ''}</span></button>`
    ).join('');
    el.searchResults.onclick = e => {
      const btn = e.target.closest('[data-i]');
      if (!btn) return;
      const r = rows[Number(btn.dataset.i)];
      state.bbox = r.bbox;
      state.areaName = r.title;
      map.fitBbox(r.bbox);
      el.searchResults.hidden = true;
      renderArea(); persist();
    };
  } catch (err) {
    if (err.name === 'AbortError') return;
    el.searchResults.innerHTML = `<button disabled>${escapeHtml(err.message)}</button>`;
  }
}
el.searchBtn.addEventListener('click', doSearch);
el.searchInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } });

// ───────────────────────── round lifecycle ─────────────────────────

el.startBtn.addEventListener('click', startRound);
el.setupToggle.addEventListener('click', () => {
  el.setup.hidden = false;
  el.setupToggle.hidden = true;
});

async function startRound() {
  el.setup.hidden = true;
  el.setupToggle.hidden = false;
  el.listPanel.hidden = true;
  stopTimer();
  map.clearTargets();

  state.abort?.abort();
  state.abort = new AbortController();

  const modeLabel = MODES[state.mode].nounPlural;
  showOverlay(`
    <div class="spinner"></div>
    <h2>Loading ${modeLabel}…</h2>
    <p id="loadNote">Asking OpenStreetMap for ${MODES[state.mode].levels[state.level - 1].name.toLowerCase()} in ${escapeHtml(state.areaName || 'the selected area')}.</p>
    <div class="row"><button class="btn ghost" id="cancelLoad">Cancel</button></div>
  `);
  $('#cancelLoad').onclick = () => { state.abort.abort(); hideOverlay(); reopenSetup(); };

  // Waiting on Overpass can take a while; show the wait so it never looks stuck.
  let note = 'Asking OpenStreetMap…';
  let noteAt = Date.now();
  const paintNote = () => {
    const n = $('#loadNote');
    if (!n) return;
    const secs = Math.round((Date.now() - noteAt) / 1000);
    n.textContent = note + (secs > 3 ? ` (${secs}s)` : '');
  };
  const setNote = text => { note = text; noteAt = Date.now(); paintNote(); };
  const noteTimer = setInterval(paintNote, 1000);

  try {
    const targets = await loadTargets({
      mode: state.mode, level: state.level, bbox: state.bbox,
      signal: state.abort.signal,
      onProgress: bytes => setNote(`Downloading map data… ${(bytes / 1048576).toFixed(1)} MB`),
      onStatus: text => setNote(text),
    });

    if (!targets.length) {
      showOverlay(`
        <h2>Nothing to play here</h2>
        <p>No named ${modeLabel} of this level were found in that area. Try a lower difficulty or a different place.</p>
        <div class="row"><button class="btn primary" id="backBtn">Back to setup</button></div>
      `);
      $('#backBtn').onclick = () => { hideOverlay(); reopenSetup(); };
      return;
    }

    hideOverlay();
    state.game = new Game({ targets, mode: state.mode, level: state.level, style: state.style });
    state.selected = null;
    state.spotlit = null;
    el.guessInput.disabled = false;
    map.setTargets(targets, state.mode);
    // Not animated: Leaflet drops clicks mid-zoom, and the round starts here.
    map.fitBbox(state.bbox, { animate: false });

    el.hud.hidden = false;
    el.skipBtn.hidden = state.style !== 'spotlight';
    el.guessInput.value = '';
    setFeedback(`${targets.length} ${modeLabel} to find. Good luck.`, 'info');

    if (state.style === 'spotlight') spotlight(); else showSelection(null);
    startTimer();
    updateHud();
    renderList();
  } catch (err) {
    if (err.name === 'AbortError') return;
    const why = /failed to fetch|networkerror|load failed/i.test(err.message)
      ? 'The Overpass servers could not be reached.'
      : err.message;
    showOverlay(`
      <h2>Could not load the map data</h2>
      <p>${escapeHtml(why)}</p>
      <p style="margin-top:8px">Overpass is a free, shared service. A smaller area or a lower level usually fixes this.</p>
      <div class="row">
        <button class="btn ghost" id="backBtn">Setup</button>
        <button class="btn primary" id="retryBtn">Retry</button>
      </div>
    `);
    $('#backBtn').onclick = () => { hideOverlay(); reopenSetup(); };
    $('#retryBtn').onclick = () => startRound();
  } finally {
    clearInterval(noteTimer);
  }
}

function reopenSetup() {
  el.setup.hidden = false;
  el.setupToggle.hidden = true;
}

// ───────────────────────── playing ─────────────────────────

el.guessForm.addEventListener('submit', e => {
  e.preventDefault();
  const g = state.game;
  if (!g || g.finishedAt) return;

  const res = g.guess(el.guessInput.value);
  switch (res.status) {
    case 'empty': return;

    case 'noselection':
      flash('no');
      setFeedback(`Select a ${MODES[state.mode].noun} on the map first.`, 'info');
      break;

    case 'hit': {
      el.guessInput.value = '';
      flash('ok');
      state.selected = null;
      map.update(res.target);
      map.popScore(res.target, `+${res.points}`);
      setFeedback(
        `${res.target.name} — +${res.points}${res.typo ? ' (close enough)' : ''}` +
        `${g.streak > 2 ? ` · ${g.streak} in a row` : ''}`, 'ok');
      if (state.style === 'spotlight') spotlight();
      else showSelection(null);
      renderList();
      break;
    }

    default:
      flash('no');
      el.guessInput.select();
      setFeedback(res.other
        ? 'That name belongs to a different one on this map.'
        : 'Not the right name.', 'no');
  }
  updateHud();
  if (state.game.done) finish();
});

/** Reflect what is selected (or that nothing is) in the HUD. */
function showSelection(target) {
  const noun = MODES[state.mode].noun;
  el.guessInput.disabled = !target;
  el.selectPill.classList.toggle('idle', !target);

  if (!target) {
    el.selectPill.textContent = state.style === 'spotlight'
      ? 'Loading…'
      : `Click a ${noun} on the map to select it`;
    el.guessInput.placeholder = `Select a ${noun} on the map first…`;
    el.guessInput.value = '';
    return;
  }
  el.selectPill.textContent = state.style === 'spotlight'
    ? `Name the highlighted ${noun} · ${target.points} pts`
    : `Selected · ${target.points} pts`;
  el.guessInput.placeholder = `Name this ${noun} and press Enter…`;
  el.guessInput.focus();
}

function spotlight() {
  const g = state.game;
  const prev = state.spotlit;
  state.spotlit = g.current;
  map.highlight(g.current, prev);
  showSelection(g.current);
}

el.skipBtn.addEventListener('click', () => {
  const g = state.game;
  if (!g || g.style !== 'spotlight') return;
  g.skip();
  spotlight();
  setFeedback('Skipped — it will come back around.', 'info');
  updateHud();
  el.guessInput.focus();
});

el.hintBtn.addEventListener('click', () => {
  const g = state.game;
  if (!g || g.finishedAt) return;
  const h = g.hint();
  if (!h) {
    setFeedback(`Select a ${MODES[state.mode].noun} on the map first.`, 'info');
    return;
  }
  setFeedback(`${h.text}   (−${h.cost} pts)`, 'info');
  updateHud();
  el.guessInput.focus();
});

function onTargetClick(t) {
  const g = state.game;
  if (!g) return;
  if (t.found || t.missed) { map.focus(t); toast(t.name); return; }
  if (state.style === 'spotlight') return;      // the game picks, not the player

  const prev = state.selected;
  if (prev && prev !== t) map.update(prev);
  state.selected = g.select(t);
  map.update(t, { highlight: true });
  map.ensureVisible(t);
  showSelection(t);
  setFeedback('', '');
}

el.giveUpBtn.addEventListener('click', () => {
  if (!state.game || state.game.finishedAt) return;
  state.game.reveal();
  map.revealAll(state.game.targets);
  finish(true);
});

function finish(gaveUp = false) {
  stopTimer();
  const g = state.game;
  el.guessInput.blur();
  el.guessInput.disabled = true;
  el.skipBtn.hidden = true;
  el.selectPill.classList.add('idle');
  el.selectPill.textContent = 'Round over';
  const pct = Math.round((g.foundCount / g.total) * 100);
  const record = { score: g.score, found: g.foundCount, total: g.total, ms: g.elapsed };
  const isBest = bests.set(state, record);
  map.revealAll(g.targets);
  renderList();

  showOverlay(`
    <h2>${gaveUp ? 'Round revealed' : 'Area cleared!'}</h2>
    <p>${MODES[state.mode].levels[state.level - 1].name} · ${escapeHtml(state.areaName || 'selected area')}</p>
    <div class="big">${g.score}</div>
    <p>points${isBest ? ' · new personal best 🏆' : ''}</p>
    <div class="summary-grid">
      <div><b>${g.foundCount}/${g.total}</b><span>found (${pct}%)</span></div>
      <div><b>${fmtTime(g.elapsed)}</b><span>time</span></div>
      <div><b>${g.bestStreak}</b><span>best streak</span></div>
      <div><b>${g.hintsUsed}</b><span>hints</span></div>
    </div>
    <div class="row">
      <button class="btn ghost" id="reviewBtn">Study the map</button>
      <button class="btn primary" id="againBtn">Play again</button>
    </div>
  `);
  setFeedback(gaveUp
    ? `Revealed — ${g.total - g.foundCount} names you did not get are marked in red.`
    : `Cleared in ${fmtTime(g.elapsed)}. Press the gear to set up another round.`, 'info');
  $('#reviewBtn').onclick = () => { hideOverlay(); el.listPanel.hidden = false; renderList(); };
  $('#againBtn').onclick = () => { hideOverlay(); startRound(); };
}

// ───────────────────────── HUD & list ─────────────────────────

function updateHud() {
  const g = state.game;
  if (!g) return;
  el.statScore.textContent = g.score;
  el.statFound.textContent = `${g.foundCount}/${g.total}`;
  el.statStreak.textContent = g.streak;
  el.statTime.textContent = fmtTime(g.elapsed);
}

function startTimer() {
  stopTimer();
  state.timer = setInterval(() => {
    if (state.game && !state.game.finishedAt) el.statTime.textContent = fmtTime(state.game.elapsed);
  }, 500);
}
function stopTimer() { clearInterval(state.timer); state.timer = null; }

el.listBtn.addEventListener('click', () => {
  el.listPanel.hidden = !el.listPanel.hidden;
  if (!el.listPanel.hidden) renderList();
});
el.listClose.addEventListener('click', () => { el.listPanel.hidden = true; });

function renderList() {
  const g = state.game;
  if (!g || el.listPanel.hidden) return;
  const levels = MODES[state.mode].levels;

  const found = g.foundTargets();
  const missed = g.finishedAt ? g.missedTargets() : [];

  const groups = new Map();
  for (const t of [...found, ...missed]) {
    if (!groups.has(t.tier)) groups.set(t.tier, []);
    groups.get(t.tier).push(t);
  }

  const remainingByTier = new Map();
  for (const t of g.targets) if (!t.found && !t.missed) {
    remainingByTier.set(t.tier, (remainingByTier.get(t.tier) ?? 0) + 1);
  }

  let html = '';
  if (!found.length && !missed.length) {
    html = '<p class="empty">Nothing found yet. Names you get right will collect here.</p>';
  }
  for (const tier of [...new Set([...groups.keys(), ...remainingByTier.keys()])].sort()) {
    const items = (groups.get(tier) ?? []).sort((a, b) => a.name.localeCompare(b.name));
    const left = remainingByTier.get(tier) ?? 0;
    html += `<div class="grp"><h3>${levels[tier - 1].name} — ${items.filter(t => t.found).length} found${left ? `, ${left} left` : ''}</h3>`;
    html += items.map(t =>
      `<div class="item ${t.found ? '' : 'missed'}" data-id="${t.id}">
         <span>${t.found ? '' : '· '}${escapeHtml(t.name)}</span><span class="pts">${t.points}</span>
       </div>`).join('');
    html += '</div>';
  }
  el.listBody.innerHTML = html;
  el.listBody.onclick = e => {
    const row = e.target.closest('[data-id]');
    if (!row) return;
    map.focus(g.byId(row.dataset.id));
  };
}

// ───────────────────────── small helpers ─────────────────────────

function setFeedback(text, kind = '') {
  el.feedback.textContent = text;
  el.feedback.className = 'feedback ' + kind;
}

function flash(kind) {
  el.guessInput.classList.remove('ok', 'no');
  void el.guessInput.offsetWidth;
  el.guessInput.classList.add(kind);
  setTimeout(() => el.guessInput.classList.remove(kind), 500);
}

let toastTimer = null;
function toast(text) {
  el.toast.textContent = text;
  el.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.toast.hidden = true; }, 1800);
}

function showOverlay(html) {
  el.overlayCard.innerHTML = html;
  el.overlay.hidden = false;
}
function hideOverlay() { el.overlay.hidden = true; }

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (!el.overlay.hidden) return;
    if (!el.listPanel.hidden) el.listPanel.hidden = true;
    else if (!el.setup.hidden && state.game) { el.setup.hidden = true; el.setupToggle.hidden = false; }
  }
  if (e.key === '/' && document.activeElement !== el.guessInput && !el.hud.hidden) {
    e.preventDefault();
    el.guessInput.focus();
  }
});

// ───────────────────────── mobile & install ─────────────────────────

/**
 * Keep the answer box above the on-screen keyboard. Android resizes the visual
 * viewport rather than the layout viewport, so the difference is the keyboard.
 */
if (window.visualViewport) {
  const vv = window.visualViewport;
  const track = () => {
    const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    document.documentElement.style.setProperty('--kb', `${Math.round(kb)}px`);
    document.body.classList.toggle('kb-open', kb > 120);
  };
  vv.addEventListener('resize', track);
  vv.addEventListener('scroll', track);
  track();
}

// Installing on Android: Chrome offers this only when the app qualifies.
let installPrompt = null;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  installPrompt = e;
  el.installBtn.hidden = false;
});
el.installBtn.addEventListener('click', async () => {
  if (!installPrompt) return;
  el.installBtn.disabled = true;
  installPrompt.prompt();
  const { outcome } = await installPrompt.userChoice;
  installPrompt = null;
  el.installBtn.hidden = true;
  el.installBtn.disabled = false;
  if (outcome === 'accepted') toast('Installed — look for MapGuesser on your home screen.');
});
window.addEventListener('appinstalled', () => { el.installBtn.hidden = true; });

// Android's back button should close what is open, not quit the app.
const capacitorApp = window.Capacitor?.Plugins?.App;
capacitorApp?.addListener('backButton', () => {
  if (!el.overlay.hidden && $('#backBtn')) { hideOverlay(); reopenSetup(); return; }
  if (!el.listPanel.hidden) { el.listPanel.hidden = true; return; }
  if (el.setup.hidden) { reopenSetup(); return; }
  if (state.game) { el.setup.hidden = true; el.setupToggle.hidden = false; return; }
  capacitorApp.exitApp();
});

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(err =>
      console.warn('Offline support unavailable:', err.message));
  });
}

// ───────────────────────── boot ─────────────────────────

window.mapguesser = { state, map };   // debugging handle

[...el.modeSeg.children].forEach(b => b.classList.toggle('is-on', b.dataset.mode === state.mode));
[...el.styleSeg.children].forEach(b => b.classList.toggle('is-on', b.dataset.style === state.style));
[...el.baseSeg.children].forEach(b => b.classList.toggle('is-on', b.dataset.base === state.basemap));
map.setBasemap(state.basemap);
renderLevels();
if (state.bbox) map.fitBbox(state.bbox);
renderArea();
