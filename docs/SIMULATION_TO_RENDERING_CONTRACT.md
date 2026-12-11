# Simulation-to-rendering data contract

**Status:** implemented for the synthetic raster and verified ANUGA surface payloads on the same raster. A local, opt-in solver service uses this contract. Browser mesh and network fields and physical coupling remain separate work.

## Boundary and authority

The solver owns the numbers. The renderer consumes immutable, versioned outputs and may change their visual encoding, but must not change the underlying wet/dry state, depth, velocity, exchange volume, or affected-asset result. Decorative rain particles, reflections, foam, color grading, and interpolation between saved frames are presentation effects; they are not model output.

Keep three records linked by a content hash:

1. **Native solver artifacts:** original ANUGA/SWW files, SWMM `.rpt`/`.out` artifacts, input files, and coupling audit, retained under the source data policy.
2. **Normalized result manifest:** solver and version, scenario/run IDs, simulation clock, units, coordinate systems, vertical datum, mesh/grid definition, source dataset IDs and checksums, boundary/forcing assumptions, numerical quality flags, and artifact hashes.
3. **Render payload:** geometry once plus time-indexed fields. It is a derived view of the native result and retains a link back to the source artifacts and manifest.

The render payload does not replace or become the authoritative scientific record.

## Coordinate and time rules

- Every spatial result declares its horizontal CRS, axis order, coordinate units, and any local-to-world transform. Geographic coordinates must not be treated as planar metres.
- Elevation and water-surface height declare a vertical datum and units. If no datum is known, state `unknown`; do not silently compare depths to terrain in another datum.
- Local scene coordinates are derived from a documented CRS transform. Do not use an approximate degrees-to-metres transform for surveyed or solver coordinates.
- Time is represented as elapsed SI seconds from a declared simulation epoch. Retain source timestamps and solver timestep/report interval. Preserve irregular timestamps; do not relabel report intervals as solver routing steps.
- Surface and network records at a coupled timestep must use the coupling library's documented before/after ordering. A timestep mismatch or gap fails normalization; no implicit frame pairing.

## Canonical data concepts

### Surface domain

Store a mesh/raster definition once, then arrays per output time. The normalized field set may include:

| Field | Canonical unit | Requirement |
|---|---|---|
| Terrain bed elevation | m | Vertical datum required or explicitly `unknown`. |
| Water-surface stage | m | Preserve solver value; do not substitute depth. |
| Water depth | m | May be derived as `max(stage - bed, 0)` only when both fields share the same datum and interpolation semantics; retain which computation produced it. |
| Depth-averaged velocity components | m/s | Keep coordinate basis and component order explicit; derive speed only as a labelled visualization scalar. |
| Wet/dry state | Boolean or source threshold metadata | Preserve solver threshold; do not use a visual shader threshold as scientific wet/dry status. |
| Infiltration, rainfall, boundary flux | m³ or m³/s as appropriate | Record the source and whether it is an interval total, cumulative total, or rate. |

ANUGA's native `.sww` is a NetCDF mesh time series. The documented fields include mesh coordinates/connectivity, elapsed time, stage, elevation, and depth-averaged momenta. A later reader should preserve the mesh and native arrays, derive velocities only using the solver's documented conventions, and reject missing CRS/datum metadata where the intended visualization requires it.

### Drainage network

Represent nodes and links as stable source-identified features, separately from the surface mesh. Time-varying supported fields can include node head/depth/flooding and link discharge/velocity, using documented solver output units. Preserve raw flow-unit labels from the SWMM output and convert exactly once in the adapter. A network result must not fabricate detailed pipe geometry from a summary report.

### Coupled water accounting

The canonical ledger input remains `docs/schemas/coupled-step.schema.json`: per-component starting/ending storage, external inflow/outflow, a shared time interval, and each surface↔network transfer represented once with its direction and volume in m³. The adapter maps native solver and coupling-audit observations into this contract. It must not infer an exchange volume from a visual inlet animation or from unmatched state deltas.

