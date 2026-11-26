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
