# GEO-1 rendering measurements on Apple M4

Collected 3 December 2026, with three runs per workload and version. The baseline is `ae2d7de` (merged PR #6). The candidate contains GEO-1 display, data and inspector changes. Chromium headless shell 141.0.7390.37 used Cesium 1.147.0 through ANGLE Metal on an Apple M4 MacBook Air (8-core GPU, 16 GB RAM). The viewport was 1280 × 800 CSS pixels at DPR 1, with a 1258 × 778 WebGL drawing buffer. Both versions used one-pixel transparent tiles.

From `e2e/` with dependencies installed:

```sh
npx playwright test -c playwright.gpu.config.mjs rendering.perf.mjs --project gpu-angle-metal --repeat-each=3
URBAN_BENCH_MAPPED=1 npx playwright test -c playwright.gpu.config.mjs rendering.perf.mjs --project gpu-angle-metal --repeat-each=3
```

The mapped variant approves the pinned 51-feature layer and hides synthetic building massing. Use the same harness on both checkouts. The original paired runs used an equivalent temporary variant before the environment switch was added. Frame intervals are between Cesium post-render events. The source water is a precomputed ANUGA case with animated tracers. Forced samples request a render on every animation frame. App-driven samples follow the tracer loop for five seconds.

| Workload | View | Before p95, ms | After p95, ms | After median, ms | After effective fps |
|---|---|---|---|---|---|
| Standard | Aerial | 18.3 / 17.8 / 17.5 | 18.2 / 18.2 / 18.9 | 16.6–16.7 | 60.0–60.1 |
| Standard | Street | 17.5 / 17.9 / 18.4 | 18.4 / 17.7 / 19.0 | 16.6 | 60.0–60.1 |
| Standard | Solver water, forced | 20.1 / 63.5 / 52.5 | 17.7 / 17.9 / 17.6 | 16.6 | 57.2–60.0 |
| Standard | Solver water, app-driven | 19.6 / 63.0 / 22.2 | 17.7 / 17.5 / 17.9 | 16.6–16.7 | 57.8–60.0 |
| Mapped | Aerial | 18.1 / 18.5 / 18.4 | 17.8 / 19.2 / 18.5 | 16.6–16.7 | 60.0 |
| Mapped | Street | 18.1 / 17.8 / 18.1 | 18.9 / 19.2 / 19.0 | 16.6–16.7 | 60.0–60.1 |
| Mapped | Solver water, forced | 51.2 / 21.5 / 20.7 | 20.2 / 51.0 / 57.3 | 16.6–16.7 | 44.4–53.8 |
| Mapped | Solver water, app-driven | 24.9 / 20.6 / 20.1 | 61.0 / 48.5 / 35.9 | 16.6–16.7 | 47.0–54.0 |

After runs used 92.9–98.2 MB of JavaScript heap for the standard variant and 98.2–104.0 MB for the mapped variant. Storm submission through verified solver-result readiness was 265–271 ms standard and 268–277 ms mapped. That measures local playback setup, not solver execution or cold scene loading.

Aerial and street runs stayed below 20 ms p95 on this machine. Mapped water exceeded the target in all three app-driven samples. Solver water already showed unstable p95 on the baseline. These short samples do not establish the cause or show a consistent speed improvement. The 60 Hz frame cadence caps measured throughput and the harness does not measure GPU time. The mapped variant contains flat reference geometries because all production heights are unknown. This measurement does not establish performance for a city of extruded assets, remote imagery, or higher DPR displays.
