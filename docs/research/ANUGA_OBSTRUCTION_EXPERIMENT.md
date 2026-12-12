# Isolated synthetic building obstruction experiment

The v1 adapter converts a validated editor workspace into two candidate
hydraulic inputs for an offline ANUGA experiment. It supports the original
`synthetic-building-14` and one applied demolition of that original.
ANUGA execution and a completed numerical comparison are separate milestones.
The live solver service and production catalogue continue to use their own
case and result formats.

## Reproduce the inputs

```sh
node scripts/prepare-anuga-obstruction-experiment.mjs \
  --asset synthetic-building-14 --fixture > /tmp/anuga-obstruction-v1.json
```

Use `--workspace /path/to/editor-export.json` in place of `--fixture` to use
the editor's exported workspace. Both paths use `VisualEditHistory` to check
the full workspace before reading its applied prefix. The fixture path builds
the same synthetic original registry used by the editor and commits one
demolition through the replay API. A zero-command prefix also produces valid
inputs with identical cases. A prefix with any other command is rejected.
An unapplied or inactive-branch command never changes the candidate.

## Candidate contract

The JSON has format `urban-anuga-obstruction-experiment`, version `1`, and
source classification `synthetic-experiment`.

| Field | Meaning |
|---|---|
| `lineage` | Verified editor baseline and workspace fingerprints, active branch and fork, applied command count and head, and SHA-256 of canonical JSON for `{baselineFingerprint, activeBranchId, forkedFrom, appliedCommands}`. |
| `intervention` | Selected synthetic asset ID, transformation type, original footprint, and retained footprint or `null` for removal. |
| `cases.original`, `cases.proposal` | Separate physical inputs, SHA-256 of canonical JSON for exactly `inputs`, and analytic active mesh area. The inputs carry the adapter version, physical method, CRS and datum, domains, bed, friction, initial conditions, forcing, omissions, and numerical controls. |
| `verification` | Analytic forcing, numerical tolerances, lake-at-rest case, inundation threshold and fixed probes. |

Rings are counterclockwise lists of `[east, north]` in metres, without
a repeated closure vertex. The single axis-aligned obstacle begins at the
southwest corner and uses the exact original coordinates at millimetre
precision. The horizontal frame is the pilot's WGS 84 ENU reference
at 80.265° E and 13.075° N with ellipsoid anchor height zero. The synthetic
bed uses its own `unknown-relative-synthetic` vertical datum.

Branch IDs, asset IDs, workspace fingerprints and rendered building height
stay outside the physics digest. Separate branches that remove the same
original produce the same physical inputs. When running an individual mesh
refinement, hash a canonical object with `physicsFingerprint` and the selected
`maximumTriangleAreaM2` to identify that numerical case. Record the exact
runtime release, input case key, result digest, and wall-clock duration.

## Physical assumptions

| Treatment | Relevance to this fixture |
|---|---|
| Boundary-fitted exclusion | A mesh hole with reflective edges represents an impermeable building exterior. The original uses this method. Demolition removes the hole and exposes the same analytical bed plane. |
| Resolved crest barrier | A mesh edge can represent overtopping of a wall when its hydraulic crest and flux treatment are known. A rendered roof height supplies neither. |
| Raised bed or increased Manning roughness | Bed elevation changes potential flow over the footprint. Roughness changes drag on active ground. Neither mechanism represents the fixture's excluded volume. |
| Subgrid porosity | Effective open storage and directional conveyance require a separate closure and verification. |
| Roof runoff and permeability | Rain falls on a common exposed strip in both cases. Roof capture, discharge paths and subsurface exchange are outside this experiment. |

The outer bounds are east −21 to 19 m and north −54 to 18 m. One original
18 × 16 m footprint spans east −10 to 8 m and north −33 to −17 m. Its
clearance from the study perimeter and rainfall strip is checked before
   export. The footprint area is 288 m². Active mesh areas are 2,592 m² with
the hole and 2,880 m² after removal. Other original footprints lie outside
the experiment window. The model bed rises northward at 0.005 m/m from
zero relative elevation on the south edge. Manning's n is 0.03. The
initial bed is dry with zero momentum.

