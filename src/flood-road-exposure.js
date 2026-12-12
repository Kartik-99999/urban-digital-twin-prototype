import { WGS84_LOCAL_FRAME_ID, WGS84_LOCAL_FRAME_TRANSFORM, createWgs84EnuFrame } from "./geodesy.js";
import { STUDY } from "./model.js";
import { loadPilotStreetLayer } from "./pilot-geography.js";
import { sampleSimulationFieldAtLocal } from "./simulation-result.js";
import { isVerifiedSolverRunRecord } from "./solver-results.js";

const MAX_ROAD_WAYS = 50;
const MAX_ROAD_SEGMENTS = 512;
const PARAMETER_EPSILON = 1e-12;
const FRAME = createWgs84EnuFrame({ longitudeDeg: STUDY.centerLon, latitudeDeg: STUDY.centerLat });
const builtStudies = new WeakSet();
const compareIds = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function freeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function gridBounds(grid) {
  const { originEastM, originNorthM, cellSizeM, columns, rows } = grid;
  const maxEastM = originEastM + columns * cellSizeM;
  const maxNorthM = originNorthM + rows * cellSizeM;
  if (![originEastM, originNorthM, cellSizeM, maxEastM, maxNorthM].every(Number.isFinite) || cellSizeM <= 0
      || ![columns, rows].every((count) => Number.isInteger(count) && count > 0 && count <= 64)) {
    throw new RangeError("Invalid bounded road-exposure grid.");
  }
  return { originEastM, originNorthM, cellSizeM, columns, rows, maxEastM, maxNorthM };
}

function axisInterval(first, increment, minimum, maximum) {
  if (increment === 0) return first >= minimum && first <= maximum ? [0, 1] : null;
  const t1 = (minimum - first) / increment;
  const t2 = (maximum - first) / increment;
  return [Math.min(t1, t2), Math.max(t1, t2)];
}

function gridCrossings(cuts, first, increment, minimum, size, count, start, end) {
  if (increment === 0) return;
  for (let index = 1; index < count; index += 1) {
    const t = (minimum + index * size - first) / increment;
    if (t > start + PARAMETER_EPSILON && t < end - PARAMETER_EPSILON) cuts.push(t);
  }
}

/**
 * Clip a straight source segment and split it at internal grid lines. Each
 * positive-length piece has an interior sample and a planar ENU length.
 */
export function intersectRoadSegmentWithGrid(from, to, grid) {
  const { originEastM, originNorthM, maxEastM, maxNorthM, cellSizeM, columns, rows } = gridBounds(grid);
  if (![from?.eastM, from?.northM, to?.eastM, to?.northM].every(Number.isFinite)) {
    throw new TypeError("Road endpoints need finite local coordinates.");
  }
  const east = to.eastM - from.eastM;
  const north = to.northM - from.northM;
  const sourceLengthM = Math.hypot(east, north);
  if (!Number.isFinite(sourceLengthM)) throw new RangeError("Road segment length is outside the supported range.");
  const eastInterval = axisInterval(from.eastM, east, originEastM, maxEastM);
  const northInterval = axisInterval(from.northM, north, originNorthM, maxNorthM);
  if (sourceLengthM === 0 || !eastInterval || !northInterval) {
    return { sourceLengthM, modelled: null };
  }
  const start = Math.max(0, eastInterval[0], northInterval[0]);
  const end = Math.min(1, eastInterval[1], northInterval[1]);
  if (end - start <= PARAMETER_EPSILON) return { sourceLengthM, modelled: null };

  const cuts = [start, end];
  gridCrossings(cuts, from.eastM, east, originEastM, cellSizeM, columns, start, end);
  gridCrossings(cuts, from.northM, north, originNorthM, cellSizeM, rows, start, end);
  cuts.sort((a, b) => a - b);
  const distinct = cuts.filter((t, index) => index === 0 || t - cuts[index - 1] > PARAMETER_EPSILON);
  function point(t) {
    return {
      eastM: Math.max(originEastM, Math.min(maxEastM, from.eastM + east * t)),
      northM: Math.max(originNorthM, Math.min(maxNorthM, from.northM + north * t)),
    };
  }
  const pieces = distinct.slice(1).map((limit, index) => ({
    point: point((distinct[index] + limit) / 2),
    lengthM: sourceLengthM * (limit - distinct[index]),
  }));
  return {
    sourceLengthM,
    modelled: {
      from: point(start), to: point(end), fromIsSource: start === 0, toIsSource: end === 1,
      lengthM: sourceLengthM * (end - start), pieces,
    },
  };
}

