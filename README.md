# MapGuesser

Learn the map of anywhere on Earth by naming it. MapGuesser draws the streets and
towns of an area you choose on a **label-free** map and asks you to fill the names
back in from memory. Every correct name lights up and scores points.

No build step, no backend, no API keys, no third-party runtime: plain ES modules plus a
vendored copy of MapLibre GL, with all data coming live from OpenStreetMap.

## Run it

```bash
npm start            # or: python3 -m http.server 8080
```

Then open <http://localhost:8080>. Any static host works (GitHub Pages, Netlify, …) —
just publish the folder. It has to be served over http, not opened as a `file://` URL,
because the app uses ES modules.

```bash
npm test             # logic tests + a headless end-to-end run in Chrome
npm run test:logic   # matching, scoring and level rules (no browser)
npm run test:smoke   # real UI in headless Chrome, network stubbed from a fixture
```

The smoke test needs Chrome (`CHROME_PATH` overrides the path) and runs fully offline:
Overpass is served from `test/fixtures/`, so it is deterministic.

## How it plays

1. **Pick what to learn** — *Streets* or *Towns & cities*.
2. **Pick a difficulty**, 1 to 5. Each level is a superset of the one below it:

   | Level | Streets | Towns & cities |
   |---|---|---|
   | 1 | motorways, trunk and primary roads | cities |
   | 2 | + secondary roads | + towns |
   | 3 | + tertiary roads | + villages |
   | 4 | + residential and unclassified streets | + hamlets and suburbs |
   | 5 | + alleys, lanes, pedestrian and service ways | + neighbourhoods and localities |

3. **Pick an area** — search for a city, region or country, or pan the map and press
   *Use the current map view*. Anywhere in the world works.
4. **Pick a map style** — dark, light, or *blank*, which drops the basemap entirely and
   leaves nothing but the shapes you have to name.
5. **Play: select, then name.** Every answer is about one specific feature. Click a
   street or town to select it — it turns amber and the answer box unlocks — then type
   its name and press Enter. You cannot type names at random: with nothing selected the
   box stays disabled. `/` jumps back to the input, `Esc` closes panels.

### Game styles

Both are select-then-name; they differ only in who does the selecting.

- **You choose** — the whole area is drawn unnamed in blue. Click whichever feature you
  want to try, in any order. *Hint* buys letters of the selected one.
- **Spotlight** — the game picks for you and highlights one feature at a time; you name
  that one. *Skip* puts it back in the queue for later.

Clicking is forgiving: it selects the nearest feature within about 20 pixels, so you do
not have to hit a hairline street exactly. Clicking an already-named feature just pans
to it.

### Scoring

Points scale inversely with prominence: a motorway is worth 5, a residential street 15,
an alley 20; a city 5, a village 12, a hamlet 16. Consecutive correct answers build a
streak worth up to +80%. A hint costs 40% of the answer's value up front and halves what
it pays out. Personal bests are stored per area, mode, level and style in `localStorage`.

### Answer matching

- Answers are matched against the **selected** feature only.
- Case, accents, punctuation and Hebrew/Arabic diacritics are ignored.
- The generic road word is optional: `Herzl` is accepted for *Herzl Street*, and
  `Hauptstrasse` for *Hauptstraße*. Two streets sharing a bare name are never confused,
  because the selection already says which one you mean.
- Small typos are forgiven — one for short names, two for longer ones — unless the text
  exactly matches some *other* feature on the map, which is a wrong answer rather than a
  typo of the selected one.
- Alternative names from OSM (`alt_name`, `int_name`, `name:en`, `name:he`, …) are all
  accepted, so you can answer in whichever language you learned the place in.

## Install it on Android

Two routes, depending on whether you want an APK.

### As an installable app, with no toolchain

