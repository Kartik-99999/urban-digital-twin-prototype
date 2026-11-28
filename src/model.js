// A deterministic, coarse screening model. All inputs are synthetic and must
// never be presented as calibrated hydrology or a survey of Chennai utilities.
import { orientedExcavationFootprint } from "./excavation-geometry.js";

export const STUDY = Object.freeze({
  centerLat: 13.075,
  centerLon: 80.265,
  cols: 32,
  rows: 32,
  cellSizeM: 8,
  extentM: 256,
  coordinateNote: "Chennai pilot near Pantheon Road, synthetic study extent",
});

export const ASSET_PROVENANCE = Object.freeze({
  status: "synthetic",
  source: "Deterministic prototype generator",
  publishedAt: null,
  accuracy: "Illustrative only; no positional accuracy claim",
  verified: false,
  confidence: "Not assessed",
});

export const RAINFALL_PATTERNS = Object.freeze({
  uniform: Object.freeze({ label: "Uniform", weights: Object.freeze([1, 1, 1, 1, 1, 1]) }),
  earlyBurst: Object.freeze({ label: "Early burst", weights: Object.freeze([3, 2.2, 1.5, 0.9, 0.55, 0.35]) }),
  midEventPeak: Object.freeze({ label: "Mid-event peak", weights: Object.freeze([0.45, 0.9, 1.65, 2.1, 1.35, 0.55]) }),
  lateBurst: Object.freeze({ label: "Late burst", weights: Object.freeze([0.35, 0.55, 0.9, 1.5, 2.2, 3]) }),
});

export const SYNTHETIC_UTILITIES = Object.freeze([
  {
    id: "water-main-a",
    name: "Water main A",
    type: "Water",
    depthTopM: 0.85,
    depthBottomM: 1.35,
    color: "#65c9ee",
    coordinates: [[-128, -48], [-72, -47], [-24, -41], [28, -42], [78, -35], [128, -34]],
    provenance: ASSET_PROVENANCE,
  },
  {
    id: "storm-drain-a",
    name: "Storm drain A",
    type: "Stormwater",
    depthTopM: 1.2,
    depthBottomM: 1.9,
    color: "#c9f06c",
    coordinates: [[-128, 24], [-78, 21], [-25, 15], [25, 12], [77, 6], [128, 4]],
    provenance: ASSET_PROVENANCE,
  },
  {
    id: "sewer-a",
    name: "Sewer line A",
    type: "Sewer",
    depthTopM: 1.65,
    depthBottomM: 2.15,
    color: "#d8a7f0",
    coordinates: [[-118, 89], [-60, 88], [-8, 83], [43, 82], [104, 78]],
    provenance: ASSET_PROVENANCE,
  },
  {
    id: "electric-a",
    name: "Electrical duct A",
    type: "Electrical",
    depthTopM: 0.55,
    depthBottomM: 0.95,
    color: "#ffc274",
    coordinates: [[-89, -128], [-87, -73], [-82, -18], [-80, 42], [-76, 128]],
    provenance: ASSET_PROVENANCE,
  },
  {
    id: "telecom-a",
    name: "Telecommunications duct A",
    type: "Telecom",
    depthTopM: 0.4,
    depthBottomM: 0.75,
    color: "#f38aab",
    coordinates: [[52, -128], [50, -72], [45, -16], [42, 41], [39, 128]],
    provenance: ASSET_PROVENANCE,
  },
]);

const BASE_DRAIN_POINTS = Object.freeze([
  [-92, -96], [-34, -95], [28, -96], [89, -94],
  [-92, -15], [-34, -16], [28, -15], [89, -14],
  [-90, 67], [-31, 65], [31, 64], [91, 64],
]);

export const TRIAL_DRAIN_POINTS = Object.freeze([[-3, -54], [52, -28]]);

export const SYNTHETIC_DRAIN_BLOCKAGE_GROUPS = Object.freeze({
  none: Object.freeze({ id: "none", label: "No inlet blockage", inletIds: Object.freeze([]) }),
  "southern-corridor": Object.freeze({
    id: "southern-corridor",
    label: "Southern corridor inlets (1–4)",
    inletIds: Object.freeze(["existing-synthetic-1", "existing-synthetic-2", "existing-synthetic-3", "existing-synthetic-4"]),
  }),
  "central-crossing": Object.freeze({
    id: "central-crossing",
    label: "Central crossing inlets (6–7)",
    inletIds: Object.freeze(["existing-synthetic-6", "existing-synthetic-7"]),
  }),
  "all-synthetic": Object.freeze({
    id: "all-synthetic",
    label: "All synthetic baseline inlets (1–12)",
    inletIds: Object.freeze(Array.from({ length: 12 }, (_, index) => "existing-synthetic-" + (index + 1))),
  }),
});

