# Mapped ANUGA playback on Apple M4 — 2026-12-04

The controlled baseline was `df9a122`, an integration of open PRs #7 and #8.
The candidate changed only the tracer coordinate projection. Both used Chromium
141.0.7390.37, Cesium 1.147.0, ANGLE Metal on Apple M4, a 1280 × 800 CSS viewport,
a 1258 × 778 drawing buffer, and DPR 1. The camera, transparent fixture imagery,
51 mapped buildings, 640 tracer limit, and 37-frame pinned synthetic ANUGA run
`solver-9ce7f222848ac8c9681b` were identical. Forced workloads collected
120 post-render intervals each. App-driven sampling observed 5 seconds per run.
Three sequential runs at each revision rotated the order of workloads.

| Workload | Baseline p95, ms | Direct projection p95, ms | Baseline max, ms | Direct projection max, ms |
| --- | --- | --- | --- | --- |
| Mapped running timeline, 360 ms step | 52.7 / 20.9 / 20.6 | 17.6 / 17.7 / 18.2 | 219.6 / 161.1 / 91.4 | 56.7 / 22.0 / 191.7 |
| Mapped live tracers, app-driven | 18.3 / 45.3 / 20.0 | 18.6 / 17.6 / 19.7 | 271.9 / 152.5 / 201.9 | 213.8 / 20.7 / 203.3 |
| Mapped live tracers, forced | 17.4 / 20.1 / 19.7 | 19.0 / 19.4 / 42.9 | 226.3 / 197.9 / 157.6 | 81.0 / 46.4 / 154.5 |
| Mapped frozen positions, forced | 18.3–19.1 | 17.7–18.9 | 21.0–25.4 | 24.1–27.1 |

Median frame intervals were close to the 60 Hz display cadence of 16.7 ms.
Running timeline throughput was 43.5–56.4 fps before and 55.3–60.0 fps after.
The post-render timing includes browser and GPU scheduling. The CPU timings
below are scoped JavaScript wall time. No GPU elapsed-time queries were enabled.
Chromium exposed coarse heap observations such as 116 MB before and 148 MB
after at one app-driven sample, with no change within either sample. They
cannot establish a memory delta.

The initial one-run isolation matrix held the water and mapped scene fixed.
Freezing submitted tracer positions while retaining advection changed forced
p95 from 20.0 to 19.4 ms and the maximum from 199.7 to 26.0 ms. Running live
tracers without mapped or synthetic buildings still had a 207 ms outlier.
The water-attribute updates in the standard timeline test had about 1 ms p95
in this matrix. Removing the mapped fill or outlines did not resolve the tail.

Live tracer geometry preparation p95 fell from 4.4–4.5 to 1.3–1.5 ms.
Timeline-frame preparation p95 fell from 4.7–5.2 to 1.3–1.5 ms. The direct
WGS84 calculation reuses the existing destination positions and preserves the
previous geodetic height and screen coordinates to the precision tested.
Cesium's polyline update still costs about 2.6–2.8 ms p95 in the forced
candidate runs. More than 150 ms stalls and a 42.9 ms forced p95 persist.
These measurements isolate the recurring CPU preparation cost and implicate
the live position-submission path in the tail. They leave the source of every
long frame unresolved. Check native PolylineCollection position uploads and
browser/GPU scheduling in a follow-up with the same frozen-position control.
The approximately 20 ms target is still open for repeatable forced playback.

## Reproduction

From `e2e`, with pinned dependencies installed using `npm ci`:

```sh
URBAN_WATER_PROFILE_CASES=mapped-app-driven,mapped-animated,mapped-timeline,mapped-frozen-flow \
  ./node_modules/.bin/playwright test -c playwright.gpu.config.mjs \
  water-playback.perf.mjs --project gpu-angle-metal --repeat-each=3
```

Omit `URBAN_WATER_PROFILE_CASES` for the full isolation matrix. To reproduce the
baseline, copy the diagnostic harness into a detached `df9a122` worktree. JSON
records include intervals, throughput, per-scope CPU timing, sample counts,
long tasks, slow frames, submitted commands and available heap observations.

## Integrated water presentation

Three further M4 runs used the same environment and mapped camera to compare
the wet final ANUGA frame in analytical Depth (including time-lapse tracers)
and Cinematic (including 30 Hz decorative ripples). Forced samples number 120
per run. App-driven samples number 262–285 for Depth and 163–167 for Cinematic
over five seconds. Cinematic's app-driven interval reflects its lower animation
cadence and occasional other scene renders.

| Workload | Median, ms | p95, ms | Maximum, ms | Effective fps |
| --- | --- | --- | --- | --- |
| Mapped aerial, forced | 16.6 | 18.1–18.5 | 20.8–21.2 | 60.0 |
| Mapped street, forced | 16.6–16.7 | 17.8–18.2 | 20.9–21.7 | 60.0–60.1 |
| Mapped Depth with tracers, forced | 16.6–16.7 | 19.1 / 19.1 / 45.2 | 65.1–121.9 | 51.4–56.7 |
| Mapped Depth with tracers, app-driven | 16.6–16.7 | 17.9 / 27.4 / 18.9 | 76.0–143.6 | 52.6–57.2 |
| Mapped Cinematic, forced | 16.6–16.7 | 18.0–18.6 | 20.5–20.9 | 60.0 |
| Mapped Cinematic, app-driven | 33.2–33.3 | 35.7–36.5 | 38.1–72.0 | 33.4–34.5 |

Chromium reported 77.6–98.2 MiB of JS heap used near the end of the runs.
These runs use a scripted wet hold, while the first table covers advancing
analytical frames. Street shadows stay disabled in this mapped workload,
because the synthetic massing is hidden. [Separate shadow baseline](street-shadows-m4-rendering.md).

```sh
URBAN_BENCH_MAPPED=1 URBAN_BENCH_CINEMATIC=1 \
  ./node_modules/.bin/playwright test -c playwright.gpu.config.mjs \
  rendering.perf.mjs --project gpu-angle-metal --repeat-each=3
```