Every normalized interval reports separate surface, network, and combined residuals, along with native solver continuity metrics. Do not merge the solver's internal numerical residual with the coupling handoff residual. Any outfall/free-boundary volume must be an explicitly accounted system outflow or an explicit returned transfer.

## Storage and rendering representation

For large outputs, keep geometry and field arrays in a chunked scientific/binary format rather than embedding numeric arrays in large JSON. A small JSON manifest can reference each immutable chunk by relative object key, byte encoding, count/shape, unit, checksum, timestep, and field name. Candidate payloads include native NetCDF/SWW for archival, chunked NetCDF/Zarr for service-side processing, and typed-array chunks for browser playback. The production choice remains open until an actual sample result has been profiled.

The renderer receives a versioned manifest and either a regular raster or mesh connectivity plus values. It should support:

- time slider indexed by actual output timestamps;
- direct sampling/query of the source frame;
- scalar depth/stage and vector velocity overlays;
- synchronized scenario comparison using each run's own time axis;
- a visible solver, timestep, cell/mesh resolution, and result status;
- visual interpolation that is optional, clearly presentation-only, and never written back as a solver result.

## Current browser implementation

`src/simulation-result.js` converts the current synthetic model output to `urban-simulation-result` version 2. Its horizontal coordinates use a WGS 84 ellipsoid ECEF-to-local-ENU transform anchored at the approximate Royapuram study center and ellipsoid height zero. The anchor location is not a surveyed control point, and the synthetic vertical datum remains unknown-relative. Version 1's fixed metres-per-degree coordinates are rejected rather than silently interpreted as this ENU frame. The result carries elapsed seconds, a regular grid definition, row order, cell-center location, run/model identity, and warnings. When static grid cells are supplied (as in the app), `staticFields.bedElevationM` and a `derived-from-bed-plus-depth` `waterSurfaceStage` descriptor are included under the declared `unknown-relative-synthetic` vertical datum, while `fields.velocity.available` stays explicitly `false`. `fields.waterDepth` also separates the synthetic routing wet/dry cutoff (`0.0001 m`) and impact-area reporting threshold (`0.05 m`) from the renderer's `0.004 m` display visibility threshold. `validateSimulationResult` validates optional solver-emitted `waterSurfaceStageM` (rejecting values below bed elevation) and `velocityEastMps`/`velocityNorthMps` + `statistics.maximumSpeedMps` when provided by future solver payloads, while `sampleSimulationFieldAtLocal` performs exact, non-extrapolating source-frame queries honoring `rowOrder`.

`src/geodesy.js` provides the dependency-free WGS 84 geodetic/ECEF/ENU conversions. Its ground-coordinate inverse solves for the WGS 84 ellipsoid intersection so local east/north positions remain consistent when mapped back onto the globe. The map scene and first-person movement use the same frame instead of fixed degrees-to-metres constants. The study outline and water-raster extent are built from all four transformed corners. Cesium imagery still uses a longitude/latitude rectangle for a small local ENU raster, so the rendered raster's footprint is an extent approximation; it does not alter the simulation values.

`MapScene.setSimulationResult` and `MapScene.setComparisonResults` validate the payload(s) before displaying them. The current Cesium consumer supports only the declared WGS 84 ENU frame at the Royapuram anchor. It drives `WaterGridPrimitive` (or the imagery path above 4,096 cells) and the local canvas fallback with matching `depth` / `stage` / diverging `delta` (`branch − baseline` via `createComparisonRenderDelta` and `waterDeltaColorBytes`, using a `0.002 m` delta visibility cutoff) color mapping (`waterResultCellColorBytes`), draws velocity vector arrows via `extractVelocityArrows` strictly when `fields.velocity.available` is true, automatically resets stale `"delta"` mode when switching to an unrelated result, and routes non-excavation surface clicks in Water/Terrain mode through `sampleSimulationFieldAtLocal` (plus `sampleComparisonDeltaAtLocal` when comparing runs, updating automatically as the timeline changes). Neither path generates synthetic velocities or alters numeric outputs.