export const SYNTHETIC_ROAD_CORRIDORS = Object.freeze([
  Object.freeze({
    id: "synthetic-corridor-w1",
    name: "Synthetic Corridor W1 (N–S)",
    widthM: 14,
    coordinates: Object.freeze([Object.freeze([-80, -128]), Object.freeze([-80, 128])]),
    provenance: ASSET_PROVENANCE,
  }),
  Object.freeze({
    id: "synthetic-corridor-s1",
    name: "Synthetic Corridor S1 (E–W)",
    widthM: 12,
    coordinates: Object.freeze([Object.freeze([-128, -42]), Object.freeze([128, -42])]),
    provenance: ASSET_PROVENANCE,
  }),
  Object.freeze({
    id: "synthetic-corridor-m1",
    name: "Synthetic Corridor M1 (E–W)",
    widthM: 10,
    coordinates: Object.freeze([Object.freeze([-128, 18]), Object.freeze([128, 18])]),
    provenance: ASSET_PROVENANCE,
  }),
]);

export function createSyntheticGrid() {
  const cells = [];
  for (let row = 0; row < STUDY.rows; row += 1) {
    for (let col = 0; col < STUDY.cols; col += 1) {
      const x = (col + 0.5) * STUDY.cellSizeM - STUDY.extentM / 2;
      const y = (row + 0.5) * STUDY.cellSizeM - STUDY.extentM / 2;
      const basin = Math.exp(-((x - 18) ** 2 / 4300 + (y + 29) ** 2 / 2600));
      const shallowLow = Math.exp(-((x + 77) ** 2 / 3500 + (y - 51) ** 2 / 4700));
      const elevationM = 8.9 + 0.007 * x + 0.009 * y
        + 0.16 * Math.sin((x + 23) / 43)
        + 0.12 * Math.cos((y - 11) / 37)
        - 0.78 * basin - 0.27 * shallowLow;
      const road = Math.abs(x + 80) < 7 || Math.abs(y + 42) < 6 || Math.abs(y - 18) < 5;
      const built = road || ((col * 13 + row * 7) % 11 < 7);
      cells.push({
        col,
        row,
        x,
        y,
        elevationM,
        infiltrationMmHr: built ? 1.8 : 13.5,
        roughness: built ? 0.025 : 0.075,
        landCover: built ? "synthetic impervious" : "synthetic pervious",
      });
    }
  }
  return cells;
}

export function createSyntheticDrains(includeTrial = false) {
  const points = includeTrial ? BASE_DRAIN_POINTS.concat(TRIAL_DRAIN_POINTS) : BASE_DRAIN_POINTS;
  return points.map((point, index) => ({
    id: index < BASE_DRAIN_POINTS.length ? "existing-synthetic-" + (index + 1) : "trial-synthetic-" + (index + 1 - BASE_DRAIN_POINTS.length),
    x: point[0],
    y: point[1],
    capacityM3s: 0.008,
    kind: index < BASE_DRAIN_POINTS.length ? "synthetic baseline inlet" : "virtual scenario inlet",
    provenance: ASSET_PROVENANCE,
  }));
}

