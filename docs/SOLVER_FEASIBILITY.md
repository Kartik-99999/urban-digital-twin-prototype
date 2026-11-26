# Solver feasibility and accounting baseline

Research checked on 26 November 2026. This note informs a solver choice; it does not select a production model or validate the Royapuram prototype.

## Findings

### EPA SWMM

EPA describes SWMM as an open-source, cross-platform model for urban rainfall-runoff and stormwater collection systems. The official project source is C and is released to the public domain. EPA's download page currently lists engine version 5.2.4 dated 7 August 2023, alongside the 5.2 manuals and reference material. Its documented scope includes subcatchment runoff and routing through pipes, channels, storage units, pumps, and regulators. It is a strong candidate for a verified 1D drainage-network component; it does not provide the project's required 2D street-surface inundation field on its own.

Sources: [EPA SWMM project and documentation](https://www.epa.gov/water-research/storm-water-management-model-swmm), [EPA-maintained solver repository](https://github.com/USEPA/Stormwater-Management-Model), [SWMM 5.2 user manual](https://www.epa.gov/system/files/documents/2022-04/swmm-users-manual-version-5.2.pdf).

### ANUGA

ANUGA is a Python shallow-water solver for flood and tsunami modelling, using finite-volume methods on triangular meshes. Its current stable documentation is version 4.2.0 and lists Python 3.10–3.14. It includes a validation suite comparing numerical results with analytical solutions, published experiments, and benchmarks. The package includes C/Cython extensions and scientific/geospatial dependencies; its installation documentation recommends conda-forge when compiled dependencies are difficult to install with pip. The current upstream `pyproject.toml` declares Apache-2.0.

ANUGA is the more appropriate candidate for 2D surface-water movement in this project's future architecture. Its validation suite and documented rainfall operators make it a better fit for a surface solver feasibility spike than extending the current browser approximation.

Sources: [ANUGA 4.2 documentation](https://anuga.readthedocs.io/en/stable/), [installation requirements](https://anuga.readthedocs.io/en/stable/installation/index.html), [solver validation suite](https://anuga.readthedocs.io/en/stable/reference/validation.html), [upstream package metadata](https://github.com/GeoscienceAustralia/anuga_core/blob/main/pyproject.toml).

### Coupling remains a separate engineering problem

SWMM and ANUGA cover complementary model domains, but the sources reviewed do not establish a ready-made coupling adapter for this prototype. A coupling layer would need explicit spatial mapping, time-step exchange rules, inlet capture and surcharge behavior, and mass accounting across the surface/network boundary. It must demonstrate that water removed from a surface cell appears in the network (or is reported as overflow) without being lost or counted twice. Do not describe a combined simulation as coupled until this interface is implemented and validated.

## Reproducible prototype accounting baseline

Run `npm run benchmark`. The suite builds a 32 × 32, 8 m synthetic grid (65,536 m² total), replaces elevations with a flat plane, and checks three analytical limiting cases against the current screen model:

| Case | Exact expectation | Observed result |
|---|---|---|
| 50 mm rain; no infiltration or drains | 3,276.8 m³ stored; 0.05 m peak depth | 3,276.79999999995 m³; 0.05 m |
| 10 mm rain in one hour; 2 mm/h fixed infiltration | 131.072 m³ infiltrated; 524.288 m³ stored | 131.07199999999 m³; 524.287999999999 m³ |
| 150 mm over 3 hours; early-burst profile | First 5-minute depth 0.00882352941 m | 0.00882352982 m |

All three cases pass at 1e-7 m³ volume and 1e-7 m depth tolerances. The largest absolute water-balance residual in the observed run is about 1.9e-10 m³. These checks establish mass accounting and event timing in flat, closed limiting cases. They do **not** test slope-driven routing, surface barriers, wet/dry fronts, inlet hydraulics, pipe capacity, boundary exchange, or flood depth accuracy.

Implementation: `src/solver-benchmarks.js`; executable: `scripts/run-analytical-benchmarks.mjs`; regression check: `tests/solver-benchmarks.test.mjs`.

## Local execution status

- The environment has Python 3.14 available; the default `python3` is 3.9.6.
- ANUGA, SWMM, PySWMM, and `swmm_api` are not installed. No SWMM executable is on `PATH`.
- The ANUGA package-index lookup could not reach PyPI because DNS resolution is blocked in this environment. No solver package or binary was installed, and no external-engine result is claimed.
- The Node analytical accounting suite runs without external dependencies and is the only solver-related benchmark executed here.
- Prepared, but not executed: `benchmarks/anuga/flat_uniform_rain.py` and `benchmarks/swmm/single_subcatchment.inp`. The ANUGA case uses the documented `Rate_operator.rainfall` factory (mm/hr), a flat closed 100 m × 100 m domain, and a 100 m³ expected water volume. The SWMM case applies 30 mm/hr for 30 minutes to a synthetic 1 ha impervious catchment, giving 150 m³ gross rainfall input; it has one junction, one conduit, and one free outfall.

### External smoke commands

After package and executable access is available, create an isolated environment and run the ANUGA case:

```sh
python3.14 -m venv .venv-solver
. .venv-solver/bin/activate
python -m pip install -r requirements-solver.txt
python benchmarks/anuga/flat_uniform_rain.py | tee anuga-flat-rain-report.json
```

The ANUGA runner prints a JSON record with solver/package, Python, and platform versions, and exits nonzero unless final stored water is within 0.001 m³ of 100 m³. This flat case checks rainfall source-term accounting only; it does not validate flow routing.

Build EPA SWMM from the official source or install an authorized binary, then run:

```sh
SWMM_RUNSWMM=/path/to/runswmm scripts/run-swmm-smoke.sh
```

The runner checks that SWMM produced its runoff and flow-routing continuity sections. Review both continuity errors in the retained report path printed by the script. This fixture checks input parsing and a basic runoff-to-network execution; it is not calibrated, and a successful process/report does not establish hydraulic accuracy. EPA's manual cautions that excessive continuity error calls validity into question and gives 10% as an example threshold, not as a universal acceptance criterion.

## Solver-neutral coupling accounting contract

`src/coupling-ledger.js` now defines the accounting boundary for a future surface/network adapter; its input shape is recorded in `docs/schemas/coupled-step.schema.json`. It accepts each component's starting and ending stored volume, aggregated external inflows/outflows, the timestep interval, and individual exchanged volumes with one direction (`surface → network` or `network → surface`). A transfer is supplied once, then credited and debited equally by the ledger. It reports surface, network, and combined residuals per step and across an ordered run; it also flags time gaps and discontinuous storage handoffs.

For surface storage `S` and network storage `N`, the combined check is:

```text
Δ(S + N) = surface external inflow + network external inflow
           − surface external outflow − network external outflow
```

The exchange terms cancel because each is counted on both sides. The ledger does not calculate an inlet exchange volume, infer hydraulic head, model surcharging, or call either solver. Its passing result means only that supplied volume records reconcile within configurable numerical tolerances. It is not evidence of hydraulic validity. Synthetic tests cover dry flow, surface capture, reverse surcharge exchange, a broken state handoff, and unbalanced/malformed solver records.

## Recommended feasibility sequence

1. Create a pinned, isolated Python 3.12 or 3.14 environment for ANUGA after package access is available; record platform, solver version, dependency lock, and build details.
2. Run the upstream ANUGA fast validation suite and preserve its report as a baseline.
3. Execute `benchmarks/anuga/flat_uniform_rain.py`; confirm the 100 m³ analytical expectation and preserve the JSON report with environment metadata.
4. Execute `scripts/run-swmm-smoke.sh`; verify the 150 m³ rainfall input, runoff volume, continuity errors, and node/conduit output against the SWMM report.
5. Once both engines run, implement the hydraulic exchange rule that supplies each inlet's per-step volume to `src/coupling-ledger.js`; validate dry, capture, surcharge, and overflow cases against combined balance and independent references. The ledger is accounting infrastructure only and does not replace this work.
6. Keep neighborhood output classified as experimental until authorized terrain/network data and observed rainfall or water levels support calibration and an independent event validation.

For a hackathon demo before those gates, retain the existing screen model as a clearly labelled visualization driver. Do not substitute its outputs for the future SWMM/ANUGA solver results.