function verifiedPilotField(record, frameIndex, thresholdM) {
  if (!isVerifiedSolverRunRecord(record)) throw new TypeError("This study needs a verified pilot solver run record.");
  if (!Number.isFinite(thresholdM) || thresholdM < 0) throw new RangeError("Declare a finite, nonnegative depth threshold in metres.");
  const result = record.renderResult;
  if (!Number.isInteger(frameIndex) || frameIndex < 0 || frameIndex >= result.frames.length) {
    throw new RangeError("Choose a saved solver frame.");
  }
  const { horizontal } = result.spatialReference;
  const { grid } = result;
  if (horizontal.id !== WGS84_LOCAL_FRAME_ID || horizontal.transform !== WGS84_LOCAL_FRAME_TRANSFORM
      || horizontal.anchorWgs84.longitudeDeg !== STUDY.centerLon || horizontal.anchorWgs84.latitudeDeg !== STUDY.centerLat
      || horizontal.anchorWgs84.ellipsoidHeightM !== 0 || horizontal.units !== "m"
      || horizontal.axisOrder.join(",") !== "east,north"
      || grid.columns !== STUDY.cols || grid.rows !== STUDY.rows || grid.cellSizeM !== STUDY.cellSizeM
      || grid.originEastM !== -STUDY.extentM / 2 || grid.originNorthM !== -STUDY.extentM / 2) {
    throw new RangeError("The verified field is outside the supported synthetic pilot reference.");
  }
  return result;
}

function sourceVertex(coordinate) {
  const [longitudeDeg, latitudeDeg] = coordinate;
  const { eastM, northM } = FRAME.geographicToEnu(longitudeDeg, latitudeDeg);
  return { id: "v:" + longitudeDeg + "," + latitudeDeg, eastM, northM };
}

function clippedNode(edgeId, side, source, position, keepSource) {
  const id = keepSource ? source.id : "b:" + edgeId + ":" + side;
  return { id, ...position, kind: keepSource ? "source-vertex" : "domain-boundary" };
}

function exposureGeometry(features, result, frameIndex, thresholdM) {
  if (features.length > MAX_ROAD_WAYS) throw new RangeError("The road extract exceeds the experiment bounds.");
  const nodes = new Map();
  const edges = [];
  for (const { id, properties, geometry } of [...features].sort((a, b) => compareIds(a.id, b.id))) {
    if (geometry.type !== "LineString" || !/^way\/[0-9]+$/.test(id)) throw new TypeError("Expected pinned road centreline ways.");
    const vertices = geometry.coordinates.map(sourceVertex);
    if (edges.length + vertices.length - 1 > MAX_ROAD_SEGMENTS) throw new RangeError("The road extract has too many segments.");
    for (let index = 1; index < vertices.length; index += 1) {
      const edgeId = id + ":" + (index - 1);
      const from = vertices[index - 1];
      const to = vertices[index];
      const { sourceLengthM, modelled } = intersectRoadSegmentWithGrid(from, to, result.grid);
      if (!sourceLengthM) continue;
      const edge = {
        id: edgeId, wayId: id, wayVersion: properties.osm_version,
        name: properties.name ?? null, roadClass: properties.highway,
        source: { from, to }, sourceLengthM,
        modelledLengthM: modelled?.lengthM ?? 0,
        unmodelledLengthM: sourceLengthM - (modelled?.lengthM ?? 0),
      };
      if (!modelled) {
        edges.push({ ...edge, coverage: "outside-model", maximumDepthM: null, exceedsThreshold: null, cells: [] });
        continue;
      }
      const first = clippedNode(edgeId, "start", from, modelled.from, modelled.fromIsSource);
      const last = clippedNode(edgeId, "end", to, modelled.to, modelled.toIsSource);
      nodes.set(first.id, first);
      nodes.set(last.id, last);
      const cells = modelled.pieces.map(({ point, lengthM }) => {
        const sample = sampleSimulationFieldAtLocal(result, frameIndex, point.eastM, point.northM);
        if (!sample.inBounds) throw new Error("A clipped road sample fell outside the solver grid.");
        return { cellIndex: sample.cellIndex, row: sample.row, column: sample.column, depthM: sample.waterDepthM, lengthM };
      });
      const maximumDepthM = Math.max(...cells.map(({ depthM }) => depthM));
      edges.push({
        ...edge, fromNodeId: first.id, toNodeId: last.id,
        coverage: modelled.fromIsSource && modelled.toIsSource ? "modelled" : "partial",
        maximumDepthM, exceedsThreshold: maximumDepthM > thresholdM, cells,
      });
    }
  }
  return { nodes: [...nodes.values()].sort((a, b) => compareIds(a.id, b.id)), edges };
}

