# Isolated synthetic infiltration capacity experiment

The version-1 adapter evaluates one 16 × 16 m rectangular patch in the
synthetic pilot. The bounds are east −8 to 8 m and north −32 to −16 m in
the existing WGS 84 local ENU frame. The patch covers four complete 8 m
cells with existing synthetic impervious infiltration capacity of 1.8 mm/h.
The proposed synthetic experimental class raises only the prescribed
infiltration capacity to 12 mm/h. Its distinct rate lets the ANUGA accounting
identify extraction attributable to the proposed patch. It is a controlled
model assumption and carries no field-derived material property.

ANUGA applies the constant-rate extraction subject to available water.
The paired cases start dry and retain the same bed, roughness, closed
reflective boundaries, inlet capacity sinks, 10 mm uniform 15-minute storm,
five-minute output cadence, and refinement 2. The change leaves the
presentation land cover and materials out of the scientific adapter. This
study models infiltration capacity. Hydraulic conductivity, unsaturated
soil behavior, physical flood predictions and mesh convergence lie outside
its scope.

The baseline retains the exact original pilot grid fingerprint. Both offline
case identities include the adapter version and their particular grid
fingerprints. The experiment record also preserves the original production
pilot case key. The scientific service keeps its existing pinned grid.
These experimental cases use a separate provenance class and case identities
for offline execution. App permeability proposals remain unevaluated.

## Reproduce

Install the pinned solver dependencies from
`benchmarks/locks/anuga-linux-x86_64-py312.txt` on Linux x86-64 with Python
3.12.14. Use Node.js 22.22.0 and export `ANUGA_PYTHON` with the path to the
pinned Python environment before running these commands from the repository root.

```sh
evidence=$(mktemp -d)
node benchmarks/anuga/permeability-study.mjs prepare "$evidence"
node benchmarks/anuga/permeability-study.mjs check-inputs "$evidence"
for name in original proposal; do
  "$ANUGA_PYTHON" benchmarks/anuga/pilot_surface.py "$evidence/$name-case.json" \
    "$evidence/$name-report.json" --refinement 2 --result "$evidence/$name-result.json"
done
node benchmarks/anuga/permeability-study.mjs compare "$evidence"
```

The collector regenerates the registered inputs and requires a byte-for-byte
match. It independently verifies the encoded frames, applied rain, closed
boundary flux, per-frame water balance, inlet limits and infiltration capacity
against the exact raw case and result bytes. It binds the runner report to the
case, raw result and pinned Python and
NumPy versions. Each hosted solve has a six-minute process limit. The
closed-domain volume tolerance is 0.001 m³. The nominal proposed
patch extraction cannot exceed 0.768 m³ over the event, with a numerical
tolerance of 0.000001 m³. The comparison reports frame timing, raw case and
result digests, model and dependency versions, the verified operator receipt,
and signed changes in domain volume terms and mean modeled depth over the
four cells. The paired ledger must reconcile after these changes. The
nominal cap does not predict extracted volume or the sign of final storage
change on its own.

## Hosted development evidence

The pinned ANUGA 4.2.0 paired run passed on the first published experiment
head. The synthetic patch increased infiltration by 0.6528 m³ and reduced
final surface storage by 0.6533 m³ in the 10 mm control. The accounting
difference was below 6.2 × 10⁻¹⁴ m³. These changes refer to the fixed patch,
storm and refinement. The independent result checks retained both case
fingerprints, native reports and exactly matching input bytes.
[Verified reports and comparison](https://github.com/Kartik-99999/urban-digital-twin-prototype/actions/runs/48995523529/artifacts/16625527971)
