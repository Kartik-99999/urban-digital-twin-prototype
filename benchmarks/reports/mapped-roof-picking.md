# Mapped roof picking during globe refinement

The failed main run at `65cfcd1` passed 27 browser journeys and timed out on
the first synthetic multipart roof pick. In a cold local reproduction,
the camera stayed at 280 m, the projected window coordinate stayed near
(529.8, 458.7), and the visible ready primitives had a large negative
terrain offset. None of the five readiness-only runs produced the expected
first inspection event with the original renderer.

Cesium 1.147's ellipsoid provider supplies a 16 × 16 mesh of zero-height
samples. `Globe.getHeight` intersects the rendered triangles, which can lie
far below the ellipsoid at coarse zoom levels. Independent QA reproduced the
measured −62,046.9 m height using the level-zero triangle coordinates.
Relative polygon height offsets propagate that approximation into render
and picking commands. The corrected extrusion references the exact
ellipsoid until an actual terrain provider is in use.

| Main-thread throttle in SwiftShader | Old offset on first dispatch | Old first hit | Fixed offset | Fixed first hit |
|---|---:|---|---:|---|
| 6× | −3,529.64 m | Miss | 0 m | Multipart roof |
| 12× | −12,843.37 m | Miss | 0 m | Multipart roof |

The fixed samples above used the same real scene, camera, and pick handler,
with the height-reference change applied through a Playwright route. The
final branch itself passed eight macOS SwiftShader repeats, four Ubuntu
24.04 ARM64 SwiftShader repeats at a one-CPU quota, and the complete local
28-journey browser suite. Roof assertions run before waiting for globe
tiles for the ground-classified footprint.

## Mapped rendering benchmark

Three sequential runs per tree on Apple M4 with ANGLE Metal, Chromium
141.0.7390.37, Cesium 1.147, 1280 × 800 CSS pixels, 1258 × 778 drawing
buffer and DPR 1. The baseline `a2c76f5` has the same tree as `65cfcd1`.
The patched code is `e20b614`. Each range is p95 across three browser runs.

| Workload | Before, ms | After, ms |
|---|---:|---:|
| Aerial, forced | 17.9–18.2 | 18.1–19.0 |
| Analytical water, app driven | 17.6–17.7 | 17.4–18.3 |
| Analytical water, forced | 17.4–17.8 | 17.3–18.1 |
| Cinematic water, forced | 17.7–17.9 | 17.5–18.9 |
| Street, forced | 17.9–18.5 | 17.6–18.9 |

This benchmark measures the standard mapped fixture with 51 flat
footprints and transparent test imagery. The throttled synthetic roof
comparison above exercises the changed extrusion path.

```sh
cd e2e
npm ci --no-audit --no-fund
npm test -- geo-building-render.spec.mjs --repeat-each=8
URBAN_BENCH_MAPPED=1 URBAN_BENCH_CINEMATIC=1 \
  ./node_modules/.bin/playwright test -c playwright.gpu.config.mjs \
  rendering.perf.mjs --project gpu-angle-metal --repeat-each=3
```
