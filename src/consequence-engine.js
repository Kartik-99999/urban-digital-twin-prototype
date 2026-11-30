import { STUDY, SYNTHETIC_ROAD_CORRIDORS } from "./model.js";
import { createWgs84EnuFrame } from "./geodesy.js";
import { assertReviewedGeoJsonImport, GEOGRAPHIC_REFERENCE_ONLY } from "./geospatial-import.js";
import { sampleSimulationFieldAtLocal, validateSimulationResult } from "./simulation-result.js";

export const CONSEQUENCE_GRAPH_FORMAT = "urban-consequence-graph";
export const CONSEQUENCE_GRAPH_VERSION = 1;

export const DEFAULT_ROAD_SCREENING_THRESHOLDS = Object.freeze({
  cautionDepthM: 0.15,
  disruptionDepthM: 0.30,
  basis: "Illustrative water-depth screening cutoffs only; not calibrated for vehicle clearance, road crown elevation, or traffic safety.",
});

const STUDY_FRAME = createWgs84EnuFrame({
  longitudeDeg: STUDY.centerLon,
  latitudeDeg: STUDY.centerLat,
  ellipsoidHeightM: 0,
});

const MAX_IMPORTED_CORRIDORS = 250;
const MAX_CORRIDOR_VERTICES = 2000;

const SYNTHETIC_PRODUCER = Object.freeze({
  kind: "synthetic",
  retainedLabel: "Synthetic model",
  sinkLabel: "synthetic inlet sinks",
  branchSinkLabel: "Branch synthetic inlet sink volume",
  depthLabel: "synthetic cell depth",
  depthAssumption: "Depth values come from the timestep-sensitive synthetic v0.2.0 screening model on 8 m cells, not ANUGA/SWMM.",
  routingAssumption: "Screening output depends on synthetic routing assumptions, flat 8 m cell representation, and uncalibrated depth thresholds.",
  thresholdAssumption: "Thresholds are uncalibrated screening criteria; road camber, curb height, velocity, and traffic behavior are excluded.",
  sinkCaveat: "",
  limitation: "Corridor depth checks sample the coarse, timestep-sensitive v0.2.0 synthetic runoff screening grid; they do not model flow velocity, vehicle stability, road camber, culvert hydraulics, or traffic rerouting.",
});

/** Wording for the producer behind a run record; synthetic runs keep their original text. */
export function describeConsequenceProducer(runRecord) {
  const producer = runRecord?.manifest?.model?.producer;
  if (!producer || producer.kind !== "external-solver") return SYNTHETIC_PRODUCER;
  const solver = `${producer.solver} ${producer.solverVersion}`;
  return Object.freeze({
    kind: "external-solver",
    retainedLabel: `${solver} surface solver`,
    sinkLabel: "capacity-sink inlets",
    branchSinkLabel: `Branch ${solver} capacity-sink capture`,
    depthLabel: `${solver} cell-mean depth`,
    depthAssumption: `Depth values are ${solver} 2D shallow-water results on synthetic terrain, aggregated to 8 m cells; inputs are synthetic and uncalibrated.`,
    routingAssumption: `Screening output depends on synthetic terrain, roughness and infiltration inputs to ${solver}, capacity-sink inlets without a pipe network, and uncalibrated depth thresholds.`,
    thresholdAssumption: "Thresholds are uncalibrated depth-only screening criteria; the solver's cell-mean speed is shown but not used in them, and road camber, curb height and traffic behavior are excluded.",
    // benchmarks/reports/anuga-pilot-refinement-2026-11-29.json: capture keeps changing as the mesh is refined.
    sinkCaveat: " Capacity-sink capture is not mesh-converged in the refinement study, so this change is indicative only.",
    limitation: `Corridor depth checks sample ${solver} results computed on synthetic inputs and aggregated to 8 m cells; vehicle stability, road camber, culvert and pipe hydraulics, and traffic rerouting are not modeled.`,
  });
}

