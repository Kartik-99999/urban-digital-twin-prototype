# Surface and network exchange verification

On 28 November 2026, five synthetic storage cases ran locally with ANUGA 4.2.0, PySWMM 2.2.0 and swmm-toolkit 0.17.0 (engine 5.2.4) under CPython 3.12.14 on Linux x86_64. Each case measures independent component states and runs the project’s JavaScript volume ledger. These experiments run outside the application. The browser still uses its synthetic rainfall model.

## Closed storage benchmark

A flat, reflective 4 × 4 m ANUGA surface exchanges water with a constant-area 16 m² SWMM storage node. The inlet samples the whole uniform surface. A high overflow weir is inactive throughout, confirmed by measured zero outfall volume. There is no rainfall, infiltration, evaporation or pipe conveyance. Both storages share a synthetic vertical reference. A 0.05 m² submerged opening with a dimensionless coefficient of 0.67 transfers water down the head difference. The chosen heads stay well away from the 1 mm deadband. The return case represents an elevated network head driving reverse flow through this idealised opening.

For initial head difference ΔH and constant storage areas A, the magnitude of the analytical difference at time t is [max(0, √|ΔH| − C a √(2g) t/A)]². The signed change of tank volume is sign(ΔH) A/2 times the reduction in this magnitude. Here g = 9.81 m/s². ANUGA advances at its internal timesteps, SWMM routes at 0.05 s and they exchange flux every one or two whole seconds. The head-based request is held over one exchange interval. SWMM reports net accepted volume and ANUGA independently reports the volume it applied. Both clocks are read at every sampling time, including the final sample before closing SWMM.

| Initial surface / tank depth (m) | Stride (s) | Expected net gain to tank at 20 s (m³) | Measured net exchange (m³) | Network storage residual (m³) |
|---|---:|---:|---:|---:|
| 0 / 0 | 1 | 0 | 0 | 0 |
| 0.4 / 0.1 | 1 | +1.350261 | +1.360679 | −0.000152 |
| 0.4 / 0.1 | 2 | +1.350261 | +1.372101 | −0.000153 |
| 0.1 / 0.4 | 1 | −1.350261 | −1.360679 | +0.000152 |
| 0.1 / 0.4 | 2 | −1.350261 | −1.372101 | +0.000153 |

At 1 s the endpoint transfer differs from the analytical result by 0.77%, compared with 1.62% at 2 s. The largest per-interval discrepancy between the two inlet counters is 6.7 × 10⁻¹⁶ m³. The separate tank storage measurements expose a residual even when inlet counters agree. Wet cases fail the ledger’s default machine-scale tolerance and pass the stated 0.001 m³ component budget. Each native SWMM report prints a routing continuity error rounded to 0.000% and gives no numbered warning. ANUGA emits an optional MPI import warning and runs serially.

The runner records initial/final storage, independent cumulative transfer counters, requested transfer, boundary exchange, heads and clock times. The regression gates require aligned timesteps, dry stationarity, monotone flow in the imposed direction, agreement with the closed-form final transfer to 2.5%, separate handoffs within 10⁻⁹ m³, component and total residuals within 0.001 m³, and smaller endpoint errors at the finer stride. These fixture-specific budgets support regression testing. Two strides do not determine the method’s convergence order. This test does not resolve local 2D approach hydraulics or calibrate a real inlet.

### Reproduction

Run from the repository root on Linux x86_64 using CPython 3.12 and Node.js. The checkout and Python environment require package/network access on first installation. Set a fresh output directory for each experiment to retain previous evidence.

```sh
python3.12 -m venv /tmp/urban-coupling-env
/tmp/urban-coupling-env/bin/python -m pip install -r benchmarks/coupling/requirements.txt
/tmp/urban-coupling-env/bin/python -m pip check
OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 /tmp/urban-coupling-env/bin/python benchmarks/coupling/storage_exchange.py /tmp/urban-coupling-results
node benchmarks/coupling/check-storage-exchange.mjs /tmp/urban-coupling-results
```