export function applyDrainageInterventions(baseDrains, { addedInlets = [], blockedInletIds = [], blockageFraction = 1 } = {}) {
  const blockedSet = new Set(Array.isArray(blockedInletIds) ? blockedInletIds : []);
  const rawFraction = Number(blockageFraction);
  const fraction = Number.isFinite(rawFraction) ? Math.min(1, Math.max(0, rawFraction)) : 1;
  const normalizedBase = (Array.isArray(baseDrains) ? baseDrains : []).map((drain) => {
    const baseCap = Number.isFinite(drain.capacityM3s) ? drain.capacityM3s : 0.008;
    if (!blockedSet.has(drain.id) || fraction <= 0) return { ...drain };
    const effectiveCap = Number((baseCap * (1 - fraction)).toFixed(6));
    return {
      ...drain,
      capacityM3s: effectiveCap,
      baselineCapacityM3s: baseCap,
      blockageFraction: fraction,
      kind: fraction >= 0.999 ? "blocked synthetic inlet" : "derated synthetic inlet",
    };
  });
  const extras = (Array.isArray(addedInlets) ? addedInlets : []).map((inlet, index) => {
    const x = Number(inlet.x);
    const y = Number(inlet.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const rawCap = Number(inlet.capacityM3s);
    return {
      id: typeof inlet.id === "string" && inlet.id.trim() ? inlet.id.trim() : "custom-virtual-" + (index + 1),
      x: Math.max(-124, Math.min(124, Number(x.toFixed(1)))),
      y: Math.max(-124, Math.min(124, Number(y.toFixed(1)))),
      capacityM3s: Number.isFinite(rawCap) && rawCap > 0 ? Math.min(0.1, Number(rawCap.toFixed(6))) : 0.008,
      kind: "virtual scenario inlet",
      provenance: ASSET_PROVENANCE,
    };
  }).filter(Boolean);
  return normalizedBase.concat(extras);
}

export function worldToCell(x, y) {
  const col = Math.max(0, Math.min(STUDY.cols - 1, Math.floor((x + STUDY.extentM / 2) / STUDY.cellSizeM)));
  const row = Math.max(0, Math.min(STUDY.rows - 1, Math.floor((y + STUDY.extentM / 2) / STUDY.cellSizeM)));
  return row * STUDY.cols + col;
}

function orientation(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function onSegment(a, b, point) {
  return point[0] >= Math.min(a[0], b[0]) - 1e-8
    && point[0] <= Math.max(a[0], b[0]) + 1e-8
    && point[1] >= Math.min(a[1], b[1]) - 1e-8
    && point[1] <= Math.max(a[1], b[1]) + 1e-8;
}

function segmentsIntersect(a, b, c, d) {
  const first = orientation(a, b, c);
  const second = orientation(a, b, d);
  const third = orientation(c, d, a);
  const fourth = orientation(c, d, b);
  if (((first > 0 && second < 0) || (first < 0 && second > 0))
      && ((third > 0 && fourth < 0) || (third < 0 && fourth > 0))) return true;
  if (Math.abs(first) < 1e-8 && onSegment(a, b, c)) return true;
  if (Math.abs(second) < 1e-8 && onSegment(a, b, d)) return true;
  if (Math.abs(third) < 1e-8 && onSegment(c, d, a)) return true;
  if (Math.abs(fourth) < 1e-8 && onSegment(c, d, b)) return true;
  return false;
}

function pointInPolygon(point, polygon) {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const a = polygon[index];
    const b = polygon[previous];
    const crosses = (a[1] > point[1]) !== (b[1] > point[1])
      && point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1] || 1e-12) + a[0];
    if (crosses) inside = !inside;
  }
  return inside;
}

function segmentIntersectsPolygon(a, b, polygon) {
  if (pointInPolygon(a, polygon) || pointInPolygon(b, polygon)) return true;
  for (let index = 0; index < polygon.length; index += 1) {
    if (segmentsIntersect(a, b, polygon[index], polygon[(index + 1) % polygon.length])) return true;
  }
  return false;
}

export function checkExcavation({ x, y, widthM, lengthM, depthM, angleDeg = 0 }, assets = SYNTHETIC_UTILITIES) {
  const corners = orientedExcavationFootprint({ x, y, widthM, lengthM, angleDeg });
  const expandedFootprint = orientedExcavationFootprint({ x, y, widthM: widthM + 4, lengthM: lengthM + 4, angleDeg });
  const direct = [];
  const nearby = [];

  for (const asset of assets) {
    const verticalOverlap = asset.depthTopM <= depthM;
    if (!verticalOverlap) continue;
    let crosses = false;
    let near = false;
    for (let index = 0; index < asset.coordinates.length - 1; index += 1) {
      const a = asset.coordinates[index];
      const b = asset.coordinates[index + 1];
      if (segmentIntersectsPolygon(a, b, corners)) crosses = true;
      else if (segmentIntersectsPolygon(a, b, expandedFootprint)) near = true;
    }
    if (crosses) direct.push(asset);
    else if (near) nearby.push(asset);
  }

  return {
    footprint: corners,
    direct,
    nearby,
    status: direct.length ? "potential-conflict" : nearby.length ? "nearby" : "no-recorded-conflict",
    limits: [
      "Only the synthetic asset lines in this prototype were checked.",
      "Unmapped utilities, foundations, soil, groundwater and tree roots are unknown.",
      "A clear result is not evidence that excavation is safe.",
    ],
  };
}