For opt-in scene profiling, open the app with `?renderMetrics=1` and inspect `window.__urbanTwinRenderMetrics.snapshot()` in the browser console. `src/render-metrics.js` measures the elapsed main-thread interval between Cesium `preRender` and `postRender`, retains the most recent 180 samples, and reports minimum, median, nearest-rank p95, maximum, and mean. It does **not** measure asynchronous GPU execution, end-to-end frame time, or FPS. Because `requestRenderMode` is enabled, sample frequency depends on scene invalidations; use comparable repeated interactions rather than treating the snapshot as a device-independent score. Normal runs do not attach its listeners or expose the debug object; it does not modify simulation results.

`tests/simulation-result.test.mjs` and `tests/water-grid-renderer.test.mjs` check known synthetic conversion, optional bed/stage/velocity validation and rejection of below-bed stages or dishonest speed maxima, cell-level sampling across both row orientations, aligned spatial delta calculation and rejection of mismatched grids/timestamps, `depth`/`stage`/`delta` color mapping, `extractVelocityArrows`, and `MapScene` comparison and cell-inspection frame tracking. Float32 frame values can differ from the simulation's Float64 peak by less than the declared `1e-7 m` comparison tolerance.

This boundary does not imply calibrated hydraulics or external solver execution. It is intentionally limited to the present 32 × 32 synthetic screening output. A future solver adapter must provide its own tested normalization and must not reuse the synthetic classification or approximate coordinate transform.

## Validation gates for an adapter

An adapter is not complete merely because it parses a file. It must:

1. identify solver name/version and reject unsupported versions;
2. validate source artifact checksums and required metadata;
3. preserve native units and record conversions;
4. reject NaN/Inf, missing timestamps, duplicate frames, negative physical storage, inconsistent array sizes, and CRS/vertical-datum ambiguity;
5. compare normalized frame time, storage, and summary volumes against the source artifact within declared tolerances;
6. preserve quality warnings and non-converged/incomplete-run flags;
7. run a deterministic replay or checksum test;
8. provide a documented known-answer test and a test against a real solver-generated artifact before being called verified.

## Current status and source references

No external solver is installed, and no ANUGA/SWMM output has been produced in the local environment. The existing analytical browser benchmark is not eligible as an external solver artifact. The contract is research and interface groundwork only.

