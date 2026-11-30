# AGENTS.md — instructions for coding agents

Read this file first, then `docs/HANDOVER.md` (verified state), `docs/BACKLOG.md` (what to build) and `docs/CODEX_START.md` (the first milestone). Do not re-audit the repository from scratch. The state below was checked on 30 November 2026.

## Vision

An immersive, geographically accurate, scientifically grounded and independently editable 3D digital twin of Indian cities. It combines:
- Google Earth-style geographical exploration.
- Premium, game-quality urban visuals (a GTA VI-inspired *quality bar* for lighting, materials and atmosphere, with no copied assets, characters or likenesses).
- Government document intelligence.
- Engineering simulation (surface flooding, drainage networks).
- Cascading consequence analysis across infrastructure systems.

The pilot is a 1 km × 1 km window around Pantheon Road, Chennai (centre 13.075° N, 80.265° E). **The product name is undecided. Do not introduce a name, logo or branding.**

## Non-negotiable rules

1. **Never fabricate real infrastructure.** Everything underground and every drain in the model is synthetic and labelled so.
2. **Never invent solver outputs.** Numbers shown as ANUGA or SWMM results must come from an actual solver run whose inputs are fingerprinted (see `src/solver-cases.js`, `src/solver-results.js`).
3. **Never present synthetic calculations as real flood forecasts.** Every view of water says which producer computed it (screening model or ANUGA) and that inputs are synthetic. Calibration against observed storms has not been done.
4. **Never claim a test passed that you did not run,** and never claim a CI workflow succeeded because the workflow file exists.
5. **The restricted Ward 58 engineering drawing stays out of the repository** and out of any artifact. Restricted municipal records, utility records, API keys and personal data are never committed or published.
6. **No scraping of Google Earth/Maps and no extraction of Google geometry.** Google 3D content may only be displayed through the official APIs under their terms, never edited, cached beyond the terms, or used as simulation input.
7. **Ask the repository owner before** incurring paid infrastructure or API costs, accessing restricted data, publishing anything publicly, or making destructive or irreversible changes.
8. **Git:** no force-push, no history rewriting, no deleting branches, no merging to `main` yourself. Open a pull request; the owner merges.
9. **No risk scores and no "safe" claims.** Screening reports counts and evidence classes, never a composite safety score (see `src/excavation-alternatives.js`, `src/consequence-engine.js`).

## Repository architecture

A static, build-free browser application (vanilla ES modules, no bundler) plus offline Python solver tooling.

| Area | Files | Role |
|---|---|---|
| Entry | `index.html`, `src/app.js`, `src/styles.css` | UI, state, dialogs, report, producer switch, excavation, history |
| 3D scene | `src/map-scene.js` | CesiumJS viewer, synthetic architecture, imported layers, water, flow tracers, street mode, 2D canvas fallback |
| Synthetic city | `src/model.js`, `src/neighborhood-architecture.js`, `src/pilot-streetscape.js` | Deterministic synthetic grid, drains, utilities, buildings, streetscape |
| Screening hydrology | `src/model.js` (`simulateRainfall`), `src/hydrology-evidence.js` | Coarse, timestep-sensitive screening model; evidence graph |
| Render contract | `src/simulation-result.js`, `docs/SIMULATION_TO_RENDERING_CONTRACT.md` | `urban-simulation-result` v2: validated, frozen frames/fields for every producer |
| External solver | `src/solver-cases.js`, `src/pilot-solver-cases.js`, `src/drainage-plan.js`, `src/solver-results.js` | Physics-only case keys, grid fingerprint, catalogue, verified ANUGA payloads → render results and run records |
| Water display | `src/water-grid-renderer.js`, `src/flow-tracers.js`, `src/weather-effects.js` | Depth colouring, RK2 tracers through solver velocity, decorative rain |
| Scenarios | `src/scenario.js`, `src/scenario-store.js`, `src/scenario-bundle.js` | Manifests, SHA-256 run IDs, IndexedDB history, replayable bundles |
| Consequences | `src/consequence-engine.js` | Evidence-linked consequence graph, producer-aware wording |
| Excavation | `src/excavation-geometry.js`, `src/excavation-screening.js`, `src/excavation-alternatives.js` | Cut geometry, conflict screening, side-by-side alternatives |
| Geography import | `src/geospatial-import.js`, `src/osm-import.js`, `src/kml-import.js`, `src/pilot-geography.js`, `src/data-promotion.js`, `src/imported-building-obstacles.js` | Session-local, review-gated imports; pinned OSM pilot layers; promotion readiness |
| Documents | `src/document-review.js`, `src/page-georeferencing*.js`, `scripts/ingest-authorized-pdf.swift` | Authorized PDF intake, OCR (macOS), page georeferencing candidates |
| Navigation | `src/street-navigation.js`, `src/geodesy.js`, `src/utm.js` | First-person walk/run with collision; WGS84 ENU frame |
| Solver tooling | `benchmarks/anuga/*.py`, `benchmarks/swmm/`, `benchmarks/coupling/`, `scripts/*.mjs`, `scripts/*.py` | ANUGA runner, refinement and reproduction gates, SWMM and coupling benchmarks, OSM capture/replay |
| Tests | `tests/*.test.mjs`, `tests/test_*.py`, `e2e/*.spec.mjs` | node:test units, Python units, Playwright journeys |

## Stack and versions