function assertFinitePositive(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${label} must be a positive finite number.`);
  }
  return value;
}

function isImportedRoadFeature(feature, metadata) {
  if (metadata.contentClass === GEOGRAPHIC_REFERENCE_ONLY) return false;
  const type = feature?.geometry?.type;
  if (type !== "LineString" && type !== "MultiLineString") return false;
  const tags = feature.properties?.tags;
  const featureClass = feature.properties?.feature_class;
  const hasOsmHighway = typeof tags?.highway === "string" && tags.highway !== "no";
  return metadata.assetCategory === "roads"
    || featureClass === "road"
    || hasOsmHighway;
}

/**
 * Extract bounded, local-ENU road centerlines from a reviewed user import.
 * Imported corridors retain unverified-user-import provenance and never alter
 * simulation calculations.
 */
export function extractReviewedRoadCorridors(importRecord) {
  assertReviewedGeoJsonImport(importRecord);
  const { metadata, geojson } = importRecord;
  if (metadata.coordinateReferenceSystem !== "OGC:CRS84") {
    throw new TypeError("Imported road corridors require OGC:CRS84 coordinates.");
  }

  const corridors = [];
  let vertexCount = 0;
  let skippedNonRoad = 0;
  let skippedInvalid = 0;
  let capped = 0;

  for (const [featureIndex, feature] of geojson.features.entries()) {
    if (!isImportedRoadFeature(feature, metadata)) {
      skippedNonRoad += 1;
      continue;
    }
    const lines = feature.geometry.type === "LineString"
      ? [feature.geometry.coordinates]
      : feature.geometry.coordinates;

    for (const [partIndex, line] of lines.entries()) {
      if (corridors.length >= MAX_IMPORTED_CORRIDORS) {
        capped += 1;
        continue;
      }
      if (!Array.isArray(line) || line.length < 2) {
        skippedInvalid += 1;
        continue;
      }
      if (vertexCount + line.length > MAX_CORRIDOR_VERTICES) {
        capped += 1;
        continue;
      }
      const coordinates = [];
      let valid = true;
      for (const position of line) {
        if (!Array.isArray(position) || position.length < 2) {
          valid = false;
          break;
        }
        const local = STUDY_FRAME.geographicToEnu(position[0], position[1]);
        if (!Number.isFinite(local.eastM) || !Number.isFinite(local.northM)) {
          valid = false;
          break;
        }
        coordinates.push(Object.freeze([local.eastM, local.northM]));
      }
      if (!valid) {
        skippedInvalid += 1;
        continue;
      }
      vertexCount += coordinates.length;
      const featureName = feature.properties?.name
        || feature.properties?.tags?.name
        || `${metadata.layerName} #${featureIndex + 1}${lines.length > 1 ? `.${partIndex + 1}` : ""}`;
      corridors.push(Object.freeze({
        id: `imported-corridor-${metadata.id}-${featureIndex}-${partIndex}`,
        name: String(featureName),
        coordinates: Object.freeze(coordinates),
        provenance: Object.freeze({
          status: "unverified-user-import",
          layerId: metadata.id,
          sourceName: metadata.sourceName,
          sourceContentSha256: metadata.sourceContentSha256,
          verified: false,
        }),
      }));
    }
  }

  return Object.freeze({
    corridors: Object.freeze(corridors),
    summary: Object.freeze({
      extracted: corridors.length,
      skippedNonRoad,
      skippedInvalid,
      capped,
    }),
  });
}

