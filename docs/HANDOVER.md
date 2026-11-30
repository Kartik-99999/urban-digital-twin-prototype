# Engineering handover

State verified on 30 November 2026 by running the commands quoted in each section. Read `AGENTS.md` first for rules; this file is the factual state; `docs/BACKLOG.md` is the work queue; `docs/CODEX_START.md` is the first milestone.

## 1. Repository state

| Item | Value |
|---|---|
| Repository | `Kartik-99999/urban-digital-twin-prototype` |
| `main` | `4e9265b` (merge of PR #3) |
| Handover branch | `engineering/review-fixes-and-handover`, from `25eedef` (= `main` content). Fix commit `2277ea5` and the handover docs; opened as a PR for the owner to merge |
| Merged PRs | #1 `engineering/verified-neighborhood-milestone` (ANUGA/SWMM fixtures, coupling cases, Playwright); #2 and #3 `engineering/solver-backed-pilot` (ANUGA on pilot inputs, OSM footprints, excavation alternatives, promotion readiness, cross-browser fingerprint fix) |
| Other remote branches | `engineering/verified-neighborhood-milestone`, `engineering/solver-backed-pilot` (both merged; keep, do not delete) |

Key commits on `main`: `a8644a8` (grid fingerprint at 1e-6), `6635323` (empty licence is not "identified"), `fa689d6` (instant street exit lifts the camera before collision returns), `25eedef` (`docs/research/DIRECTIVE_TRACEABILITY.md`, which maps every directive section to status and evidence).

## 2. Feature status

### Completed and verified
- **Synthetic 3D pilot scene** on CesiumJS with a canvas fallback: synthetic buildings, streets, markings, lights, trees, street furniture, day/night toggle, decorative rain, wet asphalt. Files: `src/map-scene.js`, `src/neighborhood-architecture.js`, `src/pilot-streetscape.js`, `src/weather-effects.js`.
- **First-person street mode**: walk/run, mouse look, collision against synthetic or imported footprints. `src/street-navigation.js`, `MapScene.enterStreetNavigation` / `exitStreetNavigation`.
- **Screening rainfall model**: total, duration, six-interval profile, infiltration, inlet capacity and blockage, virtual drains, branches vs baseline. `src/model.js`, `src/drainage-plan.js`.
- **ANUGA 2D results for three catalogued cases**, verified in the browser by SHA-256, size, payload shape, case key and grid fingerprint, then switchable via "Model: Screening / ANUGA 2D". Cases: `baseline-150mm-3h-uniform` (capture 1010.7 m³), `two-virtual-drains-150mm-3h-uniform` (1179.2 m³), `central-crossing-blocked-150mm-3h-uniform` (842.2 m³). Files: `data/solver-results/anuga-pilot/`, `src/solver-results.js`.
- **Flow tracers** advected through the ANUGA velocity field (RK2, 100× time-lapse), fixed-vertex polylines. `src/flow-tracers.js`.
- **Scenario engine**: manifests, SHA-256 run IDs, IndexedDB history, replayable bundles, branch comparison, Δ depth field. `src/scenario*.js`.
- **Consequence chain** without risk scores, producer-aware, navigable to location. `src/consequence-engine.js`.
- **Excavation**: draw, size, rotate, move; conflict screening by evidence class; uncertainty; up to four alternatives compared, each naming the run, producer and frame its ponding came from. `src/excavation-*.js`.
- **Real geography (pilot)**: OSM streets and 51 building footprints, version-pinned, replay byte-identical, ODbL notices, review gate, synthetic-massing toggle. `data/chennai-*`, `scripts/build-pilot-*.py`, `src/pilot-geography.js`.
- **Imports**: GeoJSON, OSM XML, KML, session-local and review-gated, plus promotion-readiness criteria. `src/geospatial-import.js`, `src/osm-import.js`, `src/kml-import.js`, `src/data-promotion.js`.
- **Document intake**: authorized PDF fingerprinting, text extraction, OCR on macOS, page-review records, georeferencing candidates. `scripts/ingest-authorized-pdf.swift`, `src/document-review.js`, `src/page-georeferencing*.js`.
- **CI**: `ci.yml` (regression on Node 18/22/24, verification, browser, document-intake on macOS, demo-package) and `scientific.yml` (standalone ANUGA/SWMM benchmarks, `pilot-surface` matrix re-running the three ANUGA cases on Linux, and manual-dispatch coupling).

### Partially implemented
- **Physical coupling**: verified only on five closed 4 × 4 m storage cases (`docs/research/COUPLING_VERIFICATION.md`). Pilot-scale inlets are capacity sinks with no pipe network.
- **Data promotion**: criteria and statuses exist; no in-browser promotion path by design; "ready for independent review" is unreachable from the UI because the importer never records a vertical datum.
- **Rendering quality**: Cesium sun lighting and atmosphere only. No PBR texture set, no screen-space AO/reflections, no shadows tuned for street scale.
- **Rendering measurements**: frame time and rate only; no draw-call or GPU memory counts.

### Outstanding (not started)
On-demand solving; pilot-scale surface–network coupling; real terrain/DEM; heights for real buildings; Google Photorealistic 3D Tiles context layer; undo/redo; constructing or demolishing buildings; road, land-use, vegetation and terrain editing; scenario camera bookmarks; tables, symbols and legends from documents; CAD/GeoTIFF import; soil layers; retention areas; SUMO/EPANET/electrical cascades; public hosting.

## 3. Known bugs and open review findings

A final review (7 specialists, Red Team, Claude adversarial) covered `ec2215f..25eedef`. Commit `2277ea5` fixed the defects listed in its message. These were verified and left **open**:

| ID | Where | Defect |
|---|---|---|
| OPEN-1 | `scripts/osm_pilot.py:23` `parse_xml` | DOCTYPE/ENTITY guard is a raw-byte search; a UTF-16 document with an internal entity passes and the entity expands (reproduced). Local expat 2.2.8 predates entity-amplification limits. Maintainer-run script, HTTPS source: low exposure. |
| OPEN-2 | `scripts/build-pilot-buildings.py:48` | `"²".isdigit()` is true and `int("²")` raises. Both OSM scripts fail under `python -I` (no script dir on `sys.path`). |
| OPEN-3 | `src/data-promotion.js:58,64` | "Declared as a candidate model input" is met for the default `unclassified-import`; the depth-dependent label claims depths are declared but only the datum is checked. |
| OPEN-4 | `.github/workflows/scientific.yml:11-22` | The PR `paths` filter omits `src/scenario.js`, `src/solver-cases.js`, `src/drainage-plan.js`, `src/solver-results.js` and the two catalogue/export scripts. The `npm test` freshness checks cover this today. |
| OPEN-5 | `benchmarks/anuga/compare_refinements.py:32` | Convergence order assumes refinement ratio 2. |
| OPEN-6 | `scripts/export-pilot-solver-cases.mjs --check` | Exact text compare of unrounded elevations; a Node whose V8 matches Chrome 158's last-bit results would fail CI and force an ANUGA recompute. |
| OPEN-7 | `src/map-scene.js` `startFlowTracerLoop`, `renderFlowTracers`; `src/flow-tracers.js` `resampleTrail` | Canvas fallback repaints the whole scene at about 25 Hz while tracers run. About 9–11k short-lived arrays per frame. In `benchmarks/reports/rendering-apple-m4-2026-11-29-fixed-vertex.json`, forced-render p95 rose from 18 ms to 39.4 and 44.3 ms in 2 of 3 post-change runs, and the report's `finding` text omits that. |
| OPEN-8 | `e2e/rendering.perf.mjs:66` | `getContext("webgl2")` is null on WebGL1, so the opt-in harness throws. |
| OPEN-9 | `index.html:95,124,255`, `src/styles.css:183,389` | Disabled "Save as alternative" looks enabled; dock header wraps at 390 px; ANUGA-active producer button has no hover/focus-visible; pilot buttons misalign when wrapped. |
| OPEN-10 | `e2e/cesium.spec.mjs` reset path; `tests/test_compare_pilot_results.py` | Reset-path camera regression not proven red; storage/capture/fresh-run/same-case/encoding gates untested. |
| OPEN-11 | `src/app.js` `matchSolverResults` | A "no-match" never refreshes the cached catalogue, so a redeploy that adds a case stays unmatched until reload (second-round review, needs a design decision). |
| OPEN-12 | `src/solver-results.js` `createSolverRunRecord` | A frame-coverage mismatch is reported as an integrity error, not as no-match. It is only reachable with an inconsistent catalogue. The re-screen guard added in `showRunInScene` has no test for its failure path. |

Reviewed and **not changed**, with evidence:
- Catalogue pinning: a host that can rewrite `catalog.json` can rewrite the JS holding a pin.
- `drainCount`: it describes the shared drainage plan, not active sinks.
- Animated street exit: measured smooth at 60 fps, largest step 12.2 m against 11.5 m with collision held off.
- `localeCompare` inlet sort: pre-existing, and identical ordering across the default, Czech and code-unit orders for every catalogued ID.

Advisory refactors not applied: `AbortSignal.timeout` in `fetchFreshBytes`; derive `keyInputs` from `solverCaseKeyMaterial`; drop the unused `wetThresholdM` option.

Coverage gaps in that review:
- The Codex outside review was unavailable: the CLI is logged out (HTTP 401; `codex login` needed).
- HawkScan never ran: no `HAWK_API_KEY`.

### Second review round (fix commit `2277ea5`)
An adversarial pass over the fix commit found six low-severity items. Four were fixed in the follow-up commit:
- The re-screen inside `showRunInScene` is now guarded, so a screening error cannot abort saving a run or loading history.
- The catalogue retry stops when superseded and only refetches after a byte or size mismatch (`SolverIntegrityError`).
- A misplaced JSDoc block was moved back.
- The 4 mm advisory threshold is now one shared constant (`DEWATERING_ADVISORY_DEPTH_M`).

The other two are OPEN-11 and OPEN-12.

### Exploratory QA on the final head (HeadlessChrome 158, gstack browse)
- A matched 150 mm storm shows ANUGA, with capture "+38.0% · not mesh-converged" and the refinement note.
- An unmatched 120 mm storm falls back to the screening model with the derived hint.
- 638 tracers animate with 0 velocity arrows.
- A cut saved after switching runs without re-checking shows 2.4 cm "ANUGA 2D · run C8C9681B · T+03:00", equal to a fresh check. The earlier screening cut keeps 9.9 cm with its own run ID.
- Labels continue D to G after seven saves.
- An invalid width disables saving.

## 4. Technical debt
- `src/app.js` (about 2,500 lines) and `src/map-scene.js` (about 2,200 lines) mix state, DOM and rendering. Extract per-feature controllers with tests before adding features.
- Two water paths (Cesium primitives and canvas fallback) must be kept in step by hand. Shared predicates such as `MapScene.showsVelocityArrows` are the pattern to follow.
- Solver results are files in git (about 560 KB each). On-demand solving needs a cache outside git.
- No type checking; JSDoc is partial.

## 5. Scientific handover

| Component | Status |
|---|---|
| **ANUGA 4.2.0** | `benchmarks/anuga/pilot_surface.py` solves the browser's own synthetic pilot inputs (DE0, `rectangular_cross_domain`, reflective boundaries, centroid-located bed/friction). `Rate_operator` applies rain and infiltration (clamped to depth); `Inlet_operator` with negative Q acts as a capacity sink. Eight named checks run on every case: output timing, applied rain, closed boundary, ledger closure, operator integral, inlet capacity, infiltration capacity, non-negative depth. The ledger closes to about 1e-9 m³; lake-at-rest holds. Flat-domain benchmark: `benchmarks/anuga/flat_uniform_rain.py`. |
| **EPA SWMM 5.2.4** | One-hectare subcatchment benchmark (`benchmarks/swmm/`), separating runoff from rainfall; runs in `scientific.yml` `standalone (swmm)`. Not connected to the pilot. |
| **Offline coupling** | Five closed storage cases, ANUGA surface ↔ SWMM storage node (`benchmarks/coupling/storage_exchange.py`, `check-storage-exchange.mjs`, report `benchmarks/reports/coupled-storage-exchange-2026-11-28.json`). Endpoint transfer is within 0.77% of analytical at 1 s stride, 1.62% at 2 s. `stoiver/anuga_drainage` was audited (whole-second stepping; smoothing not guarded). `src/inlet-exchange.js` is an independent equation-level exchange law. |
| **Precomputed pilot results** | Three cases (above), quantized depth 1e-5 m and velocity 1e-4 m/s, SHA-256 catalogue (`data/solver-results/anuga-pilot/catalog.json`), browser-verified. The Linux `pilot-surface` CI job reproduces them within one quantization step (`benchmarks/anuga/compare_pilot_results.py`: depth 5 mm, velocity 0.05 m/s, volume 1 m³). |
| **Solver adapter** | `src/solver-cases.js` (case key = SHA-256 of rainfall, grid descriptor, drainage, output interval; grid fingerprint at 1e-6), `src/pilot-solver-cases.js` (case export), `src/solver-results.js` (catalogue, fetch with timeout, verification, decode, render result, run record, producer comparison). |
| **Mass conservation** | Screening model: ledger in run metrics (`massBalanceErrorM3`). ANUGA: per-output ledger with residual; `massBalanceErrorM3 = −residual`. |
| **Refinement study** | R = 1, 2, 4 (4,096 / 16,384 / 65,536 triangles). Final-depth L1: 103.2 → 84.0 m³ (order ≈ 0.30). Inlet capture: 1013.7 → 1010.7 → 1004.5 m³, changes −3.0 then −6.1 m³ (order ≈ −1.04, **not converging**). |
| **Inlet capture sensitivity** | Capture depends on the mesh because capacity sinks act on the triangles inside the inlet region. Treat capture differences as indicative; the report and consequence chain now say so. |
| **Rendering contract** | `urban-simulation-result` v2 (`docs/SIMULATION_TO_RENDERING_CONTRACT.md`, `src/simulation-result.js`). Every producer is converted into validated, frozen frames; the renderer never reads raw solver files. |

**Verification is not validation.** Everything above shows that the solvers do what the equations say on synthetic inputs. None of it compares against an observed Chennai storm, gauge or flood mark.

### From precomputed to on-demand, then coupled
1. **On-demand ANUGA** (first milestone; see `docs/CODEX_START.md`). Add a local solver service that accepts a case exported exactly as `buildPilotSolverCases` does, runs `pilot_surface.py`, and returns the payload. The browser verifies it with the existing `parseVerifiedSolverPayload` and caches it by `solverCaseKey`.
2. **Mesh-converged capture.** Replace region capacity sinks with an inlet law (weir/orifice, `src/inlet-exchange.js`) applied to a fixed inlet area independent of the triangulation, then repeat the refinement study until capture converges.
3. **Pilot coupling.** Build a SWMM network for the synthetic inlets (conduits, junctions, an outfall). Exchange at whole-second strides, keep both ledgers, add surcharge and overflow, and gate on the same refinement and ledger checks as the storage cases.
4. **Real inputs.** Only after steps 1–3: a surveyed DEM, real drain records (with written authorization), observed rainfall, and calibration/validation against observed events.

### External solver execution (current, offline)
```sh
/opt/homebrew/bin/python3.14 -m venv /tmp/anuga && /tmp/anuga/bin/pip install anuga==4.2.0   # macOS; Linux: pip install -r benchmarks/locks/anuga-linux-x86_64-py312.txt
node scripts/export-pilot-solver-cases.mjs                   # writes benchmarks/anuga/pilot-cases/*.json
# arguments: case output-report [--refinement N] [--result compact-browser-result.json] [--fields fields.json]
OMP_NUM_THREADS=1 /tmp/anuga/bin/python benchmarks/anuga/pilot_surface.py \
  benchmarks/anuga/pilot-cases/<case>.json /tmp/<case>-report.json \
  --refinement 2 --result data/solver-results/anuga-pilot/<case>.json
node scripts/build-solver-catalog.mjs                        # refresh catalog.json, then --check
```
The committed results use refinement 2 (16,384 triangles). A refinement-2 case takes about 131 s on an M4; refinement 4 takes about 18 min single-threaded. The CI invocation is in `.github/workflows/scientific.yml` (`pilot-surface` job).

## 6. Cinematic rendering handover

**Now.** CesiumJS 1.147 `Viewer` with transparent test imagery in CI and synthetic geometry built as primitives/entities in `MapScene`.
- Water: per-cell depth colouring (`src/water-grid-renderer.js`), velocity arrows or flow tracers (`PolylineCollection`), and a Δ field.
- Environment: sun lighting toggle, IST day/night (`src/environment-cycle.js`), decorative rain, surface wetness.
- Camera: aerial orbit, fly-to, first-person street mode with collision.
- Fallback: a full 2D canvas renderer.

**Measured** (`benchmarks/reports/rendering-apple-m4-*.json`, 1280 × 800, DPR 1). Apple M4 ANGLE/Metal: forced p95 about 18 ms (display-capped near 60 fps), app-driven solver water about 55 fps. SwiftShader in CI: p95 about 720–1020 ms (about 1–5 fps). See OPEN-7 for the tracer cost.

**Strategy for a premium, game-grade look without losing accuracy or editability**:
1. Keep CesiumJS as the interactive engine. It gives WGS84 accuracy, 3D Tiles streaming and terrain, which the twin needs. Use its glTF PBR pipeline (metallic-roughness, normal and occlusion maps), image-based lighting (specular environment maps), shadow maps tuned for street scale, and built-in post-process stages (ambient occlusion, bloom, FXAA, tone mapping), plus fog and sky atmosphere.
2. Use two geometry tiers. View-only context: Google Photorealistic 3D Tiles via the Map Tiles API, needing the owner's API key, billing approval and attribution, with no extraction. Editable, simulation-grade buildings as separate glTF/3D Tiles from footprints plus declared heights, with façade/roof material libraries from CC0 sources (record each in `docs/DATA_REGISTER.md`).
3. Water: replace the cell-colour overlay with a custom water material (normal-mapped ripples, Fresnel reflection, depth-based absorption) driven by solver depth and velocity, plus wet-asphalt material uniforms driven by the same frames.
4. Night: emissive window and streetlight maps with light falloff, and the existing IST cycle.
5. Performance first: fix OPEN-7, add draw-call and GPU-memory counters to `rendering.perf.mjs`, set budgets (for example p95 ≤ 20 ms on an M-series GPU), and keep the canvas fallback for CI.
6. For trailer-grade capture only, evaluate Cesium for Unreal as a separate offline path. Do not move the interactive twin off the web without a decision record.

Most important missing capabilities, in order:
1. Real building heights and geometry.
2. A real terrain DEM.
3. PBR façade and road materials.
4. Shadows and ambient occlusion at street scale.
5. Reflective water and wet surfaces.
6. A Photorealistic 3D Tiles context layer.
7. Atmosphere, volumetric rain and fog.

## 7. Real-world data handover

| Source | Use | Licence and restrictions (verify current terms before use) | Suitability |
|---|---|---|---|
| OpenStreetMap | Streets and 51 footprints in use; replay via `scripts/build-pilot-*.py` | ODbL 1.0; attribution; share-alike for derived databases | Good for footprints and topology; heights sparse; no drain network |
| Overture Maps | Candidate footprints and heights | Per-theme licences (some themes ODbL-derived, others CDLA-Permissive); check each theme | Better height coverage; still needs verification |
| Google Maps Platform (Photorealistic 3D Tiles, Map Tiles API) | View-only context | API key, billing and Google Maps Platform terms; attribution; no scraping, extraction, offline caching or derived geometry; never simulation input | Highest visual fidelity; not editable |
| ISRO Bhuvan (NRSC) | Thematic layers, CartoDEM | Registration; NRSC data terms limit redistribution | DEM too coarse (about 30 m) for street-scale flooding |
| Survey of India | Topographic control, vertical datum, benchmarks | National Geospatial Guidelines/Policy liberalized access; some large-scale or sensitive data restricted | Essential for vertical datum and control points |
| Sentinel-2 / Copernicus | Imagery, flood-extent context | Free and open with attribution | 10 m; qualitative checks only |
| IMD rainfall | Observed storms | IMD data policy; registration | Required before any calibration |
| Municipal records (e.g. Greater Chennai Corporation storm drains, ward drawings) | Real drains and inlets | **Written authorization required.** The restricted Ward 58 drawing stays excluded; never commit restricted records | Needed for real coupling |
| LiDAR / drone survey | Street-scale DEM, heights | Commissioned; licence by contract | Required for credible depths |

Acquisition rule: record the source in `docs/DATA_REGISTER.md` (licence, date, accuracy, CRS, vertical datum), pin bytes by SHA-256 as `src/pilot-geography.js` does, keep data session-local and visual-only until promotion criteria and an out-of-band check are met.

## 8. Installation and testing

```sh
git clone https://github.com/Kartik-99999/urban-digital-twin-prototype && cd urban-digital-twin-prototype
python3 -m http.server 4173            # app; no build step
npm test                               # node >= 18
cd e2e && npm ci && npx playwright install chromium   # if install stalls, download the headless shell zip from playwright.download.prss.microsoft.com
npx playwright test                    # serves the repo on 127.0.0.1:4179
```

CI: `ci.yml` runs on every push and PR. `scientific.yml` runs on PRs that touch its `paths`, plus manual dispatch (`coupling` input for the storage cases). Wait for checks with `gh pr checks <n>`; do not claim a green run you did not see.

## 9. Verification run for this handover (30 Nov 2026, macOS arm64, Node 24.16.0)

| Command | Result |
|---|---|
| `npm test` | 199/199 pass |
| `python3 -m unittest discover -s tests -p 'test_*.py'` | 8/8 pass |
| `node scripts/export-pilot-solver-cases.mjs --check` | "3 committed solver cases match the browser model." |
| `node scripts/build-solver-catalog.mjs --check` | "3 catalogued solver results are consistent with their committed cases." |
| `cd e2e && npx playwright test` | 14/14 pass (Chromium 141 headless, SwiftShader), rerun after the second-round fixes |
| `npm run benchmark` | pass (top-level `"passed": true`) |
| GPU rendering measurement (`-c playwright.gpu.config.mjs rendering.perf.mjs --project gpu-angle-metal`) | one run on the final head, Apple M4 ANGLE/Metal: forced p95 aerial 17.4 ms, solver water 19.3 ms, street 17.5 ms; app-driven solver water 17.7 ms; main-thread render pass p95 3.6 ms (`benchmarks/reports/rendering-apple-m4-2026-11-30-final-head.json`). One run does not settle the earlier 39–44 ms outliers (OPEN-7). |
| ANUGA / SWMM / coupling runs | not rerun locally; covered by `scientific.yml` on the merged PRs |
| HawkScan | not run: no `HAWK_API_KEY` |
| Codex outside review | not run: Codex CLI logged out |

## 10. Pending decisions for the owner
1. Approve Google Maps Platform usage (API key, billing cap) for the Photorealistic 3D Tiles context layer.
2. Choose where on-demand solving runs: local machine only, or a paid server.
3. Seek written authorization for municipal drain records in the pilot window.
4. Decide on public hosting of the demo (static; no sensitive content).
5. Product name (deliberately undecided).
