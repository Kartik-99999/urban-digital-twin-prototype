# Phased roadmap and hackathon MVP

Project name remains undecided. This roadmap is a proposal for review.

## Current implementation status — 27 November 2026

The browser vertical slice includes synthetic excavation checks, a coarse rainfall screening calculation, a timeline, a baseline/two-virtual-drain branch, reproducible SHA-256 run manifests with parent-run lineage, four six-interval rainfall profiles, browser-local IndexedDB history, versioned scenario bundle import/export with current-model replay checks, and three analytical flat-grid accounting checks. A solver-neutral ledger validates per-step and run-level water accounting when paired solver outputs are provided, including surface-to-network and reverse exchange; it does not calculate hydraulic exchange. Repository inspection confirms a vanilla HTML/CSS/JavaScript app with CesiumJS from a CDN, an ellipsoid terrain provider, OSM context tiles, and generated building boxes—not a photorealistic city renderer. The project folder had no Git metadata or history, so a local baseline snapshot was created as commit `92b8906`; no remote is configured. The existing regression suite was rerun: 26 tests pass; all three analytical flat-grid cases pass, with the largest mass-balance residual about 1.9e-10 m³. The ANUGA install attempt failed because this environment cannot resolve PyPI or GitHub; SWMM, Conda, and a Docker daemon are unavailable. A third-party ANUGA↔SWMM/pipedream candidate (`anuga_drainage`) was found and documented for audit, but it has not been installed or independently reproduced. The renderer and simulation-to-rendering reviews are research/interface groundwork only; no visual code or solver adapter changed. Phase 0 data permissions remain open, and the validated neighborhood MVP criteria are not met: there is no authorized municipal asset data, field survey, high-resolution rainfall, calibrated solver, shared server-side scenario storage, backend, or independent validation. See [development progress](DEVELOPMENT_PROGRESS.md), [renderer and systems review](RENDERING_AND_SYSTEMS_REVIEW.md), [simulation-to-rendering contract](../SIMULATION_TO_RENDERING_CONTRACT.md), and [solver feasibility](../SOLVER_FEASIBILITY.md).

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

**Prototype progress:** the current browser app demonstrates an explicit synthetic hyetograph, reproducible rainfall runs, a virtual drain branch, local save/reload, and portable bundle transfer with input-hash verification and output replay. The analytical flat-grid suite passes its three mass-accounting and rainfall-timing cases; it does not validate sloped surface routing. These are interaction and reproducibility foundations only; they do not satisfy the authorized-data, solver, or validation exit criteria below. See [solver feasibility](../SOLVER_FEASIBILITY.md).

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
