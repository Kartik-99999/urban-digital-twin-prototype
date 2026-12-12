# Bounded synthetic drainage evaluation

Evaluate four alternatives under one 120 mm uniform storm over three hours.
All cases use the synthetic 8 m pilot grid, the same closed domain and
ANUGA 4.2.0 DE0 with refinement 2. Existing inlets are identical. Each
proposed case adds one capacity sink of 0.012 m³/s at a different centre
along north −52 m.

| Option | Added inlet, ENU metres |
|---|---|
| Baseline | None |
| West | East −36, north −52 |
| Center | East −4, north −52 |
| East | East 28, north −52 |

The comparison reports final surface storage, final area at depths of at
least 5 cm, and final depth at the fixed probe east −4 m and north −76 m.
Lower values are preferred for these three experiment objectives. An option
is dominated when another is no worse on every objective and better on at
least one. Inlet capture and the volume residual accompany the objectives
as separate evidence. The calculation evaluates only these four choices.
It includes no financial estimate, pipe network, or design recommendation.
Inlet capture for the production pilot has shown sensitivity to refinement.

Run each option from the repository root with the local service using the
hashed ANUGA 4.2.0 Linux lock. Use an empty private solver cache for the first
run. The hosted workflow runs the options independently and verifies their
raw result bytes again before comparison.

```sh
evidence=/tmp/pilot-drainage-options
for option in baseline west center east; do
  node benchmarks/anuga/evaluate-drainage-options.mjs solve "$option" "$evidence/$option"
done
node benchmarks/anuga/evaluate-drainage-options.mjs compare "$evidence"
```

## Bounded refinement extension

The registered extension keeps the 120 mm uniform storm, original four
candidates, eight-metre presentation grid, depth threshold and fixed probe.
ANUGA runs at refinements 1, 2 and 4. The archived refinement-2 worker
receipts may be reused while available. The original verifier replays their
inputs and checks the exact bytes and metrics. Missing archives require a
fresh run. A corrupt retrieved artifact fails verification.

The offline verifier recomputes every timed volume ledger, checks encoded
field storage, and requires matching Python and NumPy releases across the
study. A later workflow can audit archived raw results from the initial
matrix without repeating the expensive simulations. The loopback service
continues to accept verification for its original refinement only.

The CI matrix permits at most six simultaneous runners. The initial batch
has eight new simulations if the four refinement-2 artifacts remain
available, with a 48-minute process limit per simulation. The prior
refinement-2 cases each took a few minutes on Linux. The finer mesh has
four times as many triangles as refinement 2 and may take substantially
longer. The collection preserves per-case receipts and solver logs.

The comparison publishes each exact frontier, objective deltas from the
matched baseline, mesh spreads for the raw objectives and each pair's
signed differences across refinements. Observed mesh spreads measure
sensitivity across these runs. They do not establish a statistical
uncertainty interval or a physical indifference threshold. Report the
ordering changes and near ties before broadening the storm set. The
experiment uses the existing cell-capacity sinks and supports no claim
of general mesh convergence.

## Bounded storm sensitivity extension

Use the original four options on the same 256 m × 256 m domain at
refinement 2 (16,384 triangles). Keep the reflective edges, dry initial
state, synthetic surface properties and inlet capacities fixed. All
storms are spatially uniform over three hours. The six 30-minute rainfall
intervals use the weights below, normalized to the event total.

| Registered storm | Total rain | Interval weights |
|---|---:|---|
| `uniform-120` | 120 mm | 1, 1, 1, 1, 1, 1 |
| `uniform-150` | 150 mm | 1, 1, 1, 1, 1, 1 |
| `early-burst-120` | 120 mm | 3, 2.2, 1.5, 0.9, 0.55, 0.35 |

The original 120 mm workers provide four reusable results. Their exact
receipts also appear in the first mesh study. The 150 mm baseline may reuse
the successful Linux pilot reproduction. The archive must match the
checked-in baseline case bytes, pass independent accounting verification
and reproduce the checked-in result under the original cross-platform
tolerances. All study members must use Linux x86-64, Python 3.12.14,
NumPy 2.5.5 and ANUGA 4.2.0 DE0. Missing archives require a new solve.
A retrieved artifact that fails verification stops the study.
[Original worker matrix](https://github.com/Kartik-99999/urban-digital-twin-prototype/actions/runs/48940872010)
[Original mesh matrix](https://github.com/Kartik-99999/urban-digital-twin-prototype/actions/runs/48966424184)
[Linux pilot reproduction](https://github.com/Kartik-99999/urban-digital-twin-prototype/actions/runs/48966424161)

The initial budget is seven fresh simulations if all five matching
results are available. Each solve has a 15-minute process limit. The
matrix uses up to six runners, each with one solver thread. Losing all
matching archives raises the compute ceiling from 105 to 180
solver-minutes. These are caps. Earlier refinement-2 solves took a few
minutes each, and every receipt reports its own execution time.

The collector independently revalidates each case, its full 37-frame
output and the volume ledger. It reports the three original final
objectives, inlet capture and mass residual with their source hashes.
Each storm has its own matched baseline and exact Pareto frontier.
Comparisons report raw differences, percentage changes where the
baseline is positive, objective ranks with shared ranks for ties and
pairwise sign reversals across the three storms. Detailed mesh effects
remain in the 120 mm refinement study. Near ties at a single mesh,
including ties in the 64 m² area increments or 0.01 mm decoded probe
increments, do not establish hydraulic equivalence. The findings cover
only these synthetic inputs and offer no forecast or construction advice.

To reproduce the comparison, extract the twelve workflow artifacts into
their respective `storm-<storm>-<option>` folders under one directory.
The last command independently verifies the saved runs and writes
`storm-comparison.json` in that directory.

```sh
node benchmarks/anuga/drainage-storm-study.mjs compare "$evidence"
```

### 12 December 2026 findings

The first hosted matrix verified seven fresh solves and five matching archived
runs. These are East minus Center at the final 10,800 s frame.

| Storm | Exact frontier | Surface storage (m³) | Area at 0.05 m (m²) | Fixed-probe depth (mm) |
|---|---|---:|---:|---:|
| 120 mm uniform | East | −0.0677 | 0 | −1.03 |
| 150 mm uniform | East | −0.2749 | −64 | −0.02 |
| 120 mm early burst | Center | +7.4345 | 0 | +0.47 |

All three dry-start forcings use the same mesh. The 120 mm storms differ
only in how rain is distributed over time. That change reverses the exact
East–Center ordering of storage and the fixed probe. The roughly 18 m³
within-option spread in the separate 120 mm uniform mesh study exceeds even
the 7.43 m³ early-burst contrast. The early-burst ordering has only been
checked at refinement 2 and has no mesh-based uncertainty estimate.

Subsequent audits may independently reverify each archived packet from the
first storm matrix before reusing its inputs and results. The receipt keeps
the original execution source. Missing archives fall back to a fresh solve.
[First completed comparison and numerical receipts](https://github.com/Kartik-99999/urban-digital-twin-prototype/actions/runs/48996068843/artifacts/16626291868)