function getNeighbors(index) {
  const row = Math.floor(index / STUDY.cols);
  const col = index % STUDY.cols;
  const result = [];
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      if (dx === 0 && dy === 0) continue;
      const nextCol = col + dx;
      const nextRow = row + dy;
      if (nextCol < 0 || nextCol >= STUDY.cols || nextRow < 0 || nextRow >= STUDY.rows) continue;
      result.push({
        index: nextRow * STUDY.cols + nextCol,
        distanceM: STUDY.cellSizeM * (dx && dy ? Math.SQRT2 : 1),
      });
    }
  }
  return result;
}

function makeDrainCapacity(cells, drains, dtSeconds) {
  const capacityByCell = new Float64Array(cells.length);
  for (const drain of drains) {
    capacityByCell[worldToCell(drain.x, drain.y)] += drain.capacityM3s * dtSeconds;
  }
  return capacityByCell;
}

function frameMetrics(depths, cells, areaM2) {
  let maxDepthM = 0;
  let storedVolumeM3 = 0;
  let affectedCells = 0;
  for (let index = 0; index < depths.length; index += 1) {
    const depth = depths[index];
    if (depth > maxDepthM) maxDepthM = depth;
    if (depth >= 0.05) affectedCells += 1;
    storedVolumeM3 += depth * areaM2;
  }
  return {
    maxDepthM,
    affectedAreaM2: affectedCells * areaM2,
    storedVolumeM3,
  };
}

