# Directive traceability

Status on 29 November 2026 of every section of the Master Codex Execution Directive, checked against the repository rather than recalled. Classes follow the directive's section 25: **Verified** (completed and verified), **Unverified** (implemented but unverified), **Partial**, **Research**, **Blocked**, **Not started**. "PR #1" marks work merged before this session (re-verified here by running its checks); "PR #2"/"PR #3" mark this session's work.

## Ground rules (sections 1–4, 19–21)

| Requirement | Status | Evidence |
|---|---|---|
| Work in `Kartik-99999/urban-digital-twin-prototype`; name and branding undecided | Verified | No name, logo or branding introduced; all work on `engineering/solver-backed-pilot`. |
| Preserve history; no force-push, no branch deletion, no automatic merge | Verified | Only fast-forward pushes. PR #2 was merged by the repository owner; PR #3 is open for the owner. |
| Restricted Ward 58 drawing excluded | Verified | Not present in the repository (`docs/DATA_REGISTER.md`). |
| Scientific and ethical requirements (section 19) | Verified for this work | Every solver input is labelled synthetic; refinement non-convergence of inlet capture and screening-model timestep sensitivity are reported, not hidden; no risk scores; no safety claims; imported data never enters calculations. |

## Section 5 — Repository audit

| Requirement | Status | Evidence |
|---|---|---|
| Inspect and run `npm test`, `npm run benchmark`, other checks; report actual counts | Verified | Baseline at `ec2215f`: 170/170 tests, 4/4 benchmark suites, schemas, Python and syntax checks (`DEVELOPMENT_PROGRESS.md`, 29 Nov entry). |
| Identify bottlenecks, defects and missing tests | Verified | Found and fixed: ignored Playwright reduced-motion option, 130 m street-camera clamp, clipped dialogs, stale producer state, cross-browser grid fingerprint. Recorded: screening-model timestep sensitivity, SwiftShader frame rate. |

## Section 6 — Workstream A: CI and reproducible engineering

