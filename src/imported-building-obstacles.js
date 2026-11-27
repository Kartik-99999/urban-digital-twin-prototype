import { STUDY } from "./model.js";
import { createWgs84EnuFrame } from "./geodesy.js";
import { assertReviewedGeoJsonImport } from "./geospatial-import.js";

const STUDY_FRAME = createWgs84EnuFrame({
  longitudeDeg: STUDY.centerLon,
  latitudeDeg: STUDY.centerLat,
  ellipsoidHeightM: 0,
});

const COLLISION_BOUNDARY_MARGIN_M = 25;
const MIN_OUTER_AREA_M2 = 0.25;
const MIN_HOLE_AREA_M2 = 0.05;
const MAX_IMPORTED_BUILDING_OBSTACLES = 1000;
const MAX_RING_VERTICES = 512;
const MAX_TOTAL_IMPORTED_VERTICES = 20_000;
const MAX_SEGMENT_CHECKS = 500_000;
const CAMERA_ELEVATED_CLEARANCE_M = 3.0;

function ringSignedArea(ring) {
  let twiceArea = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const [x1, y1] = ring[index];
    const [x2, y2] = ring[(index + 1) % ring.length];
    twiceArea += x1 * y2 - x2 * y1;
  }
  return twiceArea * 0.5;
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

function segmentsCrossOrTouch(a, b, c, d) {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  if (((o1 > 1e-9 && o2 < -1e-9) || (o1 < -1e-9 && o2 > 1e-9))
      && ((o3 > 1e-9 && o4 < -1e-9) || (o3 < -1e-9 && o4 > 1e-9))) {
    return true;
  }
  if (Math.abs(o1) <= 1e-9 && onSegment(a, b, c)) return true;
  if (Math.abs(o2) <= 1e-9 && onSegment(a, b, d)) return true;
  if (Math.abs(o3) <= 1e-9 && onSegment(c, d, a)) return true;
  if (Math.abs(o4) <= 1e-9 && onSegment(c, d, b)) return true;
  return false;
}

function pointInRing(point, ring) {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const a = ring[index];
    const b = ring[previous];
    const crosses = (a[1] > point[1]) !== (b[1] > point[1])
      && point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1] || 1e-12) + a[0];
    if (crosses) inside = !inside;
  }
  return inside;
}

function ringSelfIntersects(ring, budget) {
  const n = ring.length;
  for (let i = 0; i < n; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    for (let j = i + 2; j < n; j += 1) {
      if (i === 0 && j === n - 1) continue;
      budget.checks += 1;
      if (budget.checks > MAX_SEGMENT_CHECKS) return "budget-exceeded";
      const c = ring[j];
      const d = ring[(j + 1) % n];
      if (segmentsCrossOrTouch(a, b, c, d)) return true;
    }
  }
  return false;
}

function ringsCross(ringA, ringB, budget) {
  for (let i = 0; i < ringA.length; i += 1) {
    const a = ringA[i];
    const b = ringA[(i + 1) % ringA.length];
    for (let j = 0; j < ringB.length; j += 1) {
      budget.checks += 1;
      if (budget.checks > MAX_SEGMENT_CHECKS) return "budget-exceeded";
      const c = ringB[j];
      const d = ringB[(j + 1) % ringB.length];
      if (segmentsCrossOrTouch(a, b, c, d)) return true;
    }
  }
  return false;
}

function toLocalOpenRing(rawRing) {
  if (!Array.isArray(rawRing) || rawRing.length < 4) return null;
  const open = rawRing.slice(0, -1);
  const local = [];
  for (const position of open) {
    if (!Array.isArray(position) || position.length < 2) return null;
    const enu = STUDY_FRAME.geographicToEnu(position[0], position[1]);
    if (!Number.isFinite(enu.eastM) || !Number.isFinite(enu.northM)) return null;
    if (local.length > 0) {
      const prev = local.at(-1);
      if (Math.hypot(enu.eastM - prev[0], enu.northM - prev[1]) < 1e-6) continue;
    }
    local.push([enu.eastM, enu.northM]);
  }
  if (local.length > 1 && Math.hypot(local[0][0] - local.at(-1)[0], local[0][1] - local.at(-1)[1]) < 1e-6) {
    local.pop();
  }
  if (local.length < 3 || local.length > MAX_RING_VERTICES) return null;
  return local;
}

