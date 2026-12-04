const MATCH_STATUSES = new Set(["confident", "ambiguous", "unmatched", "conflicting"]);
const SOURCE_FIELDS = ["provider", "dataset", "featureId", "license", "crs"];
const HEIGHT_INTERPRETATIONS = new Set(["above-ground-top", "vertical-span"]);
const OSM_LICENSE = "Open Database License 1.0 (ODbL)";

function validateSource(source, subject) {
  for (const field of SOURCE_FIELDS) {
    if (typeof source?.[field] !== "string" || !source[field].trim()) {
      throw new TypeError(`Missing ${subject} source ${field}.`);
    }
  }
  if (source.sourceDate != null && (typeof source.sourceDate !== "string" || !Number.isFinite(Date.parse(source.sourceDate)))) {
    throw new TypeError(`Invalid ${subject} source date.`);
  }
  return Object.freeze({ ...source });
}

function validateHeightSource(source) {
  const validated = validateSource(source, "height");
  if (source.heightUnits !== "m" || !HEIGHT_INTERPRETATIONS.has(source.interpretation)) {
    throw new TypeError("Expected a metric top height or vertical span.");
  }
  if (typeof source.extractionMethod !== "string" || !source.extractionMethod.trim()) {
    throw new TypeError("Missing height extraction method.");
  }
  if (source.measurementMethod !== null && (typeof source.measurementMethod !== "string" || !source.measurementMethod.trim())) {
    throw new TypeError("Height measurement method must be recorded or explicitly unknown.");
  }
  const uncertainty = source.heightUncertaintyM;
  if (uncertainty != null && (!Number.isFinite(uncertainty) || uncertainty < 0)) {
    throw new TypeError("Invalid height uncertainty.");
  }
  return validated;
}

/** Bind reviewed height evidence to the exact version-pinned OSM geometry by feature ID. */
export function buildBuildingProvenanceIndex(footprints, sidecar, expectedFootprintSha256) {
  if (sidecar?.schemaVersion !== 1 || sidecar.footprintSha256 !== expectedFootprintSha256) {
    throw new TypeError("Building evidence fingerprint or schema differs from the bundled footprints.");
  }
  if (!sidecar.records || typeof sidecar.records !== "object" || Array.isArray(sidecar.records)) {
    throw new TypeError("Building evidence coverage differs from the bundled footprints.");
  }

  const index = new Map();
  for (const feature of footprints) {
    const featureId = feature.id;
    const properties = feature.properties;
    if (!/^way\/\d+$/.test(featureId) || featureId !== `way/${properties?.osm_way}`
        || !Number.isSafeInteger(properties.osm_version) || properties.osm_version < 1) {
      throw new TypeError("Invalid version-pinned OSM footprint ID.");
    }
    if (index.has(featureId)) throw new TypeError(`Duplicate footprint ID ${featureId}.`);
    if (!Object.hasOwn(sidecar.records, featureId)) {
      throw new TypeError(`Building evidence coverage misses ${featureId}.`);
    }
    const row = sidecar.records[featureId];
    if (!MATCH_STATUSES.has(row?.status) || (row.matchMethod !== null && typeof row.matchMethod !== "string")) {
      throw new TypeError(`Invalid building match status or method for ${featureId}.`);
    }
    if (row.heightM !== null && (!Number.isFinite(row.heightM) || row.heightM <= 0)) {
      throw new TypeError(`Invalid source height for ${featureId}.`);
    }
    if (row.heightM !== null && (row.status !== "confident" || !row.matchMethod?.trim())) {
      throw new TypeError(`A source height requires a confident and documented match for ${featureId}.`);
    }
    const baseHeightM = row.heightM === null ? null : (row.baseHeightM ?? 0);
    if (baseHeightM !== null && (!Number.isFinite(baseHeightM) || baseHeightM < 0 || baseHeightM >= row.heightM)) {
      throw new TypeError(`Invalid above-ground building base height for ${featureId}.`);
    }
    if (row.heightM === null && (row.heightSource !== null || row.baseHeightM != null)) {
      throw new TypeError(`Unknown height must have no height source for ${featureId}.`);
    }
    if (row.levels !== null && (!Number.isSafeInteger(row.levels) || row.levels < 0)) {
      throw new TypeError(`Invalid building floor count for ${featureId}.`);
    }
    const footprintSource = Object.freeze({
      provider: "OpenStreetMap contributors",
      dataset: "Pantheon Road building snapshot",
      featureId,
      version: properties.osm_version,
      sourceDate: "2026-11-29",
      license: OSM_LICENSE,
      crs: "OGC:CRS84",
      positionalAccuracyM: null,
    });
    index.set(featureId, Object.freeze({
      featureId,
      name: typeof properties.name === "string" ? properties.name : null,
      footprintSource,
      status: row.status,
      matchMethod: row.matchMethod,
      heightM: row.heightM,
      baseHeightM,
      heightSource: row.heightM === null ? null : validateHeightSource(row.heightSource),
      levels: row.levels,
      levelsSource: row.levels === null || row.levelsSource == null ? null : validateSource(row.levelsSource, "floor count"),
      overtureFeatureId: typeof row.matchEvidence?.overture?.featureId === "string" ? row.matchEvidence.overture.featureId : null,
    }));
  }
  if (Object.keys(sidecar.records).length !== index.size) {
    throw new TypeError("Building evidence coverage differs from the bundled footprints.");
  }
  return index;
}
