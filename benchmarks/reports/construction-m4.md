# Reversible construction on Apple M4

Three sequential repetitions used Chromium 141.0.7390.37, Cesium 1.147.0 and
ANGLE Metal on Apple M4. The CSS viewport was 1280 × 800, DPR 1, and the
drawing buffer was 1258 × 778. Browser routes used transparent basemap
fixtures. The comparison baseline was EDIT-1 `ae3f1f7`, whose tree matches
the merge at `341e0b0`. The construction code under test is in `c2af6a6`.
Subsequent changes restrict the draft comparison button and validate imported
history. Those paths are outside the timed operations.

## Construction actions

A warmed Future view starts the tool, previews a footprint, commits a rotated
proposal, alternates undo and redo, and switches between two branches with
different geometry. Each run samples 16 width edits, 16 rotations, 16 undo/redo
actions and 12 branch switches. The next rendered frame measures an application
response and can include the wait for a fresh rendering slot.

| Action | Synchronous median across runs, ms | Input to eligible rendered frame, ms |
|---|---:|---:|
| Open construction tool after Future is ready | 1.6–1.7 | 9.9–12.4, one per run |
| First valid preview | 1.2–1.5 | 23.3–25.3, one per run |
| Width edits | 0.3 | 29.3–33.4 p95 |
| Rotation edits | 0.2–0.3 | 17.0–22.7 p95 |
| Construction commit | 3.9–4.1 | 18.7–19.5, one per run |
| Undo and redo | 0.4–0.5 | 18.1–25.4 p95 |
| Branch switches | 0.4–0.5 | 17.2–23.6 p95 |

With four committed proposals, 120 forced frames per run measured
**17.8–18.2 ms p95** and **18.7 ms maximum**. The same camera in original-city
comparison measured **17.8–18.2 ms p95** and **19.1 ms maximum**.
In all three runs the scene returned from four top-level primitives to the
original three. The four proposal primitives and the draft were released.
Reported JavaScript heap was approximately 60 or 103 MB depending on the
fresh browser process and returned the same reading at each checkpoint of
each run. This is a short-run coarse heap reading. GPU execution time and
long-session residency are unmeasured.

## Original views

Three runs on each revision used 51 mapped building footprints and the same
ANUGA case. Values are ranges of each run's p95 frame interval.

| Workload | EDIT-1, ms | EDIT-2A, ms |
|---|---:|---:|
| Mapped aerial, forced | 17.6–17.8 | 17.9–18.2 |
| Analytical water, app driven | 17.5–17.6 | 17.6–17.7 |
| Analytical water, forced | 17.6–17.7 | 17.4–17.8 |
| Cinematic water, forced | 17.5–17.7 | 17.7–17.9 |
| Street navigation, forced | 17.6–18.0 | 17.9–18.5 |

The highest candidate interval was 24.5 ms in forced analytical water.
The results describe the pinned fixture on this host.

## Reproduce

Run from `e2e` with the pinned Playwright dependencies installed.

```sh
./node_modules/.bin/playwright test -c playwright.gpu.config.mjs \
  visual-edit.perf.mjs --project gpu-angle-metal --repeat-each=3
URBAN_BENCH_MAPPED=1 URBAN_BENCH_CINEMATIC=1 ./node_modules/.bin/playwright test \
  -c playwright.gpu.config.mjs rendering.perf.mjs --project gpu-angle-metal --repeat-each=3
```