function ringBounds(ring) {
  let minEastM = Infinity;
  let maxEastM = -Infinity;
  let minNorthM = Infinity;
  let maxNorthM = -Infinity;
  for (const [eastM, northM] of ring) {
    if (eastM < minEastM) minEastM = eastM;
    if (eastM > maxEastM) maxEastM = eastM;
    if (northM < minNorthM) minNorthM = northM;
    if (northM > maxNorthM) maxNorthM = northM;
  }
  return { minEastM, maxEastM, minNorthM, maxNorthM };
}

function isBuildingFeature(feature, layerMetadata) {
  const type = feature?.geometry?.type;
  if (type !== "Polygon" && type !== "MultiPolygon") return false;
  const featureClass = feature.properties?.feature_class;
  if (typeof featureClass === "string" && featureClass !== "building-footprint") return false;
  return featureClass === "building-footprint" || layerMetadata.assetCategory === "buildings";
}

function validateAndBuildPolygonObstacle(rawRings, feature, metadata, budget, vertexCounter) {
  if (!Array.isArray(rawRings) || rawRings.length === 0) return { reason: "invalid-geometry" };
  const outer = toLocalOpenRing(rawRings[0]);
  if (!outer) return { reason: "invalid-geometry" };

  let polygonVertices = outer.length;
  if (vertexCounter.total + polygonVertices > MAX_TOTAL_IMPORTED_VERTICES) {
    return { reason: "vertex-budget" };
  }

  const bounds = ringBounds(outer);
  const collisionHalfExtent = STUDY.extentM / 2 + COLLISION_BOUNDARY_MARGIN_M;
  if (bounds.maxEastM < -collisionHalfExtent || bounds.minEastM > collisionHalfExtent
      || bounds.maxNorthM < -collisionHalfExtent || bounds.minNorthM > collisionHalfExtent) {
    return { reason: "out-of-bounds" };
  }

  if (Math.abs(ringSignedArea(outer)) < MIN_OUTER_AREA_M2) return { reason: "invalid-geometry" };
  const outerSelf = ringSelfIntersects(outer, budget);
  if (outerSelf === "budget-exceeded") return { reason: "topology-budget" };
  if (outerSelf) return { reason: "invalid-geometry" };

  const validatedRings = [outer];
  for (let index = 1; index < rawRings.length; index += 1) {
    const hole = toLocalOpenRing(rawRings[index]);
    if (!hole) return { reason: "invalid-geometry" };
    polygonVertices += hole.length;
    if (vertexCounter.total + polygonVertices > MAX_TOTAL_IMPORTED_VERTICES) {
      return { reason: "vertex-budget" };
    }
    if (Math.abs(ringSignedArea(hole)) < MIN_HOLE_AREA_M2) return { reason: "invalid-geometry" };
    const holeSelf = ringSelfIntersects(hole, budget);
    if (holeSelf === "budget-exceeded") return { reason: "topology-budget" };
    if (holeSelf) return { reason: "invalid-geometry" };
    const crossesOuter = ringsCross(hole, outer, budget);
    if (crossesOuter === "budget-exceeded") return { reason: "topology-budget" };
    if (crossesOuter || !pointInRing(hole[0], outer)) return { reason: "invalid-geometry" };
    for (let prior = 1; prior < validatedRings.length; prior += 1) {
      const crossesHole = ringsCross(hole, validatedRings[prior], budget);
      if (crossesHole === "budget-exceeded") return { reason: "topology-budget" };
      if (crossesHole) return { reason: "invalid-geometry" };
    }
    validatedRings.push(hole);
  }

  vertexCounter.total += polygonVertices;
  const baseHeightM = Number.isFinite(feature.properties?.visual_base_height_m)
    ? feature.properties.visual_base_height_m
    : null;
  const topHeightM = Number.isFinite(feature.properties?.visual_top_height_m)
    ? feature.properties.visual_top_height_m
    : null;

  return {
    obstacle: Object.freeze({
      kind: "polygon",
      rings: Object.freeze(
        validatedRings.map((ring) => Object.freeze(ring.map(([eastM, northM]) => Object.freeze([eastM, northM])))),
      ),
      bounds: Object.freeze(bounds),
      provenance: Object.freeze({
        sourceClass: "unverified-user-import",
        layerId: metadata.id,
        sourceContentSha256: metadata.sourceContentSha256,
        assetCategory: metadata.assetCategory,
        featureClass: feature.properties?.feature_class ?? null,
        visualBaseHeightM: baseHeightM,
        visualTopHeightM: topHeightM,
      }),
    }),
  };
}

