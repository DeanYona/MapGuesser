// End-to-end smoke test in headless Chrome.
//
// Overpass and the tile server are stubbed, so this runs offline and
// deterministically: it exercises the real UI, the real MapLibre renderer and
// the real game logic, and measures frame pacing during a zoom.

import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import puppeteer from 'puppeteer-core';

const ROOT = new URL('..', import.meta.url).pathname;
const CHROME = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';
const PORT = 8123;
const DEBUG = !!process.env.SMOKE_DEBUG;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : '  — ' + detail}`);
  if (!ok) failures++;
};

const server = createServer(async (req, res) => {
  const path = req.url.split('?')[0];
  try {
    const body = await readFile(join(ROOT, path === '/' ? 'index.html' : path));
    res.writeHead(200, { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
});
await new Promise(r => server.listen(PORT, r));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: [
    '--no-sandbox',
    '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--window-size=1280,900',
  ],
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });

  const fixture = await readFile(new URL('./fixtures/overpass-streets.json', import.meta.url), 'utf8');
  const consoleErrors = [];
  page.on('pageerror', e => { consoleErrors.push(String(e)); if (DEBUG) console.log('PAGEERROR', String(e).slice(0, 200)); });
  page.on('console', m => {
    if (m.type() !== 'error') return;
    consoleErrors.push(m.text());
    if (DEBUG) console.log('CONSOLE-ERR', m.text().slice(0, 200));
  });
  page.on('requestfailed', r => { if (DEBUG) console.log('REQFAIL', r.url().slice(0, 90), r.failure()?.errorText); });

  // Stub every network call the app makes to the outside world. Synthesised
  // responses still go through CORS, so they need the header.
  const CORS = { 'access-control-allow-origin': '*' };
  await page.setRequestInterception(true);
  page.on('request', req => {
    const url = req.url();
    if (DEBUG && !url.startsWith(`http://localhost:${PORT}`)) console.log('REQ', req.method(), url.slice(0, 90));
    if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: CORS, body: '' });
    if (url.includes('/api/interpreter')) {
      return req.respond({ status: 200, contentType: 'application/json', headers: CORS, body: fixture });
    }
    if (url.includes('openfreemap.org')) {
      // TileJSON pointing at nothing: the style loads, no tiles are fetched.
      if (url.includes('/planet')) {
        return req.respond({
          status: 200, contentType: 'application/json', headers: CORS,
          body: JSON.stringify({ tilejson: '2.2.0', tiles: ['http://127.0.0.1:1/{z}/{x}/{y}.pbf'], minzoom: 0, maxzoom: 14 }),
        });
      }
      return req.respond({ status: 204, headers: CORS, body: '' });
    }
    if (url.startsWith(`http://localhost:${PORT}`) || url.startsWith('data:')) return req.continue();
    return req.respond({ status: 204, headers: CORS, body: '' });   // nothing else is needed
  });

  await page.goto(`http://localhost:${PORT}/index.html`, { waitUntil: 'networkidle2' });

  console.log('startup');
  await page.waitForFunction('window.mapguesser?.map?.ready', { timeout: 20000 });
  check('the map style loads', true);

  const symbols = await page.evaluate(
    () => window.mapguesser.map.map.getStyle().layers.filter(l => l.type === 'symbol').length);
  check('the basemap declares no text layers', symbols === 0, `${symbols} symbol layers`);

  const glyphs = await page.evaluate(() => !!window.mapguesser.map.map.getStyle().glyphs);
  check('the basemap requests no glyphs', !glyphs);

  console.log('round');
  await page.evaluate(() => {
    // The area the fixture covers: central Tel Aviv.
    const { state, map } = window.mapguesser;
    state.bbox = [32.055, 34.760, 32.085, 34.790];
    state.areaName = 'fixture area';
    map.fitBbox(state.bbox, { animate: false });
    const r = document.querySelector('#levelRange');
    r.value = 2; r.dispatchEvent(new Event('input'));
    const start = document.querySelector('#startBtn');
    start.disabled = false;
    start.click();
  });
  await page.waitForFunction('window.mapguesser.state.game', { timeout: 20000 });
  const total = await page.evaluate(() => window.mapguesser.state.game.total);
  check('the round loads targets from Overpass', total > 5, `${total} targets`);

  await page.waitForFunction("window.mapguesser.map.map.getSource('targets')", { timeout: 10000 });
  const features = await page.evaluate(
    () => window.mapguesser.map.map.getSource('targets')._data.features.length);
  check('targets are rendered as GPU features', features === total, `${features} vs ${total}`);

  console.log('selecting and answering');
  const disabled = await page.$eval('#guessInput', el => el.disabled);
  check('the answer box is locked until something is selected', disabled === true);

  const noSel = await page.evaluate(() => window.mapguesser.state.game.guess('anything').status);
  check('an answer with nothing selected is refused', noSel === 'noselection', noSel);

  // Click the map where a known street actually is. Centre it first: the HUD
  // covers the bottom of the window, and a click there would hit the panel.
  const point = await page.evaluate(async () => {
    const { map, state } = window.mapguesser;
    const t = state.game.targets.find(x => x.lines?.length);
    const mid = t.lines[0][Math.floor(t.lines[0].length / 2)];
    map.map.jumpTo({ center: [mid[1], mid[0]] });
    await new Promise(r => setTimeout(r, 300));
    const p = map.map.project([mid[1], mid[0]]);
    return { x: Math.round(p.x), y: Math.round(p.y), name: t.name };
  });
  await page.mouse.click(point.x, point.y);
  await new Promise(r => setTimeout(r, 400));

  const selected = await page.evaluate(() => window.mapguesser.state.game.current?.name ?? null);
  check('clicking the map selects a street', selected === point.name, `${selected} vs ${point.name}`);
  check('selecting unlocks the answer box', (await page.$eval('#guessInput', el => el.disabled)) === false);

  await page.type('#guessInput', selected ?? '');
  await page.keyboard.press('Enter');
  await new Promise(r => setTimeout(r, 400));
  const after = await page.evaluate(() => {
    const g = window.mapguesser.state.game;
    return { score: g.score, found: g.foundCount, current: g.current, labels: window.mapguesser.map.labels.size };
  });
  check('a correct answer scores', after.score > 0, JSON.stringify(after));
  check('the named street is revealed on the map', after.labels > 0);
  check('the selection clears after answering', after.current === null);

  console.log('revealing');
  await page.evaluate(() => document.querySelector('#giveUpBtn').click());
  await new Promise(r => setTimeout(r, 800));
  const revealed = await page.evaluate(() => ({
    missed: window.mapguesser.state.game.missedTargets().length,
    labels: window.mapguesser.map.labels.size,
    summary: !document.querySelector('#overlay').hidden,
  }));
  check('revealing names the rest and shows the summary',
    revealed.missed > 0 && revealed.labels > 0 && revealed.summary, JSON.stringify(revealed));

  console.log('spotlight');
  await page.evaluate(() => {
    window.mapguesser.state.style = 'spotlight';
    document.querySelector('#overlay').hidden = true;
    const b = document.querySelector('#startBtn');
    b.disabled = false;
    b.click();
  });
  await page.waitForFunction(
    'window.mapguesser.state.game?.style === "spotlight" && !!window.mapguesser.state.game.current',
    { timeout: 20000 });
  const spot = await page.evaluate(() => ({
    pill: document.querySelector('#selectPill').textContent,
    enabled: !document.querySelector('#guessInput').disabled,
    name: window.mapguesser.state.game.current.name,
  }));
  check('spotlight picks a target and unlocks the box',
    spot.enabled && /Name the highlighted/.test(spot.pill), JSON.stringify(spot));

  const skipped = await page.evaluate(() => {
    const before = window.mapguesser.state.game.current.name;
    document.querySelector('#skipBtn').click();
    return { before, after: window.mapguesser.state.game.current.name };
  });
  check('skip moves to a different target', skipped.before !== skipped.after, JSON.stringify(skipped));

  console.log('zoom');
  const pacing = await page.evaluate(async () => {
    const m = window.mapguesser.map.map;
    const frames = [];
    let last = performance.now();
    const onFrame = () => {
      const now = performance.now();
      frames.push(now - last);
      last = now;
    };
    m.on('render', onFrame);
    m.easeTo({ zoom: m.getZoom() + 4, duration: 1200 });
    await new Promise(r => setTimeout(r, 1500));
    m.off('render', onFrame);
    frames.sort((a, b) => a - b);
    return {
      frames: frames.length,
      median: frames[Math.floor(frames.length / 2)],
      worst: frames[frames.length - 1],
      fractionalZoom: m.getZoom() % 1 !== 0,
    };
  });
  // Software GL in CI paints slowly; the point is that it paints every frame of
  // a continuous animation rather than snapping between whole zoom levels.
  check('zooming renders continuously', pacing.frames > 8, `${pacing.frames} frames`);
  check('zoom is fractional, not stepped', pacing.fractionalZoom === true);
  console.log(`     ${pacing.frames} frames, median ${pacing.median.toFixed(1)}ms, worst ${pacing.worst.toFixed(1)}ms (software GL)`);

  check('no console errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
} finally {
  await browser.close();
  server.close();
}

console.log(failures ? `\n${failures} check(s) failed` : '\nall smoke checks passed');
process.exit(failures ? 1 : 0);
