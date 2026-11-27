# Solver feasibility and accounting baseline

Updated on 27 November 2026. This note informs a solver choice; it does not select a production model or validate the Royapuram prototype.

## Findings

### EPA SWMM

EPA describes SWMM as an open-source, cross-platform model for urban rainfall-runoff and stormwater collection systems. The official project source is C and is released to the public domain. EPA's download page currently lists engine version 5.2.4 dated 7 August 2023, alongside the 5.2 manuals and reference material. Its documented scope includes subcatchment runoff and routing through pipes, channels, storage units, pumps, and regulators. It is a strong candidate for a verified 1D drainage-network component; it does not provide the project's required 2D street-surface inundation field on its own.

Sources: [EPA SWMM project and source downloads](https://www.epa.gov/water-research/storm-water-management-model-swmm), [EPA SWMM 5.2.4 CMake configuration](https://github.com/USEPA/Stormwater-Management-Model/blob/v5.2.4/CMakeLists.txt), [SWMM 5.2.4 `runswmm` target](https://github.com/USEPA/Stormwater-Management-Model/blob/v5.2.4/src/run/CMakeLists.txt), [SWMM 5.2 user manual](https://www.epa.gov/system/files/documents/2022-04/swmm-users-manual-version-5.2.pdf).

### ANUGA

ANUGA is a Python shallow-water solver for flood and tsunami modelling, using finite-volume methods on triangular meshes. Its current stable documentation is version 4.2.0 and lists Python 3.10–3.14. It includes a validation suite comparing numerical results with analytical solutions, published experiments, and benchmarks. The package includes C/Cython extensions and scientific/geospatial dependencies; its installation documentation recommends conda-forge when compiled dependencies are difficult to install with pip. The current upstream `pyproject.toml` declares Apache-2.0.

ANUGA is the more appropriate candidate for 2D surface-water movement in this project's future architecture. Its validation suite and documented rainfall operators make it a better fit for a surface solver feasibility spike than extending the current browser approximation.

The official installation instructions recommend an isolated Miniforge/conda-forge environment when its compiled GDAL, NetCDF, and MPI dependencies are difficult to resolve through pip; `pip install anuga` is also documented. Python 3.14 is inside the currently documented 3.10–3.14 range, but this host has no Conda/Mamba installation. The earlier pip attempt failed during DNS lookup before dependency resolution, so neither installation route has been validated on this machine.

Sources: [ANUGA 4.2 documentation](https://anuga.readthedocs.io/en/stable/), [installation instructions](https://anuga.readthedocs.io/en/stable/installation/install_anuga.html), [solver validation suite](https://anuga.readthedocs.io/en/stable/reference/validation.html), [upstream package metadata](https://github.com/GeoscienceAustralia/anuga_core/blob/main/pyproject.toml).

### A third-party coupling candidate now exists

Research on 27 November found [`stoiver/anuga_drainage`](https://github.com/stoiver/anuga_drainage), an MIT-licensed third-party package that couples ANUGA to SWMM through PySWMM or to a `pipedream` 1D network backend. Its documented API computes bidirectional weir/orifice exchange at junctions, accepts SWMM `.inp` input for the network/inlet setup, and includes a separate volume audit for surface, pipe network, and coupling residuals. This materially changes the earlier assessment: a candidate adapter exists, so we should audit and reproduce its minimal case before implementing our own exchange loop.

Important constraints in its current documentation:

- Its bundled Conda environment specifies ANUGA 4.1.0; the project's standalone flat-rain case is pinned to ANUGA 4.2.0. Compatibility between the exact versions still needs testing.
- The PySWMM backend is documented as whole-second stepping, so surface/network exchange must use integer-second timesteps.
- The pipedream option comes from a community Git branch because the released package has documented NumPy/Pandas compatibility issues; this adds a Git dependency and its own license/platform review.
- The package documents a weir/orifice exchange law and mass audit, but this project has not installed it, audited the implementation, or reproduced its reported balances. Its coefficients, inlet geometry, time smoothing, clamping, and boundary/outfall assumptions require independent review against the pilot case.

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

## Local execution status

- The execution environment is macOS 27.3 on arm64, with Python 3.14.5 available through `python3.14` and default `python3` at 3.9.6. Node 24.16.0 and CMake 4.3.3 are available.
- ANUGA, NumPy, SciPy, NetCDF, GDAL, PySWMM, `swmm_api`, Conda/Mamba, and `runswmm` are absent from the isolated environment/system checks. Docker CLI 29.6.0 is present, but the Docker socket is unavailable and Colima is stopped.
- Rechecked local package access: `dscacheutil -q host` returned no DNS configuration; `dig`/`nslookup` could not bind their sockets (`Operation not permitted`); ordinary `curl` and GitHub `git ls-remote` could not resolve hosts; a direct-IP HTTPS probe could not connect. This is evidence that the current managed execution environment blocks DNS/socket egress, but does not prove whether macOS outside this environment can access the internet.
- The isolated Python 3.14 environment at `/private/tmp/urban-twin-anuga-venv` exists but imports none of ANUGA, NumPy, SciPy, NetCDF4, GDAL, PySWMM, or `swmm_api`. Its pip cache has no locally built wheels. A current cache/search check found no ANUGA/SWMM local artifacts. No package, solver source, or external coupling example was installed or run.
- `cc`, `clang`, CMake, and Xcode Command Line Tools are available, so a native SWMM build is feasible after the official source is available. There is currently no source checkout to build.
- The existing browser/Node benchmark is the only model calculation executed here; external-engine execution remains blocked and no ANUGA, SWMM, or coupling result is claimed.
- Prepared, but not executed: `benchmarks/anuga/flat_uniform_rain.py` and `benchmarks/swmm/single_subcatchment.inp`. The ANUGA case uses the documented `Rate_operator.rainfall` factory (mm/hr), a flat closed 100 m × 100 m domain, and a 100 m³ expected water volume. The SWMM case applies 30 mm/hr for 30 minutes to a synthetic 1 ha impervious catchment, giving 150 m³ gross rainfall input; it has one junction, one conduit, and one free outfall.

### External smoke commands

After package access is restored, use the isolated conda-forge installation recommended by ANUGA's current installation guide, then run the prepared case:

```sh
conda create -n urban-twin-anuga -c conda-forge python=3.14 anuga=4.2.0
conda run -n urban-twin-anuga python -c 'import anuga; print(anuga.__version__)'
conda run -n urban-twin-anuga python benchmarks/anuga/flat_uniform_rain.py | tee anuga-flat-rain-report.json
```

The ANUGA runner prints a JSON record with solver/package, Python, and platform versions, and exits nonzero unless final stored water is within 0.001 m³ of 100 m³. This flat case checks rainfall source-term accounting only; it does not validate flow routing. The pinned pip route in `requirements-solver.txt` remains available, but its compatibility has not been tested here.

When the official EPA SWMM 5.2.4 source archive or tagged checkout is available, build the computational engine out of tree with the installed CMake 4.3.3 toolchain. The tagged CMake project declares version 5.2.4 and a CMake 3.13 minimum; the `runswmm` target is defined in `src/run`. Example:

```sh
cmake -S /path/to/Stormwater-Management-Model-v5.2.4 \
  -B /private/tmp/urban-twin-swmm-build \
  -DCMAKE_BUILD_TYPE=Release
cmake --build /private/tmp/urban-twin-swmm-build --target runswmm --config Release
find /private/tmp/urban-twin-swmm-build -type f -name runswmm -print
```

Set `SWMM_RUNSWMM` to the resulting executable and run:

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

1. Restore package/source access or provision a reviewed offline artifact set (Miniforge arm64 packages for ANUGA and the official SWMM 5.2.4 engine source); record exact Python, compiler, package, and engine versions.
2. Run upstream ANUGA validation and the existing 100 m³ ANUGA flat-rain case; preserve logs and the JSON report.
3. Build the official SWMM 5.2.4 computational engine with the available CMake toolchain, run the existing fixture, and inspect rainfall input, runoff volume, continuity, and node/link outputs.
4. Reproduce `anuga_drainage`'s minimal SWMM-backed ANUGA example in a supported isolated environment, pin its exact source revision, and compare its separate subsystem residuals to `src/coupling-ledger.js` and the standalone equation tests.
5. Verify dry, capture, surcharge, overflow, time-step sensitivity, and mass-balance cases; independently reproduce exchange volumes and inspect SWMM's own continuity residual separately from the coupling residual.
6. Only then create project-specific solver-output adapters or modify the candidate package. Keep all neighborhood output experimental until authorized data, calibration, and independent event validation exist.

For a hackathon demo before those gates, retain the existing screen model as a clearly labelled visualization driver. Do not substitute its outputs for the future SWMM/ANUGA solver results.
