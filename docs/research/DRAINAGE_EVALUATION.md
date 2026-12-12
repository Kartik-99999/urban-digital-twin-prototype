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
