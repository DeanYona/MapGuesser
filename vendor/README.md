# vendor/

Third-party runtime dependencies, committed on purpose.

- `maplibre-gl.js` / `maplibre-gl.css` — [MapLibre GL JS](https://maplibre.org/) 4.7.1,
  BSD-3-Clause. Vendored rather than loaded from a CDN so the Android APK is
  self-contained and the app has no third-party runtime dependency.

To upgrade, replace both files from
`https://cdnjs.cloudflare.com/ajax/libs/maplibre-gl/<version>/` and re-run the tests.
