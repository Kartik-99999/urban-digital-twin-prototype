import { STUDY, SYNTHETIC_ROAD_CORRIDORS } from "./model.js";

export const STREETSCAPE_PROVENANCE = Object.freeze({
  status: "synthetic-decorative",
  source: "Deterministic prototype streetscape generator",
  accuracy: "Illustrative display geometry only; not surveyed street infrastructure",
  verified: false,
  simulationExcluded: true,
});

export const PLAYBACK_SPEED_OPTIONS = Object.freeze([0.5, 1, 2, 4]);
export const BASE_PLAYBACK_INTERVAL_MS = 360;

export function playbackIntervalMs(speedMultiplier = 1) {
  if (typeof speedMultiplier !== "number" || !Number.isFinite(speedMultiplier) || speedMultiplier <= 0) {
    throw new RangeError("Playback speed multiplier must be a finite positive number.");
  }
  const clamped = Math.min(8, Math.max(0.25, speedMultiplier));
  return Math.max(45, Math.round(BASE_PLAYBACK_INTERVAL_MS / clamped));
}

function pointInsideBuildingWithMargin(x, y, building, marginM = 1.6) {
  const halfW = (building.widthM || 0) / 2 + marginM;
  const halfL = (building.lengthM || 0) / 2 + marginM;
  return Math.abs(x - building.x) <= halfW && Math.abs(y - building.y) <= halfL;
}

function pointNearAnyCorridor(x, y, corridors, extraMarginM = 0) {
  for (const corridor of corridors) {
    const [a, b] = corridor.coordinates;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const lenSq = dx * dx + dy * dy;
    if (lenSq <= 0) continue;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / lenSq));
    const px = a[0] + t * dx;
    const py = a[1] + t * dy;
    const dist = Math.hypot(x - px, y - py);
    if (dist < (corridor.widthM / 2) + extraMarginM) return true;
  }
  return false;
}

function ribbonPolygon(start, end, widthM, extentHalfM) {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const length = Math.hypot(dx, dy);
  if (length <= 0) return null;
  const nx = -dy / length;
  const ny = dx / length;
  const hw = widthM / 2;
  const clip = (val) => Math.max(-extentHalfM, Math.min(extentHalfM, val));
  return Object.freeze([
    Object.freeze([clip(start[0] + nx * hw), clip(start[1] + ny * hw)]),
    Object.freeze([clip(end[0] + nx * hw), clip(end[1] + ny * hw)]),
    Object.freeze([clip(end[0] - nx * hw), clip(end[1] - ny * hw)]),
    Object.freeze([clip(start[0] - nx * hw), clip(start[1] - ny * hw)]),
  ]);
}

function lineIntersection(a1, a2, b1, b2) {
  const dax = a2[0] - a1[0];
  const day = a2[1] - a1[1];
  const dbx = b2[0] - b1[0];
  const dby = b2[1] - b1[1];
  const denom = dax * dby - day * dbx;
  if (Math.abs(denom) < 1e-9) return null;
  const t = ((b1[0] - a1[0]) * dby - (b1[1] - a1[1]) * dbx) / denom;
  const u = ((b1[0] - a1[0]) * day - (b1[1] - a1[1]) * dax) / denom;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return [a1[0] + t * dax, a1[1] + t * day];
}

