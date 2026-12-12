# Development progress — 27 November 2026

This log records repository evidence and work executed in this session. “Verified” means observed in the checked-out files or reproduced with a local command. Research findings are not presented as implemented functionality.

## Repository and Git state

- The repository was inspected before edits. It contains a static HTML/CSS and vanilla JavaScript application; there was no `.git` directory or prior commit history to inspect.
- A local baseline was initialized on branch `main` as commit `92b8906` (`chore: snapshot existing prototype baseline`). The commit used an explicit command-local identity, and no remote was configured. This is a new snapshot, not recovered project history.
- The app uses CesiumJS 1.147 from a CDN, OpenStreetMap raster context, ellipsoid terrain, generated building boxes and synthetic underground/terrain features. Existing interaction and local calculations were preserved.
- The restricted Ward 58 drawing is not present in or used by the prototype. The repository documents its non-reproduction restriction.

## Completed and verified

- `npm test`: **26/26 tests pass**.
- `npm run benchmark`: **3/3 analytical flat-grid checks pass**. The largest observed residual is approximately `1.9e-10 m³`.
- These checks cover deterministic synthetic accounting, timing, geometry, scenario lineage/bundle behavior, and the solver-neutral coupled-volume ledger. They do not verify physical hydraulics, sloped routing, or field accuracy.
- Existing prepared external smoke cases were inspected: ANUGA's flat, closed domain expects 100 m³ gross rain volume; SWMM's synthetic 1 ha catchment receives 150 m³ gross rainfall input. These expected inputs are not solver output.
- The coupling ledger and its schema were inspected. It validates supplied per-step and run-level exchanges and continuity; it does not calculate inlet capture, pipe flow, surcharge, or surface hydraulics.
- Existing renderer code was inspected. No photogrammetric/surveyed buildings, first-person movement, dynamic day/night, moving traffic, or physically modeled rainfall effects are implemented.

## Solver execution gate — blocked, no external result

Environment observed: macOS 27.3 arm64; Python 3.14.5 (default `python3` is 3.9.6); Node 24.16.0; CMake 4.3.3; `cc`, `clang`, and Xcode Command Line Tools are present. Conda/Mamba, ANUGA, PySWMM, SWMM, `swmm_api`, and `runswmm` are absent. Docker's client is installed but no daemon is running.

Attempts made:

1. Created isolated environment `/private/tmp/urban-twin-anuga-venv` using Python 3.14.
2. Attempted `python -m pip install -r requirements-solver.txt`; it failed before package download because DNS could not resolve `pypi.org` (`NameResolutionError`).
3. Attempted local shell access to GitHub with read-only `git ls-remote`; it failed because DNS could not resolve `github.com`. Official source pages and documentation were separately reviewable through web research, but package source was not downloaded or audited locally.
4. Attempted the existing ANUGA runner; it exited with `No module named anuga`.
5. Attempted the SWMM smoke runner; it exited because `runswmm` is not installed.

ANUGA's current stable installation documentation says Python 3.10–3.14 is supported, so the active Python version itself is not the observed blocker. EPA's official download page lists SWMM 5.2.4; its source can be built locally with available tools after source access is restored. **No ANUGA, SWMM, or physically coupled result was executed or verified.**

## Coupling candidate — research only, not adopted

