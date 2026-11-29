# Solver feasibility and accounting baseline

Updated on 28 November 2026. The Linux executions below supersede the earlier macOS installation blocker. This note informs a solver choice; it does not select a production model or validate the Royapuram prototype.

## Findings

### EPA SWMM

EPA describes SWMM as an open-source, cross-platform model for urban rainfall-runoff and stormwater collection systems. The official project source is C and is released to the public domain. EPA's download page currently lists engine version 5.2.4 dated 7 August 2023, alongside the 5.2 manuals and reference material. Its documented scope includes subcatchment runoff and routing through pipes, channels, storage units, pumps, and regulators. It is a strong candidate for a verified 1D drainage-network component; it does not provide the project's required 2D street-surface inundation field on its own.

Sources: [EPA SWMM project and source downloads](https://www.epa.gov/water-research/storm-water-management-model-swmm), [EPA SWMM 5.2.4 CMake configuration](https://github.com/USEPA/Stormwater-Management-Model/blob/v5.2.4/CMakeLists.txt), [SWMM 5.2.4 `runswmm` target](https://github.com/USEPA/Stormwater-Management-Model/blob/v5.2.4/src/run/CMakeLists.txt), [SWMM 5.2 user manual](https://www.epa.gov/system/files/documents/2022-04/swmm-users-manual-version-5.2.pdf).

### ANUGA

ANUGA is a Python shallow-water solver for flood and tsunami modelling, using finite-volume methods on triangular meshes. Its current stable documentation is version 4.2.0 and lists Python 3.10–3.14. It includes a validation suite comparing numerical results with analytical solutions, published experiments, and benchmarks. The package includes C/Cython extensions and scientific/geospatial dependencies; its installation documentation recommends conda-forge when compiled dependencies are difficult to install with pip. The current upstream `pyproject.toml` declares Apache-2.0.

ANUGA is the more appropriate candidate for 2D surface-water movement in this project's future architecture. Its validation suite and documented rainfall operators make it a better fit for a surface solver feasibility spike than extending the current browser approximation.

For this milestone an isolated CPython 3.12.14 environment installed the Linux x86_64 PyPI wheels directly. The repository pins and hashes the full standalone benchmark dependency set. The 27 November macOS attempt stopped at DNS resolution before dependency resolution.

Sources: [ANUGA 4.2 documentation](https://anuga.readthedocs.io/en/stable/), [installation instructions](https://anuga.readthedocs.io/en/stable/installation/install_anuga.html), [solver validation suite](https://anuga.readthedocs.io/en/stable/reference/validation.html), [upstream package metadata](https://github.com/GeoscienceAustralia/anuga_core/blob/main/pyproject.toml).

### A third-party coupling candidate now exists

Research on 27 November found [`stoiver/anuga_drainage`](https://github.com/stoiver/anuga_drainage), an MIT-licensed third-party package that couples ANUGA to SWMM through PySWMM or to a `pipedream` 1D network backend. Its documented API computes bidirectional weir/orifice exchange at junctions, accepts SWMM `.inp` input for the network/inlet setup, and includes a separate volume audit for surface, pipe network, and coupling residuals. This materially changes the earlier assessment: a candidate adapter exists, so we should audit and reproduce its minimal case before implementing our own exchange loop.

Important constraints in its current documentation:

- Its bundled Conda environment specifies ANUGA 4.1.0; the project's standalone flat-rain case is pinned to ANUGA 4.2.0. Compatibility between the exact versions still needs testing.
- The PySWMM backend is documented as whole-second stepping, so surface/network exchange must use integer-second timesteps.
- The pipedream option comes from a community Git branch because the released package has documented NumPy/Pandas compatibility issues; this adds a Git dependency and its own license/platform review.
- The package documents a weir/orifice exchange law and mass audit. The initial November 27 review preceded the isolated storage fixture now in `benchmarks/coupling/`. Its coefficients, inlet geometry, time smoothing, clamping, and boundary/outfall assumptions require independent review against the pilot case.

The existing `src/coupling-ledger.js` remains a solver-neutral accounting check; it does not replace this package, the hydraulic exchange calculation, or independent validation. Do not report a physically coupled result until the candidate has run locally and passes the project's own capture, surcharge, dry, overflow, and sensitivity checks.

### Source audit and standalone exchange calculation (27 November 2026)

The candidate's public source was reviewed through GitHub's rendered/raw files; it was not cloned, installed, or executed locally. Its `LICENSE` is MIT. `pyproject.toml` declares package version `0.0.1`, Python `>=3.10`, and NumPy/Pandas dependencies; ANUGA is intentionally provided by a separate environment. The optional SWMM path depends on `pyswmm>=2.1`; the optional pipedream path installs a Git branch. Its checked-in `environment.yml` targets Python 3.12 with ANUGA 4.1.0, while this repository's standalone ANUGA benchmark targets 4.2.0. Compatibility between these combinations remains unverified.

Source-level findings:

- `calculate_Q` implements a signed weir/orifice relation with caller-visible `cw`/`co`, a default 1 mm head deadband, and positive surface-to-network / negative network-to-surface flow. Its defaults of 0.67 for both coefficients are not calibrated for Royapuram or any local inlet geometry.
- `Coupler.step` reads the surface depth and network heads, calculates exchange, optionally limits capture, smooths it, advances the 1D model, and supplies the backend's realized flux to ANUGA. The SWMM backend derives accepted flow from node statistics; the pipedream backend treats requested flow as realized, so these modes do not have equivalent network acceptance semantics.
- The SWMM backend converts `dt` with `int(dt)`, requiring callers to use whole-second intervals and making fractional intervals unsafe to pass without an explicit check. Its smoothing helper does not enforce `dt <= time_average`; above that range its old-flux weight becomes negative. A future adapter should validate its timestep/smoothing relationship or disable smoothing for the initial benchmark.
- Its `VolumeBalance` separates ANUGA, pipe-network, and coupling residuals and treats free outfall loss separately. This is a useful diagnostic pattern, but its reported behaviors have not been reproduced here.
- The peer-reviewed 2017 experimental study found steady weir/orifice equations fit the tested steady regimes, while the coupled model overestimated mean surcharge in unsteady tests, indicating additional transient head losses. This cautions against treating the exchange equation or a mass-balanced transfer as a calibrated transient model.

Based on that audit, `src/inlet-exchange.js` now contains a small, independent equation-level implementation. It requires explicit heads, geometry, gravity, coefficients, and head deadband; provides a signed exchange rate; and caps positive capture against caller-supplied surface volume for one timestep. Tests cover weir, orifice, surcharge, deadband, surface overdraw, and accounting handoff to the existing ledger. This component is **not** a SWMM/ANUGA adapter, does not update network state, does not appear in the browser UI, and has no local or field calibration. Its analytic unit tests verify implementation consistency only; they are not an independent solver reproduction or hydraulic validation.

Sources: [`anuga_drainage` MIT license](https://github.com/stoiver/anuga_drainage/blob/main/LICENSE), [package metadata](https://github.com/stoiver/anuga_drainage/blob/main/pyproject.toml), [`calculate_Q`](https://github.com/stoiver/anuga_drainage/blob/main/src/anuga_drainage/coupling.py), [`Coupler` and backends](https://github.com/stoiver/anuga_drainage/blob/main/src/anuga_drainage/coupler.py), [`VolumeBalance`](https://github.com/stoiver/anuga_drainage/blob/main/src/anuga_drainage/volume_balance.py), [Leandro & Martins (2016), DOI 10.2166/wst.2016.171](https://doi.org/10.2166/wst.2016.171), and [Rubinato et al. (2017), open paper record and findings](https://eprints.whiterose.ac.uk/id/eprint/121383/).

## Reproducible prototype accounting baseline

Run `npm run benchmark`. The suite builds a 32 × 32, 8 m synthetic grid (65,536 m² total), replaces elevations with a flat plane, and checks three analytical limiting cases against the current screen model:

| Case | Exact expectation | Observed result |
|---|---|---|
| 50 mm rain; no infiltration or drains | 3,276.8 m³ stored; 0.05 m peak depth | 3,276.79999999995 m³; 0.05 m |
| 10 mm rain in one hour; 2 mm/h fixed infiltration | 131.072 m³ infiltrated; 524.288 m³ stored | 131.07199999999 m³; 524.287999999999 m³ |
| 150 mm over 3 hours; early-burst profile | First 5-minute depth 0.00882352941 m | 0.00882352982 m |

All three cases pass at 1e-7 m³ volume and 1e-7 m depth tolerances. The largest absolute water-balance residual in the observed run is about 1.9e-10 m³. These checks establish mass accounting and event timing in flat, closed limiting cases. They do **not** test slope-driven routing, surface barriers, wet/dry fronts, inlet hydraulics, pipe capacity, boundary exchange, or flood depth accuracy.

Implementation: `src/solver-benchmarks.js`; executable: `scripts/run-analytical-benchmarks.mjs`; regression check: `tests/solver-benchmarks.test.mjs`.

The same command also runs a separate `synthetic-slope-routing-invariants` suite. It applies 50 mm over 30 minutes to a closed 32 × 32 grid with zero infiltration and drains, first with a planar slope descending east and then with its exact reversal. The checks require the final storage centroid to shift downhill in both runs, the two centroid shifts to mirror within 1 mm, final depths to remain nonnegative, input rainfall to remain stored, and the model's volume residual to remain within 1e-7 m³. This verifies algorithmic direction, symmetry, and bookkeeping for this controlled synthetic setup. It is not an analytical hydraulic solution, a wetting-front test, timestep-convergence evidence, or validation of real terrain. The observed JSON report from this run is checked in at [`benchmarks/reports/synthetic-routing-invariants-2026-11-27.json`](../benchmarks/reports/synthetic-routing-invariants-2026-11-27.json).

### Additional verification criteria defined before execution

The next synthetic wet/dry case uses a flat closed grid, a 50 mm event concentrated in the first 10 minutes, 60 mm/h fixed infiltration, and 5-minute output steps. Its known-answer depth sequence is 0, 20, 40, 35, 30, 25, 20, 15, 10, 5, 0, 0, 0 mm at elapsed times 0–60 minutes. Acceptance tolerances are 1e-7 m for each frame depth, 1e-7 m³ for rainfall/infiltration/storage accounting, and exact elapsed-frame count/times as declared by the request. No negative/non-finite depth is accepted.

The timestep sensitivity diagnostic uses the same closed 1%-slope domain and 50 mm / 30-minute forcing at 10, 5, 2.5, and 1.25-minute model steps. Each run must end at 1,800 seconds, retain rainfall volume, contain only finite nonnegative depths, and close model mass balance within 1e-7 m³. Final-frame L1 volume difference, maximum cell-depth difference, and peak-depth difference are reported between successive refinements. Those differences have no pass threshold and no convergence claim: without an independent reference solution, refinement behavior is a sensitivity measurement only.

### Timestep sensitivity finding (27 November 2026)

For the v0.2.0 synthetic screen model, the diagnostic passes its declared bookkeeping and finite-output checks, but the final raster changes materially as the step is reduced. Peak depth changes from 0.1113 m at 10 minutes to 0.1338 m at 5 minutes, 0.1807 m at 2.5 minutes, and 0.2901 m at 1.25 minutes. The successive final-frame L1 differences are 107.06, 189.40, and 377.29 m³; the trend does not decrease over this interval. This is a substantive numerical sensitivity issue, even though mass balance remains below 1e-10 m³.

The routing loop's current limiter moves at most 30% of each donor cell's available water **per outer timestep**. Because that bound is independent of timestep duration, it can permit more cumulative movement when the event is split into more steps. A trial replacing it with a full-availability cap was rejected: under the same 1%-slope forcing it produced increasingly concentrated peaks, reaching 0.887 m at a 0.625-minute step; it also did not establish convergence. The checked-in model therefore remains v0.2.0, and the timestep issue remains open rather than being hidden by an unverified adjustment.

This diagnostic follows the general verification practice in the [USACE HEC-RAS 2D guidance](https://www.hec.usace.army.mil/confluence/rasdocs/r2dum/latest/running-a-model-with-2d-flow-areas/selecting-an-appropriate-grid-size-and-time-step): timestep selection depends on cell size and flow velocity, and timestep/mesh consistency should be tested. That guidance is not a governing equation or acceptance threshold for this prototype, which is not a shallow-water solver. Until routing is replaced or independently verified and demonstrates timestep/grid convergence against a suitable reference, the screen model's depths and flow paths must not be interpreted as physical predictions.

The complete current run is recorded in [`benchmarks/reports/synthetic-hydrology-verification-2026-11-27.json`](../benchmarks/reports/synthetic-hydrology-verification-2026-11-27.json). The preceding slope-only report remains available as a historical run artifact.

## Executed standalone fixtures, 28 November 2026

Two fresh Linux x86_64 CPython 3.12.14 environments ran these commands. Each starts from an empty result directory, verifies wheel hashes, checks installed dependencies and retains a log plus package versions. SWMM also requires Git, a C/C++ compiler and Make. The script verifies the official v5.2.4 Git commit before building. The local build used GCC 14.2.0 and CMake 3.31.6.

```sh
scripts/verify-external-solver.sh anuga /tmp/urban-anuga-results
scripts/verify-external-solver.sh swmm /tmp/urban-swmm-results
```

The workflow runs the two fixtures in independent jobs on relevant pull requests or manual dispatch. It preserves successful and failed runs as artifacts for 14 days. Manual dispatch also supports the separate coupling case. Installation or engine failures propagate a nonzero status. Local execution establishes the results below. Inspect the actual Actions run for hosted status. [Workflow](../.github/workflows/scientific.yml)

### ANUGA 4.2.0

Ten mm/h for one hour on a flat 100 × 100 m hectare supplied 100 m³. The rainfall operator recorded exactly 100 m³ of applied source volume. Final storage was 99.99999999999994 m³ and measured cumulative boundary flow was 0 m³. All 61 one-minute samples matched analytical storage within 1.57 × 10⁻¹³ m³. The largest centroid depth error across 400 triangles and all samples was 1.39 × 10⁻¹⁷ m. The fixture has reflective boundaries and no infiltration operator. ANUGA warned that optional mpi4py was absent and selected its sequential interface. It wrote no SWW field file because the fixture explicitly disables field storage. These checks cover rainfall forcing, storage, and depth uniformity on one closed flat domain. [Measured JSON](../benchmarks/reports/2026-11-28-external/anuga-flat-rain.json) · [Hashed wheel lock](../benchmarks/locks/anuga-linux-x86_64-py312.txt)

### EPA SWMM 5.2.4

The existing synthetic one-hectare catchment originally failed on the unrecognized trailing `[END]` keyword. The CLI returned exit code zero with ERROR 205 in the report. Removing that trailer preserved all modeled inputs. The checker now rejects report errors, unexpected units, non-finite or missing values, failed continuity checks, solver warnings, and empty output. The refined repeat keeps the same five-minute rain gauge series and input volumes and changes only the wet calculation step from 300 s to 60 s and the routing step from 30 s to 5 s.

| Observed metric | Original steps | Refined steps |
|---|---:|---:|
| Gross rain | 150.00 m³ | 150.00 m³ |
| Surface runoff | 142.20 m³ | 140.12 m³ |
| Final surface storage | 10.11 m³ | 10.11 m³ |
| Infiltration / evaporation | 0 / 0 m³ | 0 / 0 m³ |
| Runoff continuity error | −1.540% | −0.154% |
| Wet-weather network inflow | ~141 m³ | ~140 m³ |
| Network discharge | ~140 m³ | ~139 m³ |
| Final network storage | ~2 m³ | ~2 m³ |
| Routing continuity error | −0.530% | −0.524% |

Raw SWMM results report zero flooded volume, successful routing convergence at every step and no engine warnings in either case. The snapshot text files trim trailing whitespace. Each computation also produced a 2,184-byte binary time-series file, retained by the runner. Surface volumes above use the report's millimetre column multiplied by the known hectare area. The network column rounds to 0.001 million litres, a resolution of 1 m³. SWMM computes continuity internally at higher precision. The original-step regression limits are absolute 2% runoff and 1% routing. The refined limits are 1% for each. The two cases expose timestep sensitivity and have no local calibration or independent field observations. [Original report](../benchmarks/reports/2026-11-28-external/swmm-original.rpt) · [Refined report](../benchmarks/reports/2026-11-28-external/swmm-refined.rpt) · [EPA public-domain source and disclaimer](https://github.com/USEPA/Stormwater-Management-Model/blob/7952ca837988b1c32f791812eccc9fd64547e093/README.md)

For an already installed `runswmm`, set `SWMM_RUNSWMM` and run `scripts/run-swmm-smoke.sh`. The optional `SWMM_OUTPUT_DIR` selects a fresh destination. No external solver is invoked by the browser.

## ANUGA on the browser's pilot inputs, 29 November 2026

The standalone fixtures above use their own idealised domains. This run gives ANUGA the browser's actual synthetic problem: the 32 × 32, 8 m elevation grid, its two land-cover classes (Manning n 0.025 / 0.075, infiltration 1.8 / 13.5 mm/h), the twelve synthetic inlets at 0.008 m³/s each and the six-interval hyetograph. `scripts/export-pilot-solver-cases.mjs` writes these inputs from the interface's own functions to `benchmarks/anuga/pilot-cases/`; `node --test` fails if the committed cases drift from the model.

`benchmarks/anuga/pilot_surface.py CASE OUT --refinement R` builds a rectangular cross mesh with R × R squares per input cell and sets bed and roughness at centroids, so bed, vertex and edge values stay piecewise constant on the 8 m cells at every R. Rain is one `Rate_operator`; infiltration is one negative `Rate_operator` per class, which ANUGA clamps to the available depth; each inlet cell is an `Inlet_operator` with negative discharge, which extracts at most the water present. All edges are reflective, matching the browser model. Results are aggregated to the 8 m cells as volume / area and momentum-weighted velocity (zero below 1 mm mean depth).

Checks per run: every 300 s output time sampled; applied rain equals the forcing; closed boundary; ledger `storage − (rain + infiltration + inlet + boundary)` within 0.001 m³; operator totals equal ANUGA's fractional-step integral; no inlet or infiltration class exceeds its rate; finite non-negative depths; and lake-at-rest on the stepped bed (stage held at the 40th percentile of bed elevation, about 40 % of triangles wet, 120 s): stage deviation ≤ 10⁻⁸ m, speed ≤ 10⁻⁶ m/s, no volume change.

| Triangles | Internal steps | Wall time (M4, 1 thread) | Inlet capture (m³) | Final storage (m³) | Peak cell depth (m) | Ledger residual (m³) |
|---:|---:|---:|---:|---:|---:|---:|
| 4,096 | 895 | 13 s | 1,013.65 | 7,735.02 | 1.3121 | ~10⁻⁹ |
| 16,384 | 1,789 | 131 s | 1,010.66 | 7,738.01 | 1.3094 | ~10⁻⁹ |
| 65,536 | 3,573 | 1,090 s | 1,004.52 | 7,744.15 | 1.3072 | ~10⁻⁹ |

The acceptance criterion declared before execution, decreasing final-frame L1 depth differences between successive meshes, passes (103.2 → 84.0 m³; largest cell 12.1 → 7.7 mm). The observed order is low (≈ 0.3). Inlet capture does not converge over this range (order ≈ −1.0): capacity sinks on 8 m cells are supply-limited, so captured volume depends on how flow toward each sink is resolved. A network-coupled inlet with a head-dependent exchange law should replace them before capture is interpreted. [Refinement report](../benchmarks/reports/anuga-pilot-refinement-2026-11-29.json)

The browser catalogue uses 16,384 triangles for three cases: the baseline, the two-virtual-drain preset and 100 % blockage of the central-crossing inlets. On identical inputs the screening model captures 732 m³ (ANUGA 1,011 m³), retains 8,016 m³ (7,738 m³) and peaks at 0.84 m (1.31 m). The two virtual drains change ANUGA's peak by −1.1 cm and the screening model's by −0.08 cm. These are differences between two numerical treatments of one synthetic problem; neither is a flood prediction. The cross-platform job `pilot-surface` in `.github/workflows/scientific.yml` recomputes each case on Linux and compares it with the committed file: 5 mm per cell, 0.05 m/s per velocity component, 1 m³ for storage and capture, identical frame times and cell counts. Its first hosted run (PR #2) matched all three cases to one quantization step (10⁻⁵ m depth, 10⁻⁴ m/s velocity), with storage within 0.0002 m³. [Catalogue](../data/solver-results/anuga-pilot/catalog.json) · [Notice](../data/solver-results/NOTICE.md)

## Solver-neutral coupling accounting contract

`src/coupling-ledger.js` now defines the accounting boundary for a future surface/network adapter; its input shape is recorded in `docs/schemas/coupled-step.schema.json`. It accepts each component's starting and ending stored volume, aggregated external inflows/outflows, the timestep interval, and individual exchanged volumes with one direction (`surface → network` or `network → surface`). A transfer is supplied once, then credited and debited equally by the ledger. It reports surface, network, and combined residuals per step and across an ordered run; it also flags time gaps and discontinuous storage handoffs.

For surface storage `S` and network storage `N`, the combined check is:

```text
Δ(S + N) = surface external inflow + network external inflow
           − surface external outflow − network external outflow
```

The exchange terms cancel because each is counted on both sides. The ledger does not calculate an inlet exchange volume, infer hydraulic head, model surcharging, or call either solver. Its passing result means only that supplied volume records reconcile within configurable numerical tolerances. It is not evidence of hydraulic validity. Synthetic tests cover dry flow, surface capture, reverse surcharge exchange, a broken state handoff, and unbalanced/malformed solver records.

## Next scientific checks

Couple the pilot surface to a SWMM network at the same inlets, replacing the capacity sinks. Extend independently reproducible coupling checks to overflow, wet/dry transitions, open boundaries and timestep/grid sensitivity. Continue comparing subsystem storage changes, realized exchange and native SWMM continuity. The current standalone and controlled storage cases precede any neighborhood calibration. The interactive rainfall screen still uses its documented synthetic producer.