function sampleCorridorCells(corridor, result) {
  const stepM = Math.min(result.grid.cellSizeM * 0.25, 1.0);
  const lengthByCell = new Map();
  let totalPolylineLengthM = 0;
  let totalLengthInGridM = 0;

  for (let index = 0; index < corridor.coordinates.length - 1; index += 1) {
    const [e0, n0] = corridor.coordinates[index];
    const [e1, n1] = corridor.coordinates[index + 1];
    const segmentLengthM = Math.hypot(e1 - e0, n1 - n0);
    if (segmentLengthM <= 0) continue;
    totalPolylineLengthM += segmentLengthM;
    const steps = Math.max(1, Math.ceil(segmentLengthM / stepM));
    const ds = segmentLengthM / steps;
    for (let step = 0; step < steps; step += 1) {
      const t = (step + 0.5) / steps;
      const eastM = e0 + (e1 - e0) * t;
      const northM = n0 + (n1 - n0) * t;
      const sample = sampleSimulationFieldAtLocal(result, 0, eastM, northM);
      if (!sample.inBounds) continue;
      totalLengthInGridM += ds;
      const prior = lengthByCell.get(sample.cellIndex);
      if (prior) {
        prior.lengthM += ds;
      } else {
        lengthByCell.set(sample.cellIndex, {
          cellIndex: sample.cellIndex,
          row: sample.row,
          column: sample.column,
          eastM: sample.cellCenterEastM,
          northM: sample.cellCenterNorthM,
          lengthM: ds,
        });
      }
    }
  }

  return {
    totalPolylineLengthM,
    totalLengthInGridM,
    cells: [...lengthByCell.values()],
  };
}

function evaluateCorridorOnResult(corridor, result, thresholds) {
  const sampled = sampleCorridorCells(corridor, result);
  if (sampled.cells.length === 0) {
    return Object.freeze({
      corridorId: corridor.id,
      corridorName: corridor.name,
      provenanceStatus: corridor.provenance?.status || "synthetic",
      sourceContentSha256: corridor.provenance?.sourceContentSha256 || null,
      inSimulationGrid: false,
      totalPolylineLengthM: sampled.totalPolylineLengthM,
      totalLengthInGridM: 0,
      intersectedCellCount: 0,
      peakDepthM: null,
      peakFrameIndex: null,
      peakTimeSeconds: null,
      peakLocationLocal: null,
      maxLengthAboveCautionM: 0,
      maxLengthAboveDisruptionM: 0,
      maxDisruptedFraction: 0,
      peakSpeedMps: null,
      screeningStatus: "outside-simulation-grid",
    });
  }

  let peakDepthM = -1;
  let peakFrameIndex = 0;
  let peakTimeSeconds = result.frames[0].timeSeconds;
  let peakCell = sampled.cells[0];
  let maxLengthAboveCautionM = 0;
  let maxLengthAboveDisruptionM = 0;
  const hasVelocity = Boolean(result.fields.velocity?.available);
  let peakSpeedMps = hasVelocity ? 0 : null;

  for (let frameIndex = 0; frameIndex < result.frames.length; frameIndex += 1) {
    const frame = result.frames[frameIndex];
    if (hasVelocity) {
      for (const cell of sampled.cells) {
        const speed = Math.hypot(frame.velocityEastMps[cell.cellIndex], frame.velocityNorthMps[cell.cellIndex]);
        if (speed > peakSpeedMps) peakSpeedMps = speed;
      }
    }
    let frameCautionM = 0;
    let frameDisruptionM = 0;
    for (const cell of sampled.cells) {
      const depthM = frame.waterDepthM[cell.cellIndex];
      if (depthM > peakDepthM) {
        peakDepthM = depthM;
        peakFrameIndex = frameIndex;
        peakTimeSeconds = frame.timeSeconds;
        peakCell = cell;
      }
      if (depthM >= thresholds.cautionDepthM) frameCautionM += cell.lengthM;
      if (depthM >= thresholds.disruptionDepthM) frameDisruptionM += cell.lengthM;
    }
    if (frameCautionM > maxLengthAboveCautionM) maxLengthAboveCautionM = frameCautionM;
    if (frameDisruptionM > maxLengthAboveDisruptionM) maxLengthAboveDisruptionM = frameDisruptionM;
  }

  const screeningStatus = peakDepthM >= thresholds.disruptionDepthM
    ? "conditional-disruption-flag"
    : peakDepthM >= thresholds.cautionDepthM
      ? "conditional-caution-flag"
      : "below-screening-threshold";

  return Object.freeze({
    corridorId: corridor.id,
    corridorName: corridor.name,
    provenanceStatus: corridor.provenance?.status || "synthetic",
    sourceContentSha256: corridor.provenance?.sourceContentSha256 || null,
    inSimulationGrid: true,
    totalPolylineLengthM: sampled.totalPolylineLengthM,
    totalLengthInGridM: sampled.totalLengthInGridM,
    intersectedCellCount: sampled.cells.length,
    peakDepthM,
    peakFrameIndex,
    peakTimeSeconds,
    peakLocationLocal: Object.freeze({
      eastM: peakCell.eastM,
      northM: peakCell.northM,
      row: peakCell.row,
      column: peakCell.column,
    }),
    maxLengthAboveCautionM,
    maxLengthAboveDisruptionM,
    maxDisruptedFraction: sampled.totalLengthInGridM > 0
      ? maxLengthAboveDisruptionM / sampled.totalLengthInGridM
      : 0,
    peakSpeedMps,
    screeningStatus,
  });
}

