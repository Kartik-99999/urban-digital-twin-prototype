import { STUDY, SYNTHETIC_ROAD_CORRIDORS, SYNTHETIC_UTILITIES, checkExcavation } from "./model.js";
import { createWgs84EnuFrame } from "./geodesy.js";
import { assertReviewedGeoJsonImport, GEOGRAPHIC_REFERENCE_ONLY } from "./geospatial-import.js";
import { clipSegmentToExcavationFootprint, orientedExcavationFootprint } from "./excavation-geometry.js";
import { sampleSimulationFieldAtLocal } from "./simulation-result.js";

const STUDY_FRAME = createWgs84EnuFrame({
  longitudeDeg: STUDY.centerLon,
  latitudeDeg: STUDY.centerLat,
  ellipsoidHeightM: 0,
});

const SYNTHETIC_BUILDING_SETBACK_M = 2.0;
const UNKNOWN_IMPORT_HORIZONTAL_BUFFER_M = 5.0;
const MAX_IMPORTED_BUFFER_M = 50.0;

const INFRASTRUCTURE_CATEGORIES = new Set([
  "drainage",
  "sewer",
  "water-supply",
  "electricity",
  "telecommunications",
  "buildings",
  "unclassified",
  "other",
]);

function rectangleCorners({ x, y, widthM, lengthM, rotationRad = 0 }) {
  const cos = Math.cos(rotationRad);
  const sin = Math.sin(rotationRad);
  const hw = widthM / 2;
  const hl = lengthM / 2;
  return [
    [-hw, -hl],
    [hw, -hl],
    [hw, hl],
    [-hw, hl],
  ].map(([le, ln]) => [
    x + le * cos - ln * sin,
    y + le * sin + ln * cos,
  ]);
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

function polygonsOverlapOrTouch(polyA, polyB) {
  for (const point of polyA) {
    if (pointInPolygon(point, polyB)) return true;
  }
  for (const point of polyB) {
    if (pointInPolygon(point, polyA)) return true;
  }
  for (let i = 0; i < polyA.length; i += 1) {
    const a1 = polyA[i];
    const a2 = polyA[(i + 1) % polyA.length];
    for (let j = 0; j < polyB.length; j += 1) {
      const b1 = polyB[j];
      const b2 = polyB[(j + 1) % polyB.length];
      if (segmentsIntersect(a1, a2, b1, b2)) return true;
    }
  }
  return false;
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
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return true;
  if (Math.abs(o1) < 1e-8 && onSegment(a, b, c)) return true;
  if (Math.abs(o2) < 1e-8 && onSegment(a, b, d)) return true;
  if (Math.abs(o3) < 1e-8 && onSegment(c, d, a)) return true;
  if (Math.abs(o4) < 1e-8 && onSegment(c, d, b)) return true;
  return false;
}

function toLocalPoint(position) {
  const local = STUDY_FRAME.geographicToEnu(position[0], position[1]);
  return [local.eastM, local.northM];
}

function featureHitsExcavation(geometry, intervention, marginM) {
  const box = orientedExcavationFootprint({
    ...intervention,
    widthM: intervention.widthM + marginM * 2,
    lengthM: intervention.lengthM + marginM * 2,
  });

  if (geometry.type === "Point") {
    return pointInPolygon(toLocalPoint(geometry.coordinates), box);
  }
  if (geometry.type === "MultiPoint") {
    return geometry.coordinates.some((pos) => pointInPolygon(toLocalPoint(pos), box));
  }
  const checkLine = (coords) => {
    const localPts = coords.map(toLocalPoint);
    for (let i = 0; i < localPts.length - 1; i += 1) {
      if (clipSegmentToExcavationFootprint(localPts[i], localPts[i + 1], intervention, marginM)) return true;
    }
    return false;
  };
  if (geometry.type === "LineString") return checkLine(geometry.coordinates);
  if (geometry.type === "MultiLineString") return geometry.coordinates.some(checkLine);
  if (geometry.type === "Polygon") {
    const outer = geometry.coordinates[0].slice(0, -1).map(toLocalPoint);
    return polygonsOverlapOrTouch(box, outer);
  }
  if (geometry.type === "MultiPolygon") {
    return geometry.coordinates.some((poly) => {
      const outer = poly[0].slice(0, -1).map(toLocalPoint);
      return polygonsOverlapOrTouch(box, outer);
    });
  }
  return false;
}

function corridorRibbonPolygon(start, end, widthM) {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const len = Math.hypot(dx, dy);
  if (len <= 0) return null;
  const nx = (-dy / len) * (widthM / 2);
  const ny = (dx / len) * (widthM / 2);
  return [
    [start[0] + nx, start[1] + ny],
    [end[0] + nx, end[1] + ny],
    [end[0] - nx, end[1] - ny],
    [start[0] - nx, start[1] - ny],
  ];
}

/** Modeled ponding at or above this depth raises the dewatering advisory. */
export const DEWATERING_ADVISORY_DEPTH_M = 0.004;

function sampleSurfaceWaterExposure(cutFootprint, simulationRenderResult, frameIndex) {
  if (!simulationRenderResult?.grid || !simulationRenderResult?.frames?.[frameIndex]) {
    return Object.freeze({
      available: false,
      runId: null,
      frameIndex: null,
      wetCellCount: 0,
      peakWaterDepthM: 0,
      dewateringAdvisory: false,
    });
  }
  const grid = simulationRenderResult.grid;
  const minE = Math.min(...cutFootprint.map((p) => p[0]));
  const maxE = Math.max(...cutFootprint.map((p) => p[0]));
  const minN = Math.min(...cutFootprint.map((p) => p[1]));
  const maxN = Math.max(...cutFootprint.map((p) => p[1]));
  const seen = new Set();
  let wetCellCount = 0;
  let peakWaterDepthM = 0;

  const colMin = Math.max(0, Math.floor((minE - grid.originEastM) / grid.cellSizeM));
  const colMax = Math.min(grid.columns - 1, Math.floor((maxE - grid.originEastM) / grid.cellSizeM));
  const rowSouthMin = Math.max(0, Math.floor((minN - grid.originNorthM) / grid.cellSizeM));
  const rowSouthMax = Math.min(grid.rows - 1, Math.floor((maxN - grid.originNorthM) / grid.cellSizeM));
  const halfCell = grid.cellSizeM / 2;

  for (let rs = rowSouthMin; rs <= rowSouthMax; rs += 1) {
    for (let col = colMin; col <= colMax; col += 1) {
      const cx = grid.originEastM + (col + 0.5) * grid.cellSizeM;
      const cy = grid.originNorthM + (rs + 0.5) * grid.cellSizeM;
      const cellSquare = [
        [cx - halfCell, cy - halfCell],
        [cx + halfCell, cy - halfCell],
        [cx + halfCell, cy + halfCell],
        [cx - halfCell, cy + halfCell],
      ];
      if (!polygonsOverlapOrTouch(cutFootprint, cellSquare)) continue;
      const sample = sampleSimulationFieldAtLocal(simulationRenderResult, frameIndex, cx, cy);
      if (!sample.inBounds || seen.has(sample.cellIndex)) continue;
      seen.add(sample.cellIndex);
      if (sample.waterDepthM > peakWaterDepthM) peakWaterDepthM = sample.waterDepthM;
      if (sample.visibleInRenderer) wetCellCount += 1;
    }
  }

  return Object.freeze({
    available: true,
    runId: simulationRenderResult.run.runId,
    frameIndex,
    wetCellCount,
    peakWaterDepthM,
    dewateringAdvisory: peakWaterDepthM >= DEWATERING_ADVISORY_DEPTH_M,
  });
}

/**
 * Run uncertainty-aware geometric conflict screening combining synthetic utilities,
 * synthetic building setbacks, optional reviewed imported layers, synthetic road
 * corridors, and optional modeled surface-water depths without claiming excavation safety.
 */
export function screenExcavationWithContext(
  intervention,
  {
    syntheticUtilities = SYNTHETIC_UTILITIES,
    syntheticBuildings = [],
    reviewedImports = [],
    syntheticRoadCorridors = SYNTHETIC_ROAD_CORRIDORS,
    simulationRenderResult = null,
    frameIndex = 0,
  } = {},
) {
  const syntheticCheck = checkExcavation(intervention, syntheticUtilities);
  const cutFootprint = syntheticCheck.footprint;
  const bufferedFootprint = orientedExcavationFootprint({
    ...intervention,
    widthM: intervention.widthM + SYNTHETIC_BUILDING_SETBACK_M * 2,
    lengthM: intervention.lengthM + SYNTHETIC_BUILDING_SETBACK_M * 2,
  });

  const buildingDirect = [];
  const buildingNearby = [];
  for (let index = 0; index < syntheticBuildings.length; index += 1) {
    const bldg = syntheticBuildings[index];
    const bldgPoly = rectangleCorners(bldg);
    if (polygonsOverlapOrTouch(cutFootprint, bldgPoly)) {
      buildingDirect.push(Object.freeze({ index, x: bldg.x, y: bldg.y, heightM: bldg.heightM }));
    } else if (polygonsOverlapOrTouch(bufferedFootprint, bldgPoly)) {
      buildingNearby.push(Object.freeze({ index, x: bldg.x, y: bldg.y, heightM: bldg.heightM }));
    }
  }

  const roadCorridorOverlaps = [];
  for (const corridor of syntheticRoadCorridors) {
    const widthM = corridor.widthM || 10;
    const coords = corridor.coordinates || [];
    let overlaps = false;
    for (let i = 0; i < coords.length - 1; i += 1) {
      const poly = corridorRibbonPolygon(coords[i], coords[i + 1], widthM);
      if (poly && polygonsOverlapOrTouch(cutFootprint, poly)) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) {
      roadCorridorOverlaps.push(Object.freeze({
        id: corridor.id,
        name: corridor.name,
        widthM,
        overlapType: "roadway-cut-exposure",
        provenanceStatus: "synthetic",
      }));
    }
  }

  const importedOverlaps = [];
  let hasUnknownImportedAccuracy = false;
  let hasUnknownVerticalDepth = false;

  for (const importRecord of reviewedImports) {
    assertReviewedGeoJsonImport(importRecord);
    const { metadata, geojson } = importRecord;
    if (metadata.coordinateReferenceSystem !== "OGC:CRS84") {
      throw new TypeError("Excavation screening requires OGC:CRS84 coordinates for imported layers.");
    }
    if (metadata.contentClass === GEOGRAPHIC_REFERENCE_ONLY || !INFRASTRUCTURE_CATEGORIES.has(metadata.assetCategory)) continue;

    const declaredAccuracy = metadata.positionalAccuracyM;
    const accuracyKnown = declaredAccuracy !== null && Number.isFinite(declaredAccuracy);
    if (!accuracyKnown) hasUnknownImportedAccuracy = true;
    const effectiveBufferM = accuracyKnown
      ? Math.min(MAX_IMPORTED_BUFFER_M, Math.max(0, declaredAccuracy))
      : UNKNOWN_IMPORT_HORIZONTAL_BUFFER_M;
    const verticalUnknown = metadata.verticalReferenceSystem === "unknown";
    if (verticalUnknown) hasUnknownVerticalDepth = true;

    for (let featureIndex = 0; featureIndex < geojson.features.length; featureIndex += 1) {
      const feature = geojson.features[featureIndex];
      const directHit = featureHitsExcavation(feature.geometry, intervention, 0);
      const bufferedHit = directHit || featureHitsExcavation(feature.geometry, intervention, effectiveBufferM);
      if (!bufferedHit) continue;
      importedOverlaps.push(Object.freeze({
        layerId: metadata.id,
        layerName: metadata.layerName,
        assetCategory: metadata.assetCategory,
        featureName: feature.properties?.name || feature.properties?.tags?.name || `${metadata.layerName} #${featureIndex + 1}`,
        overlapType: directHit ? "horizontal-footprint-overlap" : "horizontal-uncertainty-buffer-overlap",
        effectiveBufferM,
        declaredAccuracyM: accuracyKnown ? declaredAccuracy : null,
        positionalAccuracyBasis: metadata.positionalAccuracyBasis || null,
        verticalDatumStatus: metadata.verticalReferenceSystem,
        depthKnown: false,
        sourceContentSha256: metadata.sourceContentSha256,
        verificationStatus: metadata.verificationStatus,
      }));
    }
  }

  const surfaceWaterExposure = sampleSurfaceWaterExposure(cutFootprint, simulationRenderResult, frameIndex);

  let overallStatus = syntheticCheck.status;
  if (overallStatus !== "potential-conflict") {
    if (buildingDirect.length > 0) {
      overallStatus = "potential-conflict";
    } else if (importedOverlaps.length > 0) {
      overallStatus = "horizontal-overlap-depth-unknown";
    } else if (buildingNearby.length > 0 && overallStatus === "no-recorded-conflict") {
      overallStatus = "nearby";
    }
  }

  return Object.freeze({
    footprint: Object.freeze(cutFootprint.map((pt) => Object.freeze([...pt]))),
    overallStatus,
    syntheticUtilities: Object.freeze(syntheticCheck),
    syntheticBuildingProximity: Object.freeze({
      setbackBufferM: SYNTHETIC_BUILDING_SETBACK_M,
      direct: Object.freeze(buildingDirect),
      nearby: Object.freeze(buildingNearby),
      note: "Synthetic building footprints have no structural footing depth or soil-stability data.",
    }),
    roadCorridorOverlaps: Object.freeze(roadCorridorOverlaps),
    surfaceWaterExposure,
    importedLayerOverlaps: Object.freeze(importedOverlaps),
    uncertaintyIndicators: Object.freeze({
      syntheticRecordsOnlyForDepth: true,
      hasUnknownImportedAccuracy,
      hasUnknownVerticalDepth: hasUnknownVerticalDepth || importedOverlaps.length > 0,
      defaultUnknownHorizontalBufferM: UNKNOWN_IMPORT_HORIZONTAL_BUFFER_M,
      unmappedInfrastructureAlwaysUnknown: true,
    }),
    limits: Object.freeze([
      ...syntheticCheck.limits,
      "Synthetic building proximity uses 2D footprints only; foundation depths and shoring stability are not modeled.",
      "Imported layers remain unverified user data; vertical utility depths are treated as unknown unless separately surveyed.",
    ]),
  });
}

/**
 * Build structured, provenance-preserving vertical depth profile data for rendering a
 * scaled 2D cross-section of a proposed excavation and any unknown-depth uncertainties.
 */
export function buildExcavationProfileDiagramData(intervention, screening) {
  const trenchDepthM = Number(intervention?.depthM) || 0;
  const trenchWidthM = Number(intervention?.widthM) || 0;
  const directUtilities = (screening?.syntheticUtilities?.direct || []).map((asset) => ({
    id: asset.id,
    name: asset.name,
    type: asset.type,
    depthTopM: asset.depthTopM,
    depthBottomM: asset.depthBottomM,
    color: asset.color,
    relation: "direct",
  }));
  const nearbyUtilities = (screening?.syntheticUtilities?.nearby || []).map((asset) => ({
    id: asset.id,
    name: asset.name,
    type: asset.type,
    depthTopM: asset.depthTopM,
    depthBottomM: asset.depthBottomM,
    color: asset.color,
    relation: "nearby",
  }));
  const utilities = directUtilities.concat(nearbyUtilities);
  const maxUtilityBottom = utilities.reduce((max, item) => Math.max(max, item.depthBottomM || 0), 0);
  const maxProfileDepthM = Number(Math.max(4, Math.ceil(Math.max(trenchDepthM, maxUtilityBottom) + 0.6)).toFixed(1));
  const importedUnknowns = (screening?.importedLayerOverlaps || []).map((item) => Object.freeze({
    featureName: item.featureName,
    assetCategory: item.assetCategory,
    effectiveBufferM: item.effectiveBufferM,
    verticalDatumStatus: item.verticalDatumStatus,
    depthKnown: false,
  }));
  return Object.freeze({
    trenchWidthM,
    trenchDepthM,
    maxProfileDepthM,
    utilities: Object.freeze(utilities.map((item) => Object.freeze(item))),
    importedUnknowns: Object.freeze(importedUnknowns),
    roadCorridorOverlaps: screening?.roadCorridorOverlaps || Object.freeze([]),
    waterExposure: screening?.surfaceWaterExposure || Object.freeze({ available: false, dewateringAdvisory: false, peakWaterDepthM: 0 }),
  });
}

export const EXCAVATION_SCREENING_LIMITS = Object.freeze({
  syntheticBuildingSetbackM: SYNTHETIC_BUILDING_SETBACK_M,
  unknownImportHorizontalBufferM: UNKNOWN_IMPORT_HORIZONTAL_BUFFER_M,
  maxImportedBufferM: MAX_IMPORTED_BUFFER_M,
});
