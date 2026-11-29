# Precomputed solver results

`anuga-pilot/` holds ANUGA 4.2.0 shallow-water results for three browser scenarios. Every input is synthetic: the terrain, land cover, Manning roughness, infiltration rates and inlet positions come from the prototype's deterministic generator (`src/model.js`), exported by `scripts/export-pilot-solver-cases.mjs` to `benchmarks/anuga/pilot-cases/`. No survey, municipal record, observed storm or third-party geographic data is used.

The files were produced by `benchmarks/anuga/pilot_surface.py --refinement 2` (16,384 triangles). `catalog.json` lists each file's size and SHA-256; the browser refuses a file whose bytes differ. Rebuild the catalogue with `node scripts/build-solver-catalog.mjs`.

These are numerical solutions of a synthetic problem. They are not flood predictions, have not been calibrated or validated against observations, and represent drain inlets as capacity sinks without a pipe network. ANUGA is Apache-2.0 licensed (Geoscience Australia and contributors).