/**
 * Extract bounded, validated 2D navigation obstacles from a reviewed local import.
 * Imported geometry remains unverified user data and is kept strictly separate
 * from synthetic obstacles and scientific model inputs.
 */
export function extractReviewedBuildingObstacles(importRecord) {
  assertReviewedGeoJsonImport(importRecord);
  const { metadata, geojson } = importRecord;
  if (metadata.coordinateReferenceSystem !== "OGC:CRS84") {
    throw new TypeError("Building navigation obstacles require OGC:CRS84 coordinates.");
  }

  const obstacles = [];
  const budget = { checks: 0 };
  const vertexCounter = { total: 0 };
  let skippedNonBuildingFeatures = 0;
  let skippedElevatedStructures = 0;
  let skippedOutOfBounds = 0;
  let skippedInvalidGeometry = 0;
  let cappedObstacles = 0;

  for (const feature of geojson.features) {
    if (!isBuildingFeature(feature, metadata)) {
      skippedNonBuildingFeatures += 1;
      continue;
    }
    const baseHeightM = feature.properties?.visual_base_height_m;
    if (Number.isFinite(baseHeightM) && baseHeightM >= CAMERA_ELEVATED_CLEARANCE_M) {
      skippedElevatedStructures += 1;
      continue;
    }

    const polygons = feature.geometry.type === "Polygon"
      ? [feature.geometry.coordinates]
      : feature.geometry.coordinates;

    for (const rawRings of polygons) {
      if (obstacles.length >= MAX_IMPORTED_BUILDING_OBSTACLES) {
        cappedObstacles += 1;
        continue;
      }
      const built = validateAndBuildPolygonObstacle(rawRings, feature, metadata, budget, vertexCounter);
      if (built.obstacle) {
        obstacles.push(built.obstacle);
      } else if (built.reason === "out-of-bounds") {
        skippedOutOfBounds += 1;
      } else if (built.reason === "vertex-budget" || built.reason === "topology-budget") {
        cappedObstacles += 1;
      } else {
        skippedInvalidGeometry += 1;
      }
    }
  }

  return Object.freeze({
    layerId: metadata.id,
    sourceContentSha256: metadata.sourceContentSha256,
    obstacles: Object.freeze(obstacles),
    summary: Object.freeze({
      totalFeatures: geojson.features.length,
      importedPolygons: obstacles.length,
      skippedNonBuildingFeatures,
      skippedElevatedStructures,
      skippedOutOfBounds,
      skippedInvalidGeometry,
      cappedObstacles,
      totalVertices: vertexCounter.total,
    }),
  });
}

export const IMPORTED_BUILDING_OBSTACLE_LIMITS = Object.freeze({
  collisionBoundaryMarginM: COLLISION_BOUNDARY_MARGIN_M,
  minOuterAreaM2: MIN_OUTER_AREA_M2,
  minHoleAreaM2: MIN_HOLE_AREA_M2,
  maxImportedBuildingObstacles: MAX_IMPORTED_BUILDING_OBSTACLES,
  maxRingVertices: MAX_RING_VERTICES,
  maxTotalImportedVertices: MAX_TOTAL_IMPORTED_VERTICES,
  maxSegmentChecks: MAX_SEGMENT_CHECKS,
  cameraElevatedClearanceM: CAMERA_ELEVATED_CLEARANCE_M,
});
