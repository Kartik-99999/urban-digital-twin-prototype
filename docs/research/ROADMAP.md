# Phased roadmap and hackathon MVP

Project name remains undecided. This roadmap is a proposal for review.

## Status update — 29 November 2026

ANUGA 4.2.0 now solves the browser's own synthetic pilot problem outside the browser (three catalogued cases, mesh-refinement study, closed ledgers). The interface can switch any matching run to the verified solver result, including velocity-driven flow tracers, Δ comparison and corridor screening. Hosted CI recomputes the cases on Linux. The next scientific step is network coupling at the pilot inlets; the next data step remains permission to use authorized Chennai layers. Details: [development progress](DEVELOPMENT_PROGRESS.md).

## Current implementation status — 27 November 2026

The browser vertical slice includes synthetic excavation checks (with synthetic building setback checks, uncertainty-buffered overlap warnings for reviewed imported layers, and unknown-depth indicators), coarse rainfall screening, a time slider, a baseline/two-virtual-drain branch, reproducible SHA-256 run manifests with parent lineage, four six-interval rainfall profiles, browser-local IndexedDB history, replay-checked scenario bundles, spatial feature jump search, and a solver-neutral coupling ledger. An expanded version 2 render-result boundary feeds synthetic water-depth, relative bed-elevation/derived-stage metadata, explicit solver/reporting/display thresholds, and optional solver velocity fields to Cesium and the canvas fallback in a shared WGS 84 local ENU coordinate frame, with click-to-inspect source-cell readouts and a Depth/Stage display toggle. Local GeoJSON and OpenStreetMap XML 0.6 imports now pass through validation, source-file hashing, computed-bound review, and a user-attested local-display gate before being added as session-only visual layers. Their source and asset claims remain unverified, and imported data is not used by the calculators. Cesium has bounded, accelerative first-person movement with clearance against generated synthetic building footprints and validated polygon footprints from visible, user-attested imported building layers (supporting courtyard holes while excluding non-building features, invalid geometry, and elevated bridges). Imported structures remain unverified session-only data disconnected from calculators, and terrain collision remains unimplemented and browser-unverified. The current suite and analytical benchmark results are recorded in the latest [development progress](DEVELOPMENT_PROGRESS.md). External solver execution, physical coupling, calibration, and field validation remain absent. A browser-level smoke test was blocked because the environment rejected a local HTTP server bind and the cached headless browser aborted. The app remains vanilla HTML/CSS/JavaScript with CesiumJS from a CDN, ellipsoid terrain, OSM context tiles, and illustrative building boxes; it is not a photorealistic city renderer. The local repository baseline is commit `92b8906`, with subsequent local commits recorded and no remote configured. A third-party ANUGA↔SWMM/pipedream candidate (`anuga_drainage`) remains research-only. Phase 0 permissions remain open; no authorized municipal asset dataset, survey, calibrated solver, server backend, or independent validation is available. See [development progress](DEVELOPMENT_PROGRESS.md), [renderer and systems review](RENDERING_AND_SYSTEMS_REVIEW.md), [simulation-to-rendering contract](../SIMULATION_TO_RENDERING_CONTRACT.md), [GeoJSON/OSM import notes](../GEOSPATIAL_IMPORT.md), and [solver feasibility](../SOLVER_FEASIBILITY.md).

The rainfall report now renders and exports a versioned evidence graph for synthetic inputs, water-balance terms, sampled depth/area summaries, and exact branch differences, paired with a separate conditional road-corridor screening graph (`src/consequence-engine.js`) that traces scenario changes, sampled corridor depths, threshold-exceeding length, unverified assumptions, and 3D focus coordinates across synthetic and reviewed imported road corridors without inventing risk scores. Traffic routing, vehicle physics, real pipe performance, soil/groundwater, and cascading service effects remain explicitly unevaluated. Unit tests cover both graph contracts; the report UI remains browser-unverified. The benchmark command also checks downhill centroid direction, mirrored response, a flat-grid wet/dry pulse, and timestep sensitivity. The v0.2.0 screen model shows material timestep sensitivity on a planar slope; its outputs must not be interpreted as physical flood predictions pending routing rework and independent verification.

**Geospatial intake update:** the local review-and-attest vector workflow includes GeoJSON, OSM XML 0.6, and a bounded OGC KML 2.2 subset. OSM tag-aware import now distinguishes a documented subset of closed land-cover/water areas from roads, rail, and waterway lines; supported multipolygon areas preserve inner rings and multiple outers. OSM semantic colors are presentation only, source rights remain per-file user claims, and imported features remain disconnected from calculators. KML converts Point, LineString, Polygon, and MultiGeometry Placemark contents into session-only visual GeoJSON; styles, raster overlays, tracks, and remote resources are not loaded, and KML altitude values do not enter simulation.

