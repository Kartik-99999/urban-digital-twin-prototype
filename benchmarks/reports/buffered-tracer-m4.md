# Live solver tracer buffer submission on Apple M4

Three baseline runs used merged main `3767009`. Three candidate runs used
the buffered tracer implementation isolated in `a2296dd` and integrated
as `08476a6`. All used Chromium 141.0.7390.37, Cesium 1.147.0, ANGLE Metal
on Apple M4, 1280 × 800 CSS viewport, 1258 × 778 draw buffer, DPR 1, transparent
test tiles, the same camera, 51 mapped footprints and the same 37-frame
ANUGA run `solver-9ce7f222848ac8c9681b`. The full workload retained 640
14-point paths, the simulation frames and the original advection settings.

## Controlled profile

Forced rows used 120 post-render intervals per repetition. App-driven
runs observed five seconds and retained 271–288 baseline intervals and
299–300 buffered intervals. Median intervals stayed near 16.6–16.7 ms.

| Workload | Baseline p95 / p99 / max, ms (min–max by metric) | Buffered p95 / p99 / max, ms (min–max by metric) | Baseline → buffered effective fps |
|---|---|---|---|
| Mapped live, forced | 17.7–17.9 / 43.0–89.1 / 51.3–128.6 | 17.5–17.7 / 19.4–19.6 / 19.6–20.3 | 54.5–58.6 → 60.0 |
| Mapped live, app-driven | 17.9–31.9 / 55.0–95.1 / 91.4–137.4 | 17.6–17.7 / 19.4–20.1 / 20.0–22.2 | 54.4–57.8 → 60.0 |
| Mapped timeline, 360 ms step | 17.8–18.5 / 19.6–56.0 / 19.9–131.5 | 17.7–18.1 / 19.6–20.0 / 20.6–21.8 | 56.3–60.0 → 60.0 |
| Mapped frozen positions, forced | 18.0–18.2 / 21.1–21.7 / 24.6–26.5 | 18.2–19.1 / 19.8–21.2 / 20.6–21.6 | 60.0–60.1 → 60.0–60.2 |

The forced-live runs had 2, 2 and 4 intervals above 25 ms before and zero in
all three candidate runs. In separate upload-instrumented runs, the scoped
median per-live-frame WebGL buffer call count fell from **640 to 7**, and API
bytes per render fell from **2,396,160 to 1,390,080**. Frozen positions
submitted zero median calls in both builds. These measurements count the
WebGL API traffic inside the tracer collection, including driver-facing
writes, without measuring the physical transfer rate.

The pinned legacy collection performs per-trail deduplication, bound
updates and position uploads. The new experimental Cesium buffered API
uses pre-sized positions and shared buffer ranges. Scoped collection
JavaScript p95 became **3.8–3.9 ms** in the controlled forced-live runs from
**2.7–2.8 ms**. WebGL GPU timer-query p95 across the scene increased from
**11.3–12.4 ms** to **12.3–12.6 ms** for this workload. The position-update
path delivered materially steadier frame intervals with a slightly higher
steady cost. The exact browser/driver cause of every rare baseline pause
remains unresolved. Coarse heap snapshots were unchanged within each
forced-live repetition (109–167 MB baseline and 64–139 MB candidate).
These are observations, without a retained-memory conclusion.

## Standard rendering journey

Three before/after runs used `URBAN_BENCH_MAPPED=1` and 120 consecutive
forced intervals per aerial, water and street segment. Cinematic weather
and terrain changes were outside this single-variable comparison.

| Workload | Legacy p95, ms | Buffered p95, ms |
|---|---:|---:|
| Aerial, forced | 18.2–18.9 | 18.0–18.4 |
| Mapped water, forced | 18.8–41.6 | 17.3–17.8 |
| Mapped water, app-driven | 17.6–53.4 | 17.5–17.7 |
| Street, forced | 17.9–18.2 | 17.8–18.5 |

The standard candidate forced water maximum was 20.1–22.2 ms. Near-end JS
heap was 104–117 MiB baseline and about 98 MiB candidate. This report is a
single hardware/backend and test scene, with no general device guarantee.

## Reproduce

Run from `e2e` with the pinned dependencies. Replay the same diagnostic
harness on the baseline revision.

```sh
URBAN_WATER_PROFILE_CASES=mapped-animated,mapped-frozen-flow,mapped-timeline,mapped-app-driven \
  URBAN_WATER_PROFILE_GPU=1 ./node_modules/.bin/playwright test -c playwright.gpu.config.mjs \
  water-playback.perf.mjs --project gpu-angle-metal --repeat-each=3
URBAN_WATER_PROFILE_CASES=mapped-animated,mapped-frozen-flow \
  URBAN_WATER_PROFILE_UPLOADS=1 ./node_modules/.bin/playwright test -c playwright.gpu.config.mjs \
  water-playback.perf.mjs --project gpu-angle-metal
URBAN_BENCH_MAPPED=1 ./node_modules/.bin/playwright test -c playwright.gpu.config.mjs \
  rendering.perf.mjs --project gpu-angle-metal --repeat-each=3
```
