# Future editing on Apple M4

Measured with Chromium 141.0.7390.37, Cesium 1.147.0, ANGLE Metal on Apple M4,
1280 × 800 CSS viewport, 1258 × 778 drawing buffer and DPR 1. Browser
captures and timings use transparent basemap fixtures. The baseline is merged
main `8c1e3db`. The rendering candidate is `687c034` with the original city
and physics preserved. There were three sequential runs per revision/workload.

## Editing and comparison

The Future benchmark measures first entry through readiness of the pickable
batch. First entry took **99.0–108.5 ms**. A single replacement for Building
15 was compiled before sampling. Each repetition measured 24 alternating
valid heights and 24 alternating undo/redo actions. Synchronous time
covers the UI/history/geometry update. Action-to-postRender includes the
next scheduled frame and is distinct from consecutive frame intervals.

| Measurement | Median across runs, ms | p95 across runs, ms | Worst observed, ms |
|---|---|---|---:|
| Warm preview, synchronous | 0.1–0.2 | 0.3 | 0.5 |
| Warm preview, to next rendered frame | 16.1–16.4 | 24.4–29.0 | 39.0 |
| Undo/redo, synchronous | 0.2–0.4 | 0.6–0.7 | 0.9 |
| Undo/redo, to next rendered frame | 16.6–16.7 | 17.3–17.8 | 18.1 |
| Original shown in Future, consecutive intervals | 16.6 | 18.1–18.4 | 20.2 |
| Proposal shown in Future, consecutive intervals | 16.6–16.8 | 18.0–18.3 | 29.9 |

Steady original/proposal rows used 120 intervals per run at the same camera.
Each series of repeated edits kept one cached replacement. Leaving Future
returned top-level primitives from four to the original three, with zero
remaining edit overlays. Chromium reported 103–109 MB of JS heap and no
difference within any repetition. This is a coarse heap observation, without
a conclusion on long-session memory or GPU residency.

## Original map and water regression

The standard mapped journey measures 120 forced render intervals per stage,
using 51 mapped footprints and the same pinned wet ANUGA frame wherever
applicable. Values below are p95 across each group of three runs.

| Workload | Merged main, ms | Editor branch, ms |
|---|---:|---:|
| Aerial | 17.9–18.2 | 17.9–18.9 |
| Analytical water with buffered tracers | 17.6–17.8 | 17.3–17.7 |
| Cinematic water | 17.6–18.0 | 17.7–18.1 |
| Street navigation | 17.9 | 17.9–18.0 |

These are results for this host and fixture. The occasionally longer warm
preview latency remains measurable, and the first entry compiles a distinct
batch. GPU elapsed time was not measured in these two journeys.

## Reproduce

Run from `e2e` with the pinned Playwright dependencies installed.

```sh
./node_modules/.bin/playwright test -c playwright.gpu.config.mjs \
  visual-edit.perf.mjs --project gpu-angle-metal --repeat-each=3
URBAN_BENCH_MAPPED=1 URBAN_BENCH_CINEMATIC=1 ./node_modules/.bin/playwright test \
  -c playwright.gpu.config.mjs rendering.perf.mjs --project gpu-angle-metal --repeat-each=3
```