**Coordinate ingestion update:** RFC 7946/CRS84 remains the default GeoJSON path. A separate legacy-GeoJSON route now transforms explicitly declared EPSG:32644 easting/northing coordinates for visual display, records the source and output CRS/operation, discards source projected bounding boxes, and keeps vertical reference unknown. This does not grant use rights to the GCC services listed in the data register.

**Rendering update:** the Cesium scene has a view-only solar lighting transition between 16:00 and 20:30 India Standard Time. Pilot water results up to 4,096 cells now update one batched per-cell primitive across timeline frames; larger result grids retain the single-tile imagery path. First-person movement now accelerates and coasts down at tuned walk/run speeds inside the pilot extent and checks clearance against generated synthetic building footprints plus visible, validated polygon obstacles from reviewed imported building layers. Surveyed terrain is not a collision source, and imported data remains unverified and excluded from simulation. These paths have unit-tested logic and remain unverified in a browser. The scene has no authored night lights or photogrammetric city assets.

**Renderer profiling increment:** with `?renderMetrics=1`, the page exposes a bounded snapshot of Cesium main-thread `preRender`→`postRender` durations through `window.__urbanTwinRenderMetrics.snapshot()`. Browser visual/performance acceptance remains blocked by Chromium's sandbox startup failure; this instrumentation is a measurement hook, not evidence of a performance improvement.

## Phase 0 — permission and feasibility gates (1–2 weeks)

**Goal:** confirm that a pilot can be built lawfully and with enough evidence to support a responsible demonstration.

- Contact GCC/TNUIFSL data custodians for the Ward 58 stormwater sheet and REST service terms; request written permission for model use, derived vectors, display, screenshots, and public repository release. Do not copy/reproduce the restricted sheet before written authorization.
- Define a pilot boundary from source coverage and drainage catchment, not ward boundaries alone.
- Build a data inventory containing rights, CRS, vertical datum, epoch, accuracy, license, contact, update cadence, sensitivity, and missing fields.
- Confirm local high-resolution terrain and rainfall gauge access. Record what is not available.
- Review Indian geospatial data-locality and sensitive-attribute requirements with an informed reviewer.
- Lock a first event/model scope: one rainfall hyetograph, one drainage network, and one intervention.

**Exit:** signed data-use conditions or an explicit synthetic-only fallback; pilot geometry; source list; field/survey plan; agreed claim boundaries.

## Phase 1 — narrow engineering demonstrator (2–3 weeks)

**Goal:** deliver a functioning model loop before adding cinematic finish.

**Prototype progress:** the current browser app demonstrates an explicit synthetic hyetograph, reproducible rainfall runs, custom virtual-drain placement/sizing and synthetic inlet blockage/derating branches, spatially aligned before-and-after depth-delta (`Δ Branch`) mapping, step/speed/reset timeline playback, deterministic decorative streetscape geometry with presentation-only wet-road response, interactive excavation cutaway presets/nudging with vertical depth profiles and road/ponding checks, local save/reload, and portable bundle transfer with input-hash verification and output replay. A local vector intake hashes source bytes, computes WGS 84 bounds, captures source and uncertainty metadata, and requires review/authorization attestation before display; this does not verify rights or asset claims. A separate macOS PDF CLI extracts native text into page-anchored, provenance-bearing candidate records, all pending human review. The browser has a page-by-page review dialog that verifies the selected source PDF fingerprint and exports a separate reviewer sidecar. It now includes a page-raster control-point workflow that computes the image hash, collects projected coordinates, and exports a pending-review affine candidate; neither UI flow has been browser-exercised. A synthetic fixture verifies PDFKit text extraction and local provenance/safety behavior. Vision OCR is implemented but could not be run in this sandbox because access to its model cache is denied; no OCR result is claimed as verified. The georeferencing workflow does not render the PDF, verify the user's page-match/CRS/coordinate claims, reproject, or create a map layer. No document asset extraction, PostGIS, authorized government data, external solver execution, or field validation is established. The analytical flat-grid suite passes its three mass-accounting and rainfall-timing cases; it does not validate sloped surface routing. See [document intake](../DOCUMENT_INGESTION.md), [page georeferencing](../PAGE_GEOREFERENCING.md), [solver feasibility](../SOLVER_FEASIBILITY.md), and [vector import scope](../GEOSPATIAL_IMPORT.md).

- Parse and georeference only authorized documents; preserve source page anchors, OCR review status, control points and fit residuals.
- Build a small PostGIS data model for terrain, roads, buildings, drains, manholes, inlets, excavation volumes, and provenance.
- Ingest permitted base layers; create local 3D Tiles or extrusions from licensed data.
- Run a single small SWMM drainage network and/or ANUGA surface model with documented boundary and parameter choices.
- Implement excavation geometry intersection with data completeness and uncertainty buffers.
- Produce a versioned scenario manifest and output report.