The output contains a native input, binary output and report for each case, one JSON file of raw aligned observations, and the replayed summary. The version-pinned numerical summary is kept in the repository. [Recorded comparison](../../benchmarks/reports/coupled-storage-exchange-2026-11-28.json)

## Coupler review and upstream reproduction

The audited revision is df786253eccdc678e888e333cb9447fadd7b529c. The latest commit in that checkout was merged on 5 November 2026 and addresses upstream CI compatibility. The checkout advertised no Git tags. Package metadata identifies version 0.0.1, Python ≥3.10, NumPy and pandas, with ANUGA provisioned separately. Its optional SWMM backend requires PySWMM ≥2.1. Its Pipedream extra references a community fork branch for NumPy/pandas compatibility. The audited code is MIT licensed, copyright 2020 Stephen Roberts. The benchmark installs that revision as a dependency. Its own tank is an original synthetic input. [Source and license](https://github.com/stoiver/anuga_drainage/tree/df786253eccdc678e888e333cb9447fadd7b529c)

The upstream coupler uses a free weir when network head is below the inlet bed, a submerged orifice for intermediate head and reverse orifice flow for sufficiently high network head. The implementation optionally smooths exchange, then caps positive demand against available surface volume. The stock SWMM adapter casts the exchange stride to an integer, advances its internal dynamic-wave model and derives realized exchange from node lateral inflow and flooding statistics. Those statistics include any other lateral inflows at the same node, which would require independent attribution for a mixed-source model. Its outfall integral samples the post-step rate, which can introduce integration error. Pipedream treats the requested transfer as accepted and needs separate step control. The storage experiment uses whole-second synchronized intervals, no additional lateral sources, no smoothing, and explicitly checks donor storage in both directions. The experiments exercise only the SWMM backend. [Implementation](https://github.com/stoiver/anuga_drainage/blob/df786253eccdc678e888e333cb9447fadd7b529c/src/anuga_drainage/coupler.py)

The unmodified upstream simple culvert ran with its original two junctions and free outfall. The 400 s audit measured 400 m³ injected, 109.286435 m³ surface storage, 26.134232 m³ network storage, −261.893666 m³ signed surface boundary flux and 2.893424 m³ reported outfall volume. Cumulative accepted junction transfers were +307.05375 and −278.23385 m³. ANUGA residual was +8.384 × 10⁻¹³ m³, handoff residual −6.253 × 10⁻¹³ m³ and network residual +0.2044 m³. The script advances SWMM once more after recording its final 400 s sample. Its subsequently closed native report (−0.065% system routing continuity, 4.76% at node Outlet) therefore covers a different interval. The project fixture closes both solvers at the same sampling boundary. No compensating flow was introduced to hide the network discrepancy. [Upstream example](https://github.com/stoiver/anuga_drainage/blob/df786253eccdc678e888e333cb9447fadd7b529c/examples/simple_culvert_example/run_from_inp.py)

To reproduce the upstream check, use the coupling environment above and run the commands below in a temporary directory. Both the log and upstream-generated files belong in that directory. The suite ran with pytest 9.2.0 and returned **95 passed, 12 skipped**, all skips requiring the optional Pipedream backend.

```sh
git clone https://github.com/stoiver/anuga_drainage.git upstream
git -C upstream checkout --detach df786253eccdc678e888e333cb9447fadd7b529c
mkdir culvert-run
cp upstream/examples/simple_culvert_example/run_from_inp.py upstream/examples/simple_culvert_example/swmm_input_short.inp culvert-run/
(cd culvert-run && OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 MPLBACKEND=Agg /tmp/urban-coupling-env/bin/python run_from_inp.py swmm)
/tmp/urban-coupling-env/bin/python -m pip install pytest==9.2.0
(cd upstream && OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 MPLBACKEND=Agg /tmp/urban-coupling-env/bin/python -m pytest -q -rs)
```

A next verification case should use independently measured transient inlet discharge, free-surface approach flow and time-resolved network pressure. No observation of a municipal pipe, inlet, storm or flood was used here.