The west-to-east line at north 8 m bounds a 400 m² rainfall strip.
Constant forcing of 60 mm/h over 1,800 s supplies 12 m³ to either case.
The outer boundary is reflective. The pair contains no drains or
infiltration, so volume follows the same analytic forcing in both cases.
The expected effect is spatial redistribution. These are synthetic inputs
for numerical verification. The existing pilot refinement finding about
inlet capture applies to a different case and supplies no evidence about
this experiment.

## Verification for the solver run

1. Install the reviewed ANUGA 4.2.0 pin using the hashed Linux CPython 3.12
   lock. Run DE0 with one process and `OMP_NUM_THREADS=1`. Pass the original
   ring as `interior_holes` and bind each tagged hole edge to
   `Reflective_boundary`. Use the declared rain-line endpoints as boundary
   vertices and constrain the line through the mesh in both cases. Use a
   closed non-wall breakline on the original footprint perimeter in the
   proposal so common support can be integrated by whole triangles.
2. Verify the realized hole boundary and that no wet-domain triangle overlaps
   the excluded interior. Check the original footprint perimeter, mesh area,
   and shared 400 m² forcing support before integration. The analytic area
   tolerance is 10⁻⁶ m². In the open case check the common-support breakline
   and verify the corresponding 288 m² of newly active ground. Check that no
   triangle straddles the rain line or the footprint boundary and that the
   open-case perimeter edges permit flux into and out of the former footprint.
3. Run the flat-bed lake-at-rest check at 0.10 m depth and 120 s in both
   geometries. Check depth/stage to 10⁻⁸ m, speed to 10⁻⁶ m/s, and storage
   against 0.10 m times the active mesh area. In the rainfall run compare
   source volume, boundary flux and storage at every output time with the
   0.001 m³ tolerance. Reject raw depth below −10⁻⁹ m and non-finite fields.
4. Use maximum triangle areas of 4, 1, and 0.25 m² in both cases. Report the
   realized triangle counts, Courant and timestep settings, runtime, maximum
   depth, fixed exterior probe depths, and inundated area at depth ≥ 0.01 m
   every 60 s through T+1,800 s. Report inundation on common support and on
   newly active ground. Report each case's full-domain storage and residual.
   Drainage capture is outside the fixture. Preserve unfavorable results
   and any non-convergence in the refinement evidence.

The mesh API and reflective-boundary source are pinned to the ANUGA 4.2.0
release commit. Published building-treatment studies separate explicitly
resolved holes from other obstruction methods and report sensitivity of
local depth and flow to that choice. [ANUGA mesh construction](https://github.com/anuga-community/anuga_core/blob/44ed9a1ff7c676de0d52c6cce72ab6e35a031245/anuga/extras.py#L423), [Schubert and Sanders](https://doi.org/10.1016/j.advwatres.2012.02.012), [Iliadis et al.](https://doi.org/10.1111/jfr3.12950).

## Adapter verification

Seven adapter tests and both existing three-case solver integrity checks
passed. An independent review rejected ten additional invalid workspaces after
digest recomputation and verified ring orientation, areas, probe placement,
canonical physics keys and lineage-independent case identity. The adapter
emits candidate inputs only. The analytic volume and areas in this document
come from the declared geometry and forcing.

## Run and compare the experiment

Use the pinned Linux CPython 3.12 ANUGA environment and a scratch output
directory. The repository workflow executes these cases and retains the
candidate, individual reports, install log, and comparison JSON.

```sh
mkdir -p /tmp/anuga-obstruction-evidence
evidence=/tmp/anuga-obstruction-evidence
node scripts/prepare-anuga-obstruction-experiment.mjs \
  --asset synthetic-building-14 --fixture > "$evidence/candidate.json"
export OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1
for area in 4 1 0.25; do
  python benchmarks/anuga/obstruction_experiment.py \
    "$evidence/candidate.json" "$evidence/refinement-$area.json" --maximum-triangle-area "$area"
done
python benchmarks/anuga/obstruction_experiment.py \
  "$evidence/candidate.json" "$evidence/repeated-coarse.json" --maximum-triangle-area 4
python benchmarks/anuga/compare_obstruction_refinements.py "$evidence" > "$evidence/comparison.json"
```

The comparison verifies identical case fingerprints on the repeated coarse
mesh. It reports storage on each full domain, inundation on common support
and the newly opened area separately, and final fixed-probe deltas. Its
mesh sensitivity table reports the change between successive refinements.
A narrower difference over these three meshes alone cannot establish
asymptotic convergence or physical validity.
