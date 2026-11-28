import {
  STUDY,
  SYNTHETIC_ROAD_CORRIDORS,
  SYNTHETIC_UTILITIES,
  createSyntheticDrains,
} from "./model.js";
import { createWgs84EnuFrame } from "./geodesy.js";
import { assertReviewedGeoJsonImport } from "./geospatial-import.js";

const STUDY_FRAME = createWgs84EnuFrame({
  longitudeDeg: STUDY.centerLon,
  latitudeDeg: STUDY.centerLat,
  ellipsoidHeightM: 0,
});

function polylineMidpoint(coordinates) {
  if (!Array.isArray(coordinates) || coordinates.length === 0) return null;
  if (coordinates.length === 1) return coordinates[0];
  let total = 0;
  const lengths = [];
  for (let index = 0; index < coordinates.length - 1; index += 1) {
    const length = Math.hypot(
      coordinates[index + 1][0] - coordinates[index][0],
      coordinates[index + 1][1] - coordinates[index][1],
    );
    lengths.push(length);
    total += length;
  }
  const half = total * 0.5;
  let accumulated = 0;
  for (let index = 0; index < lengths.length; index += 1) {
    if (accumulated + lengths[index] >= half && lengths[index] > 0) {
      const ratio = (half - accumulated) / lengths[index];
      return [
        coordinates[index][0] + (coordinates[index + 1][0] - coordinates[index][0]) * ratio,
        coordinates[index][1] + (coordinates[index + 1][1] - coordinates[index][1]) * ratio,
      ];
    }
    accumulated += lengths[index];
  }
  return coordinates[0];
}

function geometryCenterLocal(geometry) {
  if (!geometry) return null;
  const points = [];
  const collect = (coords) => {
    if (!Array.isArray(coords)) return;
    if (coords.length >= 2 && typeof coords[0] === "number" && typeof coords[1] === "number") {
      const local = STUDY_FRAME.geographicToEnu(coords[0], coords[1]);
      if (Number.isFinite(local.eastM) && Number.isFinite(local.northM)) {
        points.push([local.eastM, local.northM]);
      }
      return;
    }
    coords.forEach(collect);
  };
  collect(geometry.coordinates);
  if (!points.length) return null;
  const sum = points.reduce((acc, pt) => [acc[0] + pt[0], acc[1] + pt[1]], [0, 0]);
  return [sum[0] / points.length, sum[1] / points.length];
}

/** Build a searchable index of synthetic pilot landmarks and visible reviewed imported features. */
export function buildPilotLocationIndex({ syntheticBuildings = [], reviewedImports = [] } = {}) {
  const items = [
    Object.freeze({
      id: "pilot-anchor",
      label: "Chennai pilot anchor near Pantheon Road",
      category: "anchor",
      provenanceStatus: "synthetic",
      eastM: 0,
      northM: 0,
      keywords: "royapuram chennai center origin pilot anchor",
    }),
  ];

  for (const corridor of SYNTHETIC_ROAD_CORRIDORS) {
    const mid = polylineMidpoint(corridor.coordinates);
    if (!mid) continue;
    items.push(Object.freeze({
      id: corridor.id,
      label: corridor.name,
      category: "road-corridor",
      provenanceStatus: "synthetic",
      eastM: mid[0],
      northM: mid[1],
      keywords: `${corridor.name} road street corridor`,
    }));
  }

  for (const asset of SYNTHETIC_UTILITIES) {
    const mid = polylineMidpoint(asset.coordinates);
    if (!mid) continue;
    items.push(Object.freeze({
      id: `utility-${asset.id}`,
      label: `${asset.name} (${asset.type})`,
      category: "utility",
      provenanceStatus: "synthetic",
      eastM: mid[0],
      northM: mid[1],
      keywords: `${asset.name} ${asset.type} utility pipe cable`,
    }));
  }

  for (const drain of createSyntheticDrains(true)) {
    items.push(Object.freeze({
      id: `drain-${drain.id}`,
      label: `${drain.id} (${drain.kind})`,
      category: "drain-inlet",
      provenanceStatus: "synthetic",
      eastM: drain.x,
      northM: drain.y,
      keywords: `${drain.id} ${drain.kind} drain inlet`,
    }));
  }

  for (let index = 0; index < syntheticBuildings.length; index += 1) {
    const building = syntheticBuildings[index];
    items.push(Object.freeze({
      id: `synthetic-building-${index}`,
      label: `Synthetic block #${index + 1}`,
      category: "building",
      provenanceStatus: "synthetic",
      eastM: building.x,
      northM: building.y,
      keywords: `synthetic block building #${index + 1}`,
    }));
  }

  for (const importRecord of reviewedImports) {
    assertReviewedGeoJsonImport(importRecord);
    const { metadata, geojson } = importRecord;
    let addedForLayer = 0;
    for (let featureIndex = 0; featureIndex < geojson.features.length; featureIndex += 1) {
      if (addedForLayer >= 200) break;
      const feature = geojson.features[featureIndex];
      const name = feature.properties?.name || feature.properties?.tags?.name;
      if (!name) continue;
      const center = geometryCenterLocal(feature.geometry);
      if (!center) continue;
      addedForLayer += 1;
      items.push(Object.freeze({
        id: `imported-${metadata.id}-${featureIndex}`,
        label: `${String(name)} (${metadata.layerName})`,
        category: metadata.assetCategory,
        provenanceStatus: metadata.verificationStatus,
        eastM: center[0],
        northM: center[1],
        keywords: `${String(name)} ${metadata.layerName} ${metadata.assetCategory} ${feature.properties?.feature_class || ""}`,
      }));
    }
  }

  return Object.freeze(items);
}

/** Filter and rank spatial index entries for a search string. */
export function searchPilotLocations(index, query, { limit = 8 } = {}) {
  if (!Array.isArray(index)) throw new TypeError("Spatial location index must be an array.");
  if (typeof query !== "string") throw new TypeError("Search query must be a string.");
  const normalized = query.trim().toLowerCase();
  if (!normalized) return Object.freeze([]);
  const tokens = normalized.split(/\s+/).filter(Boolean);
  const matches = [];

  for (const item of index) {
    const labelLower = item.label.toLowerCase();
    const haystack = `${labelLower} ${item.keywords.toLowerCase()}`;
    if (!tokens.every((token) => haystack.includes(token))) continue;
    const score = labelLower.startsWith(normalized) ? 3 : labelLower.includes(normalized) ? 2 : 1;
    matches.push({ item, score });
  }

  matches.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label));
  return Object.freeze(matches.slice(0, Math.max(1, limit)).map((entry) => entry.item));
}