- CesiumJS **1.147** from the Cesium CDN (`index.html`); Playwright **1.56.1** with Chromium 141 headless shell (`e2e/package.json`).
- Node **18/22/24** in CI; local Node 24.16.0.
- ANUGA **4.2.0** under CPython **3.12** (`benchmarks/locks/anuga-linux-x86_64-py312.txt`, hashed). On macOS arm64, `pip install anuga==4.2.0` into a `python3.12+` venv works.
- EPA SWMM **5.2.4** via swmm-toolkit 0.17.0 and PySWMM 2.2.0 (`benchmarks/coupling/requirements.txt`).
- No frameworks and no bundler. Do not add React, Three.js or a build step without a written decision in `docs/research/DECISION_LOG.md`.

## Commands

```sh
python3 -m http.server 4173                        # run the app at http://127.0.0.1:4173
npm test                                            # all node:test suites (201 tests)
python3 -m unittest discover -s tests -p 'test_*.py'
npm run benchmark                                   # analytical benchmark suites
node scripts/export-pilot-solver-cases.mjs --check  # committed ANUGA cases match the browser model
node scripts/build-solver-catalog.mjs --check       # catalogue matches committed results and cases
cd e2e && npm ci && npx playwright test             # browser journeys (needs Chromium headless shell)
cd e2e && npx playwright test -c playwright.gpu.config.mjs rendering.perf.mjs  # local GPU measurement (opt-in)
```

Append `?renderMetrics=1` to the app URL to expose diagnostic hooks: `window.__urbanTwinRenderMetrics`, `__urbanTwinFlowTracers()`, `__urbanTwinStreetObstacles()`. Append `?producer=solver` to prefer ANUGA results when a case matches.

## Testing requirements

- Every behaviour change ships with a test. Every bug fix ships with a regression test that fails without the fix: run it red first, then green.
- Pure logic goes in a module with `node:test` coverage. UI behaviour goes in a Playwright journey in `e2e/`.
- Playwright Test ignores top-level `use.reducedMotion`; it must be set in `contextOptions` (already done in `e2e/playwright.config.mjs`).
- Byte-verified artifacts (`data/solver-results/**`, pinned OSM layers) are protected from line-ending conversion by `.gitattributes`. Never hand-edit them; regenerate them with their scripts.
- When you change anything that feeds the solver case key or grid (`src/model.js`, `src/scenario.js`, `src/drainage-plan.js`, `src/pilot-solver-cases.js`), run both `--check` scripts. If the cases change, the ANUGA results must be recomputed (see `docs/HANDOVER.md`, "External solver execution").

## Scientific restrictions

- The screening model (`src/model.js`) is timestep-sensitive and uncalibrated. It is for visual screening only.
- ANUGA results here are **synthetic verification**, not validation. The inputs (terrain, roughness, infiltration, inlets) are synthetic, and inlets are capacity sinks with no pipe network. Inlet capture does **not** converge under mesh refinement (`benchmarks/reports/anuga-pilot-refinement-2026-11-29.json`, observed order ≈ −1.04).
- Velocity and flow direction come only from a solver. The screening model shows none.
- Grid fingerprints must never hash exact `Math.exp`/`sin`/`cos` output. JavaScript engines differ in the last bit, so `computeGridFingerprint` rounds to 1e-6.
- Every number keeps its provenance: producer, run ID and frame time. A value from one run must never be labelled as another run's.

## Data licensing and provenance

- OpenStreetMap data (`data/chennai-streets`, `data/chennai-buildings`) is ODbL 1.0, attributed "© OpenStreetMap contributors". It is version-pinned and SHA-256 pinned in `src/pilot-geography.js`. Building heights are not in the source and are never estimated.
- Imports are session-local and visual-only until promoted. Promotion needs an out-of-band licence decision and an independent geometry check (`src/data-promotion.js`). No layer enters a calculation today.
- Record every dataset in `docs/DATA_REGISTER.md`, with licence, date, accuracy, CRS and vertical datum, before using it.

## Cinematic rendering requirements

- The quality target is a premium, game-grade urban look: PBR materials, image-based lighting, shadows, ambient occlusion, atmospheric depth, wet surfaces and believable night lighting. It must not compromise geographic accuracy or editability.
- Context geometry used only for viewing (for example Google Photorealistic 3D Tiles) must stay separate from editable, simulation-grade geometry (OSM/Overture/surveyed footprints with declared heights).
- Every visual effect is decorative unless it is driven by model output; label which is which (rain is decorative; water depth and tracers are model output).
- Keep the 2D canvas fallback working; CI runs on SwiftShader at about 5 fps.
- Measure before and after any rendering change with `e2e/rendering.perf.mjs` on a real GPU, and record the numbers in `benchmarks/reports/`.

## Git workflow

- Branch from `main` as `engineering/<topic>`. Make small, bisectable commits, each passing `npm test`. Commit messages use the imperative mood ("Add …", "Fix …").
- Open a PR with a summary, the verification you actually ran and known limitations. Wait for CI (`ci.yml`, plus `scientific.yml` for solver paths). The owner merges.
- Update `docs/research/DEVELOPMENT_PROGRESS.md` and, for durable choices, `docs/research/DECISION_LOG.md`.

## Known constraints

- No backend: results are precomputed files. On-demand solving is the next milestone (`docs/CODEX_START.md`).
- `src/app.js` (about 2,500 lines) and `src/map-scene.js` (about 2,200 lines) are large. Extract pure logic into modules with tests rather than growing them.
- Cesium's `ScreenSpaceCameraController` applies a 130 m collision clamp even with inputs disabled. Street mode suspends collision detection and restores it on exit (`MapScene.exitStreetNavigation`).
- A Cesium `PolylineCollection` rebuilds its buffers when a polyline's vertex count changes, so tracers use a fixed vertex count.

## Quality standards

Root-cause fixes over symptom guards. No placeholder content. Honest empty and error states. Accessible controls (focus-visible, aria-pressed, labels). No regression in the phone-width layout (390 px). Docs must state limitations next to results.
