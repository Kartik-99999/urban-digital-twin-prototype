# Planning assistant interface

The future assistant may propose a structured comparison of synthetic
drainage alternatives. `docs/schemas/planning-intent.schema.json`
defines the first subset. It describes a draft; accepting the schema
alone grants no authority to execute anything. The current app has no
assistant runtime or model provider.

1. **Draft.** Translate the request into versioned rainfall and per-alternative
   inlet changes. Ask for any missing physical input. The schema admits no
   paths, URLs, model outputs, credentials, real infrastructure, or building
   proposals.
2. **Resolve and review.** Application code maps named groups to the synthetic
   inlet registry, checks the actual grid bounds and duplicate cases, and
   builds requests with `buildDrainagePlan` and `buildPilotSolverCase`. Present
   rainfall, each change, affected cells and case fingerprints beside the
   baseline. Ask the user to confirm a new simulation. If a draft or baseline
   changes after confirmation, present the revised inputs for review.
3. **Execute.** The application sends the approved, validated cases to the
   loopback service. Its existing allowlist, limits and worker verification
   remain in effect. The assistant receives job status and case IDs. It has
   no direct execution, file, network or administrative capability.
4. **Explain.** Use the selected run's verified result digest, producer,
   frame time, units and matching keys. Generate tables and comparisons
   with deterministic application code. Any assistant explanation points
   to those rows and states their uncertainties. Failed or incompatible
   cases carry a status and reason and produce no numeric deltas.

Source material and assistant output are untrusted inputs. No assistant or
future document extraction flow can promote a factual footprint or visual
building edit into the solver. Scientific promotion remains a separate
engineering review and owner decision.
