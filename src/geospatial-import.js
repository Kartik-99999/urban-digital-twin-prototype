const MAX_TEXT_LENGTH = 20_000_000;
const MAX_FEATURES = 10_000;
const MAX_POSITIONS = 250_000;
let importSequence = 0;

function object(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${label} must be an object.`);
}

function validatePosition(value, label, budget) {
  if (!Array.isArray(value) || (value.length !== 2 && value.length !== 3)) {
    throw new TypeError(`${label} must contain longitude, latitude, and optional altitude.`);
  }
  const [longitude, latitude, altitude] = value;
  if (![longitude, latitude, ...(altitude === undefined ? [] : [altitude])].every(Number.isFinite)) {
    throw new TypeError(`${label} contains a non-finite coordinate.`);
  }
  if (longitude < -180 || longitude > 180 || latitude < -90 || latitude > 90) {
    throw new RangeError(`${label} is outside WGS84 longitude/latitude bounds.`);
  }
  budget.count += 1;
  if (budget.count > MAX_POSITIONS) throw new RangeError(`GeoJSON exceeds the ${MAX_POSITIONS} position limit.`);
}

function samePosition(a, b) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function validateLine(line, label, budget, { ring = false } = {}) {
  if (!Array.isArray(line) || line.length < (ring ? 4 : 2)) {
    throw new TypeError(`${label} must contain at least ${ring ? 4 : 2} positions.`);
  }
  line.forEach((position, index) => validatePosition(position, `${label}[${index}]`, budget));
  if (ring && !samePosition(line[0], line.at(-1))) throw new TypeError(`${label} must be closed.`);
}

function validatePolygon(coordinates, label, budget) {
  if (!Array.isArray(coordinates) || coordinates.length === 0) throw new TypeError(`${label} must contain a linear ring.`);
  coordinates.forEach((ring, index) => validateLine(ring, `${label}[${index}]`, budget, { ring: true }));
}

function validateGeometry(geometry, label, budget) {
  object(geometry, label);
  switch (geometry.type) {
    case "Point":
      validatePosition(geometry.coordinates, `${label}.coordinates`, budget);
      break;
    case "MultiPoint":
    case "LineString":
      if (!Array.isArray(geometry.coordinates)) throw new TypeError(`${label}.coordinates must be an array.`);
      if (geometry.type === "LineString") validateLine(geometry.coordinates, `${label}.coordinates`, budget);
      else {
        if (geometry.coordinates.length === 0) throw new TypeError(`${label}.coordinates cannot be empty.`);
        geometry.coordinates.forEach((point, index) => validatePosition(point, `${label}.coordinates[${index}]`, budget));
      }
      break;
    case "MultiLineString":
      if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length === 0) throw new TypeError(`${label}.coordinates must contain lines.`);
      geometry.coordinates.forEach((line, index) => validateLine(line, `${label}.coordinates[${index}]`, budget));
      break;
    case "Polygon":
      validatePolygon(geometry.coordinates, `${label}.coordinates`, budget);
      break;
    case "MultiPolygon":
      if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length === 0) throw new TypeError(`${label}.coordinates must contain polygons.`);
      geometry.coordinates.forEach((polygon, index) => validatePolygon(polygon, `${label}.coordinates[${index}]`, budget));
      break;
    default:
      throw new TypeError(`${label} has unsupported geometry type ${String(geometry.type)}.`);
  }
}

function normalizeCollection(parsed) {
  if (parsed.type === "Feature") {
    const { crs: _crs, ...feature } = parsed;
    return { type: "FeatureCollection", features: [feature] };
  }
  if (parsed.type !== "FeatureCollection" || !Array.isArray(parsed.features)) {
    throw new TypeError("Expected a GeoJSON Feature or FeatureCollection.");
  }
  const { crs: _crs, ...collection } = parsed;
  return collection;
}

function validateCrs(parsed) {
  if (!parsed.crs) return "OGC:CRS84";
  const name = parsed.crs?.properties?.name;
  const acceptedNames = new Set([
    "ogc:crs84",
    "crs:84",
    "urn:ogc:def:crs:ogc::crs84",
    "urn:ogc:def:crs:ogc:1.3:crs84",
  ]);
  if (typeof name !== "string" || !acceptedNames.has(name.trim().toLowerCase())) {
    throw new TypeError("Only WGS84 longitude/latitude GeoJSON is supported; reproject the layer before import.");
  }
  return "OGC:CRS84";
}

function normalizeMetadata(metadata, filename) {
  object(metadata, "metadata");
  const sourceName = String(metadata.sourceName || filename || "Imported GeoJSON").trim();
  if (!sourceName) throw new TypeError("A source name is required for provenance.");
  const layerName = String(metadata.layerName || filename || sourceName).trim();
  if (!layerName) throw new TypeError("A layer name is required.");
  const sourceDate = metadata.sourceDate ? String(metadata.sourceDate).trim() : null;
  if (sourceDate && (!/^\d{4}-\d{2}-\d{2}$/.test(sourceDate)
      || Number.isNaN(Date.parse(`${sourceDate}T00:00:00Z`))
      || new Date(`${sourceDate}T00:00:00Z`).toISOString().slice(0, 10) !== sourceDate)) {
    throw new TypeError("Source date must be a real calendar date in YYYY-MM-DD format.");
  }
  return Object.freeze({
    id: `import-${Date.now()}-${++importSequence}`,
    layerName,
    sourceName,
    license: String(metadata.license || "Unspecified").trim() || "Unspecified",
    attribution: String(metadata.attribution || sourceName).trim(),
    sourceDate,
    contentClass: String(metadata.contentClass || "unclassified-import"),
    dataFormat: String(metadata.dataFormat || "GeoJSON"),
    extractionMethod: String(metadata.extractionMethod || "direct-feature-import"),
    verificationStatus: "unverified-user-import",
    metadataClaimsVerified: false,
    coordinateReferenceSystem: "OGC:CRS84",
    importedAt: new Date().toISOString(),
    storageScope: "current browser session only; file is not uploaded or added to the repository",
  });
}

/** Parse and validate a small session-local GeoJSON import with explicit, unverified provenance. */
export function parseGeoJsonImport(text, metadata = {}, filename = "import.geojson") {
  if (typeof text !== "string" || text.length === 0) throw new TypeError("GeoJSON file is empty.");
  if (text.length > MAX_TEXT_LENGTH) throw new RangeError(`GeoJSON exceeds the ${MAX_TEXT_LENGTH} character import limit.`);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new SyntaxError(`Invalid GeoJSON JSON: ${error.message}`);
  }
  object(parsed, "GeoJSON root");
  const crs = validateCrs(parsed);
  const collection = normalizeCollection(parsed);
  if (collection.features.length === 0) throw new TypeError("GeoJSON FeatureCollection is empty.");
  if (collection.features.length > MAX_FEATURES) throw new RangeError(`GeoJSON exceeds the ${MAX_FEATURES} feature limit.`);
  const budget = { count: 0 };
  collection.features.forEach((feature, index) => {
    object(feature, `features[${index}]`);
    if (feature.type !== "Feature") throw new TypeError(`features[${index}] must be a GeoJSON Feature.`);
    if (feature.geometry === null) throw new TypeError(`features[${index}] has no geometry.`);
    if (feature.crs || feature.geometry?.crs) throw new TypeError(`features[${index}] must use the FeatureCollection's WGS84 coordinate declaration.`);
    validateGeometry(feature.geometry, `features[${index}].geometry`, budget);
    if (feature.properties !== null && feature.properties !== undefined) object(feature.properties, `features[${index}].properties`);
  });
  return Object.freeze({
    metadata: normalizeMetadata({ ...metadata, coordinateReferenceSystem: crs }, filename),
    geojson: collection,
    featureCount: collection.features.length,
    coordinateCount: budget.count,
  });
}

export const GEOJSON_IMPORT_LIMITS = Object.freeze({ maxCharacters: MAX_TEXT_LENGTH, maxFeatures: MAX_FEATURES, maxPositions: MAX_POSITIONS });