The app is a PWA. Serve the folder over https (or reach your machine's `localhost`),
open it in Chrome on the phone, and use **Install app** / *Add to home screen* — the
setup panel also shows an **Install as an app** button whenever Chrome offers one. It
then runs fullscreen with its own icon and launcher entry.

`sw.js` keeps the app shell and the map tiles you have already loaded available offline,
so an area you have studied before still opens without a connection. Fetching a *new*
area always needs the network — that is a live Overpass query.

### As an APK

The `android/` Capacitor project is generated and wired up: app id `com.mapguesser.app`,
launcher icons and splash screens rendered from the same artwork, internet permission,
and the hardware **back** button closing panels instead of quitting the app.

Requirements: **JDK 17+** and the **Android SDK** (easiest via Android Studio).

```bash
npm run android:open   # copy www/, sync, and open the project in Android Studio
npm run android:apk    # or go straight to android/app/build/outputs/apk/debug/app-debug.apk
```

`npm run icons` regenerates every icon — web, launcher, adaptive and splash — from the
single drawing in `scripts/make_icons.py`.

> This machine has no JDK or Android SDK, so the APK itself has not been compiled here.
> Everything up to the Gradle build is done and verified: the project generates, syncs
> and packages the web assets.

## How it works

| File | Role |
|---|---|
| `js/main.js` | Controller — setup panel, round lifecycle, HUD, progress list |
| `js/game.js` | Round state: answer matching, scoring, hints, spotlight queue |
| `js/mapview.js` | MapLibre GL: target layers, hit testing, camera, revealed labels |
| `js/basemap.js` | The label-free vector basemap style (dark / light) |
| `js/overpass.js` | Overpass queries, mirror fallback, OSM → target parsing |
| `js/levels.js` | The two difficulty ladders and their point values |
| `js/util.js` | Name normalisation, fuzzy matching, geo/format helpers |
| `js/geocode.js` | Nominatim search, only for choosing an area |
| `js/store.js` | `localStorage` settings and personal bests |
| `sw.js`, `manifest.webmanifest` | PWA: installable, offline shell and tile cache |
| `scripts/` | Icon generation and the `www/` copy step for Capacitor |
| `vendor/` | MapLibre GL, committed so there is no CDN dependency |

### Why MapLibre rather than a tile-and-canvas map

Everything on screen — basemap and target streets alike — is vector data drawn by the
GPU. That is what makes zooming continuous: there are no whole-number zoom steps to snap
between and no thousands of canvas paths to redraw on each step, so a pinch or a scroll
is a smooth ramp rather than a series of jumps. Feature appearance is driven by MapLibre
*feature state*, so revealing a name flips one feature's state instead of re-rendering a
layer. A city at level 4 is ~2,800 streets and ~49,000 points, and it still pans and
zooms at frame rate.

Tapping is forgiving by design: a tap picks the nearest feature within ~20px (30px on
touch), measured properly against street geometry, so you never have to hit a hairline
exactly.

Street segments are grouped by name, so a road split into forty OSM ways is one answer
that lights up along its whole length. Results are cached in memory, so replaying an
area is instant.

## Notes and limits

- **Overpass is a free, shared service.** Large areas at level 4–5 can be slow or get
  refused; the app warns you when the area looks too big for the level, shows how long
  it has been waiting, and falls back across four public mirrors when one stalls. (Only
  mirrors that send CORS headers are usable from a browser — several popular ones do
  not, and fail instantly however healthy they look from `curl`.) Smaller areas make for
  better practice anyway: a whole city at level 4 is ~2,800 streets.
- Data quality is whatever OSM has locally — sparsely mapped regions will have fewer
  answers, and a few names may be spelled in an unexpected language.
- **The basemap cannot show a name.** Raster "no labels" basemaps are a promise you have
  to trust — CARTO now watermarks them without an API key, and Esri's Canvas base layers
  still bake in country, city and water names. So `js/basemap.js` builds the map from
  OpenFreeMap's keyless vector tiles with a style that declares **no `symbol` layers at
  all**: no glyphs are ever fetched, so no text can be drawn. The only names on screen
  are the ones the game reveals. `isLabelFree()` asserts this before the style is used.
- MapLibre GL is vendored in `vendor/` rather than loaded from a CDN, so the APK is
  self-contained and the app has no third-party runtime dependency. (unpkg silently
  failed to serve the bundle during testing, which is how that lesson was learned.)
- `window.mapguesser` exposes `{ state, map }` in the console for poking at a live round.