Research surfaced [`stoiver/anuga_drainage`](https://github.com/stoiver/anuga_drainage), with documentation describing a bidirectional weir/orifice exchange, an ANUGA/SWMM backend, whole-second PySWMM steps, optional smoothing/clamping, outfall boundary handling, and separate surface/network/coupling volume diagnostics. Its documentation also notes that backend sign conventions differ and that requested SWMM exchange may differ from realized node flow. That is a useful candidate and an important integration risk.

The package source has not been installed or locally audited, its exact environment compatibility has not been reproduced, and none of its examples, exchange coefficients, or conservation claims has been independently tested here. D-023 therefore remains proposed. The next coupling work should compare solver-native volumes and the project's ledger across dry, capture, surcharge, overflow, outfall, and timestep cases before any adoption decision.

## Renderer and adjacent-systems research — research only

Created [renderer and systems review](RENDERING_AND_SYSTEMS_REVIEW.md). The proposed near-term path keeps CesiumJS as the single browser geospatial renderer, uses independently sourced editable model data separately from visual tiles, and sends model result fields into rendering without letting effects modify those values. WebGPU/Three.js and streamed Unreal/Omniverse are alternatives requiring measured fidelity, hardware, latency, and operating-cost tests. This is a proposed direction only; **no visual or renderer code changed in this milestone**.

Adjacent systems reviewed include MIT CityScope, UrbanSim, Digital Twin Victoria, InfraRisk, and India's Call Before u Dig service. In particular, InfraRisk already studies cascading failures across infrastructure networks, so the project must avoid novelty claims based on consequence graphs alone. CBuD provides a utility-owner coordination process; it is not evidence that public simulation-ready utility geometries or an asset API are available.

## Data, safety, and access status

- The pilot remains approximate Royapuram, Chennai context; there is no authorized municipal utility/drainage dataset, surveyed terrain, high-resolution rainfall series, calibrated model, or independent flood-event validation in the prototype.
- Ward 58 data remains excluded pending written permission covering digitization, derived data, display, exports, and release.
- OSM is used as raster context with attribution; its tile pixels are not extracted into model data. All underground features, drains, elevation grid, and building masses remain synthetic.
- Sensitive infrastructure access controls are not implemented because no restricted asset data/backend exists. Do not expose restricted infrastructure records in a public demo or repository.

## Files changed in this milestone

- `docs/research/RENDERING_AND_SYSTEMS_REVIEW.md` — verified renderer state, competing systems, and rendering proposal.
- `docs/SIMULATION_TO_RENDERING_CONTRACT.md` — proposed normalized output interface and adapter acceptance gates.
- `docs/SOLVER_FEASIBILITY.md` — updated third-party coupling candidate and observed local install/run blockers.
- `docs/research/ROADMAP.md` — current verified baseline, blockers, and revised coupling audit gate.
- `docs/research/INITIAL_RESEARCH.md` — corrected stale statement that no packaged coupling candidate exists.
- `docs/research/DECISION_LOG.md` — updated D-021 and added proposed D-023; no new coupling choice accepted.
- `docs/ARCHITECTURE.md` — linked the coupling candidate and renderer handoff contract to the intended solver boundary.
- `README.md` — links to the research/progress records and discloses the solver execution attempt.
- This file — milestone evidence and status.

## Remaining blockers and next engineering objective

**Highest priority:** restore access to package/source artifacts (or provide an authorized local mirror), then install isolated ANUGA/SWMM environments, run the 100 m³ and 150 m³ benchmark inputs, retain complete reports and version manifests, and review continuity results. Next audit/reproduce `anuga_drainage` on minimal dry/capture/surcharge/overflow cases; only then implement adapters against real solver outputs and attempt physical coupling.

In parallel, preserve the renderer data contract and prototype a bounded local scene only when a licensed/synthetic asset set is selected. Do not infer that the app is photorealistic or that its current water view comes from an external solver. Authorized municipal data, vertical datum/coordinate control, survey observations, and independent validation remain separate gates.

## 27 Nov 2026 — render boundary and local GeoJSON layers

### Completed and verified

- Added `src/simulation-result.js`, a versioned (`urban-simulation-result` v1) adapter for the existing synthetic raster output. It declares grid geometry, row orientation, cell location, elapsed seconds, approximate horizontal reference, unknown-relative vertical datum, run/model identity, warning classification, and the maximum sampled frame depth. The adapter copies depth frames into frozen arrays and checks frame dimensions, units, time ordering, nonnegative values, and the maximum against emitted values.
- Connected `MapScene` to the canonical result boundary. Cesium and canvas fallback water layers now read the same versioned fields instead of raw model `depths` and `metrics`. The Cesium raster footprint is computed from the canonical grid origin, cell spacing, and dimensions. This renderer currently accepts only the declared approximate Royapuram local frame.
- Added `src/geospatial-import.js`, a bounded GeoJSON parser for supported point, line, and polygon types. It accepts RFC 7946 longitude/latitude coordinates or explicit CRS84, rejects other declared CRSs, invalid coordinates, open polygon rings, invalid dates, and excessive text/features/positions.
- Added a top-bar local GeoJSON import dialog. User-entered source, license, attribution, and date remain labeled unverified. Imported layers display in the Cesium viewer or local fallback, can be hidden or removed, remain in memory only for the current page session, and are not passed into simulation calculations.
- Added tests for result normalization and rejection paths, GeoJSON geometry/provenance, CRS and coordinate failures, open rings, date validation, and text size limits.
- Updated the simulation-rendering contract, architecture, README, and added `docs/GEOSPATIAL_IMPORT.md`.

### Test and benchmark results

- `npm test`: **33/33 pass**.
- `npm run benchmark`: **3/3 analytical cases pass**. The largest observed flat-grid mass-balance residual remains `1.8736e-10 m³`.
- `node --check` passes for `app.js`, `map-scene.js`, `simulation-result.js`, and `geospatial-import.js`.
- A browser smoke run could not be completed: the sandbox rejected the Python server's localhost bind with `PermissionError: [Errno 1] Operation not permitted`; a cached headless Chrome attempt against `file://` aborted with exit code 134 and no diagnostic output. Cesium/WebGL behavior, UI interaction, and the CDN path therefore remain unverified in-browser.

### Not completed / limits

- ANUGA and EPA SWMM still have not been installed or executed. No external solver result, physical coupling, calibrated result, or real flood validation exists. The prior DNS failures to PyPI/GitHub remain the package-access blocker.
- GeoJSON import is not reprojection, document OCR, GIS database ingestion, rights validation, or a secure access-control boundary. It is visual-only, memory-only, and limited to CRS84 geographic vectors.
- The renderer interface covers only a 32 × 32 synthetic depth raster. It carries no velocity, stage, pipe state, exchange, mesh connectivity, or actual solver quality fields.
- No cinematic asset reconstruction or photorealistic rendering feature was added in this milestone.

### Files changed

- `src/simulation-result.js`, `src/geospatial-import.js`, `src/map-scene.js`, `src/app.js`, `index.html`, and `src/styles.css`.
- `tests/simulation-result.test.mjs`, `tests/geospatial-import.test.mjs`.
- `docs/SIMULATION_TO_RENDERING_CONTRACT.md`, `docs/GEOSPATIAL_IMPORT.md`, `docs/ARCHITECTURE.md`, and `README.md`.

### Next engineering objective

First exercise the browser workflow in an environment that permits a local HTTP server, including Cesium GeoJSON display, fallback rendering, frame scrubbing, and console errors. Next pursue the solver execution gate only after package network access or an authorized local artifact mirror is available. Rendering research can proceed independently, but visual assets must be licensed and the next scene milestone should be measured against available hardware rather than making city-scale photorealism claims.

## 27 Nov 2026 — OSM XML ingestion and bounded first-person navigation

### Completed and verified in source/tests

- Added a bounded OpenStreetMap XML 0.6 parser. It converts tagged nodes, `highway=*` ways, and closed `building=*`/`building:part=*` ways into GeoJSON; retains OSM IDs and tags; records extract time when available; rejects custom entities and invalid coordinate bounds; and reports unsupported relation geometry and incomplete ways. Imported vectors remain session-only, visibly unverified, and disconnected from the synthetic calculators.
- Added a local file-size guard before reading vector files into browser memory. The UI accepts GeoJSON and `.osm`/`.xml`, includes ODbL attribution guidance, labels the combined dialog as a vector importer, and displays credits from visible imported layers in the map attribution strip.
- Added Cesium first-person street navigation with a camera transition, pointer-lock look, WASD/arrow input, walk/run, diagonal speed normalization, pilot-extent bounds, Escape exit, and a reduced overlay. Keyboard shortcuts are suppressed while in street mode. The camera is positioned 2.5 m above the ellipsoid and has no terrain/building collision or surveyed elevation.
- Added parser tests for XML safety, unsupported geometry warnings, ID/tag preservation, invalid coordinates, input bounds, and prototype-like tag keys; added movement tests for speed, turning, pitch, extent, diagonal normalization, and invalid input.

### Verification results

- `npm test`: **43/43 pass**.
- `npm run benchmark`: **3/3 analytical flat-grid cases pass**; maximum absolute water-volume accounting residual is `1.8735590856522322e-10 m³`.
- `node --check` passes for the changed app, scene, parsers, movement module, and tests. `git diff --check` passes.
- Browser interaction remains **unverified**. The earlier local HTTP server bind was denied by the sandbox and cached headless Chrome aborted. In this turn, `git ls-remote` again could not resolve `github.com`; the request for unsandboxed cloning was rejected by the configured approval policy. No OSM dataset was downloaded or bundled.
- No ANUGA or SWMM executable was run in this milestone. No external hydraulic result is claimed.

### Data, security, and visual limits

- OSM XML support is a user-provided local import, not a downloader. The parser does not authenticate a file's origin or rights, reconstruct multipolygon relations, process PBF, or infer missing heights. Preserved tags are source attributes, not verified engineering evidence.
- Imported features display as visual context and do not feed simulation. The synthetic building boxes, utility lines, terrain, and rainfall grid remain the only other neighborhood geometry; first-person navigation does not make the scene photorealistic or survey accurate.
- Provenance remains unverified. Do not load sensitive utility records into shared or recorded demonstrations.

### Files changed

- `src/osm-import.js`, `src/street-navigation.js`, `src/app.js`, `src/map-scene.js`, `src/geospatial-import.js`, `index.html`, and `src/styles.css`.
- `tests/osm-import.test.mjs`, `tests/street-navigation.test.mjs`.
- `README.md`, `docs/ARCHITECTURE.md`, `docs/GEOSPATIAL_IMPORT.md`, `docs/DATA_REGISTER.md`, `docs/research/RENDERING_AND_SYSTEMS_REVIEW.md`, `docs/research/ROADMAP.md`, and this log.

### Next engineering objective

Exercise the import and street-navigation UI in a browser-enabled environment with a licensed small OSM extract, checking attribution, rendered geometry, pointer-lock behavior, Escape, and fallback recovery. In parallel, restore access to solver packages/source, execute the ANUGA and SWMM benchmarks, and continue the coupling audit. Next rendering work should turn source-provided building-height tags into separately labeled visual geometry only after verifying Cesium extrusion behavior and its interaction with ground-clamped road vectors.

## 27 Nov 2026 — explicit OSM building-height visualization

### Completed and verified

- The bounded OSM XML importer now parses a limited, explicit subset of `height` and `min_height` values into meter-based display attributes. It accepts numeric meters (including supported meter spellings) and numeric feet/inches notation, caps visualization heights at 1,000 m, rejects incomplete or malformed vertical ranges, and does not infer height from floors or footprint geometry.
- Cesium rendering separates height-tagged building features from ground-clamped context and assigns polygon base/extrusion heights from those parsed attributes. The local canvas fallback draws simple extruded masses from the same values. These imported shapes remain visual-only and do not affect excavation or rainfall calculations.
- The import status reports how many footprints have explicit supported heights and how many remain flat. Unsupported height tags produce conversion warnings. Partial Cesium layer additions are removed if a later data-source addition fails.
- Updated the importer documentation, data register, architecture description, rendering review, README, and proposed decision D-024.
- `npm test`: **44/44 pass**.
- `npm run benchmark`: **3/3 synthetic flat-grid analytical accounting cases pass**. Largest observed absolute residual: `1.8735590856522322e-10 m³`.
- `node --check` passes for the changed JavaScript modules and tests; `git diff --check` passes.

### Implemented but not browser-verified

- The Cesium extrusion and canvas fallback have not been visually exercised in a browser in this environment. The Cesium API path, terrain-relative base behavior, and appearance therefore remain unverified. No licensed OSM extract was loaded as a live visual acceptance case.
- OSM tag accuracy, footprint positional accuracy, terrain-relative height correctness, source rights, and currentness remain unverified. These shapes are not suitable for engineering measurements.

### Not completed / limits

- No external solver was installed or run in this milestone. ANUGA/SWMM execution and physical coupling remain blocked by the previously recorded package/source network-access failure.
- The OSM parser still omits relation-based multipolygons and is not a PBF importer, reprojection pipeline, or document-ingestion workflow. Imported geometry remains session-only, visual-only, and disconnected from the scientific model.
- No cinematic asset pipeline, surveyed terrain, photorealistic scene, government infrastructure data, or real-world flood validation was added.

### Files changed

- `src/osm-import.js`, `src/map-scene.js`, `src/app.js`.
- `tests/osm-import.test.mjs`.
- `README.md`, `docs/ARCHITECTURE.md`, `docs/DATA_REGISTER.md`, `docs/GEOSPATIAL_IMPORT.md`.
- `docs/research/DECISION_LOG.md`, `docs/research/RENDERING_AND_SYSTEMS_REVIEW.md`, and this progress log.

### Next engineering objective

The next visual increment should establish an actual browser acceptance path for the Cesium height-tagged feature grouping and check terrain-relative extrusion with an authorized small OSM extract. In parallel, continue solver environment investigation only if package access conditions change; otherwise provide the user with the exact offline dependency requirements and keep advancing independent renderer/data-import work.

## 27 Nov 2026 — depth-aware excavation cutaway

### Completed and verified

- Added `src/excavation-geometry.js` as the shared, validated local-east/north footprint and depth-envelope builder. The synthetic intersection checker now uses the same oriented footprint calculation as the renderer, reducing the risk that the displayed cut and checked shape disagree.
- The Cesium scene now attempts a display cutaway for the entered rectangle: it clips the ellipsoid inside the footprint, draws four depth walls and a floor, and restores any prior globe clipping collection when the cutaway is replaced or the scene falls back. If clipping polygons are unsupported, Cesium shows a surface outline.
- The local canvas fallback draws a schematic open cutaway with walls and a floor. The excavation dialog states that the display uses an ellipsoid and synthetic utility lines, not terrain or soil physics, and cannot establish safety.
- Added five geometry tests covering dimensions, rotation, depth closure, immutability, invalid inputs, and exact agreement between the screening and display footprints. Updated README, architecture, decision log, and this progress log.
- `npm test`: **49/49 pass**.
- `npm run benchmark`: **3/3 synthetic flat-grid accounting cases pass**. Largest absolute balance residual: `1.8735590856522322e-10 m³`.
- JavaScript syntax checks and `git diff --check` pass.

### Implemented but not browser-verified

- Cesium clipping support, wall polygon winding, floor visibility, cutaway replacement/cleanup, and the local canvas presentation have not been exercised in a browser. Cesium documents clipping polygons as WebGL 2-only; the implementation checks that capability and degrades to an outline when unavailable.

### Not completed / limits

- The cutaway is a visualization envelope built from entered dimensions over the current ellipsoid provider. It does not alter a DEM, represent strata, compute excavation stability, simulate groundwater, or change the synthetic utility-intersection result.
- Utility locations and depths remain synthetic and unverified. No real underground asset record is evaluated.
- External solvers, physical hydraulic coupling, authorized municipal data, surveyed terrain, and real-world validation remain outstanding.

### Files changed

- `src/excavation-geometry.js`, `src/model.js`, `src/map-scene.js`, `index.html`.
- `tests/excavation-geometry.test.mjs`.
- `README.md`, `docs/ARCHITECTURE.md`, `docs/research/DECISION_LOG.md`, and this progress log.

### Next engineering objective

Create a browser acceptance route and inspect the Cesium cutaway with the pinned 1.147 runtime, including WebGL 2 supported and fallback cases. Keep the solver gate active when dependency access changes; meanwhile continue independently advancing the editable geospatial/scene pipeline without representing synthetic geometry as surveyed city data.

## 27 Nov 2026 — depth-positioned excavation conflict traces

### Completed and verified

- Added Liang–Barsky segment clipping against the same oriented local-metre trench footprint used by conflict screening. Direct synthetic utility conflicts are clipped to the trench, placed at the midpoint of their nominal overlap depth, and drawn in the cutaway; point-only touches get a point marker. Assets whose tops are deeper than the proposed excavation are omitted from the trace geometry.
- The underground view now places each synthetic centerline at the midpoint of its declared depth interval rather than lifting every line to a fixed above-ground height. These remain illustrative x-ray overlays, not measured subsurface positions.
- The application passes only `checkExcavation` direct-conflict records into the visualization. Imported vectors and unverified user files do not become utility assets.
- Added unit tests for rotated clipping, depth-overlap filtering, out-of-footprint rejection, tangential markers, and consistency with the synthetic checker. Updated README, architecture, decision log, rendering review, and this progress log.
- `npm test`: **51/51 pass**.
- `npm run benchmark`: **3/3 synthetic flat-grid accounting cases pass**; largest absolute residual remains `1.8735590856522322e-10 m³`.
- JavaScript syntax checks and `git diff --check` pass.

### Implemented but not browser-verified

- Cesium polyline/point rendering inside the clipped opening, x-ray visibility of below-ellipsoid centerlines, and canvas draw order have not been inspected in a browser. Depth geometry remains synthetic and has no authoritative vertical datum.

### Not completed / limits

- The conflict traces visualize the synthetic model's reported direct overlaps only. They do not estimate failure likelihood, damage, or safety and do not include real utility records.
- Excavation mechanics, soil or foundation response, groundwater effects, surveyed terrain, external hydraulic solvers, and field validation remain unimplemented.

### Files changed

- `src/excavation-geometry.js`, `src/map-scene.js`, `src/app.js`.
- `tests/excavation-geometry.test.mjs`.
- `README.md`, `docs/ARCHITECTURE.md`, `docs/research/DECISION_LOG.md`, `docs/research/RENDERING_AND_SYSTEMS_REVIEW.md`, and this log.

### Next engineering objective

Browser-test the end-to-end excavation preview with a screenshot and inspect cutaway clipping, utility line depth visibility, and fallback behavior. Continue improving the real-data workflow only with authorized data; no synthetic trace should be labeled as a real municipal asset. Revisit solver installation if package-network access changes.

## 27 Nov 2026 — WGS 84 local coordinate frame

### Completed and verified

- Added `src/geodesy.js`, a dependency-free WGS 84 geodetic ↔ ellipsoid ECEF ↔ local ENU transform. The surface inverse solves for the ellipsoid intersection so local east/north locations map back to the globe at ellipsoid height zero.
- Replaced fixed metres-per-degree projection in Cesium feature rendering and first-person street movement with the shared ENU transform. Study and water-raster bounds now transform all four local rectangle corners.
- Versioned the simulation-to-rendering payload as version 2 and declared its WGS 84 ENU ID, transformation description, anchor coordinates, and ellipsoid height. The map renderer rejects the old approximate version-1 frame instead of silently treating it as the new transform.
- Kept the study anchor approximate and synthetic model elevations explicitly unknown-relative. No solver input or rainfall calculation changed. Scenario bundle schemas and run fingerprints remain unchanged.
- Added geodesy tests for anchor, local ground round trips, full 3D round trips at a separate high-latitude anchor, bounds, and invalid inputs; updated street navigation and renderer-contract tests.
- `npm test`: **55/55 pass**.
- `npm run benchmark`: **3/3 synthetic flat-grid accounting cases pass**. Largest absolute mass-balance residual: `1.8735590856522322e-10 m³`.
- `node --check` passes for all changed JavaScript files and tests; `git diff --check` passes.

### Implemented but not browser-verified

- Cesium feature placement, ground clamping, water-raster alignment, and camera movement have not been inspected in a running browser. The current raster overlay uses a longitude/latitude extent rectangle derived from four ENU corners; this is a display approximation for the small pilot extent, not a change to numeric simulation data.

### Not completed / limits

- A mathematically defined ellipsoid transform does not make the Royapuram anchor, buildings, roads, utilities, elevations, or water model surveyed or accurate. The vertical datum remains unknown-relative synthetic.
- The render-result format changed from v1 to v2; old v1 payloads are rejected. Scenario bundle formats and deterministic model run hashes were not changed.
- No external ANUGA or EPA SWMM solver was installed or executed, and physical hydraulic coupling remains unverified. In this execution environment GitHub cannot resolve (`git ls-remote` reports `Could not resolve host: github.com`; macOS `scutil --dns` reports no DNS configuration). Bun is not on `PATH`; a Bun 1.4.5 archive exists in Homebrew's download cache but has not been installed or used.

### Files changed

- Added `src/geodesy.js` and `tests/geodesy.test.mjs`.
- Updated `src/map-scene.js`, `src/street-navigation.js`, `src/simulation-result.js`, `tests/street-navigation.test.mjs`, and `tests/simulation-result.test.mjs`.
- Updated `docs/SIMULATION_TO_RENDERING_CONTRACT.md`, `docs/research/RENDERING_AND_SYSTEMS_REVIEW.md`, this progress log, and `docs/research/DECISION_LOG.md` (D-027).

### Next engineering objective

Exercise the v2 result renderer and revised Cesium coordinate placement in a browser when a browser runtime is available. In parallel, continue authorized geodata ingestion and the synthetic document provenance workflow. Resume external solver installation only when a supported network or offline package source becomes available; do not treat the accounting benchmarks as hydraulic validation.

## 27 Nov 2026 — reviewed, provenance-first vector intake

### Completed and verified

- Changed GeoJSON/OSM import from immediate display to a two-step validate-and-review flow. Before adding a layer, the app computes SHA-256 over the original file bytes, validates geometry and WGS 84 coordinates, derives geometry types and spatial bounds, and presents source, date, license, attribution, location, category, declared positional accuracy/basis, extraction method, CRS, and file fingerprint.
- Added a required user attestation for authorization to use and display the file in the local session. The resulting record says `user-attested-for-session-display`; source and asset claims remain `unverified-user-import` and `metadataClaimsVerified: false`.
- Added a defensive gate in `MapScene.addGeoJsonLayer` so unreviewed records or records without a SHA-256 fingerprint cannot be rendered through the layer API.
- Imported layers remain session-only visual context. They do not enter the excavation or rainfall models. The scene list exposes the key provenance fields; full source/license/accuracy/hash details are available from the layer record's title.
- GeoJSON provenance now carries source document name, optional source location, asset category, optional declared positional accuracy and basis, extraction method, raw-file SHA-256, geometry types, and computed WGS 84 bounds. OSM records the parser method and relation-conversion limitation.
- Updated import documentation, architecture, roadmap, data register, and README.
- `npm test`: **58/58 pass**.
- `npm run benchmark`: **3/3 synthetic flat-grid accounting cases pass**; maximum absolute mass-balance residual remains `1.8735590856522322e-10 m³`.
- JavaScript syntax checks, HTML ID uniqueness/control checks, and `git diff --check` pass.

### Implemented but not browser-verified

- The browser sequence (validate → inspect bounds → attest → add → toggle/remove) has not been exercised in an actual browser. The layer API's review gate is covered by unit tests, but the file picker, Web Crypto, DOM state invalidation, and Cesium/fallback presentation still require browser interaction testing.

### Not completed / limits

- The attestation records the user's claim; it does not verify legal rights, source origin, license, accuracy, feature ownership, or asset correctness. It is not a security boundary against local browser inspection or screen capture.
- This accepts already-georeferenced GeoJSON and bounded OSM XML only. PDF/scanned drawing intake, OCR, table extraction, map vectorization, coordinate control points, raster/CAD/shapefile import, and source verification remain unimplemented.
- Imported data remains disconnected from simulations. No authorized government dataset was added; the Ward 58 restricted drawing remains excluded.
- External solver installation and browser runtime verification remain unavailable in the current environment; no ANUGA/SWMM result is claimed.

### Files changed

- Updated `src/geospatial-import.js`, `src/osm-import.js`, `src/map-scene.js`, `src/app.js`, `index.html`, and `src/styles.css`.
- Updated `tests/geospatial-import.test.mjs` and `tests/osm-import.test.mjs`.
- Updated `README.md`, `docs/GEOSPATIAL_IMPORT.md`, `docs/ARCHITECTURE.md`, `docs/DATA_REGISTER.md`, `docs/research/ROADMAP.md`, and this progress log.

### Next engineering objective

Run browser interaction acceptance for the new import review gate when a functioning local browser environment is available. Continue document intelligence only with a legally reusable sample; build the first PDF source-record and human-review step without implying OCR or georeferencing support. In parallel, advance the city-first rendering interaction and keep the external-solver gate open for a network/offline environment change.

## 27 Nov 2026 — local PDF candidate-record intake

### Completed and verified

- Added `scripts/ingest-authorized-pdf.swift`, a macOS-only local CLI that enforces an explicit authorization attestation, bounds PDF size/page count/render dimensions, extracts PDFKit text, and emits a versioned JSON candidate record with source SHA-256, user-supplied metadata, page anchors, `pending-human-review` status, and unknown CRS/vertical datum fields.
- Added Vision OCR fallback for scan-only pages in `auto` mode and all pages in `ocr` mode. OCR text, normalized page-image bounding boxes, and Vision recognition scores are kept as candidates; the score is explicitly not presented as calibrated confidence. CPU compute is requested when exposed by Vision.
- Added a synthetic two-page PDF fixture (one vector text page, one raster text page), a smoke runner, a record schema, local-use documentation, and `npm run test:pdf-ingest`.
- The fixture verifies native text extraction, source fingerprint, per-page anchors, unknown CRS/datum, pending-review state, authorization attestation, and the default no-overwrite behavior. The OCR branch is attempted, but the sandbox denies access to Vision's ANE model-cache path; the smoke test reports that as a skip and does not count it as an OCR pass.
- `npm test`: **58/58 pass** after the intake changes.
- `npm run benchmark`: **3/3 synthetic flat-grid accounting cases pass** after the intake changes; largest absolute mass-balance residual: `1.8735590856522322e-10 m³`.
- `npm run test:pdf-ingest`: native text/provenance/authorization/no-overwrite checks pass; Vision OCR is explicitly skipped after the sandbox denies model-cache access.
- `swift scripts/ingest-authorized-pdf.swift --help` compiles and prints usage.

### Implemented but not verified

- Vision OCR execution, recognition scores, bounding-box placement, supported-language behavior, and layout quality. The only attempted OCR execution failed because the restricted execution environment rejected Vision's model-cache access with `Operation not permitted`, including after a CPU compute device was selected.
- There is no in-product PDF upload/review UI, structured engineering entity extraction, document table/symbol parsing, map vectorization, georeferencing, or promotion of assets into the spatial database. The CLI is isolated from the renderer and simulations.

### Safety and limits

- The source authorization flag records a user attestation; it does not check permissions. The Ward 58 drawing and other restricted government documents were not used. Only a generated synthetic PDF was processed.
- The output contains source text and inherits the source document's access restrictions. It is written locally and is not safe for public release merely because the executable is open source.
- Vision confidence is a model score, not a probability or engineering certainty. No infrastructure facts are inferred from OCR text.

### Files created or modified

- Added `scripts/ingest-authorized-pdf.swift`, `scripts/assert-pdf-ingest-record.mjs`, `tests/fixtures/create-pdf-fixture.swift`, `tests/run-pdf-ingest-smoke.sh`, and `docs/schemas/source-document-record.schema.json`.
- Updated `package.json`, `README.md`, `docs/ARCHITECTURE.md`, `docs/research/ROADMAP.md`, `docs/research/DECISION_LOG.md` (D-028), and `docs/DOCUMENT_INGESTION.md`.

### Next engineering objective

Rerun the complete regression and analytical suites and check schema/documentation consistency. Execute the OCR fixture in a macOS session where Vision model access is permitted. Continue toward a human review workflow that maps only explicitly reviewed, georeferenced evidence into candidate asset records. Keep external solver installation blocked until shell DNS or an authorized offline environment changes; this does not block document and renderer work.

## 27 Nov 2026 — fingerprint-bound document transcript review

### Completed and verified

- Added a page-by-page review dialog to the browser app. The user selects the candidate JSON and original PDF; the app validates the candidate record, checks the PDF's SHA-256 against the record, and hashes the exact candidate JSON bytes for the output sidecar.
- The reviewer can inspect each source PDF page, compare the machine-readable candidate transcript, record `matches-source`, `corrected`, or `no-text-to-review`, add a page note, and export a sidecar only after every page has a decision and the user attests to the review.
- The source PDF and candidate JSON are not modified or uploaded. Corrections live only in a separate review file; the UI does not promote transcript text to map or simulation assets. Local PDF object URLs are revoked and selected files cleared when the dialog closes or is cleared.
- Added `src/document-review.js` validators for candidate records, PDF fingerprint match, review completeness, OCR score/box ranges, and correction constraints. Added the versioned review sidecar schema and tests for malformed candidates, wrong source hash, incomplete review, and immutable-source behavior.
- `npm test`: **62/62 pass**. `node --check` passes for the updated app/review module and test; both source/review schema JSON files parse; `git diff --check` passes.

### Implemented but not verified

- The browser dialog, embedded PDF page navigation, fingerprint flow with browser `SubtleCrypto`, and download interaction have not been run in a real browser. The available environment has not provided a working browser session in prior attempts; this milestone includes module/unit verification only.
- Vision OCR remains unverified because this execution sandbox denies access to Vision's model-cache path. The CLI fixture records an explicit skip, never a passing OCR claim.

### Safety and limitations

- The output is a user-attested text-review sidecar, not an authenticated reviewer signature. It does not verify source rights, source authenticity, map geometry, coordinates, dimensions, CRS, datum, or infrastructure correctness.
- The browser uses the platform PDF viewer to display the user-selected local PDF. Actual viewer behavior, page fragment navigation, and browser-specific local file handling need acceptance testing.
- PDF text and manual corrections can be sensitive. File bytes are held only in the current tab's memory and the report is explicitly downloaded; users must preserve source restrictions.

### Files created or modified

- Added `src/document-review.js`, `tests/document-review.test.mjs`, and `docs/schemas/source-document-review.schema.json`.
- Updated `index.html`, `src/app.js`, `src/styles.css`, `README.md`, `docs/DOCUMENT_INGESTION.md`, `docs/ARCHITECTURE.md`, `docs/research/ROADMAP.md`, `docs/research/DECISION_LOG.md` (D-029), and this log.

### Next engineering objective

Run browser acceptance of the fingerprint-matched PDF review flow and inspect PDF display/navigation, correction invalidation, and sidecar download. Run the OCR fixture on a permitted macOS host. Continue toward controlled extraction of georeferenced assets only after reviewed source evidence and transformations can be represented; keep the original PDF and reviewer sidecar immutable.

## 27 Nov 2026 — evidence-linked rainfall report

### Completed and verified

- Replaced the report's static `RAIN → RUNOFF → SURFACE STORAGE` strip with an evidence-linked trace of the actual synthetic run inputs, model identity, volume-balance terms, and spatial summary metrics. The graph deliberately has no generic runoff node because the model does not emit a separate runoff quantity.
- The graph builder checks gross rainfall volume against the declared rainfall depth and synthetic grid area, rejects water-balance overdraw, checks the reported residual against the terms, limits affected area to the grid, and verifies branch-to-baseline lineage before comparing outputs.
- Baseline and trial branch are separately identified. Branch comparisons contain exact output differences and both run IDs and metric paths. They are described as differences between synthetic simulations, not real-world causal effects.
- The report and downloadable JSON summary share the same graph. Each evidence node exposes its source path and source classification. Pipe performance, road access, traffic, groundwater/soil response, and downstream services are explicitly shown as not modeled.
- Added a versioned graph contract, schema, documentation, and unit coverage for valid evidence paths, exact deltas, residual checks, rainfall-volume checks, and invalid branch lineage.
- `npm test`: **66/66 pass**.
- `npm run benchmark`: **3/3 synthetic flat-grid accounting cases pass**; maximum absolute mass-balance residual is `1.8735590856522322e-10 m³`. These are accounting/timing checks, not hydraulic validation.
- `npm run test:pdf-ingest`: PDFKit text/provenance/authorization/no-overwrite checks pass; Vision OCR was attempted and explicitly skipped because sandbox policy blocks its model-cache path.
- JavaScript syntax checks, JSON syntax parsing for the source-document, review-sidecar, and hydrology graph schemas, and `git diff --check` pass. JSON parsing does not validate instances against their schemas.

### Implemented but not browser-verified

- The dynamic evidence trace, its responsive layout, source disclosures, and branch comparison UI were not exercised in a browser in this environment. The pure graph builder and serialization inputs are unit-tested.
- The PDF review dialog remains browser-unverified; its pure validation and sidecar builder passed the tests above.

### Limits and blockers

- The evidence graph is a trace of a synthetic screening model, not a calibrated hydrology solver, physical consequence graph, or real neighborhood impact assessment. No road, pipe-network, groundwater, emergency-access, or cross-system effect is calculated.
- ANUGA and SWMM are still not installed or executed because package/source downloads were previously blocked by shell DNS resolution. The available local Bun cache does not resolve that solver dependency issue.
- An offline cache audit checked the Python 3.14 pip cache, Homebrew cache, and `/private/tmp` for ANUGA/SWMM packages or source archives; no matching artifacts were found. No solver installation or execution was attempted during this cache audit.
- Vision OCR remains unverified; this environment denies access to the OS-managed model cache. No OCR recognition result is claimed.
- The restricted Ward 58 drawing and other government infrastructure records remain unused.

### Files created or modified for this milestone

- Added `src/hydrology-evidence.js`, `tests/hydrology-evidence.test.mjs`, `docs/HYDROLOGY_EVIDENCE_GRAPH.md`, and `docs/schemas/hydrology-evidence-graph.schema.json`.
- Updated `src/app.js`, `index.html`, `src/styles.css`, `README.md`, `docs/ARCHITECTURE.md`, `docs/research/ROADMAP.md`, this log, and `docs/research/DECISION_LOG.md` (D-030).

### Next engineering objective

Run browser acceptance of both local document review and the evidence-trace report when a working browser runtime is available. In parallel, reproduce an external solver environment from a supported network or offline package source, then execute the existing ANUGA and SWMM benchmarks before implementing hydraulic coupling. Keep the new evidence graph limited to metrics actually produced until solver outputs and validated cross-system datasets are available.

## 27 Nov 2026 — external solver installation follow-up

### Research completed

- Rechecked official ANUGA 4.2 installation documentation: it lists Python 3.10–3.14 and supports both pip and conda-forge; the guide recommends Miniforge/conda-forge when compiled GDAL/NetCDF/MPI dependencies are difficult to resolve with pip. The host's Python 3.14 version is within the documented range, but no local installation path has been validated.
- Rechecked EPA's official download page and the tagged SWMM source. EPA lists the SWMM 5.2.4 computational-engine source. The `v5.2.4` tag's root CMake project declares version 5.2.4 and a CMake 3.13 minimum; this host has CMake 4.3.3. The tagged `Readme.txt` still contains copied 5.2.2 wording, so version identification should rely on the tagged CMake project and EPA's release listing, not that stale sentence.
- Updated `docs/SOLVER_FEASIBILITY.md` with the preferred isolated ANUGA conda-forge command, an out-of-tree SWMM CMake build command, and links to the official versioned sources.

### Still blocked

- The local Python pip cache, Homebrew cache, and `/private/tmp` contain no matching ANUGA/SWMM artifacts. Shell DNS still prevents retrieving package/source files; neither solver was installed or executed. No new solver result is claimed.
- Once access is available, run the benchmark inputs, inspect full reports and numerical warnings, and preserve exact environment/version outputs before writing adapters or coupling code.

## 27 Nov 2026 — page georeference control workflow

### Completed and verified

- Added a browser-local page georeferencing panel to the fingerprint-matched PDF review dialog. It accepts a separately rendered PNG/JPEG/WebP page image, hashes the exact selected bytes, records original raster dimensions, and limits input to 40 MiB, 25 megapixels, and 20,000 pixels per side.
- The raster is previewed on a bounded canvas. Clicks map back to original image pixel coordinates; users can add named control points with projected coordinates and declared CRS, units, axes, renderer, page box, DPI, and rotation.
- The current page number and source PDF SHA-256 come from the verified PDF review session. Page changes, clearing the review, and closing the dialog clear the local raster and control points. No file is uploaded or persisted.
- Export requires at least three control points and an explicit user attestation for page correspondence and local processing authorization. Output remains `candidate-needs-human-review`; source rights, CRS and coordinate claims remain unverified, and asset promotion is disabled.
- Added controller tests using mocked browser APIs for raster loading, canvas pixel selection, candidate export, PDF/raster fingerprint binding, attestation, and cleanup on page change. Added static checks that required UI IDs exist in `index.html`.
- `node --test tests/page-georeferencing.test.mjs tests/page-georeferencing-ui.test.mjs`: 11 tests pass. `node --check` passes for the application, new UI module, and test module. `git diff --check` passes.
- `npm test`: **78/78 pass**. The three analytical flat-grid cases pass with maximum absolute volume residual `1.8735590856522322e-10 m³`. These are accounting checks, not hydraulic validation.
- `npm run test:pdf-ingest` passes local text/provenance and safety checks; Vision OCR is explicitly skipped because the sandbox denies access to the model cache.

### Implemented but not browser-verified

- Attempted browser acceptance with the installed Playwright 1.60.0 Chromium headless runtime. Chromium terminated before page creation with macOS `bootstrap_check_in org.chromium.Chromium.MachPortRendezvousServer … Permission denied (1100)`. A local HTTP server attempt also failed with `PermissionError: [Errno 1] Operation not permitted` while binding port 4173. The actual browser PDF viewer, image decoder, canvas rendering, responsive layout, dialog lifecycle, and download interaction therefore remain unverified. The controller test uses mocked browser APIs; it verifies state logic but does not establish browser compatibility or visual quality.
- The UI does not render pages from PDFs; users must supply a separately rendered image. Raster-to-page correspondence, renderer settings, CRS, coordinate control sources, authorization, and source rights are user claims.

### Limits and blockers

- The affine fit and its residuals use synthetic test controls only. There are no independent check points, real georeferenced documents, coordinate reprojection, raster writer, or map-layer promotion path.
- No authorized municipal infrastructure datasets or restricted Ward 58 drawing were used.
- External ANUGA/SWMM installation and execution remain blocked by package-source access conditions recorded above; no solver result or physical hydraulic coupling is claimed.

### Files created or modified

- Added `src/page-georeferencing-ui.js`, `src/page-georeferencing.js`, `tests/page-georeferencing-ui.test.mjs`, `tests/page-georeferencing.test.mjs`, `docs/PAGE_GEOREFERENCING.md`, and `docs/schemas/page-georeference-candidate.schema.json`.
- Updated `index.html`, `src/app.js`, `src/styles.css`, `README.md`, `docs/ARCHITECTURE.md`, `docs/DOCUMENT_INGESTION.md`, `docs/research/ROADMAP.md`, and `docs/research/DECISION_LOG.md` (D-031 and D-032).

### Next engineering objective

Run browser acceptance of PDF review and page georeferencing, including raster load, pixel selection, page-change cleanup, and candidate download. In parallel, continue the rendering workstream with a measurable camera/environment improvement or importable neighborhood data layer; keep solver work gated on a supported package source and never treat this local document workflow as verified geographic infrastructure.

## 27 Nov 2026 — bounded KML vector import

### Completed and verified

- Added a dependency-free KML XML reader with namespace-aware parsing, DTD/custom-entity rejection, malformed-XML checks, and limits for input size, XML depth/elements, Placemarks, features, and coordinate positions.
- Connected `.kml` and KML-rooted `.xml` files to the existing local validate/review/attest/import flow. The existing original-file SHA-256, source metadata, WGS 84 bounds, session-only storage, and visual-only gate still apply.
- Converts KML Point, LineString, Polygon rings/holes, and nested MultiGeometry into GeoJSON features. Retains Placemark IDs/names/descriptions, ExtendedData, altitude-mode declarations, and source Z where the KML mode uses it. Clamp modes discard altitude as specified. MultiGeometry children become separate features.
- Detects but does not load NetworkLinks, GroundOverlay imagery, Models, gx:Track, KML styles, or temporal elements. Conversion warnings tell the user when those constructs are present; the parser never fetches remote resources. Imported KML Z values remain unverified and the viewer drapes the visual layer to ground; no KML property enters simulation.
- Added six KML parser tests covering default/prefixed namespaces, coordinates, holes, MultiGeometry, provenance, authorization, altitude semantics, ExtendedData, malformed XML, entity rejection, resource guards, and unsupported constructs.
- `node --test tests/kml-import.test.mjs tests/geospatial-import.test.mjs tests/osm-import.test.mjs`: **19/19 pass** after the final style/time-warning assertions.
- `npm test`: **84/84 pass** across the complete regression suite.
- `npm run benchmark`: **3/3 synthetic analytical accounting cases pass**. Largest observed absolute mass-balance residual: `1.8735590856522322e-10 m³`. These flat, closed-grid checks are not hydraulic validation.
- `node --check src/kml-import.js`, `node --check src/app.js`, and `git diff --check`: pass.

### Implemented but not browser-verified

- The importer is unit-tested with synthetic KML only. The browser dialog, Cesium GeoJSON rendering, KML-to-layer review flow, attribution display, and fallback scene have not been exercised because Chromium process startup and local HTTP binding are denied in this environment.

### Limits and blockers

- This is a bounded vector subset, not a full KML implementation or XML Schema validator. It does not support KMZ, styles, ground imagery, gx:Track, models, temporal filtering, or preserving Folder organization.
- KML altitude fields use their declared mode, which can refer to terrain, sea floor, or sea level. This prototype has no verified vertical datum or terrain model, so Z remains metadata and is not interpreted as utility depth, building height, or simulation elevation.
- User-supplied source, license, authorization, location, date, and accuracy remain unverified. No government/municipal data or KML source dataset was added.
- ANUGA/SWMM execution and hydraulic coupling remain unresolved from earlier package access constraints; this importer is independent of those solvers.

### Files created or modified

- Added `src/kml-import.js` and `tests/kml-import.test.mjs`.
- Updated `src/app.js`, `src/geospatial-import.js`, `index.html`, `README.md`, `docs/ARCHITECTURE.md`, `docs/GEOSPATIAL_IMPORT.md`, `docs/DATA_REGISTER.md`, `docs/research/ROADMAP.md`, and `docs/research/DECISION_LOG.md` (D-033).

### Research record

- The OGC KML 2.2 Standard specifies longitude, latitude, optional altitude coordinate tuples and the supported geometry model; the official OGC KML standards page identifies KML 2.2 and 2.3 as published standards. The importer is deliberately a vector-visualization subset. References are linked from `docs/GEOSPATIAL_IMPORT.md`.

### Next engineering objective

Use the importer to make the pilot data workflow more practical without inventing a dataset: add offline format conformance fixtures derived from specification examples, then continue the renderer workstream toward an importable editable neighborhood scene. Browser acceptance should be repeated only when the environment can launch Chromium and bind localhost; solver installation should be retried only when a supported package source becomes available.

## 27 Nov 2026 — view-only solar lighting transition

### Completed and verified

- Added a map-control toggle that moves the scene clock between 16:00 and 20:30 Asia/Kolkata on the current local calendar date. Cesium's sun-driven globe and atmosphere lighting follow the resulting date/time; the fixed day preset makes the pilot scene reproducible for demos.
- The 1.8-second time transition uses smoothstep easing and observes `prefers-reduced-motion`. Rapid toggles cancel the prior animation. The fallback renderer receives a dark blue tint only; it does not claim solar shading or real night lighting.
- Lighting remains presentation state. It does not modify rainfall/scenario manifests, simulation payloads, or scientific outputs.
- Added four unit tests for India local-time conversion, UTC date rollover, bounded easing, and invalid inputs.
- `npm test`: **88/88 pass**.
- `npm run benchmark`: **3/3 synthetic analytical accounting cases pass**. Largest absolute mass-balance residual: `1.8735590856522322e-10 m³`; these closed flat-grid checks do not validate hydraulics.
- `node --check src/map-scene.js`, `node --check src/app.js`, `node --check src/environment-cycle.js`, and `git diff --check`: pass.

### Implemented but not browser-verified

- The Cesium API calls are checked against the current official `Globe`, `Atmosphere`, and `SkyAtmosphere` API documentation, but the application control, sky/ground appearance, imagery darkness, rendering cost, and fallback appearance were not exercised in Chromium in this environment.

### Limits and blockers

- This adds globe/atmosphere sun lighting and fixed local-time presets. It does not implement city light sources, window lights, calibrated shadows, clouds, rain, wet-road effects, or weather-dependent visual materials.
- The approximate Royapuram anchor and all building/terrain objects remain synthetic or context-only. No photorealistic asset, surveyed terrain, or municipal dataset was added.
- The existing browser acceptance and external ANUGA/SWMM solver gates remain outstanding.

### Files created or modified

- Added `src/environment-cycle.js` and `tests/environment-cycle.test.mjs`.
- Updated `src/map-scene.js`, `src/app.js`, `index.html`, `src/styles.css`, `README.md`, `docs/ARCHITECTURE.md`, `docs/research/RENDERING_AND_SYSTEMS_REVIEW.md`, `docs/research/ROADMAP.md`, and `docs/research/DECISION_LOG.md` (D-034).

### Research record

- Cesium's current official documentation describes `Globe.enableLighting`, sun-directed dynamic atmosphere lighting, and scene atmosphere lighting. References are linked from `docs/research/RENDERING_AND_SYSTEMS_REVIEW.md`.

### Next engineering objective

Browser-review the lighting control at globe and neighborhood scales when the browser environment is available. Continue with an editable, clearly attributed pilot neighborhood and improve the renderer using licensed or explicitly synthetic geometry, then measure visual performance on actual hardware. Keep the external solver gate and authorized Chennai data access independent from this workstream.

## 27 Nov 2026 — bounded OSM building multipolygon reconstruction

### Completed and verified

- Extended the local OSM XML 0.6 importer to reconstruct eligible building `type=multipolygon` relations from complete way members with `outer` and `inner` roles. Fragments can arrive in arbitrary order and direction; endpoint-node adjacency joins them into closed rings in linear traversal time.
- Reconstructed multiple outer rings and retained courtyard rings. Inner-ring assignment checks all vertices and rejects boundary crossings, ambiguous assignments, missing member ways/nodes, unsupported member types/roles, invalid rings, antimeridian-spanning rings, and topology work beyond the explicit cap. Other relation types remain ignored.
- Corrected relation telemetry so the UI distinguishes visible ignored relations from eligible building multipolygons that were skipped. Relation and member counts and topology comparisons are bounded. Relation height tags use the existing explicit-tag display-only policy.
- Updated the local canvas extrusion fallback to draw `Polygon` and `MultiPolygon` geometry, including inner rings with even-odd cap filling. This is visual-only imported geometry.
- Added synthetic fixtures for unordered fragments, courtyard holes, multiple outers, incomplete and branched rings, concave-boundary crossing, relation summary counts, 70,000-vertex assembly, and relation/member/topology limits.
- Updated the geospatial import guide, data register, architecture, README, and decision log (D-035).

### Verification results

- `npm test`: **97/97 pass**.
- `npm run benchmark`: **3/3 analytical flat-grid accounting cases pass**; largest absolute mass-balance residual is `1.8735590856522322e-10 m³`. These are synthetic accounting checks, not flood-model validation.
- `node --check src/osm-import.js`, `src/map-scene.js`, `src/app.js`, and `tests/osm-import.test.mjs`: pass.
- `git diff --check`: pass.

### Implemented but not browser-verified

- The importer and canvas geometry code pass Node-level checks, but Cesium rendering of OSM MultiPolygon holes and extrusions, canvas even-odd filling, import status text, and pointer interactions have not been exercised in a browser. No OSM file was loaded for visual acceptance.

### Limits, data and security

- This remains a user-supplied file import. No OSM extract, municipal record, or government drawing was downloaded or added. The restricted Ward 58 drawing remains excluded. OSM provenance and rights claims remain unverified until the user reviews them.
- The importer supports only building multipolygon relations composed of complete way members with `outer`/`inner` roles. It does not parse PBF or nested relation members and is not a full OSM topology validator. Unsupported/ambiguous geometry is omitted with conversion notes.
- Imported geometry is session-only visual context, disconnected from excavation and rainfall calculations. It does not establish building completeness, survey accuracy, engineering suitability, or a real-world height datum.

### Files changed

- `src/osm-import.js`, `src/map-scene.js`, and `src/app.js`.
- `tests/osm-import.test.mjs`.
- `README.md`, `docs/GEOSPATIAL_IMPORT.md`, `docs/DATA_REGISTER.md`, `docs/ARCHITECTURE.md`, `docs/research/RENDERING_AND_SYSTEMS_REVIEW.md`, this progress log, and `docs/research/DECISION_LOG.md` (D-035).

### Next engineering objective

Run browser acceptance of relation polygons and courtyard rendering when Chromium/local-host access is available. Continue advancing the pilot geometry and rendering independently; do not feed imported OSM features into the scientific model without separate data semantics, provenance review, and validation.

## 27 Nov 2026 — bounded OSM area, water, and transport context

### Completed and verified

- Expanded the OSM XML 0.6 visual importer from building-only polygons to a documented tag subset for closed `building`, `building:part`, `landuse`, `leisure`, `natural`, and `amenity` areas, plus `waterway=riverbank`. `area=yes` explicitly enables a closed area and `area=no` overrides implicit area tags. Supported line features now include roads, rail, barriers, waterway lines, and selected natural line tags.
- Generalized multipolygon reconstruction to eligible area relations. Complete `outer`/`inner` way members are assembled with the existing bounded topology checks; member fragments are withheld from standalone area rendering to avoid incomplete duplicate shapes. Unsupported or incomplete relation geometry remains disclosed and omitted.
- Added separate, restrained display styles for buildings, vegetation, water, roads, rail, and generic context in Cesium and the local canvas renderer. Styles are derived from OSM tags only and do not enter scientific model inputs.
- Updated the import status summary, data register, architecture, README, geospatial guide, rendering review, roadmap, and decision log (D-036).
- `npm test`: **103/103 pass**.
- `npm run benchmark`: **3/3 synthetic flat-grid accounting cases pass**; maximum absolute mass-balance residual is `1.8735590856522322e-10 m³`. These checks do not validate urban hydraulics.
- `node --check` for changed JavaScript source/tests and `git diff --check`: pass.

### Implemented but not browser-verified

- The tag classifier, parser, relation topology, style choices, and feature grouping have Node-level test coverage. Cesium grouped rendering, actual imported road/water/vegetation appearance, and canvas colors have not been exercised in a browser. No OSM file or city extract was loaded for visual acceptance.
- Browser smoke-test attempt was blocked by this host: Python's local HTTP server received `PermissionError` binding to `127.0.0.1`, and headless Chrome exited with status 134 before producing a screenshot. No visual result is claimed.

### Limits, data and security

- This is an explicit OSM tagging subset, not comprehensive OSM area semantics or a complete relation/topology validator. OSM tags and local file metadata remain user-supplied and unverified; no real Chennai extract or municipal data was added.
- Tag colors are presentation only. Imported land cover and waterways are not used as surface roughness, infiltration, runoff, or drainage inputs. The system does not infer that an unrepresented area or drain is absent.
- The restricted Ward 58 drawing remains excluded. Browser acceptance, authorized source review, and real municipal data access remain outstanding.

### Files created or modified

- Added `src/osm-area.js`, `src/osm-visual-style.js`, `tests/osm-area.test.mjs`, and `tests/osm-visual-style.test.mjs`.
- Updated `src/osm-import.js`, `src/map-scene.js`, `src/app.js`, `tests/osm-import.test.mjs`, `README.md`, `docs/ARCHITECTURE.md`, `docs/GEOSPATIAL_IMPORT.md`, `docs/DATA_REGISTER.md`, `docs/research/RENDERING_AND_SYSTEMS_REVIEW.md`, `docs/research/ROADMAP.md`, `docs/research/DECISION_LOG.md` (D-036), and this log.

### Research record

- The tag subset follows the documented distinction between closed ways used as areas and ways kept linear, with explicit `area=yes`/`area=no` handling and known linear exceptions. The official OSM area, area-key, and multipolygon references are linked in `docs/GEOSPATIAL_IMPORT.md`.

### Next engineering objective

Browser-accept an authorized, small OSM extract and verify layer grouping, attribution, hole rendering, line visibility, and fallback output. Keep the external ANUGA/SWMM execution gate independent; continue implementing geospatial and rendering functionality without allowing synthetic display context into scientific inputs.

## 27 Nov 2026 — explicit EPSG:32644 GeoJSON transformation

### Completed and verified

- Added an inverse WGS 84 UTM implementation and enabled it only for GeoJSON that explicitly declares EPSG:32644, the projected CRS reported by the GCC candidate services. Supported CRS name forms are enumerated; missing, ambiguous, and other projected CRS declarations are rejected rather than inferred.
- Converts 2D easting/northing metres to WGS 84 longitude/latitude for visual review, verifies output remains within the northern UTM zone 44 area, preserves feature IDs/properties, drops source projected bounding boxes, and recomputes geographic bounds.
- Import provenance now records source CRS, scene CRS, coordinate operation, processing method, and unknown vertical reference. EPSG:32644 Z coordinates are rejected until a separate vertical CRS is declared. The transformed layers remain session-only and disconnected from simulation.
- Added a numerical test against the published QGIS EPSG:32633 transform example, plus EPSG:32644 importer tests for transformed geometry and metadata, CRS rejection, zone bounds, bounding-box handling, and vertical-coordinate rejection.
- `npm test`: **107/107 pass**.
- `npm run benchmark`: **3/3 synthetic flat-grid accounting cases pass**; maximum absolute mass-balance residual is `1.8735590856522322e-10 m³`. These checks do not validate urban hydraulics.
- `node --check` for changed JavaScript source/tests and `git diff --check`: pass.

### Implemented but not browser-verified

- The pure conversion and importer are tested in Node. A visual review of a transformed test feature, actual GCC service export, Cesium placement, and rendered location accuracy has not been performed. No municipal dataset or restricted Ward 58 drawing was read or imported.

### Limits, data and security

- The inverse UTM path is a narrow visual-ingestion operation, not a general CRS engine or certified survey transform. Test agreement with QGIS's documented example establishes one implementation check; it does not establish the accuracy or correct source CRS of any future file.
- EPSG:32644 alone does not provide a vertical datum. 3D coordinates are rejected and vertical reference remains `unknown`; no `Z` value or inferred depth is created.
- GCC's EPSG:32644 services remain blocked from use pending reuse and security review. The new transform does not authorize querying, exporting, redistributing, or using those records for model inputs.

### Files created or modified

- Added `src/utm.js` and `tests/utm.test.mjs`.
- Updated `src/geospatial-import.js`, `src/app.js`, `tests/geospatial-import.test.mjs`, `README.md`, `docs/GEOSPATIAL_IMPORT.md`, `docs/DATA_REGISTER.md`, `docs/ARCHITECTURE.md`, `docs/research/ROADMAP.md`, `docs/research/DECISION_LOG.md` (D-037), and this log.

### Research record

- The implementation uses WGS 84 ellipsoid parameters and UTM zone behavior documented by PROJ. The inverse implementation is checked against the published QGIS sample converting geographic (18°, 5°) to EPSG:32633 projected coordinates and back. Links to PROJ, NGA WGS 84 parameters, QGIS, and RFC 7946 are recorded in `docs/GEOSPATIAL_IMPORT.md`.

### Next engineering objective

Run the new EPSG:32644 path in a browser with an authorized or synthetic labeled fixture, then continue toward a GDAL-backed or explicitly bounded GIS ingestion path once dependency access is available. Keep GCC data access permission and vertical-datum definition as separate gates; continue the renderer and solver workstreams independently.

## 27 Nov 2026 — standalone inlet exchange relation and solver source audit

### Completed and verified

- Reviewed the public source and license of the `stoiver/anuga_drainage` coupling candidate. The audit found a signed weir/orifice relation and separate surface, pipe-network, and coupling volume accounting. Its checked-in ANUGA environment targets 4.1.0 while this repository's benchmark pins 4.2.0; compatibility and reported outputs remain unreproduced.
- Added `src/inlet-exchange.js`, a versioned single-inlet exchange calculation. It requires all hydraulic heads, geometry, gravity, coefficients, and head deadband as explicit inputs. It reports positive surface-to-network capture and negative network-to-surface surcharge, with a one-step cap preventing capture beyond caller-supplied surface storage.
- Added unit checks for the free-weir and orifice equations, surcharge direction, dry/deadband/zero-width cases, availability capping, invalid inputs, and transfer handoff to the existing mass-accounting ledger. Clarified in code and documentation that the ledger balances supplied volumes but does not calculate hydraulic exchange.
- Recorded the candidate audit, dependency/version mismatch, whole-second SWMM step behavior, smoothing timestep concern, and a published unsteady-surcharge limitation in `docs/SOLVER_FEASIBILITY.md`; added decision D-038.
- `npm test -- --test-reporter=tap`: **114/114 pass**.
- `npm run benchmark`: **3/3 synthetic flat-grid accounting cases pass** at existing `1e-7` tolerances; largest absolute observed mass-balance residual is `1.8735590856522322e-10 m³`.
- `node --check` on the changed exchange/ledger source and tests: pass.

### Implemented but not solver-verified

- The relation is standalone and is not connected to the browser UI, rainfall model, ANUGA, SWMM, or any network state update. Unit tests check the implementation against the stated equation and accounting contract; they are not independent hydraulic validation.
- No ANUGA or SWMM benchmark was run. The managed execution environment still has no solver packages/binary or cached artifacts; DNS configuration and outbound socket operations are unavailable here. This does not establish the host's network state outside the managed shell.
- No browser acceptance or visual feature was part of this milestone.

### Scientific, data, and security limits

- Coefficients and geometry must be supplied and calibrated by future callers. The relation cannot determine inlet capture acceptance, pipe hydraulics, network surcharge availability, or transient head losses; the one-step surface-volume cap alone does not provide physically coupled flow.
- The reviewed 2017 experimental paper reports that a steady exchange relation overestimated mean surcharge in its unsteady tests. Therefore this equation must not be presented as a transiently validated inlet model.
- No municipal inlet data or restricted utility records were read or added. The restricted Ward 58 drawing remains excluded.

### Files created or modified

- Added `src/inlet-exchange.js` and `tests/inlet-exchange.test.mjs`.
- Updated `src/coupling-ledger.js`, `tests/coupling-ledger.test.mjs`, `README.md`, `docs/ARCHITECTURE.md`, `docs/SOLVER_FEASIBILITY.md`, and `docs/research/DECISION_LOG.md` (D-038).

### Next engineering objective

Restore or provision reviewed offline solver artifacts, then execute the existing ANUGA 100 m³ flat-rain case and EPA SWMM 150 m³ gross-rainfall case. Preserve their actual reports before building any adapter or physical coupling. In parallel, continue the simulation-to-rendering contract and seek browser acceptance without presenting synthetic scene geometry as surveyed reality.

## 27 Nov 2026 — synthetic slope-routing invariant benchmark

### Completed and verified

- Added a separate `synthetic-slope-routing-invariants` report alongside the three existing analytical flat-grid accounting cases.
- The new controlled case applies 50 mm over 30 minutes to a closed 32 × 32 grid with no infiltration or drains, using an east-descending plane and then its mirrored west-descending plane. It checks that storage shifts downhill in both runs, the centroid response mirrors within 1 mm, depths remain nonnegative, rainfall is retained in the closed domain, and each model balance residual stays below 1e-7 m³.
- The benchmark command now reports both suites and exits nonzero if either suite fails.

### Verification and limits

- `npm test -- --test-reporter=tap`: **115/115 pass**.
- `npm run benchmark`: both suites pass (3 analytical flat-grid cases plus 6 slope-routing invariant checks). For the slope pair, observed centroids are +7.994216 m east and -7.994216 m west; maximum absolute model balance residual is `1.2278178473934531e-11 m³`; mirrored centroid error is 0 m.
- JavaScript syntax checks and `git diff --check`: pass.
- This is a deterministic implementation invariant check, not a known-answer hydraulic solution, wetting-front verification, timestep-convergence study, solver comparison, or field validation. It does not make the current routing approximation suitable for flood prediction.

### Files created or modified

- Updated `src/solver-benchmarks.js`, `scripts/run-analytical-benchmarks.mjs`, and `tests/solver-benchmarks.test.mjs`.
- Updated `docs/SOLVER_FEASIBILITY.md`, this progress log, and `docs/research/ROADMAP.md`.
- Saved the reproducible JSON output to `benchmarks/reports/synthetic-routing-invariants-2026-11-27.json`.

### Next engineering objective

Expand numerical verification only where defensible: test wet/dry behavior, slope magnitudes and time-step sensitivity, and compare against an independent analytical or published benchmark after external solver access is restored. Continue to label all current results as synthetic screening behavior.

## 27 Nov 2026 — wet/dry known answer and timestep-sensitivity audit

### Completed and verified

- Added a flat-grid known-answer wet-to-dry case: a 50 mm event is concentrated in the first 10 minutes, fixed infiltration is 60 mm/h, and the model emits 5-minute frames through 60 minutes. Before execution, the expected per-frame depth sequence and `1e-7 m` / `1e-7 m³` tolerances were written in `docs/SOLVER_FEASIBILITY.md`. All 13 frame depths match the known sequence within `8.95e-10 m`; all rainfall infiltrates by minute 50 and the final three frames are dry.
- Added a 1%-slope time-step sensitivity sweep at 10, 5, 2.5, and 1.25 minutes with matching rainfall, boundary, and cell inputs. All runs preserve rainfall, close mass balance, end at 1,800 seconds, and produce finite nonnegative depth arrays.
- Recorded final-field L1 differences of 107.06, 189.40, and 377.29 m³ for successive step halvings. The diagnostic is non-monotonic and peak depth rises from 0.1113 m to 0.2901 m across the tested steps. No convergence threshold is declared without an independent reference solution.
- An exploratory edit removing the model's 30%-per-step outflow cap was rejected: finer steps concentrated water further (peak 0.887 m at 0.625 min) and did not establish convergence. The source and model version were restored to v0.2.0; the original cap's step dependence remains an open model limitation.
- Added the timestep-sensitivity limitation to the renderer quality warnings, README, architecture, roadmap, solver notes, and decision D-039. Saved the complete v0.2.0 JSON output at `benchmarks/reports/synthetic-hydrology-verification-2026-11-27.json`.
- Official USACE HEC-RAS 2D guidance was reviewed for the general practice of checking cell-size/time-step consistency and Courant behavior. This is numerical-method context only; it does not certify this simplified screen model.

### Verification and limits

- `npm test -- --test-reporter=tap`: **117/117 pass**.
- `npm run benchmark`: all four suites satisfy their declared acceptance checks (three flat-grid analytical cases, six slope invariants, four wet/dry checks, and six timestep accounting/output checks). The time-step diagnostic itself reports that refinement differences do **not** decrease; this is an unresolved numerical sensitivity finding, not a successful convergence result.
- JavaScript syntax checks, JSON report parsing, and `git diff --check`: pass.
- No external hydraulic solver or real-world data was used. These cases verify the synthetic calculation's arithmetic and expose its numerical sensitivity; they do not validate flood depths, flow paths, or infiltration physics.

### Files created or modified

- Updated `src/solver-benchmarks.js`, `scripts/run-analytical-benchmarks.mjs`, `tests/solver-benchmarks.test.mjs`, `src/simulation-result.js`, and `tests/simulation-result.test.mjs`.
- Updated `README.md`, `docs/ARCHITECTURE.md`, `docs/SOLVER_FEASIBILITY.md`, `docs/research/DECISION_LOG.md` (D-039), `docs/research/ROADMAP.md`, and this progress log.
- Added `benchmarks/reports/synthetic-hydrology-verification-2026-11-27.json`.

### Next engineering objective

Do not expand use of this screen model as a scientific result source. Restore access to reviewed ANUGA/SWMM artifacts and run their prepared benchmarks; then choose a surface-routing engine that can demonstrate timestep and mesh refinement against independent analytical or published reference cases. Keep the browser animation tied to these limitations until then.

## 27 Nov 2026 — expose sensitivity finding in the interface and solver-access recheck

### Completed and verified

- Rechecked ANUGA package access with `python3.14 -m pip index versions anuga`; pip exhausted retries because `pypi.org` name resolution failed. No `uv`, Conda/Mamba, Pixi, `runswmm`, `swmm5`, or Docker daemon is available; pip has no locally built wheels. The existing isolated environment remains unable to install or execute the external solvers.
- Made the observed timestep limitation visible in the rainfall setup instructions, the active water-mode note, and the exported-result dialog. The warning now appears in the renderer quality payload and in the user-facing flow, rather than being hidden in metadata.
- `npm test -- --test-reporter=tap`: **117/117 pass**.
- `npm run benchmark`: all declared accounting/output acceptance checks pass; the recorded timestep trend remains false (`l1ChangesDecreaseWithRefinement: false`) and is explicitly not represented as convergence.
- `node --check src/app.js` and `git diff --check`: pass.

### Not verified

- Browser rendering and interaction remain unverified; no screenshot or runtime browser claim is made.
- No ANUGA/SWMM result, physical coupling, real-world asset, or new external dataset was produced.

### Files changed

- Updated `index.html` and `src/app.js` for visible limitations.
- Updated this progress log with the latest package-access diagnostics.

### Next engineering objective

Continue the surface-solver gate when reviewed artifacts or network access are available. Until then, keep the measured timestep sensitivity visible and keep synthetic raster results outside physical flood claims.

## 27 Nov 2026 — local PDF-intake smoke verification

### Completed and verified

- Ran `npm run test:pdf-ingest` against the test script's generated two-page PDF in a temporary directory. The fixture exercised one page with a PDFKit text layer and one page with no extracted text; the resulting candidate was marked `pending-human-review` and preserved source-page extraction metadata.
- Source fingerprint/provenance assertions passed. Negative checks confirmed the CLI rejects processing without the explicit local-authorization attestation and refuses to overwrite an existing output unless `--overwrite` is supplied.
- The script removed its temporary files on exit. No government PDF, restricted drawing, or real infrastructure document was opened or added to the repository.

### Skipped and limited

- Vision OCR was **skipped**, not passed: the execution sandbox denied access to Vision's model cache. No OCR output or confidence quality was verified.
- This validates local PDF text intake and CLI safety behavior only. It does not classify engineering drawings, extract infrastructure assets, georeference a map, or verify document rights.
- `npm run test:pdf-ingest`: exit code 0; native text/provenance/safety checks passed and the expected Vision-cache restriction was reported.

### Files changed

- This progress log only; the smoke script's temporary fixture and record were removed.

### Next engineering objective

Run OCR verification on a supported macOS environment with Vision model access, then test the browser transcript-review workflow against a generated fingerprint-matched fixture. Keep asset extraction and georeferencing as separate human-verified stages.

## 27 Nov 2026 — rainfall-profile-driven decorative weather overlay

### Completed and verified

- Added a canvas rain overlay that is active only in Water mode and derives its display intensity from the active run's stored rainfall total, event duration, six interval weights, and selected result frame time. The overlay uses no depth values and does not write to simulation output.
- Added deterministic forcing conversion tests for uniform and weighted profiles, event-total integration, event-end behavior, and invalid inputs. The overlay honors `prefers-reduced-motion` by drawing a static frame rather than starting an animation loop.
- Corrected the scenario panel to retain the label `Synthetic baseline` after UI refreshes and changed the metadata label to `MODEL GEOMETRY · SYNTHETIC GRID`, avoiding a false claim that all inputs or coverage are synthetic.
- `npm test`: **121/121 pass**.
- `node scripts/run-analytical-benchmarks.mjs`: all four suites pass their declared analytical/accounting checks. The timestep sensitivity report still says `l1ChangesDecreaseWithRefinement: false`; no convergence claim is made.
- JavaScript syntax checks and `git diff --check`: pass.

### Implemented but not visually verified

- The screen-space rain canvas is connected to the app's Water mode and timeline callbacks. No browser executable or browser automation tool is available in this environment, so canvas appearance, layering, reduced-motion behavior, and animation performance remain unverified in a real browser.
- No external solver, physical rainfall simulation, real terrain, or surveyed geometry was used. Rain streaks are decorative visualization of the user-entered forcing profile.

### Files changed

- Added `src/weather-effects.js` and `tests/weather-effects.test.mjs`.
- Updated `index.html`, `src/app.js`, `src/styles.css`, `README.md`, `docs/ARCHITECTURE.md`, this progress log, and `docs/research/RENDERING_AND_SYSTEMS_REVIEW.md`.

### Next engineering objective

Browser-verify this overlay and the existing timeline in a supported browser, then replace per-frame raster-layer recreation with a renderer path that can update water visuals efficiently while preserving the canonical simulation output. Continue keeping external solver execution as a separate gate.

## 27 Nov 2026 — persistent pilot water-grid rendering

### Completed and verified

- Replaced the 32 × 32 pilot's per-frame data-URL imagery-layer replacement with one Cesium `Primitive` containing per-cell rectangles. Each output frame updates the primitive's per-instance `color` and `show` attributes after Cesium reports the primitive ready.
- Preserved the prior 4 mm visibility threshold, color-depth mapping, and 0.72 imagery-opacity factor. The render-result frame arrays are read-only inputs to this display path; simulation outputs and scenario fingerprints do not change.
- Reused the primitive geometry when switching baseline/branch results with the same grid, removed it when clearing the result or changing grid geometry, and retained the single-tile imagery path for grids above 4,096 cells.
- Added four tests for display color mapping, raster row order, async readiness/latest-frame behavior, same-grid reuse, changed-grid replacement, and cleanup using a mocked Cesium scene.
- `npm test -- --test-reporter=dot`: **125 tests pass**. `node scripts/run-analytical-benchmarks.mjs`: all four suites pass their declared checks; the timestep-sensitivity diagnostic still reports non-decreasing field differences and does not establish convergence. Module syntax checks and `git diff --check` pass.

### Implemented but unverified

- Cesium primitive construction, raster alignment, visual parity with the prior layer, and actual frame-time/memory effects have not been checked in a browser. The mocked scene tests verify lifecycle and attribute writes only. The 4,096-cell cap is a conservative implementation boundary, not a measured hardware limit.
- The 0.08 m ellipsoid offset is for display overlap only. It does not represent surveyed road height or terrain. This renderer still consumes synthetic screening-model output, not ANUGA/SWMM results.

### Files changed

- Added `src/water-grid-renderer.js` and `tests/water-grid-renderer.test.mjs`.
- Updated `src/map-scene.js`, `README.md`, `docs/ARCHITECTURE.md`, `docs/research/RENDERING_AND_SYSTEMS_REVIEW.md`, `docs/research/ROADMAP.md`, `docs/research/DECISION_LOG.md` (D-040), and this progress log.

### Next engineering objective

Verify the scene in a supported browser and compare timeline update time and memory against the prior image-layer path. Keep the imagery fallback for larger grids until that profile exists. Do not relax the separate routing-sensitivity and external-solver verification gates.

## 27 Nov 2026 — opt-in renderer timing diagnostics

### Completed and verified

- Added `src/render-metrics.js`, an opt-in Cesium `preRender`→`postRender` duration meter. It keeps the last 180 samples and reports min/median/nearest-rank p95/max/mean.
- Enabled it only when the app URL includes `?renderMetrics=1`; the browser console then exposes `window.__urbanTwinRenderMetrics.snapshot()`. Normal sessions do not attach listeners or expose the debug object.
- The metric metadata and documentation explicitly state it excludes asynchronous GPU time and is not end-to-end frame time or FPS. In `requestRenderMode`, sample cadence depends on scene invalidations.
- Added three unit tests for bounded samples/statistics, invalid intervals and listener cleanup, and invalid configuration.
- `npm test -- --test-reporter=spec`: **128/128 pass**. `node scripts/run-analytical-benchmarks.mjs`: all four declared suites pass their own checks; the slope timestep diagnostic still reports `l1ChangesDecreaseWithRefinement: false`, so no convergence claim is made. JavaScript syntax checks and `git diff --check` pass.

### Implemented but browser-unverified

- Tried a local HTTP server and Playwright 1.60.0 with the cached Chromium headless shell. Chromium exited before page creation with `bootstrap_check_in org.chromium.Chromium.MachPortRendezvousServer … Permission denied (1100)`. No screenshot or browser timing sample was produced.
- The new unit tests use a mock Cesium event source. They verify metric accounting and cleanup, not Cesium integration, page behavior, visual rendering, GPU time, or device performance.

### Files changed

- Added `src/render-metrics.js` and `tests/render-metrics.test.mjs`.
- Updated `src/map-scene.js`, `README.md`, `docs/SIMULATION_TO_RENDERING_CONTRACT.md`, `docs/research/RENDERING_AND_SYSTEMS_REVIEW.md`, `docs/research/ROADMAP.md`, `docs/research/DECISION_LOG.md` (D-041), and this progress log.

### Next engineering objective

Run the page with `?renderMetrics=1` in a supported browser, verify the diagnostic lifecycle, and capture repeatable camera/timeline interactions on representative hardware. Record visual alignment, browser console errors, memory, and metric snapshots together. Keep external hydraulic solver execution and routing convergence as separate unresolved gates.

## 27 Nov 2026 — pedestrian-paced first-person movement

### Completed and verified

- Changed the street-navigation targets from 5 m/s walk and 14 m/s run to 1.6 m/s and 4.8 m/s; added bounded 7 m/s² acceleration and 10 m/s² braking.
- The returned view pose carries local east/north velocity. Trapezoidal integration provides smooth starts and coast-down; after key release the Cesium loop continues requesting frames until movement stops. Boundary contact clears the clipped velocity component.
- Extended tests for acceleration, release/coast, stopping, and boundary velocity handling. All six street-navigation tests pass.
- Full regression suite: **129/129 pass**. All four analytical benchmark suites pass their declared checks; the timestep-sensitivity report still has `l1ChangesDecreaseWithRefinement: false`. Syntax checks and `git diff --check` pass.

### Implemented but browser-unverified

- Movement stays within the synthetic ENU pilot extent and does not collide with synthetic or imported buildings. The camera follows ellipsoid height rather than surveyed ground. Speed and acceleration values are interaction tuning choices without human-factors calibration.
- Visual smoothness, perceived control response, and render cost have not been evaluated in a browser.

### Files changed

- Updated `src/street-navigation.js`, `src/map-scene.js`, `tests/street-navigation.test.mjs`, `README.md`, `docs/ARCHITECTURE.md`, `docs/research/ROADMAP.md`, this progress log, and `docs/research/DECISION_LOG.md` (D-042).

### Next engineering objective

Run street mode in a supported browser and assess acceleration, stopping, and synthetic-building clearance. Extend collision to reviewed imported building layers only after their CRS and geometry are verified; keep terrain collision disabled until elevation provenance and vertical reference are available.


## 27 Nov 2026 — first-person synthetic building clearance

### Completed and verified

- Added a 0.45 m camera clearance radius against the same generated synthetic rectangular building footprints used by the Cesium scene. Footprint rotation is respected.
- Movement that would increase penetration on any obstacle is blocked; clear steps advance to the contact boundary and project remaining displacement and velocity onto the blocking wall tangent (with second-obstacle and axis-slide fallbacks), allowing smooth wall sliding along oriented facades as well as clean corner stops.
- Per-obstacle penalty tracking ensures escaping one overlap cannot mask penetration into a neighboring obstacle. Boundary clipping and collision response clear affected velocity components, and the street-mode HUD note in `src/app.js` now reflects synthetic building clearance instead of claiming no collision.
- Passed 9 street-navigation tests covering blocking, escape, rotated footprints, tangent sliding along oriented walls, multi-obstacle overlap isolation, coasting into clearance boundaries, acceleration/coast-down, bounds, and input validation.
- Full test suite (`npm test`), analytical benchmarks (`node scripts/run-analytical-benchmarks.mjs`), syntax checks, and `git diff --check` verified before committing.

### Implemented but browser-unverified

- Collision geometry is synthetic and two-dimensional. Imported building layers, vertical clearance, terrain, curbs, and building entrances are not modeled. No browser interaction or usability review was possible in this environment.

### Files changed

- Updated `src/street-navigation.js`, `src/map-scene.js`, `src/app.js`, `tests/street-navigation.test.mjs`, `README.md`, `docs/ARCHITECTURE.md`, `docs/research/ROADMAP.md`, `docs/research/DECISION_LOG.md` (D-043), and this log.

### Next engineering objective

- Browser-review street entry, walking around synthetic blocks, collision sliding, and recovery from an overlapping start. Continue independent implementation on validated consumption of imported building geometry / explicit simulation-to-rendering field contracts while keeping synthetic and imported geometry clearly separated.


## 27 Nov 2026 — validated imported building collision obstacles

### Completed and verified

- Added `src/imported-building-obstacles.js` to extract bounded, validated 2D navigation polygon obstacles from reviewed GeoJSON, OSM XML 0.6, and KML imports only after verifying the SHA-256 fingerprint, user attestation, and `OGC:CRS84` scene CRS.
- Filtered strictly to building footprints (`assetCategory === "buildings"` or OSM `feature_class === "building-footprint"`), skipping roads/non-building features, elevated structures (`visual_base_height_m >= 3.0 m`), degenerate or self-intersecting rings, invalid inner holes, and polygons outside the local pilot margin under explicit obstacle/vertex/topology budgets.
- Extended `src/street-navigation.js` to compute exact signed distance and outward normals for multi-ring polygons (including courtyard holes and concave building corners) so tangent wall sliding, per-obstacle overlap escape, and corner stops work uniformly for both synthetic boxes and imported building polygons.
- Updated `src/map-scene.js` and `src/app.js` to store imported obstacles separately from `this.buildings`, sync street obstacles with layer visibility/removal, and surface honest session-only provenance counts in the import dialog and street HUD note without feeding imported data into simulation calculators.
- Added 6 tests across `tests/imported-building-obstacles.test.mjs` and `tests/street-navigation.test.mjs` covering unattested rejection, invalid/self-intersecting/out-of-bounds filtering, OSM courtyard multipolygons, EPSG:32644 -> CRS84 conversion, concave polygon corners, and `MapScene` layer visibility/removal lifecycle.
- `npm test`: **138/138 pass**. `node scripts/run-analytical-benchmarks.mjs`: all 4 analytical suites pass (`l1ChangesDecreaseWithRefinement: false`). All syntax checks and `git diff --check` pass.

### Implemented but browser-unverified

- Browser visual verification and interactive street navigation remain blocked because a local HTTP server bind failed with `Operation not permitted` and Chromium exited before page creation with `bootstrap_check_in org.chromium.Chromium.MachPortRendezvousServer: Permission denied (1100)`.
- Imported building geometry remains unverified user data; vertical ground elevation and terrain collision remain unimplemented.

### Files changed

- Added `src/imported-building-obstacles.js` and `tests/imported-building-obstacles.test.mjs`.
- Updated `src/street-navigation.js`, `src/map-scene.js`, `src/app.js`, `tests/street-navigation.test.mjs`, `README.md`, `docs/ARCHITECTURE.md`, `docs/GEOSPATIAL_IMPORT.md`, `docs/research/ROADMAP.md`, `docs/research/DECISION_LOG.md` (D-044), and this log.

### Next engineering objective

- Expand the simulation-to-rendering field contract (`src/simulation-result.js`, `src/water-grid-renderer.js`, `src/map-scene.js`, and UI readout) to carry explicit bed elevation, derived stage with datum provenance, optional solver velocity vectors, distinct solver vs renderer wet/dry thresholds, and direct source-cell field inspection.


## 27 Nov 2026 — explicit multi-field simulation-to-rendering interface and cell inspection

### Completed and verified

- Expanded `src/simulation-result.js` while keeping `urban-simulation-result` v2 compatibility: when `cells` are supplied, synthetic results expose `staticFields.bedElevationM` and derived `waterSurfaceStage` (`bedElevationM + waterDepthM`) under `unknown-relative-synthetic`, separate routing (`0.0001 m`), reporting (`0.05 m`), and display (`0.004 m`) wet/dry thresholds, and keep `fields.velocity.available === false` without inventing velocities.
- Added strict contract validation for optional solver-emitted `waterSurfaceStageM` (rejecting stages below bed elevation and vertical datum mismatches) and `velocityEastMps`/`velocityNorthMps` + `statistics.maximumSpeedMps`, plus `sampleSimulationFieldAtLocal` for exact non-extrapolating grid queries across both `south-to-north` and `north-to-south` row orders.
- Extended `src/water-grid-renderer.js`, `src/map-scene.js`, `index.html`, `src/styles.css`, and `src/app.js` with `depth`/`stage` color mapping (`waterResultCellColorBytes`), `extractVelocityArrows` vector rendering strictly gated on solver-emitted velocity fields, isometric screen-to-local fallback cell mapping, a `Field: Depth` / `Field: Stage (rel.)` toggle, and click-to-inspect source-cell readouts that stay synchronized across timeline scrubbing.
- Added 4 tests across `tests/simulation-result.test.mjs` and `tests/water-grid-renderer.test.mjs` covering bed/stage derivation, solver velocity/stage validation and rejection rules, row-order-aware cell sampling, `depth`/`stage` rendering modes, velocity arrow extraction, and `MapScene` frame-tracking inspection.
- `npm test`: **142/142 pass** (re-verified after final edit). `node scripts/run-analytical-benchmarks.mjs`: all 4 analytical suites pass (`l1ChangesDecreaseWithRefinement: false`). All syntax checks and `git diff --check` pass.

### Implemented but browser-unverified

- Browser rendering, Depth/Stage color parity, click-to-inspect UI interaction, and timeline performance remain unverified because local HTTP server binding (`Operation not permitted`) and headless Chromium startup (`MachPortRendezvousServer: Permission denied (1100)`) remain blocked in this sandbox.
- Active runs still execute the synthetic v0.2.0 runoff screening model (`velocity not emitted`), not ANUGA or EPA SWMM.

### Files changed

- Updated `src/simulation-result.js`, `src/water-grid-renderer.js`, `src/map-scene.js`, `src/app.js`, `index.html`, `src/styles.css`, `tests/simulation-result.test.mjs`, `tests/water-grid-renderer.test.mjs`, `README.md`, `docs/ARCHITECTURE.md`, `docs/SIMULATION_TO_RENDERING_CONTRACT.md`, `docs/research/RENDERING_AND_SYSTEMS_REVIEW.md`, `docs/research/ROADMAP.md`, `docs/research/DECISION_LOG.md` (D-045), and this log.

### Next engineering objective

- Advance explainable consequence traceability (`src/hydrology-evidence.js`) by connecting sampled scenario water-depth fields against reviewed/synthetic road or spatial feature geometries as explicitly conditional accessibility screening (without inventing risk scores or claiming calibrated flood impacts), while keeping browser acceptance and external solver execution open until the environment blockers are lifted.


## 27 Nov 2026 — conditional road-corridor consequence screening and 3D focus link

### Completed and verified

- Consolidated the prototype street centerlines into `SYNTHETIC_ROAD_CORRIDORS` in `src/model.js` and reused them in `src/map-scene.js` so terrain/water screening and fallback visualization share one synthetic road definition.
- Added `src/consequence-engine.js` (`urban-consequence-graph/1`) to trace user-defined scenario inputs and virtual drain branches through direct modeled storage/depth outputs, intersected corridor length above illustrative `0.15 m` caution and `0.30 m` disruption thresholds, conditional accessibility screening flags, and explicit unverified assumptions—with `riskScoringDisabled: true` and no invented risk scores.
- Added `extractReviewedRoadCorridors` so visible reviewed GeoJSON (`assetCategory === "roads"`) and OSM (`highway=*`) road polylines can be screened alongside synthetic corridors while retaining `unverified-user-import` + SHA-256 provenance and never entering scientific calculators or extrapolating outside the grid.
- Connected consequence findings to the 3D scene via `MapScene.focusLocalArea` and `"Focus in 3D"` controls in `#reportConsequences`, switching to Water mode at the corridor's peak frame, centering a focus marker, and triggering exact cell inspection.
- Kept `urban-hydrology-evidence-graph` v1 (`src/hydrology-evidence.js`) schema-locked and intact. Added 5 tests in `tests/consequence-engine.test.mjs` covering node category separation, exact cell-depth fidelity, branch comparisons, reviewed GeoJSON/OSM road separation, out-of-grid non-extrapolation, error validation, and `MapScene.focusLocalArea`.
- `npm test`: **147/147 pass**. `node scripts/run-analytical-benchmarks.mjs`: all 4 analytical suites pass (`l1ChangesDecreaseWithRefinement: false`). Syntax checks and `git diff --check` pass.

### Implemented but browser-unverified

- Report consequence card layout, `"Focus in 3D"` camera transition, and focus marker rendering remain unverified in a running browser because local HTTP server binding (`Operation not permitted`) and Chromium startup (`MachPortRendezvousServer: Permission denied (1100)`) remain blocked in this sandbox.
- External solvers (ANUGA and EPA SWMM) remain uninstalled/unexecuted due to blocked DNS/socket egress and inactive Docker daemon; corridor depths still derive from the timestep-sensitive synthetic v0.2.0 screening model.

### Files changed

- Added `src/consequence-engine.js` and `tests/consequence-engine.test.mjs`.
- Updated `src/model.js`, `src/map-scene.js`, `src/app.js`, `index.html`, `src/styles.css`, `README.md`, `docs/ARCHITECTURE.md`, `docs/HYDROLOGY_EVIDENCE_GRAPH.md`, `docs/research/ROADMAP.md`, `docs/research/DECISION_LOG.md` (D-046), and this log.

### Next engineering objective

- Complete browser acceptance verification (with `?renderMetrics=1`, street building collision/imported layers, Depth/Stage cell inspection, and consequence 3D focus) and external ANUGA/SWMM execution once environment network/browser sandbox restrictions are lifted, or continue expanding verified spatial/engineering workflows (such as editable synthetic/reviewed virtual-drain placement or excavation-to-corridor spatial overlap).


## 27 Nov 2026 — uncertainty-aware excavation screening, Cesium road lines, and spatial search

### Completed and verified

- Added `src/excavation-screening.js` (`screenExcavationWithContext`) wrapping `checkExcavation` with 2.0 m synthetic building proximity/direct overlap checks and horizontal uncertainty-buffered overlap checks across visible reviewed imported infrastructure/building layers (using declared `positionalAccuracyM` up to 50 m or a default 5.0 m unknown-accuracy buffer, and flagging `horizontal-overlap-depth-unknown` when vertical depth is unknown).
- Added live cutaway updates when editing excavation dimensions after an active check and replaced `innerHTML` result rendering in `src/app.js` with safe DOM node construction.
- Added `addSyntheticRoads()` in `src/map-scene.js` so Cesium renders the same `SYNTHETIC_ROAD_CORRIDORS` centerlines shown on the fallback canvas.
- Added `src/spatial-search.js` (`buildPilotLocationIndex`, `searchPilotLocations`) and top-bar search jump UI (`#pilotSearchInput`, `#pilotSearchResults`) indexing synthetic landmarks and named features inside visible reviewed imports while tagging `SYNTHETIC` vs `UNVERIFIED IMPORT`.
- Added 3 unit tests in `tests/excavation-screening.test.mjs` and `tests/spatial-search.test.mjs`.
- Added `tests/ui-dom-contract.test.mjs` verifying every `#id` selector queried by `src/app.js` and `src/page-georeferencing-ui.js` exists in `index.html` and every relative ES module import in `src/` resolves on disk; added `docs/schemas/consequence-graph.schema.json`.
- Re-ran `npm test` (**152/152 pass**), syntax checks across all `src/*.js` and `tests/*.mjs` files, `node scripts/run-analytical-benchmarks.mjs`, and `git diff --check`.
- `npm run test:pdf-ingest` exited with code 1 in this sandbox because the `swift` shim invoked `xcode-select`, which could not read `/var/db/xcode_select_link` (`Operation not permitted`); no new PDF smoke run was completed in this environment.

### Implemented but browser-unverified

- Cesium road polyline appearance, live excavation cutaway input updates, search dropdown behavior, and all browser DOM interactions remain unverified because local HTTP server binding (`Operation not permitted`) and headless Chromium startup (`MachPortRendezvousServer: Permission denied (1100)`) remain blocked in this sandbox.
- External solvers (ANUGA, EPA SWMM) remain uninstalled and unexecuted due to blocked DNS/socket egress and inactive Docker daemon.

### Files changed

- Added `src/excavation-screening.js`, `src/spatial-search.js`, `tests/excavation-screening.test.mjs`, and `tests/spatial-search.test.mjs`.
- Updated `src/map-scene.js`, `src/app.js`, `index.html`, `src/styles.css`, `README.md`, `docs/ARCHITECTURE.md`, `docs/research/ROADMAP.md`, `docs/research/DECISION_LOG.md` (D-047), and this log.

### Next engineering objective

- Complete interactive browser verification (UI layout, `?renderMetrics=1`, street collision against synthetic and imported buildings, Depth/Stage cell inspection, excavation cutaway live edits, search jump, and consequence 3D focus) and external ANUGA/SWMM solver execution once sandbox/network restrictions are lifted, alongside Phase 0 data-permission acquisition for authorized Chennai datasets.


## 27 Nov 2026 — custom virtual drainage placement, synthetic inlet blockage, and replay

### Completed and verified

- Exported `TRIAL_DRAIN_POINTS`, `SYNTHETIC_DRAIN_BLOCKAGE_GROUPS`, and `applyDrainageInterventions` in `src/model.js` so scenario branches can block or derate synthetic baseline inlets (`50%` or `100%`) and append bounded custom virtual inlets (`[-124, 124] m`, explicit capacity) while preserving `createSyntheticDrains`.
- Extended `src/scenario-bundle.js` (`assertManifestShape`, `validateAndReplayRun`) to accept and deterministically replay multi-intervention branches (`add_virtual_drains` `1..32` and `block_synthetic_inlets` `1..64` with `blockage_fraction` in `(0, 1]`), rejecting non-synthetic intervention metadata or out-of-range blockage fractions.
- Extended `src/consequence-engine.js` so `branch-virtual-intervention` summarizes combined addition/blockage interventions along with `baselineCapacityM3s`, `branchCapacityM3s`, and signed capacity delta.
- Updated `src/map-scene.js` (`drainMarkerStyle`, `addSyntheticDrains`, `drawFallback`) to color `blocked synthetic inlet` (`#ff896e`), `derated synthetic inlet` (`#ffbc73`), `virtual scenario inlet` (`#78dbd0`), and `synthetic baseline inlet` (`#c9f06c`) distinctly across Cesium and fallback rendering.
- Wired `#customDrainageDetails` inside `#rainfallDialog` (`index.html`, `src/styles.css`, `src/app.js`) with synthetic blockage group/fraction selectors, map-pickable coordinates (`#pickDrainLocationButton`), per-inlet capacity entry, collision-free custom drain IDs, `drainsFromRunRecord` scene sync, and branch-aware scenario panel/history titles.
- Added 3 unit tests in `tests/drainage-interventions.test.mjs` covering blockage/derating math, bounded custom inlets, bundle export/import replay and tamper rejection, and blockage consequence tracing.
- `npm test`: **155/155 pass**. Syntax checks across all `src/*.js`, `tests/*.mjs`, and `scripts/*.mjs` files, `node scripts/run-analytical-benchmarks.mjs` (4/4 analytical suites; `l1ChangesDecreaseWithRefinement: false`), and `git diff --check` all pass cleanly.

### Implemented but browser-unverified

- Interactive map picking for virtual inlets, rainfall modal collapsible layout, underground marker colors in Cesium/canvas, and IndexedDB history reload in the browser remain unverified because Chromium startup (`MachPortRendezvousServer: Permission denied (1100)`) remains blocked in this sandbox.
- External solvers (ANUGA and EPA SWMM) remain uninstalled/unexecuted due to blocked DNS/socket egress and inactive Docker daemon.

### Files changed

- Added `tests/drainage-interventions.test.mjs`.
- Updated `src/model.js`, `src/scenario-bundle.js`, `src/consequence-engine.js`, `src/map-scene.js`, `src/app.js`, `index.html`, `src/styles.css`, `README.md`, `docs/ARCHITECTURE.md`, `docs/research/ROADMAP.md`, `docs/research/DECISION_LOG.md` (D-048), and this log.

### Next engineering objective

- Add a spatial before-and-after difference overlay (`Δdepth = branch - baseline`) across `src/simulation-result.js`, `src/water-grid-renderer.js`, `src/map-scene.js`, and the water mode controls, while keeping browser acceptance and external ANUGA/SWMM execution explicitly tracked as open blockers.


## 27 Nov 2026 — spatially aligned before-and-after depth delta overlay (`Δ Branch`)

### Completed and verified

- Added `createComparisonRenderDelta` and `sampleComparisonDeltaAtLocal` (sharing grid bounds/cell resolution with `sampleSimulationFieldAtLocal` via `locateLocalGridCell`) in `src/simulation-result.js`, validating matching horizontal CRS, raster grids, and frame timestamps before computing exact frame-by-frame `branch - baseline` water-depth differences.
- Extended `src/water-grid-renderer.js` (`WATER_FIELD_MODES = ["depth", "stage", "delta"]`, `WATER_DELTA_VISIBILITY_THRESHOLD_M = 0.002 m`, diverging `waterDeltaColorBytes`, `WaterGridPrimitive.setComparisonDelta`) to color branch depth reductions in mint/cyan (`−Δ`) and depth increases in coral/red (`+Δ`) without altering canonical model outputs.
- Extended `MapScene` (`src/map-scene.js`) with `setComparisonResults(baseline, branch)`, integrated `delta` rendering across `WaterGridPrimitive`, the Cesium imagery raster path, and the fallback canvas, appended comparison values to cell inspection (`inspectSimulationAtLocal`), and automatically cleared stale `delta` mode when switching to an unrelated run.
- Wired `#waterFieldModeButton` (`Depth` / `Stage` / `Δ Branch`), `#waterDeltaLegend` (`Mint −Δ · Coral +Δ`), `syncComparisonInScene()` on scenario run and history reload, and cell-level `Δ` probe formatting in `index.html`, `src/styles.css`, and `src/app.js`.
- Added unit tests in `tests/simulation-result.test.mjs` and `tests/water-grid-renderer.test.mjs` covering delta calculation, non-extrapolating delta sampling, grid/time mismatch rejection, diverging color mapping, primitive mode fallback, and `MapScene` comparison lifecycle.
- `npm test`: **157/157 pass**. Syntax checks across all `src/*.js`, `tests/*.mjs`, and `scripts/*.mjs` files, `node scripts/run-analytical-benchmarks.mjs` (4/4 analytical suites; `l1ChangesDecreaseWithRefinement: false`), and `git diff --check` all pass cleanly.

### Implemented but browser-unverified

- Interactive `Depth` / `Stage` / `Δ Branch` cycling, diverging overlay contrast across timeline playback, and cell inspection readouts remain unverified in a running browser because Chromium startup (`MachPortRendezvousServer: Permission denied (1100)`) remains blocked in this sandbox.
- External solvers (ANUGA and EPA SWMM) remain uninstalled/unexecuted due to blocked DNS/socket egress and inactive Docker daemon; local HTTP server (`127.0.0.1:4173`) remains up for manual external inspection.

### Files changed

- Updated `src/simulation-result.js`, `src/water-grid-renderer.js`, `src/map-scene.js`, `src/app.js`, `index.html`, `src/styles.css`, `tests/simulation-result.test.mjs`, `tests/water-grid-renderer.test.mjs`, `README.md`, `docs/ARCHITECTURE.md`, `docs/SIMULATION_TO_RENDERING_CONTRACT.md`, `docs/research/ROADMAP.md`, `docs/research/DECISION_LOG.md` (D-049), and this log.

### Next engineering objective

- Complete interactive browser verification on `http://127.0.0.1:4173` (custom virtual drain picking, synthetic inlet blockage colors, `Δ Branch` diverging overlay, Depth/Stage cell inspection, street collision against synthetic and imported buildings, `?renderMetrics=1` baseline) and external ANUGA/SWMM solver execution once network/browser sandbox restrictions are lifted, alongside Phase 0 data-permission acquisition.


## 28 Nov 2026 — synthetic neighborhood streetscape, wet-road presentation, and timeline playback controls

### Completed and verified

- Added `src/pilot-streetscape.js` (`createSyntheticStreetscape`, `sampleDecorativeVehiclePoses`, `computeSurfaceWetness`, `PLAYBACK_SPEED_OPTIONS`, `playbackIntervalMs`) generating deterministic sidewalks, road carriageways, intersection crosswalks, lane dashes, street trees, light poles, decorative vehicle lanes (all tagged `synthetic-decorative` and kept clear of buildings/roads), and presentation-only rainfall/depth surface wetness decoupled from simulation or collision inputs.
- Integrated Cesium and fallback canvas rendering for sidewalks, carriageways, crosswalks, lane dashes, trees, streetlights, reduced-motion-safe decorative vehicles, mode visibility rules (`underground` hides decorative street furniture), and live wet-surface updates inside `src/map-scene.js`.
- Added step back/forward (`#stepBackButton`, `#stepForwardButton`), playback speed cycling (`#playbackSpeedButton`, `0.5× / 1× / 2× / 4×`), and timeline reset (`#resetTimelineButton`) controls in `index.html`, `src/styles.css`, and `src/app.js`, and wired `scene.setSurfaceWetness(...)` from `updateRainOverlay()`.
- Added 4 unit tests in `tests/pilot-streetscape.test.mjs` covering streetscape geometry clearance, provenance tags, decorative vehicle bounds, wetness mapping, playback speed timing, and `MapScene` fallback integration.
- Re-ran `npm test` (**161/161 pass**), `node --check` across all `src/*.js`, `tests/*.mjs`, and `scripts/*.mjs` files, `node scripts/run-analytical-benchmarks.mjs` (4/4 suites pass; `l1ChangesDecreaseWithRefinement: false`), and `git diff --check`.

### Implemented but browser-unverified

- Cesium polygon/ellipsoid streetscape layering, wet-road tinting contrast, decorative vehicle motion, and bottom-dock speed/reset buttons remain browser-unverified (`MachPortRendezvousServer: Permission denied (1100)` blocks headless Chromium in this sandbox).
- External solvers (ANUGA and EPA SWMM) remain uninstalled and unexecuted due to offline/blocked DNS and inactive Docker daemon.

### Files changed

- Added `src/pilot-streetscape.js` and `tests/pilot-streetscape.test.mjs`.
- Updated `src/map-scene.js`, `src/app.js`, `index.html`, `src/styles.css`, `README.md`, `docs/ARCHITECTURE.md`, `docs/research/ROADMAP.md`, `docs/research/DECISION_LOG.md` (D-050), and this log.

### Next engineering objective

- Advance interactive spatial excavation tools (`src/excavation-screening.js`, `index.html`, `src/app.js`) with live footprint nudging/presets, road-corridor & flooded-cell overlap screening, and a scaled 2D vertical utility cross-section visualizer exposing depth uncertainty bands, while keeping browser acceptance and external solver execution tracked as open blockers.


## 28 Nov 2026 — interactive excavation presets, nudge controls, corridor/flood screening, and vertical depth profile

### Completed and verified

- Extended `screenExcavationWithContext` in `src/excavation-screening.js` with `roadCorridorOverlaps` (intersecting `SYNTHETIC_ROAD_CORRIDORS` carriageway ribbons) and `surfaceWaterExposure` (sampling active `simulationRenderResult` cells over the rotated cut footprint via `sampleSimulationFieldAtLocal`), plus exported `buildExcavationProfileDiagramData` for vertical depth visualization while preserving existing `overallStatus` rules and safety disclaimers.
- Added trench presets (`#excavationPresetBar`), coordinate/angle nudge controls (`#excavationNudgePad`), and a scaled 2D cross-section canvas (`#excavationProfileCanvas` showing surface water, road pavement strip, proposed trench envelope, positioned synthetic utilities, and explicit `depth UNKNOWN` horizontal-buffer bands for unverified imports) in `index.html`, `src/styles.css`, and `src/app.js`.
- Added unit tests in `tests/excavation-screening.test.mjs` covering road corridor overlap detection, modeled surface-water ponding exposure across grid cells, and `buildExcavationProfileDiagramData`.
- Re-ran `npm test` (**162/162 pass**), `node --check` across all `src/*.js`, `tests/*.mjs`, and `scripts/*.mjs` files, `docs/schemas/*.json` validation, `node scripts/run-analytical-benchmarks.mjs` (4/4 suites pass; `l1ChangesDecreaseWithRefinement: false`), and `git diff --check`.

### Implemented but browser-unverified

- Interactive trench presets, E/W/N/S/angle nudge updates on the Cesium cutaway, and `#excavationProfileCanvas` rendering remain unverified in a running browser (`MachPortRendezvousServer: Permission denied (1100)` blocks headless Chromium in this sandbox).
- External solvers (ANUGA and EPA SWMM) remain uninstalled and unexecuted due to offline/blocked DNS and inactive Docker daemon.

### Files changed

- Updated `src/excavation-screening.js`, `src/app.js`, `index.html`, `src/styles.css`, `tests/excavation-screening.test.mjs`, `README.md`, `docs/ARCHITECTURE.md`, `docs/research/ROADMAP.md`, `docs/research/DECISION_LOG.md` (D-051), and this log.

### Next engineering objective

- Complete interactive browser verification on `http://127.0.0.1:4173` (custom virtual drain picking, blockage colors, `Δ Branch` overlay, streetscape props/wet pavement, playback speed/reset, live excavation cross-section/nudging, street building clearance, and `?renderMetrics=1` baseline) and external ANUGA/SWMM execution once network/browser sandbox restrictions are lifted, alongside Phase 0 Chennai data-permission acquisition.


## 29 Nov 2026 — ANUGA on the browser's own pilot inputs, solver-backed views, flow tracers and GPU measurements

Branch `engineering/solver-backed-pilot`, from `main` at `ec2215f` (PR #1 merged). The results of PR #1 (pinned ANUGA/SWMM fixtures, the controlled coupling cases and the Chennai street extract) are recorded in [solver feasibility](../SOLVER_FEASIBILITY.md), [coupling verification](COUPLING_VERIFICATION.md) and [neighborhood rendering](../NEIGHBORHOOD_RENDERING.md) rather than in this log.

### Baseline re-verified before changes

- `npm test`: **170/170 pass** on `ec2215f` (Node 24.16.0). `npm run benchmark`: all four suites pass; `l1ChangesDecreaseWithRefinement` remains `false` (the known timestep sensitivity of the screening model). `npm test --prefix ci` compiles 8 schemas and validates the emitted bundles and graphs. `python3 -m unittest`: 4 tests OK. JavaScript, Python and shell syntax checks pass; ShellCheck is not installed on this Mac and runs only in CI.
- The five existing Playwright journeys could not start at first: Playwright 1.56.1's Chromium headless-shell build 1194 was missing, and `playwright install` stalled after "Downloading" through both the default CDN and the Microsoft mirror. The identical build was fetched with curl from `playwright.download.prss.microsoft.com` (85,653,331 bytes, SHA-256 `c4c97caa…5e6d60`), extracted to the Playwright cache, and reported `Chromium 141.0.7390.37`. All five existing journeys then passed.

### Completed and verified

- **ANUGA on the pilot inputs.** `scripts/export-pilot-solver-cases.mjs` writes three case files from the same functions the interface calls (`createSyntheticGrid`, `createSyntheticDrains`, the new shared `buildDrainagePlan`, `createRunManifest`). `benchmarks/anuga/pilot_surface.py` runs ANUGA 4.2.0 (DE0) on them: piecewise-constant 8 m bed and Manning n at every mesh resolution, the six-interval hyetograph as a rate operator, per-class infiltration as clamped negative rates, each inlet as an `Inlet_operator` capacity sink over its 8 m cell, reflective edges. Every run closes its ledger (rain + infiltration + inlet capture + boundary = storage) to ≤ 5 × 10⁻⁹ m³, applies exactly 9,830.4 m³ of rain and passes a lake-at-rest check on the stepped bed with wet/dry edges (maximum speed ≤ 1.3 × 10⁻¹⁴ m/s after 120 s).
- **Mesh refinement, acceptance fixed before execution** (`benchmarks/reports/anuga-pilot-refinement-2026-11-29.json`): 4,096 / 16,384 / 65,536 triangles. Final-frame L1 depth differences fall from 103.2 m³ (R1→R2) to 84.0 m³ (R2→R4), so the declared criterion passes; the largest cell difference falls from 12.1 mm to 7.7 mm. Observed order is only ≈ 0.3 for the depth field. Total inlet capture does **not** converge over this range (1,013.65 → 1,010.66 → 1,004.52 m³; order ≈ −1.0): the capacity-sink inlets are supply-limited and depend on how near-inlet flow is resolved. The browser uses R2; its difference from R4 (≤ 7.7 mm per cell, 0.6 % of capture) is small beside the producer differences below.
- **Same inputs, two producers** (150 mm / 3 h / uniform, R2). Rain and infiltration agree exactly. ANUGA captures 1,010.7 m³ at the inlets against the screening model's 732.3 m³ (+38 %), retains 7,738 m³ against 8,016 m³, and reaches a peak cell depth of 1.31 m against 0.84 m, while the area at ≥ 5 cm shrinks from 5.88 ha to 1.52 ha: the solver concentrates water in the synthetic basins. Adding the two virtual drains raises ANUGA capture by 168.6 m³ (of a 172.8 m³ maximum) and lowers peak depth by 1.1 cm; the screening model gives +136.2 m³ and −0.08 cm. Blocking the central-crossing inlets gives −168.5 m³ and +1.1 cm in ANUGA, −119.0 m³ and +0.01 cm in the screening model.
- **Browser integration.** `src/solver-cases.js` keys a run by SHA-256 of its manifest's rainfall, grid and drainage inputs plus output interval, ignoring names and lineage. `src/solver-results.js` loads `data/solver-results/anuga-pilot/catalog.json`, refuses any result whose size or SHA-256 differs from the catalogue, checks the grid fingerprint against the live synthetic grid, and decodes the integer-quantised fields (10⁻⁵ m, 10⁻⁴ m/s) into a validated, frozen `urban-simulation-result` v2 with solver velocity. When every run in a scenario set matches, `Model: ANUGA 2D` switches the scene, timeline, Δ Branch overlay, cell probe, consequence graph and report figures to the solver records; the hydrology evidence graph, history and bundles continue to describe the browser run. Unmatched inputs say so and stay on the screening model.
- **Consequence engine.** Explanations, assumptions and limitations now name the producer (`describeConsequenceProducer`); synthetic wording is unchanged. Corridor depth nodes carry `peakSolverSpeedMps` only when the producer emits velocity.
- **Flow tracers** (`src/flow-tracers.js`). 640 deterministic particles advected by RK2 through bilinear velocity between wet solver cell centres, never across dry or out-of-grid cells, at a declared 100× time-lapse of the frozen frame, with 0.1 s trail sampling. Static streaks under reduced motion. Inactive for any result without solver velocity (so never for the screening model) and in Δ mode. Cesium uses one `PolylineCollection`; the canvas fallback draws the same trails.
- **Defects found and fixed.** (1) `use.reducedMotion` in `e2e/playwright.config.mjs` is not a Playwright Test option and was silently ignored, so every journey ran with full motion; moved to `contextOptions`. (2) With motion on, the street camera reached 2.5 m and then jumped to 130 m: Cesium's camera controller applies its terrain collision clamp (`minimumZoomDistance = 130`) even with inputs disabled. Street mode now suspends collision detection and restores it on exit; the Cesium journey asserts the eye is still below 3 m 1.5 s after entry. (3) Every dialog inherited `.modal { max-width: 448px }`, so the 760 px report scrolled sideways and was clipped (history and About also overflowed); dialogs are now sized at the `<dialog>` level. (4) The report comparison row read "Trial drains vs baseline" for any branch; it now reads "Branch vs baseline". (5) Probing a solver result re-validated all 37 frames per probe; externally built results are now registered as verified frozen snapshots (the unit test that builds two solver consequence graphs fell from 3.2 s to 0.09 s).
- **Tests.** `npm test`: **185/185 pass** (15 new across `tests/solver-cases.test.mjs`, `tests/solver-results.test.mjs`, `tests/flow-tracers.test.mjs`), including committed-case and catalogue currency checks and an end-to-end decode of the committed ANUGA files through the interface planner. Playwright: **8/8 pass** in 60 s, including three new solver journeys (canvas switch with Δ and probe, Cesium flow tracers, unmatched inputs).
- **GPU measurement** (`e2e/rendering.perf.mjs`, opt-in config `e2e/playwright.gpu.config.mjs`; `benchmarks/reports/rendering-apple-m4-2026-11-29.json`). Apple M4 via ANGLE Metal, headless Chromium 141, 1280 × 800, DPR 1: median postRender interval 16.6 ms (60.0 effective fps) for the aerial view, 16.7 ms (55.7 fps, p95 28 ms) for ANUGA water with 640 animated tracers, and 16.6 ms (60.0 fps) at street level. SwiftShader on the same host: 5.3, 5.0 and 3.8 fps. From opening the rainfall dialog to a verified solver result in the report: 214 ms (scripted, including form entry and both screening runs). Intervals are capped by the 60 Hz frame cadence; no GPU timer queries were used.

### Verified on hosted runners

- `.github/workflows/scientific.yml` job `pilot-surface` recomputes each case on Linux x86_64 with the hashed CPython 3.12 lock and compares it with the committed macOS arm64 / CPython 3.14 result (tolerances fixed in `benchmarks/anuga/compare_pilot_results.py` before the first hosted run: 5 mm per cell, 0.05 m/s per velocity component, 1 m³ storage and capture). On PR #2 (run 46246474495, commit `f341662`) all three cases passed: the largest cell depth difference was one quantization step (10⁻⁵ m), the largest velocity component difference one step (10⁻⁴ m/s), and final storage differed by at most 0.0002 m³. The other 12 Engineering and scientific checks on that commit also passed.

### Not established

- Nothing here is calibrated or validated against observations. The terrain, roughness, infiltration and inlets remain synthetic; inlets are capacity sinks without a pipe network; the closed domain retains all unabsorbed water. The pinned coupling cases remain separate from this pilot run.
- GPU figures come from one laptop, headless at DPR 1.

### Next engineering objective

Couple the pilot surface to a SWMM network at the same 12 inlets (weir/orifice exchange with surcharge) using the verified storage-exchange pattern, and replace the capacity sinks in the precomputed results; then extend the catalogue to the other hyetographs.

### Pre-landing review fixes (same day)

A `/review` pass (seven specialist readers plus an adversarial reader; Codex unavailable because its configured model is not supported for the account) found one blocking defect and a set of smaller ones. All were fixed and re-verified:

- **Blocking:** after viewing one case in ANUGA, running or loading any other storm rendered the previous case's solver records in the report, consequence graph and export, and kept them if the new inputs had no solver case. Solver state is now reset when the result set is replaced; a Chromium journey covers the transition.
- **Verification gaps:** the cross-platform comparer now checks velocity components (0.05 m/s, fixed before the first hosted run) and refuses mismatched frame or cell counts; a Python unit test proves it exits 1 on depth or velocity drift. The non-negativity check now inspects ANUGA's raw `stage − bed` before output clamping at every 300 s output time (the minimum is exactly 0.0 m in all three cases). DE0 clamps negative centroid depths internally between outputs, so this is an output-time sanity check; the ledger residual of about 10⁻⁹ m³ bounds any mass that clamping could add; the regenerated results are numerically identical to the earlier files. The refinement comparison now requires three meshes. The street-height regression asserts the camera collision flag directly and was shown to fail with the fix removed.
- **Robustness:** the browser validates every payload field it reads (ledger, sinks, infiltration classes, aggregation, checks, lake-at-rest, solver identity and refinement, positive per-component scales) and rejects catalogues with untitled or duplicate entries, decodes north velocity with its own scale, revalidates cached files, times out after 20 s, retries a failed catalogue on the next run, fetches baseline and branch in parallel and decodes each verified file once; the timeout covers the response body, and a failed verification reloads the catalogue on the next run. Solver run records carry their own manifest version and the screening model's residual sign convention.
- **Interface:** the panel's run ID follows the selected producer, the report toggle keeps keyboard focus, the corridor speed reads "peak cell-mean", the Water note discloses the 100× streak time-lapse, "−0.0%" no longer appears, and table values keep their units on one line.
- **Rendering:** tracer polylines now keep a fixed vertex count. App-driven p95 was 19.8–20.8 ms in three later runs against 28.0 ms in the single earlier run; effective rates (54–55 fps) are within run-to-run variation. Intervals of 90–130 ms also occur without tracers, so they are not attributed to them. [Report](../../benchmarks/reports/rendering-apple-m4-2026-11-29-fixed-vertex.json)
- Tests: `npm test` **189/189**; Python unit tests 8 OK; Playwright **10/10**. Hosted CI on `f341662`: 12 checks pass, the dispatch-only coupling job skipped.

### Remaining milestone deliverables (same day)

A check of the directive's section 24 list against this branch found three deliverables not yet addressed: a geographically grounded neighbourhood scene, an enhanced excavation experience and provenance-aware ingestion. Each now has a working increment:

- **Mapped building footprints.** `scripts/build-pilot-buildings.py` captures the 51 OSM `building=*` footprints of the pilot window (29 November 2026, 337 pinned nodes) into `data/chennai-buildings/` with a version lock; replay from OSM's versioned endpoints reproduced the file byte for byte. Footprints are kept whole, no OSM height tag exists and none is estimated (two `building:levels` tags are carried raw). The street builder now shares `scripts/osm_pilot.py` (its replay is still byte-identical) and both reject XML entity declarations. In the app the layer goes through the same fingerprint check and review gate as the streets, is declared reference-only (never screened or calculated), and draws with explicit outlines. A new **synthetic massing** toggle hides the generated buildings; street navigation then collides with the mapped footprints instead of invisible boxes, while calculations keep the labelled synthetic grid.
- **Excavation alternatives.** A screened cut can be saved as one of up to four alternatives and compared side by side: synthetic utilities intersected and nearby, synthetic buildings within setback, synthetic corridors cut, imported overlaps with unknown depth, modeled ponding with its producer, and "unmapped infrastructure: unknown". No score or "safest" option is derived. Any alternative restores into the editor and 3D view.
- **Promotion readiness.** `src/data-promotion.js` assesses each reviewed layer against ten criteria (fingerprint, attestation, license identified, license review for modelling, CRS, positional accuracy with basis, source date, vertical datum, declared modelling intent, independent geometry check) and shows the result per layer. It never promotes: the strongest status is "ready for independent review", and the license decision and geometry check are always out of band. The bundled OSM layers report "reference only".
- Tests: `npm test` **196/196**; Playwright **10/10** (the Cesium journey adds and inspects the footprints with massing hidden; the trench journey compares and restores two alternatives; the vector journey checks readiness).

### Cross-browser defect found by exploratory QA

Exploratory probes in a newer browser (headless Chrome 158) found that a matching storm was refused with "the current synthetic grid differs from the grid this solver result was computed on". Chrome 158 computes one of the 1,024 synthetic elevations (cell 335) one unit in the last place lower than Node 24 and the pinned Playwright Chromium 141 (7.906704154946289 against 7.90670415494629 m), and the grid fingerprint hashed exact values. The fingerprint (`urban-grid-fingerprint-2`) now hashes values rounded to 1 µm; case files, results and the catalogue were regenerated and are numerically identical. Revalidated in Chrome 158 on a cold-cache origin: the solver result loads (`ready`, peak 131 cm) and the unmatched rerun stays on the screening model. A unit test pins the exact 1-ULP pair. The scenario-bundle replay, which compares outputs exactly, produced byte-identical screening frames in both engines for the default storm, so no defect is claimed there.

## 30 November 2026 — final milestone review and handover

A full review of `ec2215f..25eedef` ran 7 specialists (testing, maintainability, security, performance, design, simplification, state machines), a Red Team pass and a Claude adversarial pass. The Codex outside review was unavailable because the Codex CLI was logged out (HTTP 401). HawkScan did not run because no `HAWK_API_KEY` is set.

- **Fixed (commit `2277ea5`, each with a test shown failing first):**
  - A cut saved after a storm change showed the previous ANUGA depth (2.3 cm) labelled "screening model", where a fresh check gave 9.9 cm.
  - Alternative labels repeated "Option E" from the fifth save.
  - Δ mode drew 253 absolute velocity arrows over the branch-minus-baseline field.
  - The field probe named the screening cutoff under ANUGA.
  - A redeploy reported a false integrity failure.
  - The payload validator accepted empty check sets and irregular frame times.
  - Non-converged ANUGA capture was shown as a plain percentage.
- **Refuted with evidence:**
  - Animated street exit: smooth at 60 fps on an M4, largest step 12.2 m against 11.5 m with collision held off.
  - Locale-dependent inlet order: identical for every catalogued ID.
- **Still open:** OPEN-1 to OPEN-10 in `docs/HANDOVER.md` (also P0 FIX-1 to FIX-10 in `docs/BACKLOG.md`).
- **Verification:** `npm test` 199/199; Python 8/8; both solver `--check` scripts pass; Playwright 14/14.
- **Handover docs:** `AGENTS.md`, `docs/HANDOVER.md`, `docs/BACKLOG.md`, `docs/CODEX_START.md`.

### P0 review findings closed (same day)
OPEN-1 to OPEN-10 from the handover were fixed on `engineering/review-fixes-and-handover`. Each has a test shown failing first, or a measurement.

| Fix | Commit |
|---|---|
| Parser-level DOCTYPE refusal and ASCII-only OSM tags | `fa0e22e` |
| Honest readiness criteria, actual refinement ratio, complete CI triggers | `fbf2c66` |
| Tolerant case freshness | `4c82502` |
| Control states and 390 px dock | `fd923ca` |
| Reset-path camera test and reproduction-gate tests | `e445650` |
| Allocation-free tracers and cost-paced fallback | `6c0bcae` |

- Three M4 GPU runs put forced solver-water p95 at 18.0 / 17.5 / 19.6 ms. Two of three previous runs had shown 39.4 and 44.3 ms.
- Results: `npm test` 201/201, Python 22/22, Playwright 15/15.
- Still open: OPEN-7b, OPEN-11 and OPEN-12.

## 3 December 2026 — REN-1 synthetic street materials

- Added metre-scaled plaster, concrete, glazing, asphalt and pavement finishes to the existing Cesium pilot. Static geometry shares one material across two opaque batches. Wetness changes a uniform on the street batch, and the original analytical terrain ribbons remain available.
- Day and night use Cesium's sun direction with analytic sky fill and local wall-base shading. The follow-up street lighting change enables optional, scene-clock-driven building shadows on nearby ground and streets through Cesium's public shadow settings. Screen-space ambient occlusion and photographic reconstruction are still open.
- Unit tests exercise finish assignment, preserved shell dimensions, ribbon elevations and UV packing. The Chromium journeys check batch visibility, wetness and day/night rendering and capture the pilot.
- The local sandbox rejected the loopback bind and WebGL initialization. Reproduce hardware measurements from the parent and milestone checkouts with `cd e2e && npm ci && npx playwright test -c playwright.gpu.config.mjs rendering.perf.mjs --project gpu-angle-metal`. The historical final-head M4 report provides a baseline. The milestone's 20 ms p95 target is pending a comparable GPU run.
- The two render batches consume the existing synthetic geometry and presentation wetness. Astra needs no change to the simulation contract. GEO-1 remains the next geography task, beginning with source-backed heights and provenance for each eligible footprint.

## 3 December 2026 — GEO-1 building evidence and browser inspection

- Reconciled 51 original OSM footprints against bounded OSM and Overture captures. All 51 had confident associations. Two had reported floors and all 51 had unknown metric heights. A wider 1 km check also yielded zero heights. The source extract and per-feature evidence replay byte for byte, and the browser verifies both its footprint and evidence pins.
- Added building selection, a keyboard-accessible evidence inspector, and exact-base/exact-top Cesium extrusion for eligible records. Rendering fixtures use synthetic geometry and the deployed reference layer remains flat. Water, terrain and underground views use footprint outlines; reference geometry remains excluded from engineering calculations.
- Invoked focused geospatial acquisition, Cesium rendering, and independent browser/performance specialists. Used the official OpenAI skill installer and creator. Installed the text-only `cesiumjs-entities` and `cesiumjs-interaction` skills from [CesiumGS/cesiumjs-skills at 5f4792c](https://github.com/CesiumGS/cesiumjs-skills/tree/5f4792c09c4496f214ba9679cac6d7b3b014dcdd/skills) after checking Apache-2.0 licensing, upstream history, file scope, prerequisites, commands and network references. The imported files have no executable hooks or dependencies. Authored and validated the local `urban-gis-engineer` skill and applied it to source acquisition and review. The repository's Playwright harness supplied browser access. The official interactive Playwright skill requires a persistent REPL that this session does not expose.
- Next steps are licensed height acquisition as sources become available and the independent REN-1 street lighting increment. Astra has no integration requirement for this branch.
- Hardware verification resumed on Apple M4. Three before and after runs per workload found post-change p95 below 20 ms in aerial and street views. Mapped ANUGA water exceeded 20 ms during playback, with a variable baseline. See the [GPU report](../../benchmarks/reports/geo-1-m4-rendering.md).

## 4 December 2026 — Mapped playback and REN-2

- Tested the isolated combination of open PRs #7 and #8 at `df9a122`. The detached baseline passed 209 Node, 36 Python and 18 Playwright tests, the four analytical benchmark suites, and both three-case catalogue checks.
- Isolated mapped playback with the pinned ANUGA run on Apple M4. Live tracer projection was a recurring CPU cost. The direct WGS84 projection landed in `66d3da7` and moved mapped running-timeline p95 to 17.6–18.2 ms in three runs. Long stalls still occur with live positions. [Controlled GPU report](../../benchmarks/reports/water-playback-m4.md)
- Added the Cinematic appearance on the existing grid, Flood extent at the producer's reporting threshold and Solver flow directions. The wet mask and probe match Depth, the canvas retains analytical views, and producers without velocity offer no Flow mode. Existing sky, scene time and decorative rain drive the shader. No change to the solver-side contract, cases or cached fields is required from Astra.
- Independent QA found unheaded arrows in the canvas flow view. The implementation now paints heads, and the 390 px ANUGA fallback check observed 253 headed paths for 253 arrows. The graphics specialist wrote and unit-tested the shader. The GPU specialist wrote the isolation harness and ran the first controlled M4 matrix.
- Reused the installed geospatial workflow. Reviewed and installed the text-only `cesiumjs-materials-shaders` and `cesiumjs-primitives` skills from [CesiumGS 5f4792c](https://github.com/CesiumGS/cesiumjs-skills/tree/5f4792c09c4496f214ba9679cac6d7b3b014dcdd/skills). The reviewed Apache-2.0 skills contain no bundled executable or dependency. Applied the local `cesium-gpu-performance-specialist` skill to the profile and used the pinned Playwright runner for browser verification.
- The geospatial specialist verified a native 9 × 9 Copernicus GLO-30 crop, identified a licensed 2023 remote-sensing estimate tile, and checked CartoDEM reuse limits. The crop recipe lives in `scripts/check-pilot-surface-elevation.py`. The factual building layer remains flat and the DSM is outside the renderer and scientific inputs. [Data register](../DATA_REGISTER.md#geo-3-chennai-surface-sampling-experiment)

## 4 December 2026 — Batched tracers, GEO-3 and monsoon

- PRs #7, #8 and #9 were already merged. `engineering/earth-reality-engine`
  branches from `3767009` and is reviewed through PR #10.
- The GPU specialist implemented fixed-slot buffered submission on Cesium 1.147
  and profiled the same mapped 640-tracer workload. Independent measurements of
  CPU scopes, GPU queries and WebGL API calls accompany post-render intervals.
  [M4 report](../../benchmarks/reports/buffered-tracer-m4.md)
- The terrain specialist reproduced the native 81-sample preview from the
  pinned GLO-30 GeoTIFF and inspected an alternative official 2023 building
  height estimate. GEO-3 now shows the native DSM samples as relative relief
  in WebGL and canvas, with source and datum inspection. The terrain selector
  has no path into model data. [Source register](../DATA_REGISTER.md)
- The environment specialist implemented rain easing, a cinematic veil and
  rain-exposure finishes. The application supplies decorative intensity from
  the scenario forcing and preserves the water renderer's published fields.
- Independent QA checked coordinate and rights metadata, and identified
  packaging and keyboard interactions. The demo includes the exact crop and
  notice. Terrain selectors retain native keyboard handling.
- Reused `cesium-gpu-performance-specialist`, `urban-gis-engineer`,
  `cesiumjs-primitives`, `cesiumjs-materials-shaders`, and the pinned
  Playwright runner. Installed and applied `cesiumjs-terrain-environment`
  and `cesiumjs-spatial-math` from [CesiumGS 5f4792c](https://github.com/CesiumGS/cesiumjs-skills/tree/5f4792c09c4496f214ba9679cac6d7b3b014dcdd/skills).
  The skill installer fetched the reviewed Apache-2.0, text-only skill folders
  and their installed bytes matched the pin. The environment recognized both.

## 4 December 2026 — Reversible height proposals

- Started from merged main `8c1e3db`. Implemented a bounded, deterministic
  height command history and distinct v1 visual-edit files. Import replays
  every branch and checks baseline compatibility, data integrity and ancestor
  fork cutoffs. Existing rainfall and drainage bundles retain their format.
- Future supports 3D or canvas selection, numeric preview, cancellation,
  commit, undo, redo, reset, branch forks, same-camera comparison,
  local save/restore and portable exchange. It uses localized presentation
  transforms for edits, with scoped resource cleanup on exit.
- Separate specialists covered command architecture, interactive Cesium
  rendering and geometry, the scientific boundary and independent review.
  The review found a re-signed descendant artifact that could claim an
  ancestor edit beyond its parent's cutoff. A red-then-green regression now
  rejects it. UI fixes distinguish branches sharing a name, make invalid
  heights cancellable and serialize file actions.
- Reused the installed Cesium primitives, interaction and spatial-math skills,
  the urban GIS and Cesium GPU skills, and Playwright. The official interactive
  Playwright skill requires a persistent JS REPL. The repository already
  provides a pinned Playwright runner. Created and applied the local
  `urban-visual-edit-replay` skill with the skill creator.
- No solver-side or factual geometry changes. The pinned ANUGA browser probe
  stays identical at the same run and frame after an edit. [Editor contract](../VISUAL_EDIT_CONTRACT.md)
- Recorded three Apple M4 edit runs and three matched before/after mapped
  rendering runs. The single-building warm preview reuses its existing
  replacement and retains steady comparison p95 below 19 ms on this fixture.
  [Measurements and commands](../../benchmarks/reports/visual-edit-m4.md)

## 5 December 2026 — Reversible construction

- The construction branch started at EDIT-1 `ae3f1f7`. PR #11 merged at
  `341e0b0` with the identical tree. Follow-up PR #12 targets main.
- Future supports rectangular construction in Cesium and the mobile canvas.
  The tool checks all rotated corners and actual synthetic building overlaps,
  previews accepted and rejected placements, and uses a command-derived
  identity for selection, height editing, undo, redo and branch replay.
- Independent QA reproduced forged histories that removed an occupied
  footprint or substituted a discarded ancestor. Import now checks ordered
  replay paths against retained command and fork evidence. Review also found
  that comparison discarded a construction draft. Comparison is available
  after commit or explicit cancellation. Legacy height-only export remains
  byte-compatible. [Workspace contract](../VISUAL_EDIT_CONTRACT.md)
- Specialists covered computational geometry, history/replay, Cesium,
  independent QA and scientific boundary verification. Applied the installed
  Cesium interaction, spatial math and primitives skills, the urban replay and
  GPU skills, and the pinned Playwright runner. Created and validated the
  local `urban-construction-geometry` skill. No external skill download was
  needed. [Previously reviewed Cesium revision](https://github.com/CesiumGS/cesiumjs-skills/tree/5f4792c09c4496f214ba9679cac6d7b3b014dcdd/skills)
- Building proposals stay in Future. A browser test checks the same original
  ANUGA run, time and numerical cell probe after construction. The physics-case
  regression checks original case keys and grid fingerprints. Demolition,
  bookmarks and an approved scientific geometry adapter remain follow-up work.
- Captured native Chromium construction and mobile canvas journeys. Three
  Apple M4 repetitions measured 17.8–18.2 ms p95 with four proposals, with
  complete proposal primitive cleanup on exit.
  [M4 measurements](../../benchmarks/reports/construction-m4.md)

## 6 December 2026 — Mapped roof picking

- Main `65cfcd1` hit the recurring first-roof timeout on hosted SwiftShader.
  The cold fixture reproduced five first-click misses before the renderer fix.
  Cesium, GPU and independent QA specialists traced and independently
  confirmed a terrain height offset from coarse ellipsoid mesh triangles.
  Ready roof draw commands were displaced while the globe refined. The
  synthetic fixture's fixed camera and projected click location were stable.
- Imported extrusions on the ellipsoid provider now use its exact zero
  ground height as the display reference. True terrain providers keep
  terrain-relative references. The browser test waits for geometry and a
  normal camera frame before the roof clicks. It checks the separate
  ground-classified footprint after globe tile readiness. Analytical
  water and excavation picks remain covered. [Failed main run](https://github.com/Kartik-99999/urban-digital-twin-prototype/actions/runs/47487833299)

## 10 December 2026 — Reversible demolition and mixed replay

- Future previews and commits removal of active synthetic originals and
  proposals in Cesium and canvas. Undo restores the applied geometry, including
  a proposal's rotation and edited height. A replacement can occupy the
  released footprint. Workspaces retain independent branches and undo cursors.
- V3 records prior geometry for demolition. Independent review exercised 11,520
  state transitions, 2,160 workspace round trips and 1,440 byte comparisons
  with the earlier v1/v2 exporter. Import checks cover inherited histories and
  unapplied commands. Review reproduced three impossible ancestry histories,
  including a lost fork head and two divergent descendant paths. Their
  regressions failed before the fixes and passed afterward.
  [Workspace contract](../VISUAL_EDIT_CONTRACT.md)
- Geometry, state replay, Cesium and independent verification specialists
  contributed. The milestone reused the installed urban replay, construction
  geometry, Cesium interaction and Cesium GPU performance guidance.
- All 286 Node tests and four analytical benchmark suites passed. Both integrity commands matched
  all three existing solver cases and results. The browser suite covers WebGL
  and 390 px canvas demolition and samples the same ANUGA probe before and
  after editing. See the pull request for browser execution evidence.
- The local sandbox denied loopback binding and Chromium startup. The optional
  GPU harness measures repeat previews, commit, undo/redo and matched
  proposal/baseline frames at 1280 × 800. Native GPU timings are pending.
  No new flood simulation or physical promotion was performed.
- The first PR browser job reached the existing 20-minute job limit after
  starting all 30 journeys together. CI now distributes the same suite across
  three runners and records its per-test output and per-shard artifacts.
  Test timeouts and the cold mapped-roof regression retain their original
  settings.
- A later hosted run and its rerun both hit the 150 s per-test limit in the
  older combined aerial, street and geography journeys. The focused tests
  now exercise the same checks in separate browser sessions. The cold
  mapped-roof test, camera behavior and test timeout settings are unchanged.
  The opt-in editor benchmark also runs on hosted SwiftShader to check
  primitive cleanup after repeated edits and branch changes. Software frame
  intervals are reported separately from the native Apple GPU target.
- The run with 120 samples per view first hit the 240 s hosted test limit.
  The hosted software probe uses 32 matched frames
  for each of the four views and retains every edit and resource cleanup
  assertion. The default native benchmark still samples 120 frames per view.

## 12 December 2026 — Three-storm drainage protocol

- Registered a second uniform storm at 150 mm and a 120 mm early-burst
  storm for the four existing drainage options at refinement 2. The
  original worker receipts and Linux pilot reproduction cover five of
  the twelve cases. The workflow checks their identities and accounting
  before reuse and caps each additional solve at 15 minutes.
- The collector retains the raw verified metrics, exact frontiers,
  matched baseline differences and rank reversals. Added local checks for
  matched forcing and interventions, the exact 150 mm archival case
  identity, tied ranks and rejection of inconsistent evidence. The
  registered extension requires a successful hosted matrix for results.
  [Experiment protocol](DRAINAGE_EVALUATION.md#bounded-storm-sensitivity-extension)