function blendHex(hexA, hexB, factor) {
  const t = Math.max(0, Math.min(1, factor));
  const parse = (hex) => [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
  const a = parse(hexA);
  const b = parse(hexB);
  return "#" + [0, 1, 2].map((index) => {
    const channel = Math.round(a[index] + (b[index] - a[index]) * t);
    return channel.toString(16).padStart(2, "0");
  }).join("");
}

/**
 * Generate a deterministic, synthetic neighborhood streetscape layer grounded on
 * SYNTHETIC_ROAD_CORRIDORS with carriageways, flanking sidewalks, intersections,
 * street trees, light poles, and decorative vehicle lanes kept clear of buildings.
 */
export function createSyntheticStreetscape({
  corridors = SYNTHETIC_ROAD_CORRIDORS,
  buildings = [],
  extentM = STUDY.extentM,
} = {}) {
  const halfExtent = extentM / 2;
  const sidewalkWidthM = 2.4;
  const sidewalks = [];
  const carriageways = [];
  const laneMarkings = [];
  const intersections = [];
  const crosswalks = [];
  const trees = [];
  const streetlights = [];
  const vehicles = [];

  for (const corridor of corridors) {
    const [start, end] = corridor.coordinates;
    const roadPoly = ribbonPolygon(start, end, corridor.widthM, halfExtent);
    const walkPoly = ribbonPolygon(start, end, corridor.widthM + sidewalkWidthM * 2, halfExtent);
    if (walkPoly) {
      sidewalks.push(Object.freeze({
        id: `${corridor.id}-sidewalk`,
        corridorId: corridor.id,
        polygon: walkPoly,
        provenance: STREETSCAPE_PROVENANCE,
      }));
    }
    if (roadPoly) {
      carriageways.push(Object.freeze({
        id: `${corridor.id}-road`,
        corridorId: corridor.id,
        widthM: corridor.widthM,
        coordinates: corridor.coordinates,
        polygon: roadPoly,
        provenance: STREETSCAPE_PROVENANCE,
      }));
    }

    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const length = Math.hypot(dx, dy);
    if (length <= 0) continue;
    const ux = dx / length;
    const uy = dy / length;
    for (let dist = 12; dist <= length - 12; dist += 16) {
      const s0 = dist;
      const s1 = Math.min(length - 8, dist + 7);
      laneMarkings.push(Object.freeze([
        Object.freeze([start[0] + ux * s0, start[1] + uy * s0]),
        Object.freeze([start[0] + ux * s1, start[1] + uy * s1]),
      ]));
    }
  }

  for (let i = 0; i < corridors.length; i += 1) {
    for (let j = i + 1; j < corridors.length; j += 1) {
      const cA = corridors[i];
      const cB = corridors[j];
      const hit = lineIntersection(cA.coordinates[0], cA.coordinates[1], cB.coordinates[0], cB.coordinates[1]);
      if (!hit) continue;
      const boxHalfW = Math.max(cA.widthM, cB.widthM) / 2;
      const boxHalfH = Math.min(cA.widthM, cB.widthM) / 2 + 1;
      intersections.push(Object.freeze({
        id: `junction-${cA.id}-${cB.id}`,
        eastM: hit[0],
        northM: hit[1],
        radiusM: Math.max(cA.widthM, cB.widthM) / 2 + 2.5,
      }));
      const armOffset = boxHalfW + 1.8;
      for (const [ox, oy, horizontal] of [
        [-armOffset, 0, false],
        [armOffset, 0, false],
        [0, -boxHalfH - 1.5, true],
        [0, boxHalfH + 1.5, true],
      ]) {
        for (let stripe = -2; stripe <= 2; stripe += 1) {
          const offset = stripe * 1.9;
          const p1 = horizontal ? [hit[0] + offset, hit[1] + oy - 0.9] : [hit[0] + ox - 0.9, hit[1] + offset];
          const p2 = horizontal ? [hit[0] + offset, hit[1] + oy + 0.9] : [hit[0] + ox + 0.9, hit[1] + offset];
          crosswalks.push(Object.freeze([Object.freeze(p1), Object.freeze(p2)]));
        }
      }
    }
  }

  const clearForFurniture = (x, y, marginBuildingM = 1.6) => {
    if (Math.abs(x) > halfExtent - 2 || Math.abs(y) > halfExtent - 2) return false;
    if (intersections.some((junc) => Math.hypot(x - junc.eastM, y - junc.northM) < junc.radiusM + 1.5)) return false;
    if (pointNearAnyCorridor(x, y, corridors, 0.45)) return false;
    return !buildings.some((bldg) => pointInsideBuildingWithMargin(x, y, bldg, marginBuildingM));
  };

  for (const corridor of corridors) {
    const [start, end] = corridor.coordinates;
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const length = Math.hypot(dx, dy);
    if (length <= 0) continue;
    const ux = dx / length;
    const uy = dy / length;
    const nx = -uy;
    const ny = ux;
    const poleOffset = corridor.widthM / 2 + 1.05;
    const treeOffset = corridor.widthM / 2 + 1.65;

    for (let dist = 16; dist <= length - 16; dist += 42) {
      for (const side of [-1, 1]) {
        const px = Number((start[0] + ux * dist + nx * poleOffset * side).toFixed(1));
        const py = Number((start[1] + uy * dist + ny * poleOffset * side).toFixed(1));
        if (!clearForFurniture(px, py, 1.1)) continue;
        streetlights.push(Object.freeze({
          id: `${corridor.id}-light-${side > 0 ? "p" : "n"}-${dist}`,
          x: px,
          y: py,
          heightM: 6.4,
          armHeadingX: Number((-nx * side).toFixed(3)),
          armHeadingY: Number((-ny * side).toFixed(3)),
          provenance: STREETSCAPE_PROVENANCE,
        }));
      }
    }

    for (let dist = 26; dist <= length - 20; dist += 34) {
      for (const side of [-1, 1]) {
        const tx = Number((start[0] + ux * dist + nx * treeOffset * side).toFixed(1));
        const ty = Number((start[1] + uy * dist + ny * treeOffset * side).toFixed(1));
        if (!clearForFurniture(tx, ty, 2.0)) continue;
        const seed = Math.abs(Math.round(tx * 13 + ty * 7));
        trees.push(Object.freeze({
          id: `${corridor.id}-tree-${side > 0 ? "p" : "n"}-${dist}`,
          x: tx,
          y: ty,
          trunkHeightM: 2.2 + (seed % 3) * 0.4,
          canopyRadiusM: 2.3 + (seed % 4) * 0.35,
          canopyHeightM: 5.2 + (seed % 4) * 0.65,
          color: seed % 2 === 0 ? "#4d7858" : "#5a8762",
          provenance: STREETSCAPE_PROVENANCE,
        }));
      }
    }
  }

  const pocketGroves = [
    [-106, -98], [-58, -98], [66, -96], [104, 48], [-18, 96], [-108, 72],
  ];
  pocketGroves.forEach(([gx, gy], index) => {
    if (!clearForFurniture(gx, gy, 2.5)) return;
    trees.push(Object.freeze({
      id: `pocket-tree-${index + 1}`,
      x: gx,
      y: gy,
      trunkHeightM: 2.6,
      canopyRadiusM: 3.1,
      canopyHeightM: 6.4,
      color: index % 2 === 0 ? "#4c7959" : "#5b8963",
      provenance: STREETSCAPE_PROVENANCE,
    }));
  });

  const palette = ["#8cc7be", "#d8dfda", "#e5c17d", "#b8cde0"];
  corridors.forEach((corridor, corridorIndex) => {
    const [start, end] = corridor.coordinates;
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const length = Math.hypot(dx, dy);
    if (length <= 0) return;
    const ux = dx / length;
    const uy = dy / length;
    const nx = -uy;
    const ny = ux;
    const laneOffset = Math.max(1.8, Math.min(2.6, corridor.widthM * 0.2));
    for (const dir of [1, -1]) {
      vehicles.push(Object.freeze({
        id: `${corridor.id}-veh-${dir > 0 ? "fwd" : "rev"}`,
        corridorId: corridor.id,
        start,
        end,
        ux,
        uy,
        nx,
        ny,
        lengthM: length,
        laneOffsetM: laneOffset * dir,
        direction: dir,
        initialOffsetM: (corridorIndex * 43 + (dir > 0 ? 18 : 112)) % length,
        speedMps: 5.8 + (corridorIndex % 3) * 1.1,
        color: palette[(corridorIndex * 2 + (dir > 0 ? 0 : 1)) % palette.length],
        provenance: STREETSCAPE_PROVENANCE,
      }));
    }
  });

  return Object.freeze({
    provenance: STREETSCAPE_PROVENANCE,
    sidewalks: Object.freeze(sidewalks),
    carriageways: Object.freeze(carriageways),
    laneMarkings: Object.freeze(laneMarkings),
    intersections: Object.freeze(intersections),
    crosswalks: Object.freeze(crosswalks),
    trees: Object.freeze(trees),
    streetlights: Object.freeze(streetlights),
    vehicles: Object.freeze(vehicles),
  });
}

/**
 * Sample purely illustrative decorative vehicle coordinates along road lanes.
 * Does not enter collision or simulation calculations.
 */
export function sampleDecorativeVehiclePoses(streetscape, elapsedSeconds = 0) {
  if (!streetscape?.vehicles || !Number.isFinite(elapsedSeconds) || elapsedSeconds < 0) {
    return Object.freeze([]);
  }
  return Object.freeze(streetscape.vehicles.map((veh) => {
    const traveled = (veh.initialOffsetM + elapsedSeconds * veh.speedMps * veh.direction) % veh.lengthM;
    const posAlong = traveled < 0 ? traveled + veh.lengthM : traveled;
    const x = veh.start[0] + veh.ux * posAlong + veh.nx * veh.laneOffsetM;
    const y = veh.start[1] + veh.uy * posAlong + veh.ny * veh.laneOffsetM;
    const headingRad = Math.atan2(veh.ux * veh.direction, veh.uy * veh.direction);
    return Object.freeze({
      id: veh.id,
      x: Number(x.toFixed(2)),
      y: Number(y.toFixed(2)),
      headingRad,
      color: veh.color,
    });
  }));
}

/**
 * Compute presentation-only surface wetness colors from scenario rain forcing and
 * displayed water frames without feeding back into hydraulic computations.
 */
export function computeSurfaceWetness({ rainfallIntensityMmHr = 0, result = null, frameIndex = 0, mode = "surface" } = {}) {
  const intensity = Number.isFinite(rainfallIntensityMmHr) && rainfallIntensityMmHr > 0 ? rainfallIntensityMmHr : 0;
  let frameMaxDepthM = 0;
  if (mode === "rainfall" && result?.frames?.[frameIndex]) {
    const depths = result.frames[frameIndex].waterDepthM || result.frames[frameIndex].depths || [];
    for (let index = 0; index < depths.length; index += 1) {
      if (depths[index] > frameMaxDepthM) frameMaxDepthM = depths[index];
    }
  }
  const rainFactor = Math.min(1, intensity / 45);
  const floodFactor = mode === "rainfall" ? Math.min(1, frameMaxDepthM / 0.12) : 0;
  const wetness = Number(Math.max(rainFactor, floodFactor * 0.85).toFixed(3));
  return Object.freeze({
    wetness,
    roadAsphaltHex: blendHex("#2d3632", "#172425", wetness),
    sidewalkHex: blendHex("#4d5952", "#35423d", wetness),
    sheenAlpha: Number((wetness * 0.34).toFixed(3)),
    provenance: "presentation-only; does not affect hydrological outputs",
  });
}

// Place a street-mode eye on a corridor centerline with room to look ahead.
export function nearestStreetEntrance(point, corridors, halfExtentM) {
  let nearest = null;
  let minimum = Infinity;
  for (const { coordinates: [start, end] } of corridors) {
    const dx = end[0] - start[0], dy = end[1] - start[1];
    const lengthSquared = dx*dx + dy*dy;
    if (lengthSquared === 0) continue;
    const projected = ((point.x - start[0])*dx + (point.y - start[1])*dy) / lengthSquared;
    const t = Math.max(0, Math.min(1, projected));
    const bound = coordinate => Math.max(-halfExtentM + 2, Math.min(halfExtentM - 2, coordinate));
    const position = { x: bound(start[0] + t*dx), y: bound(start[1] + t*dy) };
    const distance = Math.hypot(position.x - point.x, position.y - point.y);
    if (distance >= minimum) continue;
    minimum = distance;
    const sign = t > 0.5 ? -1 : 1;
    nearest = { position, headingRad: Math.atan2(sign * dx, sign * dy) };
  }
  return nearest;
}
