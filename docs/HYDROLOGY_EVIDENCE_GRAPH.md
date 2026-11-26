# Hydrology evidence graph

**Status:** implemented for the browser prototype's synthetic rainfall runs; not a general urban consequence engine.

`src/hydrology-evidence.js` creates a versioned evidence graph from a run manifest and its model output. It rejects gross rainfall/input mismatches, balance-term overdraw, inconsistent residuals, out-of-grid affected area, and invalid branch lineage. The report UI and exported screening summary use the same graph object. Every displayed value points to a run ID and a manifest or output path; scenario branches retain separate baseline and branch references.

## Included trace

- User-entered event depth, duration, and temporal pattern.
- Model identity and version.
- Gross rainfall volume, cross-checked against the rainfall total and synthetic grid dimensions.
- Fixed synthetic infiltration, synthetic inlet sink volume, and final surface storage.
- Water-balance residual, cross-checked against the reported accounting terms.
- Peak sampled depth and the largest per-timestep area at or above the model's 5 cm threshold.
- For a virtual-drain branch, exact branch-minus-baseline differences for peak depth, affected area, inlet sink volume, and storage. Both run IDs and metric paths are retained.

Water-balance relations are bookkeeping links. They do not assert calibrated physical causality. The affected area is a maximum per timestep, not a union of cells flooded over the full event. A branch difference describes the two synthetic runs only; it does not establish the expected effect of a real drain installation.

## Explicitly not evaluated

The graph lists real pipe-network performance, road access and traffic, groundwater and soil response, and downstream infrastructure or service impacts as `not-modeled`. The current model has no road graph or access criterion, no pipe hydraulics or inlet capture law, no groundwater/soil state, and no cross-system dependency model. Surface lateral routing does not currently emit a separately quantified runoff metric, so the report does not insert a generic “runoff” node.

## Contract and verification

The graph contract is described by [`schemas/hydrology-evidence-graph.schema.json`](schemas/hydrology-evidence-graph.schema.json). Its tests cover evidence paths, water-volume reconciliation, branch lineage, exact comparison differences, and explicit unknown consequences. `npm test` verifies the pure graph builder; it does not exercise the report dialog in a browser. This graph is an explainability and traceability step, not the project's eventual multi-system cascading consequence engine.