| Requirement | Status | Evidence |
|---|---|---|
| JS, Python, shell syntax; Node regression (18/22/24); schemas; benchmarks with artifacts; browser tests | Verified | `.github/workflows/ci.yml` (PR #1); green on every PR #2/#3 head. |
| Solver workflow: isolated env, pinned ANUGA, verified SWMM build, run benchmarks, preserve reports and versions, clear failures, least privilege | Verified | `.github/workflows/scientific.yml` (PR #1 standalone jobs; PR #2 `pilot-surface` job). Hosted runs passed; `permissions: contents: read`. |
| Cross-platform reproduction of results | Verified | `pilot-surface` recomputes the three ANUGA cases on Linux: within one quantization step of the committed macOS results. |

## Section 7 — Workstream B: scientific engine

| Requirement | Status | Evidence |
|---|---|---|
| ANUGA flat-domain 100 m³ benchmark | Verified | PR #1; hosted `standalone (anuga)` passes. |
| SWMM one-hectare 150 m³ benchmark (runoff vs rainfall distinguished) | Verified | PR #1; hosted `standalone (swmm)` passes; `docs/SOLVER_FEASIBILITY.md`. |
| `anuga_drainage` audit; minimal verified coupled cases | Verified locally | PR #1 `docs/research/COUPLING_VERIFICATION.md`. The hosted `coupling` job is manual-dispatch only and was not run on these PRs. |
| ANUGA on the pilot problem, with accounting and refinement study | Verified | PR #2: `benchmarks/anuga/pilot_surface.py`, `benchmarks/reports/anuga-pilot-refinement-2026-11-29.json`. |
| Physically coupled surface–network model at pilot scale | Not started | Next objective; pilot inlets are capacity sinks. |

## Section 8 — Workstream C: cinematic environment and camera

| Requirement | Status | Evidence |
|---|---|---|
| Measure rendering before choosing architecture | Verified | GPU vs SwiftShader measurements (`benchmarks/reports/rendering-apple-m4-*.json`). Comparative evaluation of Three.js/WebGPU/Unreal: Research (`RENDERING_AND_SYSTEMS_REVIEW.md`). |
| Buildings with facades and rooftops, roads, markings, streetlights, vegetation, street furniture | Verified (synthetic, PR #1) | `src/neighborhood-architecture.js`, `src/pilot-streetscape.js`; Playwright screenshots. |
| Day/night, rain, wet asphalt, water from simulation, flow visualization | Verified | Lighting toggle, rain overlay, wetness (PR #1); solver-driven water and flow tracers (PR #2). |
| PBR textures, reflections, shadows, ambient occlusion, clouds, fog | Partial | Cesium sun lighting and atmosphere only; no PBR texture set or screen-space effects. |
| First-person walk/run, mouse look, collision, transitions, opening flight | Verified | `src/street-navigation.js`; collision fix and regression test (PR #2). |
| Scenario-specific camera bookmarks | Not started | Consequence cards and search provide "focus here" jumps instead. |
| Asset provenance and licensing register | Verified | `docs/NEIGHBORHOOD_RENDERING.md`, data NOTICEs. |

## Section 9 — Workstream D: real geography

| Requirement | Status | Evidence |
|---|---|---|
| Pilot neighbourhood with real roads and building footprints | Verified | OSM streets (PR #1) and 51 footprints (PR #2), version-locked, byte-identical replay, ODbL notices. |
| Heights only where known; estimates labelled | Verified | No heights exist in source; none estimated (`data/chennai-buildings/NOTICE.md`). |
| Google 3D Tiles, Bhuvan, Overture, Sentinel, municipal GIS, LiDAR, terrain | Research / Blocked | `docs/DATA_REGISTER.md` records licensing and permission gates; municipal layers need written authorization. |
| Formal verification and promotion process before scientific use | Partial | Promotion-readiness criteria per layer (PR #2); deliberately no in-browser promotion path. |

## Section 10 — Workstream E: document intelligence

| Requirement | Status | Evidence |
|---|---|---|
| Upload, fingerprint, metadata, text extraction, human review, page georeferencing candidates | Verified (PR #1 and earlier) | `scripts/ingest-authorized-pdf.swift`, `src/document-review.js`, `src/page-georeferencing.js`. |
| OCR | Verified on hosted macOS | `document-intake` job: "PDF intake OCR path passed". Blocked only in the earlier local sandbox. |
| Tables, engineering symbols, legends, map vectorization, CAD, GeoTIFF | Not started | — |

## Section 11 — Workstream F: excavation

| Requirement | Status | Evidence |
|---|---|---|
| Select, draw, size, rotate, move, volume, reveal assets, conflicts, uncertainty classes | Verified (PR #1 and earlier) | `src/excavation-screening.js`, trench journey. |
| Compare alternative locations | Verified | PR #2 excavation alternatives; trench journey saves, compares and restores. |
| Soil layers | Not started | No soil data. |

## Sections 12–13 — Workstreams G and H: rainfall and drainage

| Requirement | Status | Evidence |
|---|---|---|
| Rainfall total, intensity, duration, profile, infiltration, inlet capacity and blockage | Verified | Rainfall dialog (PR #1 and earlier). |
| Depth, accumulation, inlet capture, affected roads, comparison, inspection | Verified | Screening model and ANUGA producer (PR #2); consequence corridors. |
| Velocity and flow direction from a solver only | Verified | ANUGA velocities; none shown for the screening model. |
| Overflow, surcharge, flood duration, affected buildings | Partial / Not started | Surcharge exists only in offline coupling cases; building exposure not implemented. |
| Install, block, derate drains; baseline vs modified | Verified | Drainage branches; ANUGA cases for the presets. |
| Retention areas, permeability edits, gradients, connectivity, optimization | Not started | — |

## Sections 14–16 — Workstreams I, J, K

| Requirement | Status | Evidence |
|---|---|---|
| Immutable baseline, branches, lineage, manifests, fingerprints, replay, bundles, comparison | Verified (PR #1 and earlier) | `src/scenario.js`, `src/scenario-bundle.js`; replay journey. |
| Undo/redo; construct/demolish buildings; road, land-use, vegetation, terrain edits | Not started | — |
| Evidence-linked consequence chain without risk scores, navigable to location | Verified | `src/consequence-engine.js`; producer-aware wording (PR #2). |
| Multi-system cascades; SUMO, EPANET, electrical models | Not started / Research | — |
| City-first interface, provenance inspection, exportable reports | Verified | Report export includes solver comparison (PR #2). Construction tools: Not started. |

## Sections 17–18 — Workstreams L and M

| Requirement | Status | Evidence |
|---|---|---|
| Browser journeys 1–15 with screenshots | Verified | `e2e/*.spec.mjs` (10 tests) cover opening, navigation, modes, excavation, depth, conflicts, rainfall, playback, drainage, comparison, evidence, import, provenance, export and replay. |
| Frame-time, frame-rate, load, memory measurements | Verified | `e2e/rendering.perf.mjs`; draw-call and texture-memory counts not measured. |
| Static demo package | Verified | CI `demo-package` artifact includes solver results and OSM layers. |
| Public demonstration URL | Not started | Needs the owner's decision to enable hosting; no URL is claimed. |

## Section 23 — Hackathon demonstration path

All fifteen steps run in the app today: enter the 3D scene, explore, walk streets, inspect labelled synthetic underground assets, select a location, excavate two metres, see conflicts and uncertainty, run a storm, watch calculated water (ANUGA with velocities for the three catalogued cases), inspect a drainage problem, add or block drains, rerun, compare baseline and branch, follow the evidence chain, and export a summary or replayable bundle.

## Known open items

- Pilot-scale surface–network coupling (the scientific next step).
- HawkScan dynamic scan: needs a StackHawk `HAWK_API_KEY`, which this environment does not have.
- The PBR/screen-space visual effects, building and road editing, undo/redo, camera bookmarks, document vectorization and public hosting listed above.