function buildCorridorNodesAndEdges({
  runLabel,
  runRecord,
  evaluation,
  thresholds,
  waterBalanceNodeId,
}) {
  const runId = runRecord.manifest.runId;
  const producer = describeConsequenceProducer(runRecord);
  const prefix = `${runLabel}-${evaluation.corridorId}`;
  const isImported = evaluation.provenanceStatus === "unverified-user-import";
  const provenanceLabel = isImported ? "unverified user import" : "synthetic geometry";

  if (!evaluation.inSimulationGrid) {
    const outNode = Object.freeze({
      id: `${prefix}-outside`,
      runId,
      category: "conditional-consequence",
      title: `${evaluation.corridorName} · outside modeled extent`,
      status: "outside-simulation-grid",
      value: 0,
      unit: "m",
      affectedArea: Object.freeze({
        corridorId: evaluation.corridorId,
        corridorName: evaluation.corridorName,
        provenanceStatus: evaluation.provenanceStatus,
        peakLocationLocal: null,
        frameIndex: null,
      }),
      supportingData: Object.freeze({
        modelId: runRecord.manifest.model.id,
        modelVersion: runRecord.manifest.model.version,
        sourceProvenance: evaluation.provenanceStatus,
        sourceContentSha256: evaluation.sourceContentSha256,
      }),
      explanation: `No portion of this ${provenanceLabel} corridor intersects the modeled raster extent; depth was not extrapolated.`,
    });
    return { nodes: [outNode], edges: [] };
  }

  const depthNodeId = `${prefix}-peak-depth`;
  const exposureNodeId = `${prefix}-exposure`;
  const consequenceNodeId = `${prefix}-accessibility`;
  const assumptionNodeId = `${prefix}-assumptions`;

  const depthNode = Object.freeze({
    id: depthNodeId,
    runId,
    category: "direct-simulation-output",
    title: `${evaluation.corridorName} · peak sampled water depth`,
    status: "sampled-from-frames",
    value: evaluation.peakDepthM,
    unit: "m",
    affectedArea: Object.freeze({
      corridorId: evaluation.corridorId,
      corridorName: evaluation.corridorName,
      provenanceStatus: evaluation.provenanceStatus,
      peakLocationLocal: evaluation.peakLocationLocal,
      frameIndex: evaluation.peakFrameIndex,
      timeSeconds: evaluation.peakTimeSeconds,
    }),
    supportingData: Object.freeze({
      modelId: runRecord.manifest.model.id,
      modelVersion: runRecord.manifest.model.version,
      path: `frames[${evaluation.peakFrameIndex}].waterDepthM`,
      sourceProvenance: evaluation.provenanceStatus,
      sourceContentSha256: evaluation.sourceContentSha256,
      ...(evaluation.peakSpeedMps !== null && evaluation.peakSpeedMps !== undefined
        ? { peakSolverSpeedMps: evaluation.peakSpeedMps, speedSource: "solver-emitted cell velocity" }
        : {}),
    }),
    explanation: `Maximum cell-center water depth sampled along this ${provenanceLabel} corridor across ${evaluation.intersectedCellCount} intersected cells (t = ${Math.round(evaluation.peakTimeSeconds / 60)} min).`,
  });

  const exposureNode = Object.freeze({
    id: exposureNodeId,
    runId,
    category: "derived-calculation",
    title: `${evaluation.corridorName} · corridor length >= ${thresholds.disruptionDepthM.toFixed(2)} m`,
    status: "geometric-intersection",
    value: evaluation.maxLengthAboveDisruptionM,
    unit: "m",
    affectedArea: depthNode.affectedArea,
    supportingData: Object.freeze({
      cautionThresholdM: thresholds.cautionDepthM,
      disruptionThresholdM: thresholds.disruptionDepthM,
      maxLengthAboveCautionM: evaluation.maxLengthAboveCautionM,
      totalLengthInGridM: evaluation.totalLengthInGridM,
      sourceProvenance: evaluation.provenanceStatus,
    }),
    explanation: `${evaluation.maxLengthAboveDisruptionM.toFixed(1)} m of ${evaluation.totalLengthInGridM.toFixed(1)} m in-grid length reached >= ${thresholds.disruptionDepthM.toFixed(2)} m (${evaluation.maxLengthAboveCautionM.toFixed(1)} m reached >= ${thresholds.cautionDepthM.toFixed(2)} m).`,
  });

  const consequenceTitle = evaluation.screeningStatus === "conditional-disruption-flag"
    ? `${evaluation.corridorName} · potential access disruption (conditional)`
    : evaluation.screeningStatus === "conditional-caution-flag"
      ? `${evaluation.corridorName} · shallow ponding caution (conditional)`
      : `${evaluation.corridorName} · below depth thresholds`;

  const consequenceNode = Object.freeze({
    id: consequenceNodeId,
    runId,
    category: "conditional-consequence",
    title: consequenceTitle,
    status: evaluation.screeningStatus,
    value: evaluation.peakDepthM,
    unit: "m",
    affectedArea: depthNode.affectedArea,
    supportingData: Object.freeze({
      modelId: runRecord.manifest.model.id,
      modelVersion: runRecord.manifest.model.version,
      sourceProvenance: evaluation.provenanceStatus,
      riskScoreGenerated: false,
    }),
    explanation: evaluation.screeningStatus === "below-screening-threshold"
      ? `Sampled depths remained below ${thresholds.cautionDepthM.toFixed(2)} m; this does not certify passability or vehicle safety.`
      : `Conditional screening flag triggered solely by ${producer.depthLabel} crossing the uncalibrated ${thresholds.disruptionDepthM.toFixed(2)} m / ${thresholds.cautionDepthM.toFixed(2)} m threshold; no vehicle or traffic routing is modeled.`,
  });

  const assumptionNode = Object.freeze({
    id: assumptionNodeId,
    runId,
    category: "unverified-assumption",
    title: `${evaluation.corridorName} · unverified assumptions`,
    status: "unverified",
    value: evaluation.provenanceStatus,
    unit: "",
    affectedArea: depthNode.affectedArea,
    supportingData: Object.freeze({
      assumptions: Object.freeze([
        isImported
          ? "Corridor polyline comes from an unverified user import without surveyed crown elevation or lane width."
          : "Corridor centerline is synthetic prototype geometry, not a surveyed municipal road.",
        producer.depthAssumption,
        producer.thresholdAssumption,
      ]),
    }),
    explanation: producer.routingAssumption,
  });

  const edges = [
    Object.freeze({ from: waterBalanceNodeId, to: depthNodeId, relation: "drives-modeled-depth" }),
    Object.freeze({ from: depthNodeId, to: exposureNodeId, relation: "threshold-intersection" }),
    Object.freeze({ from: exposureNodeId, to: consequenceNodeId, relation: "conditional-screening-rule" }),
    Object.freeze({ from: assumptionNodeId, to: consequenceNodeId, relation: "qualifies-assumption" }),
  ];

  return {
    nodes: [depthNode, exposureNode, consequenceNode, assumptionNode],
    edges,
  };
}