export function simulateRainfall({
  rainfallMm,
  durationHours,
  cells = createSyntheticGrid(),
  drains = createSyntheticDrains(false),
  timeStepMinutes = 5,
  rainfallPattern = "uniform",
  hyetographWeights = RAINFALL_PATTERNS[rainfallPattern]?.weights,
}) {
  if (!Number.isFinite(rainfallMm) || rainfallMm < 0 || rainfallMm > 500) throw new RangeError("Rainfall must be between 0 and 500 mm.");
  if (!Number.isFinite(durationHours) || durationHours <= 0 || durationHours > 24) throw new RangeError("Duration must be greater than 0 and at most 24 hours.");
  if (!Number.isFinite(timeStepMinutes) || timeStepMinutes <= 0) throw new RangeError("Time step must be positive.");
  if (cells.length !== STUDY.cols * STUDY.rows) throw new RangeError("The model requires a complete synthetic grid.");
  if (!Array.isArray(hyetographWeights) || hyetographWeights.length !== 6
      || hyetographWeights.some((weight) => !Number.isFinite(weight) || weight < 0)
      || hyetographWeights.reduce((sum, weight) => sum + weight, 0) <= 0) {
    throw new RangeError("The rainfall pattern requires six non-negative interval weights with a positive sum.");
  }

  const areaM2 = STUDY.cellSizeM * STUDY.cellSizeM;
  const durationSeconds = durationHours * 3600;
  const intervalSeconds = durationSeconds / hyetographWeights.length;
  const totalPatternWeight = hyetographWeights.reduce((sum, weight) => sum + weight, 0);
  const patternIntegral = intervalSeconds * totalPatternWeight;
  const steps = Math.ceil(durationSeconds / (timeStepMinutes * 60));
  const depths = new Float64Array(cells.length);
  const neighbors = cells.map((_, index) => getNeighbors(index));
  const frames = [{ minute: 0, depths: Float32Array.from(depths) }];
  let rainfallVolumeM3 = 0;
  let infiltrationVolumeM3 = 0;
  let drainedVolumeM3 = 0;
  let peakDepthM = 0;
  let peakAffectedAreaM2 = 0;
  const requestedDrains = drains.length;

  for (let step = 0; step < steps; step += 1) {
    const elapsed = step * timeStepMinutes * 60;
    const dtSeconds = Math.min(timeStepMinutes * 60, durationSeconds - elapsed);
    const dtHours = dtSeconds / 3600;
    const intervalEnd = elapsed + dtSeconds;
    let weightedSeconds = 0;
    for (let interval = 0; interval < hyetographWeights.length; interval += 1) {
      const blockStart = interval * intervalSeconds;
      const blockEnd = blockStart + intervalSeconds;
      const overlap = Math.max(0, Math.min(intervalEnd, blockEnd) - Math.max(elapsed, blockStart));
      weightedSeconds += overlap * hyetographWeights[interval];
    }
    const rainDepthM = rainfallMm / 1000 * weightedSeconds / patternIntegral;
    const capacityByCell = makeDrainCapacity(cells, drains, dtSeconds);
    rainfallVolumeM3 += rainDepthM * cells.length * areaM2;

    for (let index = 0; index < cells.length; index += 1) {
      const rainVolume = rainDepthM * areaM2;
      let volume = depths[index] * areaM2 + rainVolume;
      const infiltrationCapacityM = cells[index].infiltrationMmHr / 1000 * dtHours;
      const infiltration = Math.min(volume, infiltrationCapacityM * areaM2);
      volume -= infiltration;
      infiltrationVolumeM3 += infiltration;
      const drainOutflow = Math.min(volume, capacityByCell[index]);
      volume -= drainOutflow;
      drainedVolumeM3 += drainOutflow;
      depths[index] = volume / areaM2;
    }

    const deltaVolume = new Float64Array(cells.length);
    for (let index = 0; index < cells.length; index += 1) {
      const depthM = depths[index];
      if (depthM < 0.0001) continue;
      const sourceSurfaceM = cells[index].elevationM + depthM;
      const downhill = [];
      let totalSlope = 0;
      let maxSlope = 0;
      for (const neighbor of neighbors[index]) {
        const neighborSurfaceM = cells[neighbor.index].elevationM + depths[neighbor.index];
        const slope = (sourceSurfaceM - neighborSurfaceM) / neighbor.distanceM;
        if (slope <= 0) continue;
        downhill.push({ ...neighbor, slope });
        totalSlope += slope;
        if (slope > maxSlope) maxSlope = slope;
      }
      if (!downhill.length || totalSlope <= 0) continue;

      const roughness = cells[index].roughness;
      const velocityMps = Math.pow(depthM, 2 / 3) * Math.sqrt(maxSlope) / roughness;
      const theoreticalOutflowM3 = velocityMps * depthM * STUDY.cellSizeM * dtSeconds;
      const availableM3 = depthM * areaM2;
      const movedM3 = Math.min(availableM3 * 0.3, theoreticalOutflowM3);
      if (movedM3 <= 0) continue;
      deltaVolume[index] -= movedM3;
      for (const neighbor of downhill) {
        deltaVolume[neighbor.index] += movedM3 * neighbor.slope / totalSlope;
      }
    }

    for (let index = 0; index < cells.length; index += 1) {
      depths[index] = Math.max(0, depths[index] + deltaVolume[index] / areaM2);
    }
    const metrics = frameMetrics(depths, cells, areaM2);
    peakDepthM = Math.max(peakDepthM, metrics.maxDepthM);
    peakAffectedAreaM2 = Math.max(peakAffectedAreaM2, metrics.affectedAreaM2);
    frames.push({ minute: Math.min((step + 1) * timeStepMinutes, durationHours * 60), depths: Float32Array.from(depths) });
  }

  const final = frameMetrics(depths, cells, areaM2);
  const massBalanceErrorM3 = rainfallVolumeM3 - infiltrationVolumeM3 - drainedVolumeM3 - final.storedVolumeM3;
  return {
    rainfallMm,
    intensityMmHr: rainfallMm / durationHours,
    rainfallPattern,
    hyetographWeights: [...hyetographWeights],
    durationHours,
    timeStepMinutes,
    steps,
    frames,
    final,
    metrics: {
      peakDepthM,
      peakAffectedAreaM2,
      rainfallVolumeM3,
      infiltrationVolumeM3,
      drainedVolumeM3,
      storedVolumeM3: final.storedVolumeM3,
      massBalanceErrorM3,
      drainCount: requestedDrains,
      thresholdDepthM: 0.05,
    },
    model: {
      name: "Synthetic grid runoff screening model",
      resolutionM: STUDY.cellSizeM,
      boundaryCondition: "Closed synthetic domain; no external inflow or outflow",
      rainfallDistribution: "Uniform over space; user-selected six-interval temporal hyetograph",
      infiltration: "Fixed synthetic per-cell rate; no soil calibration",
      drainage: "Capacity sink at synthetic inlet cells; no network hydraulics",
      flow: "Coarse explicit Manning-style surface routing; no 2D shallow-water solver",
    },
  };
}

export function formatDepth(depthM) {
  if (depthM < 0.01) return "< 1 cm";
  return Math.round(depthM * 100) + " cm";
}
