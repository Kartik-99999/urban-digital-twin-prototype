# Browser verification

Use Node 22.17 or later, Python 3 and the pinned Chromium build. From this directory run:

```sh
npm ci
npx playwright install --with-deps chromium
npm test
```

Playwright starts the app on loopback port 4179 and exercises the real page and production modules. The WebGL tests serve the matching Cesium distribution from npm when the page requests its pinned CDN URL. A transparent tile fixture replaces the public raster service, and optional third-party fonts are disabled. No external map requests or credentials are required. The separate canvas tests simulate a failed Cesium download. The bundled OSM road extract passes through the ordinary review and local-display controls.

The suite covers the opening view, street movement, mode switching, two-point excavation, model-output probing, rainfall with drainage edits, report evidence, scenario comparison, local vector provenance and a bundle replayed into an empty browser profile. It checks a visible water cell's per-instance Cesium attributes after geometry initialization. Failures retain screenshots. Successful captures and JSON measurements are written to `test-results/`.

The street measurement forces consecutive Cesium renders at the configured 1280 × 800 viewport. It samples elapsed time between post-render events and reports synchronous preRender-to-postRender work separately. These measurements include the software-rendering environment and host load. They do not measure physical GPU time or monitor presentation. The rainfall journey times a UI action through calculation, report construction and browser-local persistence. Compare runs on the same hardware and settings.

The `solver.spec.mjs` journeys run a storm whose inputs match a precomputed ANUGA case, switch every view to the solver result, check the Δ overlay and the cell probe's solver velocity, confirm Cesium flow tracers, and confirm that unmatched inputs stay on the screening model.

Reduced motion is set through `contextOptions`; Playwright Test has no top-level `reducedMotion` option.

## GPU measurement

`npx playwright test -c playwright.gpu.config.mjs` runs `rendering.perf.mjs` twice: on the host GPU through ANGLE Metal and on SwiftShader. It is not part of CI because hosted runners have no GPU. Each run saves the WebGL renderer string, render intervals and heap size to `test-results/`. If `playwright install` stalls after "Downloading", setting `PLAYWRIGHT_DOWNLOAD_HOST=https://playwright.download.prss.microsoft.com/dbazure/download/playwright` selects another official mirror.
