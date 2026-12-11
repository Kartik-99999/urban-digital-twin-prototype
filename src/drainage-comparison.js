import { canonicalJson } from "./scenario.js";
import { isVerifiedSolverRunRecord } from "./solver-results.js";

const METRICS = [
  { key: "peakDepthM", label: "Peak depth across saved frames", unit: "m", read: (run) => run.output.metrics.peakDepthM },
  { key: "storedVolumeM3", label: "Surface storage at event end", unit: "m³", read: (run) => run.output.final.storedVolumeM3 },
  { key: "affectedAreaM2", label: "Inundated area at event end", unit: "m²", read: (run) => run.output.final.affectedAreaM2 },
  { key: "drainedVolumeM3", label: "Inlet capture at event end", unit: "m³", read: (run) => run.output.metrics.drainedVolumeM3 },
  { key: "massBalanceErrorM3", label: "Volume residual at event end", unit: "m³", read: (run) => run.output.metrics.massBalanceErrorM3 },
];

function signedDelta(metric, baseline, proposal) {
  const original = metric.read(baseline);
  const proposed = metric.read(proposal);
  const { key, label, unit } = metric;
  return { key, label, unit, original, proposed, delta: proposed - original };
}

function hydraulicInlets(run) {
  return new Map(run.manifest.inputs.drainage.inlets.map(({ id, local_position_m, capacity_m3_per_s }) =>
    [id, { position: local_position_m, capacityM3s: capacity_m3_per_s }]));
}

function summarizeRun(run) {
  const producer = run.manifest.model.producer;
  return {
    scenarioName: run.manifest.scenarioName,
    runId: run.manifest.runId,
    solverCaseKey: run.manifest.solverCaseKey,
    resultSha256: producer.resultSha256,
    source: producer.source,
    status: "verified",
  };
}

export function compareVerifiedDrainage(baseline, proposal) {
  if (!isVerifiedSolverRunRecord(baseline) || !isVerifiedSolverRunRecord(proposal)) {
    return { status: "incompatible", reason: "Both scenarios need verified ANUGA results." };
  }
  if (proposal.manifest.parentRunId !== baseline.manifest.runId
      || proposal.manifest.model.producer.matchedBrowserParentRunId !== baseline.manifest.model.producer.matchedBrowserRunId) {
    return { status: "incompatible", reason: "The proposal belongs to a different baseline run." };
  }
  const baseRain = baseline.manifest.inputs.rainfall;
  if (canonicalJson(baseRain) !== canonicalJson(proposal.manifest.inputs.rainfall)) {
    return { status: "incompatible", reason: "The rainfall forcing differs between runs." };
  }
  const model = baseline.manifest.model.producer;
  const alternative = proposal.manifest.model.producer;
  const originalResult = baseline.renderResult;
  const proposedResult = proposal.renderResult;
  if (["solver", "solverVersion", "flowAlgorithm", "refinement", "triangles"].some((key) => model[key] !== alternative[key])
      || originalResult.provenance.gridFingerprint !== proposedResult.provenance.gridFingerprint
      || canonicalJson(originalResult.spatialReference) !== canonicalJson(proposedResult.spatialReference)) {
    return { status: "incompatible", reason: "The solver, mesh, or spatial reference differs between runs." };
  }
  const depthThresholdM = originalResult.fields.waterDepth.reportingThresholdM;
  const times = originalResult.frames.map(({ timeSeconds }) => timeSeconds);
  if (depthThresholdM !== proposedResult.fields.waterDepth.reportingThresholdM
      || times.length !== proposedResult.frames.length
      || times.some((time, index) => time !== proposedResult.frames[index].timeSeconds)) {
    return { status: "incompatible", reason: "The reporting threshold or saved frame times differ between runs." };
  }

  const prior = hydraulicInlets(baseline);
  const current = hydraulicInlets(proposal);
  const added = [...current.keys()].filter((id) => !prior.has(id));
  const removed = [...prior.keys()].filter((id) => !current.has(id));
  const changed = [...current].filter(([id, inlet]) => prior.has(id) && canonicalJson(prior.get(id)) !== canonicalJson(inlet))
    .map(([id]) => id);
  if (!added.length && !removed.length && !changed.length) {
    return { status: "incompatible", reason: "The two runs use the same inlet locations and capacities." };
  }

  return {
    status: "ready",
    original: summarizeRun(baseline),
    proposal: summarizeRun(proposal),
    producer: { solver: model.solver, version: model.solverVersion, algorithm: model.flowAlgorithm, refinement: model.refinement },
    intervention: { added, removed, changed, inlets: [...added, ...removed, ...changed].map((id) => ({
      id, original: prior.get(id) ?? null, proposed: current.get(id) ?? null,
    })) },
    rainfall: { totalMm: baseRain.total_mm, pattern: baseRain.temporal_pattern },
    period: { startSeconds: times[0], endSeconds: times.at(-1), frameCount: times.length },
    depthThresholdM,
    rows: METRICS.map((metric) => signedDelta(metric, baseline, proposal)),
  };
}