**Exit:** same inputs produce a reproducible result; missing sources remain unknown; one human can verify extracted assets and their citations.

## Phase 2 — hackathon MVP (1–2 weeks of product polish; demo scope only)

**Goal:** show one complete, understandable intervention cycle.

- React + TypeScript + Vite application with Cesium globe and city camera transition.
- City-first interaction with only necessary contextual controls: layer/mode selection, time slider, scenario switch, contextual inspector, and source/uncertainty disclosure.
- Rainfall entry with duration and hyetograph. No single-total ambiguity.
- Excavation volume editor and conflict check.
- Add/resize/remove a virtual drain or unblock a documented drain in a scenario branch.
- Compare baseline vs intervention using model outputs, affected assets and a conditional consequence chain.
- Use a model-driven surface-water result; make the solver/output resolution legible.
- Export one report with sources, assumptions, model version, uncertainty and caveats.

**Hackathon acceptance checks:**

1. User can navigate from India to the pilot, select a location, and understand source date/resolution.
2. The underground layer visually distinguishes authorized, synthetic and unknown data.
3. Excavation conflicts are computed from geometric inputs and source data; unknown records do not yield a “safe” result.
4. Changing rainfall changes a solver input and result, not just a visual animation.
5. Changing a drain creates an alternate scenario without mutating the baseline.
6. Before/after views are spatially aligned and driven by different run IDs.
7. Report identifies data provenance, assumptions, solver versions, uncertainty and unresolved validation needs.

## Phase 3 — validated neighborhood MVP (8–12 weeks, 4–6 people)

**Goal:** make the single-neighborhood workflow reproducible and test it against observed evidence.

- Implement solver-output adapters against the proposed [simulation-to-rendering contract](../SIMULATION_TO_RENDERING_CONTRACT.md), then audit and reproduce the third-party `anuga_drainage` ANUGA↔SWMM/pipedream adapter against the project's minimal capture/surcharge cases before deciding whether to adopt it or write a bounded project-specific adapter. Track solver, pipe, and coupling mass balances separately.
- Survey terrain, road crowns, inlets, control points and selected drainage assets with appropriate Indian survey permissions.
- Collect or obtain high-frequency rain gauge records and event observations; calibrate one event and validate an independent event.
- Expand asset verification: source-document review, field status, confidence class and data-access roles.
- Add asynchronous jobs, job cancellation, progress reporting, output tiling and resource quotas.
- Add robust branch history, undo/redo, replay, export/import and report versioning.
- Conduct hydraulic review with municipal/academic engineers; document model limits and a change-control process.

**Exit:** approved data use; reproducible model; documented calibration/validation; no dangerous “safe” decisions; a reviewer can trace result-to-source.

## Phase 4 — multi-system scenario platform (quarter-scale increments)

Add one domain only when a real dataset and validation owner exist:

1. Road accessibility and traffic rerouting (road network plus SUMO or another selected model).
2. Water demand/network (EPANET) and service impact.
3. Energy network (pandapower) only with authorized network data and appropriate security model.
4. Development/land-use scenarios with verified floors, areas, occupancy assumptions and approved plans.
5. Heat, air quality, tree canopy or coastal compound flooding as separate validated modules.
6. Multi-user review, role-based approvals, civic feedback and institutional integrations.

Each domain should have an owner, data contract, solver adapter, validation standard, and explicit entry/exit criteria. Do not imply that shared 3D display means the models are scientifically coupled.

## Phase 5 — open-source and deployment maturity

- Publish code under a permissive software license only after dependency and asset license review.
- Keep restricted municipal datasets out of the public repository and container images. Provide a synthetic example dataset whose license and generated status are explicit.
- Publish architecture, data dictionary, source/rights register, API documentation, model cards, methodology, limitations, security policy, contribution rules, and reproducibility instructions.
- Add CI for code quality and solver regression fixtures. Compare mass balance, known analytical/simple cases, and approved reference results.
- Establish domestic hosting for fine-resolution Indian geospatial data if applicable; separate public, restricted, and synthetic tenants.
- Add backups, audit logs, retention rules, secrets management, vulnerability reporting, and data takedown procedure.
- Run performance profiles on representative devices and areas before promising frame-rate or city-scale capacity.

## Scope guardrails

- First MVP: Chennai neighborhood, stormwater and excavation only.
- No full-India city model, traffic/fuel/power/water/sewer stack, real-time sensor ingestion, conversational command agent, or legal approval workflow in the first build.
- AI can extract candidate fields with citations and explain actual model outputs. It cannot invent missing assets, set unverified simulation inputs, or turn a conditional model result into a guaranteed consequence.
- If municipal data rights are unresolved, build the interaction with synthetic underground features and label it prominently; do not treat a copied restricted drawing as acceptable merely because it appears online.
