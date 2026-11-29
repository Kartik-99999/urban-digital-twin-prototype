# India urban digital twin prototype

The project name is intentionally undecided. This repository starts a small, geographically anchored demonstrator for exploring urban interventions before implementation.

The current slice is centered on an **approximate Royapuram, Chennai map context**. Its study boundary, building masses, terrain, drains, underground utilities, and hydrology inputs are synthetic. The Ward 58 engineering drawing identified during research has a non-reproduction restriction; none of its measurements or geometry are included here.

## Run locally

Requirements: Python 3 and Node.js 18 or newer. No npm packages are installed or needed for this prototype.

```sh
npm run dev
```

Open [http://localhost:4173](http://localhost:4173). Stop the server with Ctrl+C. The page loads CesiumJS 1.147 and OpenStreetMap tiles from their public services when the browser has internet access. If Cesium or map tiles cannot load, a local synthetic scene is shown instead.

Run the calculation checks with:

```sh
npm test
```

Run the analytical flat-grid accounting baseline with:

```sh
npm run benchmark
```

On macOS, run the local synthetic PDF intake smoke test with:

```sh
npm run test:pdf-ingest
```

It verifies PDFKit text extraction, source provenance, pending-review status, and consent/output safety checks. It also tries the Vision OCR path; this execution sandbox currently blocks Vision's model-cache access, so that check reports a skip here rather than a pass. See [document intake](docs/DOCUMENT_INGESTION.md) before processing any source PDF.

Optional external solver smoke checks are prepared but need separately installed engines. The ANUGA check requires Python 3.10–3.14 and the pinned package in `requirements-solver.txt`; the SWMM check requires EPA's `runswmm` executable. Neither external engine has been run. The current managed shell has no configured DNS resolver, outbound DNS/socket operations are denied, and no solver artifacts are cached; this does not establish whether the host outside this execution environment has network access. Commands, exact diagnostics, and scope limits are documented in [solver feasibility](docs/SOLVER_FEASIBILITY.md) and the [development progress log](docs/research/DEVELOPMENT_PROGRESS.md).

## Implemented

- Interactive Cesium city view with a labeled OpenStreetMap context layer and a no-token ellipsoid globe.
- Local fallback scene if the Cesium runtime or map tiles are unavailable.
- Surface, synthetic underground, synthetic terrain, and surface-water modes.
- Cesium first-person street mode with mouse look, WASD/arrow movement, walk/run pace, acceleration and coast-down, bounded pilot-area navigation, and a reduced overlay HUD. Collision checks use generated synthetic building footprints and—only after SHA-256 verification, CRS checks, geometry validation, and session display attestation—polygon footprints from visible imported building layers (supporting courtyard holes and concave walls). Surveyed ground elevation is not used, and imported layers never enter simulation calculations.
- View-only Chennai day/night transition driven by Cesium's sun and atmosphere lighting at 16:00 and 20:30 IST. It does not affect scenarios or simulation results; the local fallback applies only a decorative night tint.
- Deterministic 32 × 32 synthetic elevation and land-cover grid at 8 m cell spacing.
- Depth-aware excavation editor (`src/excavation-screening.js`) with a dimensioned Cesium ellipsoid cutaway where supported, a schematic canvas cutaway, trench presets and map-plane N/S/E/W + rotation nudge controls, live geometry preview updates, a scaled 2D vertical cross-section depth profile, synthetic building setback screening, synthetic road-corridor cut detection, active flood-cell ponding exposure checks, uncertainty-buffered overlap screening for visible reviewed imported layers (`unknown` vertical depth hatched explicitly), and depth-positioned traces of intersecting synthetic utility segments. Geometry checks use the same rotated footprint as the display. Neither preview models soil, foundation depths, or certifies safety.
- Top-bar spatial feature search (`src/spatial-search.js`) jumping across the approximate Royapuram anchor, `SYNTHETIC_ROAD_CORRIDORS` (rendered in both Cesium and the fallback canvas), synthetic utilities/drains, synthetic blocks, and named features inside visible reviewed imported layers (tagged `SYNTHETIC` vs `UNVERIFIED IMPORT`).
- Rainfall input with duration and four six-interval temporal profiles (uniform, early burst, mid-event peak, late burst), per-cell infiltration, synthetic inlet capacity, and coarse terrain-directed surface routing.
- Five-minute result timeline with step back/forward, `0.5× / 1× / 2× / 4×` playback speed, and reset controls, plus a mitigation/stress branch supporting both a quick two-virtual-drain preset and custom virtual inlet placement (map-picked coordinates and capacities) or synthetic inlet blockage/derating (50% / 100%) compared against baseline (`src/model.js`, `src/consequence-engine.js`).
- Deterministic synthetic neighborhood streetscape (`src/pilot-streetscape.js`) adding flanking sidewalks, road carriageways, intersection crosswalks, street trees, light poles, decorative vehicle lanes, and presentation-only rainfall surface wetness kept isolated from hydrology and collision logic.
- Deterministic SHA-256 run manifests containing synthetic provenance, model version, parameters, and parent-run links.
- Browser-local IndexedDB history for saving, reloading, and deleting scenario sets. Saved runs stay on the current browser/device and are not uploaded.
- Portable JSON scenario bundles for baseline plus optional virtual-drain branch, with input fingerprint verification and replay against the current prototype model on export/import.
- Preliminary single-inlet bidirectional weir/orifice exchange calculation with explicit caller-supplied heads, geometry, gravity, coefficients, and deadband; an availability cap prevents the calculation from removing more surface volume than supplied. It is not connected to the rainfall UI, a pipe solver, or the current synthetic runoff model, and has no pilot calibration.
- Solver-neutral coupled-volume ledger for surface/network exchange records, checking per-step and run-level mass balance and state continuity. It accounts for supplied transfer volumes and does not run either solver.
- JSON screening summary with manifests, outputs, provenance, and limits.
- Evidence-linked hydrology trace for rainfall inputs, water-balance terms, sampled depth/area outputs, and branch deltas. Road access, real pipe performance, groundwater, and downstream service effects remain unmodeled by physics solvers.
- Conditional road-corridor depth screening (`src/consequence-engine.js`) connecting scenario changes, direct sampled grid depths, geometric exposure length above illustrative `0.15 m` / `0.30 m` cutoffs, conditional accessibility flags, and unverified assumptions across synthetic corridors and visible reviewed imported road polylines (kept separate with unverified provenance), without inventing numerical risk scores, plus click-to-focus 3D navigation from report findings to the affected cell.
- Versioned synthetic simulation-to-rendering payload with explicit grid geometry, CRS/vertical-reference declarations, time axis, validation flags, sample-based depth/stage statistics, explicit bed elevation (`staticFields.bedElevationM`) and derived relative water-surface stage when supplied, explicit wet/dry routing vs reporting vs display cutoffs, optional solver velocity-vector validation (explicitly marked unavailable for the synthetic runoff model), and click-to-inspect source-cell readouts across both Cesium and the local canvas fallback.
- A persistent batched Cesium water primitive for results of at most 4,096 cells with Depth, relative Stage, and diverging `Δ Branch` (`branch − baseline`) spatial comparison display modes plus velocity arrow rendering when a solver payload emits vector fields; larger grids retain the single-tile imagery path. These display paths are presentation-only: numeric simulation results are unchanged, and browser appearance and frame-time behavior remain unverified.
- Decorative screen-space rain streaks follow the active run's six-interval rainfall profile and timeline frame; they are presentation-only and do not contribute to water-depth calculations.
- Local, session-only GeoJSON, OpenStreetMap XML 0.6, and OGC KML 2.2 vector import, with a validate-and-review gate, original-file SHA-256, computed WGS 84 bounds, source/license/date/category/accuracy metadata, user-attested local-display authorization, and explicit unverified data status. GeoJSON accepts RFC 7946 WGS 84 coordinates and a bounded legacy EPSG:32644-to-OGC:CRS84 transform; source/target CRS and operation are recorded, while unsupported CRSs and undeclared Z values are rejected. Imported vectors remain visual-only. The OSM importer handles a documented closed-area/linear-tag subset, including land use, green cover, water, roads, rail, buildings, and bounded multipolygon relations. Tag-derived colors are presentation only; supported building `height`/`min_height` tags drive display-only extrusion. Incomplete or ambiguous relation rings are skipped, and no floor-based heights are inferred. KML Point/LineString/Polygon and MultiGeometry members are supported; styles, raster overlays, tracks, and remote links are not.
- A macOS local-PDF candidate-record CLI using PDFKit text extraction and a Vision OCR fallback. It hashes the source PDF, retains per-page source anchors and text candidates, and marks records pending human review. It does not create infrastructure features, coordinates, dimensions, depths, or georeferencing. Native text extraction is verified; OCR execution is blocked by this environment's Vision model-cache sandbox restriction.
- A browser-local page transcript review flow that requires the original PDF fingerprint to match the candidate record, records user decisions/corrections in a separate sidecar, and leaves both inputs unchanged. The review module is unit-tested; browser interactions have not been exercised here.
- A local PDF-page georeferencing workflow inside document review. It requires a fingerprint-matched source PDF, accepts a separately rendered page raster, hashes the exact raster bytes locally, maps canvas clicks to original-image pixels, fits a projected affine transform from named control points, and exports a pending-review candidate after a user attestation. It does not render the PDF, verify the page match/CRS/rights, reproject, create a georeferenced raster, or promote map assets; browser interaction is not yet verified.
- **Precomputed ANUGA 2D results for the browser's own pilot inputs.** `scripts/export-pilot-solver-cases.mjs` exports the synthetic grid, land cover, inlets and hyetograph; `benchmarks/anuga/pilot_surface.py` solves them with ANUGA 4.2.0 (closed ledger, lake-at-rest check, mesh-refinement study). When a run's physical inputs match a catalogued case (150 mm / 3 h / uniform: baseline, the two-virtual-drain preset, or blocked central-crossing inlets), `Model: ANUGA 2D` switches the scene, timeline, Δ Branch overlay, cell probe, corridor screening and report to the solver result, after verifying its SHA-256 and grid fingerprint. The report compares both producers on the same inputs. Inputs remain synthetic and inlets are capacity sinks; see [solver feasibility](docs/SOLVER_FEASIBILITY.md).
- Mapped OSM building footprints for the pilot window (51, ODbL, version-locked and replayable, kept whole and unheighted) behind the review gate, plus a scene control that hides the synthetic massing so navigation uses the mapped outlines.
- Excavation alternatives: save up to four screened cuts and compare their separate evidence counts side by side, with no score; restore any one into the editor.
- Promotion readiness for every reviewed layer: ten explicit criteria, never promoting automatically.
- Flow tracers advected through solver-emitted velocity at a declared 100× time-lapse (static under reduced motion); never shown for the screening model, which emits no velocity.
- Water-balance, inlet-exchange equation, geometry, hyetograph, OSM/GeoJSON/KML import, solar-time transitions, street-camera movement, lineage, bundle tamper-detection, solver-case keys, solver-result verification, flow-tracer and storage-record tests using Node's built-in test runner (185 tests), plus eight Playwright journeys in `e2e/` and an opt-in GPU measurement (`e2e/rendering.perf.mjs`).

## What the simulation means

The rainfall model is an **illustrative screening calculation**. It routes water over a closed synthetic grid using a coarse explicit Manning-style flow approximation. Infiltration is a fixed synthetic cell rate. Drains remove water through capacity sinks; the prototype does not model an actual pipe network. Rain is uniform in space, while its event total is distributed over six equal time intervals using the selected profile. A controlled planar-slope test shows material timestep sensitivity, so the current routing output must not be interpreted as a physical flood prediction. The model has not been calibrated or validated against a surveyed terrain surface, measured storm, drainage inventory, or observed flood event.

For three input combinations, a precomputed ANUGA 2D shallow-water solution of the same synthetic problem is available. It closes its volume ledger to about 10⁻⁹ m³ and its depth field changes slowly under mesh refinement, but its inlets are capacity sinks whose capture does not converge with refinement, and nothing in it is calibrated. On these inputs ANUGA peaks at 1.31 m where the screening model peaks at 0.84 m.

The reported water depths and affected areas describe only those synthetic inputs. They are not flood forecasts, engineering estimates, evidence of drainage deficiency, or statements about actual Chennai conditions. Decorative rain follows the entered forcing profile but is not a weather simulation. The excavation check only reports intersections with the lines in its synthetic asset list. A clear result is not an excavation safety clearance.

## Data and attribution

- The base map uses interactive OpenStreetMap raster tiles for visual orientation. The app displays OpenStreetMap attribution and does not extract map features or feed tile pixels into simulation calculations. Tile availability is best-effort; the service is not an offline or bulk-download source.
- Every underground asset, drain, elevation, and building mass is generated by code and marked synthetic in the interface or model metadata.
- The map center is an approximate context point, not a surveyed study boundary.
- No Google imagery, Google 3D Tiles, restricted municipal drawings, personal data, or confidential utility records are bundled.
- CesiumJS is loaded from a version-pinned public CDN. This avoids installing dependencies in the restricted development environment, but requires network access for the full globe renderer. The fallback scene and simulation calculations are local.

## Structure

- `src/model.js` — deterministic synthetic inputs, excavation geometry, and rainfall routing.
- `src/scenario.js` — canonical input manifest, content-addressed run ID, and model execution wrapper.
- `src/scenario-store.js` — browser-local IndexedDB scenario history.
- `src/scenario-bundle.js` — bounded JSON bundle import/export, manifest checks, and deterministic model replay.
- `src/drainage-plan.js` — shared branch drainage planner used by the interface and the solver case exporter.
- `src/solver-cases.js`, `src/pilot-solver-cases.js` and `scripts/export-pilot-solver-cases.mjs` — physical-input case keys, grid fingerprints and the exported ANUGA pilot cases (`benchmarks/anuga/pilot-cases/`).
- `benchmarks/anuga/pilot_surface.py`, `compare_refinements.py`, `compare_pilot_results.py` — ANUGA pilot runner, mesh-refinement comparison and cross-platform reproduction check.
- `src/solver-results.js`, `scripts/build-solver-catalog.mjs` and `data/solver-results/anuga-pilot/` — fingerprinted catalogue of precomputed results, verification, decoding and solver run records.
- `src/flow-tracers.js` — presentation-only particle advection through solver velocity fields.
- `src/solver-benchmarks.js` — analytical flat-grid accounting and wet/dry cases, plus synthetic slope-direction invariants and a timestep-sensitivity diagnostic; these do not validate urban hydraulics.
- `src/inlet-exchange.js` — caller-parameterized single-inlet weir/orifice exchange estimate and surface-availability cap; not a solver adapter.
- `src/coupling-ledger.js` — per-step surface/network volume accounting contract for future solver adapters.
- `src/hydrology-evidence.js` and `docs/HYDROLOGY_EVIDENCE_GRAPH.md` — versioned evidence links from synthetic run inputs to computed outputs and exact branch comparisons; not a city-wide consequence engine.
- `src/consequence-engine.js` — modular, evidence-linked conditional road-corridor screening graph (`urban-consequence-graph/1`) distinguishing user changes, direct sampled depths, geometric threshold exposure, conditional flags, and unverified assumptions without numerical risk scores, linking findings to 3D map focus.
- `docs/schemas/hydrology-evidence-graph.schema.json` — versioned evidence graph payload shape.
- `docs/schemas/consequence-graph.schema.json` — versioned conditional road-corridor screening graph payload shape.
- `src/simulation-result.js` — validated multi-field render contract (`urban-simulation-result` v2) and deterministic cell sampler `sampleSimulationFieldAtLocal`.
- `src/imported-building-obstacles.js` — bounded local-ENU building polygon obstacle extractor for reviewed GeoJSON/OSM/KML layers.
- `src/geospatial-import.js` — bounded local GeoJSON parser, computed spatial extent, source metadata, and explicit human-review attestation.
- `src/osm-import.js` — bounded OSM XML 0.6 node/way parser, building-multipolygon reconstruction, visual-only GeoJSON, and explicit-tag building height metadata.
- `src/osm-area.js` and `src/osm-visual-style.js` — bounded OSM area/line tag semantics and presentation-only colors for imported feature classes.
- `src/kml-import.js` — bounded, entity-safe OGC KML 2.2 vector parser; maps geometry, ExtendedData, and altitude-mode declarations into visual-only GeoJSON without following links.
- `src/excavation-geometry.js` — shared local-metre excavation footprint and cutaway geometry used by conflict screening and rendering.
- `src/excavation-screening.js` — uncertainty-aware excavation screening across synthetic utilities, synthetic building setbacks, and visible reviewed imported infrastructure layers.
- `src/spatial-search.js` — searchable spatial index of synthetic pilot landmarks and named reviewed imported features.
- `src/street-navigation.js` — deterministic first-person movement with walk/run targets and bounded acceleration in the shared WGS 84 local ENU frame.
- `src/environment-cycle.js` — Chennai-local day/night scene time targets, transition easing, and IST display formatting.
- `src/geodesy.js` — dependency-free WGS 84 geodetic, ECEF, and local ENU transformations.
- `scripts/ingest-authorized-pdf.swift` — local macOS PDF text/OCR candidate-record intake; requires explicit user authorization attestation.
- `docs/DOCUMENT_INGESTION.md` and `docs/schemas/source-document-record.schema.json` — PDF intake semantics and versioned record contract.
- `src/document-review.js`, `tests/document-review.test.mjs`, and `docs/schemas/source-document-review.schema.json` — candidate validation and a separate fingerprint-bound human review artifact; no automatic asset promotion.
- `src/page-georeferencing.js`, `src/page-georeferencing-ui.js`, their tests, and `docs/PAGE_GEOREFERENCING.md` — local page-raster control picking, affine fitting, source/raster provenance, fit diagnostics, and no automatic layer promotion.
- `docs/schemas/page-georeference-candidate.schema.json` — versioned, pending-review georeference candidate contract.
- `tests/run-pdf-ingest-smoke.sh` and `tests/fixtures/create-pdf-fixture.swift` — synthetic macOS PDFKit/Vision smoke test. The OCR check reports an explicit environment skip when Vision's model cache is inaccessible.
- `docs/GEOSPATIAL_IMPORT.md` — import format, licensing, provenance, and safety limits.
- `docs/SIMULATION_TO_RENDERING_CONTRACT.md` — implemented synthetic result path and still-open solver adapter requirements.
- `scripts/run-analytical-benchmarks.mjs` — prints the reproducible benchmark report as JSON.
- `src/map-scene.js` — Cesium scene, raster overlays, and local fallback renderer.
- `src/water-grid-renderer.js` — batched per-cell Cesium water primitive for small raster outputs; synthetic depth values control color/show attributes and are not altered.
- `src/render-metrics.js` — opt-in, bounded Cesium main-thread render-pass timing (`?renderMetrics=1`); excludes GPU completion and is not an FPS counter.
- `src/app.js` — interaction state, scenario branch, timeline, local history, and export.
- `src/styles.css` — responsive, city-first interface.
- `tests/model.test.mjs` — calculation and geometry checks.
- `tests/inlet-exchange.test.mjs` — free-weir, orifice, surcharge, deadband, overdraw cap, and equation-to-ledger accounting checks.
- `tests/coupling-ledger.test.mjs` — dry, capture, surcharge, continuity, and malformed/unbalanced exchange checks.
- `docs/research/` — initial feasibility research, roadmap, progress log, and proposed decisions.
- `docs/DATA_REGISTER.md` — source metadata, access/licensing status, and data handling gates.
- `docs/PHASE_0_GATE.md` — unresolved permissions, survey requirements, and pilot exit checks.
- `docs/ARCHITECTURE.md` — current prototype boundaries and next architecture steps.
- `docs/SOLVER_FEASIBILITY.md` — current SWMM/ANUGA research and solver validation gates.
- `docs/research/RENDERING_AND_SYSTEMS_REVIEW.md` — verified renderer baseline, adjacent systems, and a proposed web rendering path.
- `docs/research/DEVELOPMENT_PROGRESS.md` — dated evidence log separating verified work, research, blockers, and next steps.
- `benchmarks/anuga/flat_uniform_rain.py` and `benchmarks/swmm/single_subcatchment.inp` — small external-engine smoke cases; pending execution with installed solvers.
- `scripts/run-swmm-smoke.sh` — runs the SWMM fixture and confirms the expected continuity report sections are present.
- `docs/schemas/run-manifest.schema.json` — versioned JSON Schema for synthetic run inputs and branch lineage.
- `docs/schemas/scenario-bundle.schema.json` — versioned JSON Schema for portable scenario bundles.
- `docs/schemas/coupled-step.schema.json` — versioned input shape for surface/network volume-ledger steps.

## Current gaps

- No backend, database, PostGIS, server-side job queue, user accounts, or restricted-data controls.
- No real municipal engineering data, document asset extraction, end-to-end map georeferencing, sensor feed, or source verification. Local PDF intake, transcript review, and a page-raster control-point candidate UI are implemented, but browser behavior, OCR execution, raster export/reprojection, independent check points, and asset promotion are not verified or implemented. Reviewed transcripts and georeference candidates do not become infrastructure assets.
- No calibrated hydraulic solver, in-browser solver execution, network-coupled pilot model, flood depth validation, uncertainty propagation, or multi-system cascading consequence engine. ANUGA results exist only for three precomputed synthetic cases with capacity-sink inlets. The standalone inlet relation is not connected to a hydraulic model and its coefficients are uncalibrated. The rainfall report has a narrower evidence trace for the current synthetic model only.
- Scenario bundles only support this prototype's current synthetic model version plus synthetic virtual-drain (`add_virtual_drains`) and inlet-blockage (`block_synthetic_inlets`) interventions. Import checks the input fingerprint and replays the model, but bundles are user-editable and are not digitally signed.
- No multi-user project history or backup service; IndexedDB can be cleared by the browser or operating system.
- No open-source license has been assigned to this repository yet. The code, external services, map data, and any future datasets need a separate license review before public release.

## Research and decisions

Start with [initial research](docs/research/INITIAL_RESEARCH.md), [the renderer and systems review](docs/research/RENDERING_AND_SYSTEMS_REVIEW.md), [the roadmap](docs/research/ROADMAP.md), [the progress log](docs/research/DEVELOPMENT_PROGRESS.md), and [the decision log](docs/research/DECISION_LOG.md). The name is undecided and proposed architecture choices remain revisable.
