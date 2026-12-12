# Development backlog

Priority: P0 now, P1 next, P2 after. "Blocker" items need an owner decision or data access first. Every task follows `AGENTS.md`: regression test red then green, `npm test`, the relevant Playwright journey, and the `--check` scripts when solver inputs change.

## P0 — close the open review findings: DONE (30 Nov 2026)

All ten were closed on `engineering/review-fixes-and-handover`; see `docs/HANDOVER.md` §3 for commits. Follow-ups: OPEN-7b, OPEN-11 and OPEN-12.

| ID | Files | Requirement | Acceptance and tests |
|---|---|---|---|
| FIX-1 | `scripts/osm_pilot.py` `parse_xml` | Reject DOCTYPE/entity declarations at the parser level: an expat `StartDoctypeDeclHandler` and `EntityDeclHandler` that raise. No new dependency. | New `tests/test_osm_pilot.py`: a UTF-16 document with an internal entity is rejected (red on current code); valid OSM XML still parses. |
| FIX-2 | `scripts/build-pilot-buildings.py:48`, both builders' imports | ASCII-digit check (`re.fullmatch(r"[0-9]+", value)`); `sys.path.insert(0, str(Path(__file__).resolve().parent))` so `python -I` works. | Replay still byte-identical (`--input-map` path); unit test for `"²"`. |
| FIX-3 | `src/data-promotion.js` | `intended-for-modelling` met only by an explicit modelling declaration (`metadata.intendedUse === "model-input-candidate"`); label `vertical-reference` honestly ("Vertical datum declared"); depth checks belong to the independent check. | `tests/data-promotion.test.mjs`: default import → criterion unmet (red first); declared import with datum → `ready-for-independent-review`. |
| FIX-4 | `.github/workflows/scientific.yml` | Add `src/scenario.js`, `src/solver-cases.js`, `src/drainage-plan.js`, `src/solver-results.js`, `scripts/build-solver-catalog.mjs`, `scripts/export-pilot-solver-cases.mjs` to `paths`. | A PR touching one of them triggers `pilot-surface`. |
| FIX-5 | `benchmarks/anuga/compare_refinements.py` `order` | Use the actual refinement ratio of each pair. | Python test with refinements 1, 2, 3. |
| FIX-6 | `scripts/export-pilot-solver-cases.mjs` | `--check` compares numbers within 1e-9 (the case bytes stay as committed). | Unit test of the comparison helper; a 1-ULP change passes; a 1e-6 change fails. |
| FIX-7 | `src/map-scene.js` `startFlowTracerLoop`/`renderFlowTracers`, `src/flow-tracers.js` `resampleTrail` | Resample into preallocated typed arrays. Adaptive fallback interval `max(40 ms, 4 × last drawFallback ms)`. Correct the `finding` text in `benchmarks/reports/rendering-apple-m4-2026-11-29-fixed-vertex.json` to include the forced p95 rise. | Re-run `rendering.perf.mjs` on a GPU three times; forced p95 is reported, and either back to about 18 ms or explained. |
| FIX-8 | `e2e/rendering.perf.mjs:66` | Fall back to `webgl` when `webgl2` is null. | Harness runs under a WebGL1 context. |
| FIX-9 | `src/styles.css`, `index.html` | `.text-button:disabled` (opacity .4, not-allowed); hover/focus-visible for the ANUGA-active producer button; `white-space: nowrap` on `.field-mode-toggle` with wrapping dock heading under 480 px; flex wrapper with gap for the pilot buttons. | Screenshots at 1280 and 390 px; Playwright asserts the disabled styling. |
| FIX-10 | `e2e/cesium.spec.mjs`, `tests/test_compare_pilot_results.py` | Reset-path test with `reducedMotion: "no-preference"` asserting no rendered frame has collision on below 100 m (prove red by reverting `fa689d6`'s lift). Tests for the storage, capture, fresh-run, same-case and encoding gates. | Each new test is shown failing against a broken input. |

## P1 — on-demand simulation and real geography

| ID | Priority | Depends | Files | Requirement | Acceptance | Blocker |
|---|---|---|---|---|---|---|
| SIM-1 | P1 | — | `services/solver/`, `src/solver-results.js`, `src/app.js` | Implemented opt-in loopback ANUGA for supported rainfall and drainage inputs. | Uncatalogued 120 mm case computed with ANUGA 4.2.0, served from the verified cache and rendered in Chromium. [Execution evidence](https://github.com/Kartik-99999/urban-digital-twin-prototype/actions/runs/48760221553/artifacts/16509372938) | Shared hosting is outside the local milestone. |
| SIM-2 | P1 | SIM-1 | `benchmarks/anuga/pilot_surface.py`, `src/inlet-exchange.js` | Mesh-independent inlet law instead of region capacity sinks. | Refinement study 1/2/4: capture changes shrink (order > 0). | — |
| AI-1–3 | P1 | SIM-1 | `src/planning-*.js`, `docs/research/PLANNING_ASSISTANT_CONTRACT.md` | Review and approve deterministic drainage comparisons with verified numerical evidence and an export. | Precomputed mobile review and a hosted walkthrough with the pinned loopback ANUGA service. | External model provider requires authorized credentials. |
| GEO-1 | P1 | — | `scripts/`, `data/chennai-buildings/`, `src/pilot-geography.js` | Reconciliation, provenance inspection and source-height extrusion implemented. The 51 bundled OSM footprints have no eligible height in the checked OSM or Overture releases. | Keep the outlines flat until an eligible source provides metric dimensions. Exercise extrusion with labelled fixtures. | Surveyed or otherwise documented building dimensions with usable rights. |
| GEO-2 | P1 | — | `src/map-scene.js`, `index.html` | Google Photorealistic 3D Tiles as a view-only context layer, toggleable, attributed, separated from editable geometry. | Layer off by default without a key; on with a key; never sampled for obstacles or simulation. | Owner's API key and billing approval. |
| GEO-3 | P1 | — | new terrain pipeline | Pilot Copernicus GLO-30 visual context with an analytical switch, relative relief and native sample inspector. | Source replay, byte pin, visible credit and responsive local renderer. | Surveyed ground and vertical alignment still require independent evidence. [Source register](DATA_REGISTER.md#geo-3-chennai-surface-sampling-experiment). |
| REN-1 | P1 | FIX-7 | `src/map-scene.js`, new `src/materials/` | PBR façade/road/roof material library (CC0 textures recorded in `DATA_REGISTER.md`), shadows and ambient occlusion tuned for street scale. | GPU p95 ≤ 20 ms at 1280 × 800 on M-series; screenshots before and after. | — |
| REN-2 | P1 | REN-1 | `src/water-grid-renderer.js`, `src/materials/cinematic-water.js` | Implemented pilot cinematic water, separate solver arrows and declared-threshold flood extent. Rain forcing modulates decorative ripples. | Same analytical depth, extent, probe and run metadata across water presentations. | Live buffer submission now uses pre-sized batched paths on WebGL2. More shoreline and reflection refinement remains open. [M4 report](../benchmarks/reports/water-playback-m4.md) |

| REN-3 | P1 | REN-2 | `src/weather-effects.js`, `src/materials/pilot-surfaces.js` | Forcing-driven rain easing, sky veil in Cinematic and rain-exposure material finishes. | Timeline replay, day/night and reduced motion checks. | Richer clouds, street lighting and scene reflections remain open. |

## P2 — coupling, editing, cascades

| ID | Depends | Requirement | Acceptance | Blocker |
|---|---|---|---|---|
| CPL-1 | SIM-1, SIM-2 | Synthetic SWMM network for the pilot inlets (junctions, conduits, outfall); whole-second ANUGA↔SWMM exchange; both ledgers; surcharge and overflow surfaced in the UI. | Ledgers close; refinement and stride studies recorded; `scientific.yml` job. | — |
| CPL-2 | CPL-1 | Real drain network and inlets. | Same gates on real geometry; data register entry. | Written municipal authorization. |
| EDIT-1 | — | Implemented height-only visual proposals with branch isolation, replay, comparison and local/portable checkpoints. [Visual edit contract](VISUAL_EDIT_CONTRACT.md) | Verify preview, commit, undo, redo, branch, restore and scientific isolation in WebGL and canvas. | — |
| EDIT-2A | EDIT-1 | Reversible rectangular construction, placement checks, previews, branch replay and portable v2 workspaces. | Check rotated bounds, overlap, v1 compatibility, mobile editor and same-run ANUGA parity. | Future-only geometry. |
| EDIT-2B | EDIT-2A | Implemented reversible demolition of synthetic originals and proposals in Future, with replacement construction and portable v3 workspaces. | Verify selection, removal, mixed replay, branch isolation and same-run ANUGA parity. [Visual edit contract](VISUAL_EDIT_CONTRACT.md) | Browser CI and native GPU measurements pending. |
| EDIT-3 | GEO-3 | Road, land-use, permeability, vegetation and terrain edits feeding the solver inputs. | Each edit changes the case key; ANUGA re-solves on demand. | — |
| CAS-1 | CPL-1 | Extend the consequence graph to transport (SUMO), water supply (EPANET) and power, with evidence links. | No risk scores; each link cites a model output. | — |
| DOC-1 | — | Tables, legends and symbol extraction from authorized drawings; CAD/GeoTIFF import. | Human review gate; nothing enters calculations unreviewed. | Authorized documents. |
| UX-1 | — | Scenario camera bookmarks. | Saved in bundles; Playwright journey. | — |
| OPS-1 | — | Public static demo hosting. | Verified URL; no sensitive content. | Owner approval. |