- [ANUGA domain API](https://anuga.readthedocs.io/en/latest/reference/anuga.Domain.html) documents whole-domain water-volume queries.
- [ANUGA SWW file format](https://anuga.readthedocs.io/en/stable/reference/file_formats.html) documents mesh/time-series fields and CRS metadata.
- [PySWMM system statistics](https://pyswmm.github.io/pyswmm/reference/system.html) exposes cumulative runoff and routing statistics; such totals must not be mistaken for per-step rates.
- [PySWMM binary output API](https://pyswmm.github.io/pyswmm/reference/api/pyswmm.output.Output.html) exposes time-indexed system, node, link, and subcatchment series, with unit metadata.
- [`anuga_drainage` coupling loop](https://anuga-drainage.readthedocs.io/en/latest/coupling.html) documents flow direction, SWMM whole-second stepping, realized-vs-requested exchange, and outfall handling.
- [`anuga_drainage` volume audit](https://anuga-drainage.readthedocs.io/en/latest/diagnostics.html) separates surface, pipe, and coupling residuals and documents timestep ordering.

The first implementation target is an exporter for a locally generated, verified minimal coupled result; its exact storage format should be selected after measuring that artifact and the renderer's memory/performance needs.


## External solver producer (implemented)

`benchmarks/anuga/pilot_surface.py --result` writes `urban-external-solver-result` v1: case ID and file hash, solver case key, grid fingerprint, solver/platform versions, aggregation rules, integer-quantised frames (depth 10⁻⁵ m, velocity 10⁻⁴ m/s), the full volume ledger, per-inlet capture and the run's own checks. `scripts/build-solver-catalog.mjs` fingerprints each file into `catalog.json`.

In the browser, `src/solver-results.js`:

1. matches a run only when SHA-256 of its manifest's `inputs.rainfall`, `inputs.grid`, `inputs.drainage` and output interval equals a catalogued `solverCaseKey`;
2. refuses a file whose byte length or SHA-256 differs from the catalogue, whose case key differs, or whose own checks failed. The catalogue is itself fetched from the same origin and is not pinned in shipped code, so this detects corruption, caching errors and partial deploys, not a coordinated rewrite of both catalogue and result;
3. refuses it if the live synthetic grid's fingerprint differs from the solver's input grid. The fingerprint hashes grid values rounded to 1 µm, because JavaScript engines can differ in the last bit of `Math.exp`/`sin`/`cos` (observed between Chrome 158 and Node 24);
4. decodes it into `urban-simulation-result` v2 with `producerKind: "external-solver"`, `fields.velocity.available: true`, derived stage from the shared bed, and quality metadata stating that inputs are synthetic and uncalibrated; the result is validated once, frozen and registered as a verified snapshot.

A solver run record (`manifestVersion: urban-external-solver-run-1.0`, distinct from `urban-run-manifest-1.0` because its run ID and lineage point at the solver result) reuses the browser run's inputs verbatim and takes every output metric from the solver ledger or decoded frames. Its volume residual uses the screening model's sign convention (sources − losses − storage). Flow tracers (`src/flow-tracers.js`) read only these velocity fields; they interpolate between wet cell centres, never extrapolate, and are a declared 100× time-lapse of one frame.

## Local on-demand producer

From the repository root, start the service with the pinned ANUGA
interpreter and an empty or existing private cache outside the repository.

```sh
python -m services.solver.server --origin http://127.0.0.1:4173 --cache-dir /tmp/urban-anuga-cache
python3 -m http.server 4173 --bind 127.0.0.1
```

Open `http://127.0.0.1:4173/?solver=http://127.0.0.1:8787&producer=solver`.
Catalogued cases keep their precomputed results. For unmatched inputs the
local page submits an `urban-pilot-solver-case` and displays its queued or
running status. A completed job supplies a case key, byte count and SHA-256
for the raw result. The browser verifies bytes, identity, grid, result checks
and frame timing through the same pipeline as the catalogue. Each run labels
its source as precomputed, computed on demand, or verified on-demand cache.
Unavailable, unsuccessful and superseded jobs leave the screening view active.

The worker binds to 127.0.0.1. It requires an exact local app Origin and its
explicit request header. It accepts the deterministic synthetic grid and
supported synthetic drainage and rainfall inputs, with a 500 mm rainfall
cap, 12 hour event limit, and five-minute output. Nonuniform events must
align all six forcing intervals to output times. One bounded subprocess
uses ANUGA 4.2.0 and refinement 2. Before caching a result the service checks
the per-frame water ledger, forcing, quantized field storage and peak,
producer identity, and the pinned grid and case fingerprints. Cache keys
describe physical inputs. The digest checks integrity inside the local trust
boundary. Building proposals and surveyed or factual geometry remain outside
the service.

## Verified drainage comparison

The scenario report and summary export compare the original and proposed
ANUGA runs when both result byte digests match, the server case keys match the
selected browser manifests, and the browser and solver branch lineage agree.
Comparison requires aligned forcing, producer version, grid reference,
refinement, saved frame times and reporting threshold. The report explains
an incompatibility without publishing numeric deltas.

The comparison names each run and its source. Inlet details include location
and nominal capacity in both configurations. It reports peak depth across the
saved frames, final surface storage, final area at the declared depth
threshold, final inlet capture and water-balance residual. In the retained
150 mm by three hours pilot fixture, adding two virtual inlets decreased final
surface storage by 168.566 m³ and final area at depths ≥ 5 cm by 128 m².
Blocking the two central-crossing inlets increased those quantities by
168.456 m³ and 128 m². Inlet capture is mesh-sensitive and the result
contains no pipe hydraulics. Building proposals remain unevaluated in the app.
