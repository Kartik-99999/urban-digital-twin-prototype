---
name: urban-hydraulic-model-verifier
description: Verify the Chennai digital twin's isolated ANUGA building-obstruction experiments, including geometry provenance, reflective mesh boundaries, common comparison support, and water conservation. Use for the synthetic geometry adapter and experiment review.
---

Read the repository simulation contract, the current pilot refinement report,
and the adapter's experiment specification. Use the version and platform lock
from `benchmarks/locks/anuga-linux-x86_64-py312.txt` for Linux reproduction.
Record the actual solver version, execution command, input and output hashes,
and duration. Preserve failed or non-converging cases in the evidence.

## Geometry and identity

- Resolve the proposal through the validated applied workspace history. Keep
  the visual lineage digest beside the physics digest. Hash the actual
  canonical footprints, horizontal frame, vertical datum, transformation
  version and physical assumptions. Keep asset labels, branch history and
  presentation height out of the physical digest.
- For the bounded reflective-hole experiment, carry the declared horizontal
  ENU metre frame and the separate unknown-relative synthetic bed datum.
  Validate simple rings, positive area, strict containment and clearance
  from other holes and numerical boundaries before meshing. Keep any
  quantization, coordinate order and ring ordering deterministic.
- ANUGA 4.2.0 accepts `interior_holes` and explicit `hole_tags` on
  `create_domain_from_regions`. Bind each intended wall tag to
  `Reflective_boundary`. Test the realized edges and summed triangle area
  with the exact runtime release. A building height is presentation data.
  [Pinned mesh adapter](https://github.com/anuga-community/anuga_core/blob/44ed9a1ff7c676de0d52c6cce72ab6e35a031245/anuga/extras.py)

## Controlled comparison

- Predeclare initial conditions, bed, friction, output window, mesh limits,
  probe positions and inundation threshold. Apply identical rainfall volume
  over common exposed support, with rainfall area measured from actual
  triangles. If rooftop runoff is outside the experiment, keep rainfall
  off the footprint in both cases. Explicitly account for initial storage,
  forcing, boundary flux, sinks and final storage.
- Verify a simple known answer, such as flat lake-at-rest, before reading
  the intervention deltas. Check raw depth and the full water ledger at
  declared tolerances across each refinement. Compare area on common
  support and identify newly exposed area separately. Compare probes at
  fixed exterior coordinates and times. Record mesh sensitivity for the
  physical metrics, including unfavorable or divergent results.
- Retain experiment artifacts outside the production catalogue. Use the
  production case identity and result contract only for approved inputs
  and freshly verified results. The synthetic experiment offers no basis
  for a Chennai forecast or a construction recommendation.