/** Load the pinned source and build an illustrative overlay from one verified saved frame. */
export async function loadPilotRoadExposure(record, { frameIndex, thresholdM, fetchResource } = {}) {
  const result = verifiedPilotField(record, frameIndex, thresholdM);
  const layer = await loadPilotStreetLayer(fetchResource);
  const { nodes, edges } = exposureGeometry(layer.geojson.features, result, frameIndex, thresholdM);
  const producer = record.manifest.model.producer;
  const coverage = edges.reduce((counts, edge) => ({
    ...counts,
    [edge.coverage]: counts[edge.coverage] + 1,
    modelledLengthM: counts.modelledLengthM + edge.modelledLengthM,
    unmodelledLengthM: counts.unmodelledLengthM + edge.unmodelledLengthM,
  }), { modelled: 0, partial: 0, "outside-model": 0, modelledLengthM: 0, unmodelledLengthM: 0 });
  const study = freeze({
    format: "urban-flood-road-exposure", version: 1, classification: "illustrative synthetic overlay",
    thresholdM, exclusionRule: "Exclude a modelled edge when any crossed cell has mean depth strictly greater than the threshold.",
    provenance: {
      geography: {
        attribution: layer.metadata.attribution, license: layer.metadata.license,
        sourceContentSha256: layer.metadata.sourceContentSha256,
        source: layer.metadata.sourceDocument, coordinateReferenceSystem: layer.metadata.coordinateReferenceSystem,
      },
      solver: {
        name: producer.solver, version: producer.solverVersion, refinement: producer.refinement, source: producer.source,
        runId: record.manifest.runId, solverCaseKey: record.manifest.solverCaseKey,
        resultSha256: result.provenance.resultSha256, caseFileSha256: result.provenance.caseFileSha256,
        gridFingerprint: result.provenance.gridFingerprint,
        frameIndex, timeSeconds: result.frames[frameIndex].timeSeconds,
      },
      transform: WGS84_LOCAL_FRAME_TRANSFORM,
    },
    limitations: [
      "Depths come from a synthetic, uncalibrated model and are the mean values of 8 m model cells.",
      "Connectivity uses matching supplied centreline vertices. It omits travel direction, turn rules and vehicle behaviour.",
      "Segments outside the model remain unevaluated. Route distances describe geometry within this extract.",
      "Depth exclusion is a modelling rule. Real closures and traversal decisions require separate evidence.",
    ],
    nodes, edges, coverage,
  });
  builtStudies.add(study);
  return study;
}

const noRoute = (status) => ({ status, distanceM: null, nodeIds: [], edgeIds: [] });

function shortestRoute(adjacency, start, end, constrain) {
  const distance = new Map([[start, 0]]);
  const previous = new Map();
  const visited = new Set();
  while (true) {
    let next = null;
    for (const [node, length] of distance) {
      if (!visited.has(node) && (next === null || length < distance.get(next)
          || (length === distance.get(next) && compareIds(node, next) < 0))) next = node;
    }
    if (next === null) return noRoute("disconnected");
    if (next === end) break;
    visited.add(next);
    for (const { target, edge } of adjacency.get(next)) {
      if (visited.has(target) || (constrain && edge.exceedsThreshold)) continue;
      const length = distance.get(next) + edge.modelledLengthM;
      if (length < (distance.get(target) ?? Infinity)) {
        distance.set(target, length);
        previous.set(target, { node: next, edgeId: edge.id });
      }
    }
  }
  const nodeIds = [end];
  const edgeIds = [];
  for (let current = end; current !== start;) {
    const { node, edgeId } = previous.get(current);
    nodeIds.unshift(node);
    edgeIds.unshift(edgeId);
    current = node;
  }
  return { status: "connected", distanceM: distance.get(end), nodeIds, edgeIds };
}

/** Compare geometric routes through the same modelled coverage before and after depth exclusion. */
export function compareFloodRoadRoutes(study, { fromNodeId, toNodeId } = {}) {
  if (!builtStudies.has(study)) throw new TypeError("Build a verified road exposure study before comparing routes.");
  const adjacency = new Map(study.nodes.map(({ id }) => [id, []]));
  if (typeof fromNodeId !== "string" || typeof toNodeId !== "string" || fromNodeId.length > 100 || toNodeId.length > 100) {
    throw new TypeError("Choose two road node identifiers.");
  }
  const reference = { fromNodeId, toNodeId, thresholdM: study.thresholdM, provenance: study.provenance };
  const missing = [fromNodeId, toNodeId].filter((id) => !adjacency.has(id));
  if (missing.length) {
    const outside = missing.every((id) => study.edges.some(({ source }) => source.from.id === id || source.to.id === id));
    const status = outside ? "outside-model" : "unsupported-endpoint";
    return freeze({ ...reference, baseline: noRoute(status), constrained: noRoute(status), distanceDeltaM: null });
  }
  for (const edge of study.edges) {
    if (edge.coverage === "outside-model") continue;
    adjacency.get(edge.fromNodeId).push({ target: edge.toNodeId, edge });
    adjacency.get(edge.toNodeId).push({ target: edge.fromNodeId, edge });
  }
  const baseline = shortestRoute(adjacency, fromNodeId, toNodeId, false);
  const constrained = shortestRoute(adjacency, fromNodeId, toNodeId, true);
  return freeze({
    ...reference, baseline, constrained,
    distanceDeltaM: constrained.status === "connected" ? constrained.distanceM - baseline.distanceM : null,
  });
}