/**
 * Build a modular, evidence-linked consequence screening graph connecting
 * scenario inputs and modeled water-depth outputs to road corridors.
 * Distinguishes user changes, direct simulation outputs, derived calculations,
 * conditional consequences, and unverified assumptions without inventing risk scores.
 */
export function createConsequenceGraph({
  baseline,
  baselineRenderResult,
  branch = null,
  branchRenderResult = null,
  syntheticCorridors = SYNTHETIC_ROAD_CORRIDORS,
  importedCorridors = [],
  thresholds = DEFAULT_ROAD_SCREENING_THRESHOLDS,
}) {
  if (!baseline?.manifest || !baseline?.output) {
    throw new TypeError("createConsequenceGraph requires a baseline run record.");
  }
  const validatedBaselineResult = validateSimulationResult(baselineRenderResult);
  if (validatedBaselineResult.run.runId !== baseline.manifest.runId) {
    throw new TypeError("baselineRenderResult runId does not match baseline.manifest.runId.");
  }

  let validatedBranchResult = null;
  if (branch) {
    if (!branchRenderResult) {
      throw new TypeError("branchRenderResult is required when branch run is supplied.");
    }
    validatedBranchResult = validateSimulationResult(branchRenderResult);
    if (branch.manifest.parentRunId !== baseline.manifest.runId) {
      throw new TypeError("Branch parentRunId does not match baseline.manifest.runId.");
    }
    if (validatedBranchResult.run.runId !== branch.manifest.runId) {
      throw new TypeError("branchRenderResult runId does not match branch.manifest.runId.");
    }
  }

  const cautionDepthM = assertFinitePositive(thresholds.cautionDepthM, "thresholds.cautionDepthM");
  const disruptionDepthM = assertFinitePositive(thresholds.disruptionDepthM, "thresholds.disruptionDepthM");
  if (disruptionDepthM < cautionDepthM) {
    throw new RangeError("thresholds.disruptionDepthM must be greater than or equal to cautionDepthM.");
  }
  const activeThresholds = Object.freeze({
    cautionDepthM,
    disruptionDepthM,
    basis: thresholds.basis || DEFAULT_ROAD_SCREENING_THRESHOLDS.basis,
  });

  const allCorridors = [...syntheticCorridors, ...importedCorridors];
  const baselineProducer = describeConsequenceProducer(baseline);
  const nodes = [];
  const edges = [];

  const baselineInputId = "baseline-user-forcing";
  const baselineStorageId = "baseline-surface-storage";
  nodes.push(
    Object.freeze({
      id: baselineInputId,
      runId: baseline.manifest.runId,
      category: "user-defined-change",
      title: `Rainfall input · ${baseline.output.rainfallMm} mm / ${baseline.output.durationHours} h`,
      status: "user-entered",
      value: baseline.output.rainfallMm,
      unit: "mm",
      affectedArea: null,
      supportingData: Object.freeze({
        temporalPattern: baseline.output.rainfallPattern,
        drainCount: baseline.output.metrics.drainCount,
        sourceProvenance: "user_entered_scenario_input",
      }),
      explanation: `User-entered rainfall forcing with ${baseline.output.metrics.drainCount} synthetic baseline inlets.`,
    }),
    Object.freeze({
      id: baselineStorageId,
      runId: baseline.manifest.runId,
      category: "direct-simulation-output",
      title: "Baseline final surface storage",
      status: "model-output",
      value: baseline.output.metrics.storedVolumeM3,
      unit: "m³",
      affectedArea: null,
      supportingData: Object.freeze({
        modelId: baseline.manifest.model.id,
        modelVersion: baseline.manifest.model.version,
        drainedVolumeM3: baseline.output.metrics.drainedVolumeM3,
      }),
      explanation: `${baselineProducer.retainedLabel} retained ${baseline.output.metrics.storedVolumeM3.toFixed(1)} m³ on the grid (${baseline.output.metrics.drainedVolumeM3.toFixed(1)} m³ removed by ${baselineProducer.sinkLabel}).`,
    }),
  );
  edges.push(Object.freeze({ from: baselineInputId, to: baselineStorageId, relation: "scenario-forcing" }));

  const baselineCorridors = allCorridors.map((corridor) => evaluateCorridorOnResult(corridor, validatedBaselineResult, activeThresholds));
  for (const evaluation of baselineCorridors) {
    const built = buildCorridorNodesAndEdges({
      runLabel: "baseline",
      runRecord: baseline,
      evaluation,
      thresholds: activeThresholds,
      waterBalanceNodeId: baselineStorageId,
    });
    nodes.push(...built.nodes);
    edges.push(...built.edges);
  }

  let branchCorridors = [];
  const branchComparisons = [];
  if (branch && validatedBranchResult) {
    const branchChangeId = "branch-virtual-intervention";
    const branchDrainId = "branch-drainage-capacity";
    const branchStorageId = "branch-surface-storage";
    const drainDelta = branch.output.metrics.drainedVolumeM3 - baseline.output.metrics.drainedVolumeM3;
    const storageDelta = branch.output.metrics.storedVolumeM3 - baseline.output.metrics.storedVolumeM3;

    const baselineCapM3s = (baseline.manifest.inputs.drainage?.inlets || [])
      .reduce((sum, inlet) => sum + (inlet.capacity_m3_per_s || 0), 0);
    const branchCapM3s = (branch.manifest.inputs.drainage?.inlets || [])
      .reduce((sum, inlet) => sum + (inlet.capacity_m3_per_s || 0), 0);
    const capDeltaM3s = branchCapM3s - baselineCapM3s;
    const changeSummaryParts = (branch.manifest.scenarioDefinition.changes || []).map((change) => {
      if (change.type === "block_synthetic_inlets") {
        const pct = Math.round((change.blockage_fraction ?? 1) * 100);
        return `block ${change.count} inlet(s) @ ${pct}%`;
      }
      if (change.type === "add_virtual_drains") return `+${change.count} virtual inlet(s)`;
      return change.type;
    });
    const interventionTitle = changeSummaryParts.length
      ? `Virtual intervention · ${changeSummaryParts.join(" + ")} (${capDeltaM3s >= 0 ? "+" : ""}${capDeltaM3s.toFixed(3)} m³/s)`
      : `Virtual intervention · ${capDeltaM3s >= 0 ? "+" : ""}${capDeltaM3s.toFixed(3)} m³/s capacity`;

    nodes.push(
      Object.freeze({
        id: branchChangeId,
        runId: branch.manifest.runId,
        category: "user-defined-change",
        title: interventionTitle,
        status: "user-entered",
        value: capDeltaM3s,
        unit: "m³/s",
        affectedArea: null,
        supportingData: Object.freeze({
          changes: branch.manifest.scenarioDefinition.changes,
          parentRunId: baseline.manifest.runId,
          baselineCapacityM3s: baselineCapM3s,
          branchCapacityM3s: branchCapM3s,
        }),
        explanation: "User-configured virtual drainage intervention compared against the unmodified baseline.",
      }),
      Object.freeze({
        id: branchDrainId,
        runId: branch.manifest.runId,
        category: "direct-simulation-output",
        title: "Modeled inlet sink change",
        status: "model-output",
        value: drainDelta,
        unit: "m³",
        affectedArea: null,
        supportingData: Object.freeze({
          baselineDrainedM3: baseline.output.metrics.drainedVolumeM3,
          branchDrainedM3: branch.output.metrics.drainedVolumeM3,
        }),
        explanation: `${describeConsequenceProducer(branch).branchSinkLabel} changed by ${drainDelta >= 0 ? "+" : ""}${drainDelta.toFixed(1)} m³ relative to baseline.${describeConsequenceProducer(branch).sinkCaveat}`,
      }),
      Object.freeze({
        id: branchStorageId,
        runId: branch.manifest.runId,
        category: "direct-simulation-output",
        title: "Branch surface storage change",
        status: "model-output",
        value: storageDelta,
        unit: "m³",
        affectedArea: null,
        supportingData: Object.freeze({
          baselineStoredM3: baseline.output.metrics.storedVolumeM3,
          branchStoredM3: branch.output.metrics.storedVolumeM3,
        }),
        explanation: `Retained surface storage changed by ${storageDelta >= 0 ? "+" : ""}${storageDelta.toFixed(1)} m³ under the virtual branch.`,
      }),
    );
    edges.push(
      Object.freeze({ from: branchChangeId, to: branchDrainId, relation: "alters-sink-capacity" }),
      Object.freeze({ from: branchDrainId, to: branchStorageId, relation: "alters-surface-storage" }),
    );

    branchCorridors = allCorridors.map((corridor) => evaluateCorridorOnResult(corridor, validatedBranchResult, activeThresholds));
    for (let index = 0; index < allCorridors.length; index += 1) {
      const baseEval = baselineCorridors[index];
      const branchEval = branchCorridors[index];
      const built = buildCorridorNodesAndEdges({
        runLabel: "branch",
        runRecord: branch,
        evaluation: branchEval,
        thresholds: activeThresholds,
        waterBalanceNodeId: branchStorageId,
      });
      nodes.push(...built.nodes);
      edges.push(...built.edges);

      if (baseEval.inSimulationGrid && branchEval.inSimulationGrid) {
        const peakDepthDeltaM = branchEval.peakDepthM - baseEval.peakDepthM;
        const disruptionLengthDeltaM = branchEval.maxLengthAboveDisruptionM - baseEval.maxLengthAboveDisruptionM;
        branchComparisons.push(Object.freeze({
          corridorId: branchEval.corridorId,
          corridorName: branchEval.corridorName,
          provenanceStatus: branchEval.provenanceStatus,
          baselinePeakDepthM: baseEval.peakDepthM,
          branchPeakDepthM: branchEval.peakDepthM,
          peakDepthDeltaM,
          baselineDisruptedLengthM: baseEval.maxLengthAboveDisruptionM,
          branchDisruptedLengthM: branchEval.maxLengthAboveDisruptionM,
          disruptionLengthDeltaM,
          baselineStatus: baseEval.screeningStatus,
          branchStatus: branchEval.screeningStatus,
          peakLocationLocal: branchEval.peakLocationLocal,
          peakFrameIndex: branchEval.peakFrameIndex,
        }));
      }
    }
  }

  return Object.freeze({
    format: CONSEQUENCE_GRAPH_FORMAT,
    version: CONSEQUENCE_GRAPH_VERSION,
    riskScoringDisabled: true,
    thresholds: activeThresholds,
    baselineRunId: baseline.manifest.runId,
    branchRunId: branch ? branch.manifest.runId : null,
    corridorEvaluations: Object.freeze({
      baseline: Object.freeze(baselineCorridors),
      branch: Object.freeze(branchCorridors),
    }),
    branchComparisons: Object.freeze(branchComparisons),
    nodes: Object.freeze(nodes),
    edges: Object.freeze(edges),
    limitations: Object.freeze([
      "No numerical risk score or damage cost is invented.",
      baselineProducer.limitation,
      "Synthetic corridors and unverified imported road lines are labeled separately and never presented as surveyed municipal road assets.",
    ]),
  });
}
