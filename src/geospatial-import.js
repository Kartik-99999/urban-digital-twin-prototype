import { inverseWgs84Utm } from "./utm.js";

export const GEOGRAPHIC_REFERENCE_ONLY = "geographic-reference-only";

const MAX_TEXT_LENGTH = 20_000_000;
const MAX_FEATURES = 10_000;
const MAX_POSITIONS = 250_000;
const MAX_DECLARED_POSITIONAL_ACCURACY_M = 1_000_000;
const ASSET_CATEGORIES = new Set([
  "unclassified", "buildings", "roads", "drainage", "sewer", "water-supply",
  "electricity", "telecommunications", "land-use", "terrain", "other",
]);
const EXTRACTION_METHODS = new Set([
  "unknown", "survey-export", "direct-gis-export", "manual-digitization",
  "ocr-vectorization", "remote-sensing", "osm-extract",
]);
const PROCESSING_METHODS = new Set([
  "geojson-parser", "geojson-utm44n-inverse-v1", "osm-xml-0.6-parser", "kml-2.2-parser",
]);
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
  if (!parsed.crs) return { source: "OGC:CRS84", operation: "identity" };
  const name = parsed.crs?.properties?.name;
  const normalizedName = typeof name === "string" ? name.trim().toLowerCase() : "";
  const crs84Names = new Set([
    "ogc:crs84",
    "crs:84",
    "urn:ogc:def:crs:ogc::crs84",
    "urn:ogc:def:crs:ogc:1.3:crs84",
  ]);
  if (crs84Names.has(normalizedName)) return { source: "OGC:CRS84", operation: "identity" };
  const utm44Names = new Set([
    "epsg:32644",
    "urn:ogc:def:crs:epsg::32644",
    "http://www.opengis.net/def/crs/epsg/0/32644",
    "https://www.opengis.net/def/crs/epsg/0/32644",
  ]);
  if (utm44Names.has(normalizedName)) {
    return {
      source: "EPSG:32644",
      operation: "EPSG:32644 to OGC:CRS84 via inverse WGS 84 UTM zone 44N series (geojson-utm44n-inverse-v1)",
      transform: (eastingM, northingM) => inverseWgs84Utm(eastingM, northingM, 44),
      processingMethod: "geojson-utm44n-inverse-v1",
      processingNote: "Converted declared EPSG:32644 easting/northing metres to OGC:CRS84 for display. Source bounding boxes were dropped and bounds recomputed from transformed features. Third ordinates were rejected because no vertical CRS was declared.",
    };
  }
  throw new TypeError("Only WGS84 longitude/latitude and explicitly declared EPSG:32644 GeoJSON are supported.");
}

function transformProjectedGeometry(geometry, transform, budget) {
  if (!geometry || typeof geometry !== "object") return;
  const visitPosition = (position) => {
    budget.count += 1;
    if (budget.count > MAX_POSITIONS) throw new RangeError(`GeoJSON exceeds the ${MAX_POSITIONS} position limit.`);
    if (!Array.isArray(position) || position.length !== 2) {
      throw new TypeError("EPSG:32644 import accepts only 2D easting/northing positions; declare a vertical CRS separately before importing Z values.");
    }
    const [longitude, latitude] = transform(position[0], position[1]);
    position[0] = longitude;
    position[1] = latitude;
  };
  const each = (value, visitor) => {
    if (Array.isArray(value)) value.forEach(visitor);
  };
  const coordinates = geometry.coordinates;
  switch (geometry.type) {
    case "Point":
      visitPosition(coordinates);
      break;
    case "MultiPoint":
    case "LineString":
      each(coordinates, visitPosition);
      break;
    case "MultiLineString":
    case "Polygon":
      each(coordinates, (line) => each(line, visitPosition));
      break;
    case "MultiPolygon":
      each(coordinates, (polygon) => each(polygon, (line) => each(line, visitPosition)));
      break;
    default:
      break;
  }
}

function transformProjectedCollection(collection, transform) {
  const budget = { count: 0 };
  delete collection.bbox;
  for (const feature of collection.features) {
    if (!feature || typeof feature !== "object") continue;
    delete feature.bbox;
    transformProjectedGeometry(feature.geometry, transform, budget);
  }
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
  const assetCategory = String(metadata.assetCategory || "unclassified").trim();
  if (!ASSET_CATEGORIES.has(assetCategory)) throw new TypeError("Asset category is unsupported.");
  const extractionMethod = String(metadata.extractionMethod || "unknown").trim();
  if (!EXTRACTION_METHODS.has(extractionMethod)) throw new TypeError("Extraction method is unsupported.");
  const processingMethod = String(metadata.processingMethod || "geojson-parser").trim();
  if (!PROCESSING_METHODS.has(processingMethod)) throw new TypeError("Import processing method is unsupported.");
  const rawAccuracy = metadata.positionalAccuracyM;
  const positionalAccuracyM = rawAccuracy === undefined || rawAccuracy === null || rawAccuracy === ""
    ? null
    : Number(rawAccuracy);
  if (positionalAccuracyM !== null
      && (!Number.isFinite(positionalAccuracyM) || positionalAccuracyM < 0
        || positionalAccuracyM > MAX_DECLARED_POSITIONAL_ACCURACY_M)) {
    throw new RangeError(`Declared positional accuracy must be between 0 and ${MAX_DECLARED_POSITIONAL_ACCURACY_M} metres.`);
  }
  const sourceContentSha256 = metadata.sourceContentSha256 === undefined || metadata.sourceContentSha256 === null
    ? null
    : String(metadata.sourceContentSha256).trim();
  if (sourceContentSha256 !== null && !/^sha256:[a-f0-9]{64}$/.test(sourceContentSha256)) {
    throw new TypeError("Source content fingerprint must be a lowercase SHA-256 digest.");
  }
  return Object.freeze({
    id: `import-${Date.now()}-${++importSequence}`,
    layerName,
    sourceName,
    license: String(metadata.license || "Unspecified").trim() || "Unspecified",
    attribution: String(metadata.attribution || sourceName).trim(),
    sourceDate,
    sourceLocation: String(metadata.sourceLocation || "").trim() || null,
    assetCategory,
    positionalAccuracyM,
    positionalAccuracyBasis: String(metadata.positionalAccuracyBasis || "").trim() || null,
    sourceContentSha256,
    processingNote: String(metadata.processingNote || "").trim() || null,
    contentClass: String(metadata.contentClass || "unclassified-import"),
    dataFormat: String(metadata.dataFormat || "GeoJSON"),
    extractionMethod,
    processingMethod,
    sourceDocument: String(filename || "import file").trim(),
    verificationStatus: "unverified-user-import",
    metadataClaimsVerified: false,
    accessReviewStatus: "pending-human-review",
    humanReviewedAt: null,
    userAttestedAuthorized: false,
    sourceCoordinateReferenceSystem: String(metadata.sourceCoordinateReferenceSystem || "OGC:CRS84"),
    coordinateReferenceSystem: "OGC:CRS84",
    coordinateTransformation: String(metadata.coordinateTransformation || "identity"),
    verticalReferenceSystem: "unknown",
    importedAt: new Date().toISOString(),
    storageScope: "layer selection and review are held in the current browser session",
  });
}

function visitPositions(coordinates, visit) {
  if (!Array.isArray(coordinates)) return;
  if (coordinates.length >= 2 && typeof coordinates[0] === "number" && typeof coordinates[1] === "number") {
    visit(coordinates);
    return;
  }
  coordinates.forEach((child) => visitPositions(child, visit));
}

function summarizeFeatures(features) {
  const geometryTypes = new Set();
  const extent = [Infinity, Infinity, -Infinity, -Infinity];
  for (const feature of features) {
    geometryTypes.add(feature.geometry.type);
    visitPositions(feature.geometry.coordinates, ([longitude, latitude]) => {
      extent[0] = Math.min(extent[0], longitude);
      extent[1] = Math.min(extent[1], latitude);
      extent[2] = Math.max(extent[2], longitude);
      extent[3] = Math.max(extent[3], latitude);
    });
  }
  return Object.freeze({
    geometryTypes: Object.freeze([...geometryTypes].sort()),
    spatialExtentWgs84: Object.freeze(extent),
  });
}

/** Parse and validate a small session-local GeoJSON import with explicit, unverified provenance. */
export function parseGeoJsonImport(text, metadata = {}, filename = "import.geojson") {
  if (typeof text !== "string" || text.length === 0) throw new TypeError("GeoJSON file is empty.");
  if (text.length > MAX_TEXT_LENGTH) throw new RangeError(`GeoJSON exceeds the ${MAX_TEXT_LENGTH} character import limit.`);
  object(metadata, "metadata");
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
  for (const [index, feature] of collection.features.entries()) {
    object(feature, `features[${index}]`);
    if (feature.crs || feature.geometry?.crs) throw new TypeError(`features[${index}] must use the FeatureCollection's coordinate declaration.`);
  }
  if (crs.transform) transformProjectedCollection(collection, crs.transform);
  const budget = { count: 0 };
  collection.features.forEach((feature, index) => {
    if (feature.type !== "Feature") throw new TypeError(`features[${index}] must be a GeoJSON Feature.`);
    if (feature.geometry === null) throw new TypeError(`features[${index}] has no geometry.`);
    validateGeometry(feature.geometry, `features[${index}].geometry`, budget);
    if (feature.properties !== null && feature.properties !== undefined) object(feature.properties, `features[${index}].properties`);
  });
  const summary = summarizeFeatures(collection.features);
  const processingNote = [metadata.processingNote, crs.processingNote].filter(Boolean).join(" ");
  return Object.freeze({
    metadata: Object.freeze({
      ...normalizeMetadata({
        ...metadata,
        contentClass: parsed.contentClass === GEOGRAPHIC_REFERENCE_ONLY ? GEOGRAPHIC_REFERENCE_ONLY : metadata.contentClass,
        sourceCoordinateReferenceSystem: crs.source,
        coordinateTransformation: crs.operation,
        processingMethod: crs.processingMethod || metadata.processingMethod,
        processingNote,
      }, filename),
      geometryTypes: summary.geometryTypes,
      spatialExtentWgs84: summary.spatialExtentWgs84,
    }),
    geojson: collection,
    featureCount: collection.features.length,
    coordinateCount: budget.count,
  });
}

/** Record a user's local-display rights and metadata review without verifying those claims. */
export function attestGeoJsonImportForSession(parsed, { authorized = false, reviewedAt = new Date().toISOString() } = {}) {
  object(parsed, "parsed import");
  object(parsed.metadata, "parsed import.metadata");
  if (!Array.isArray(parsed.geojson?.features) || parsed.geojson.features.length !== parsed.featureCount) {
    throw new TypeError("Parsed import geometry is missing or inconsistent.");
  }
  if (authorized !== true) throw new Error("Confirm authorization to use and display this local file before adding it.");
  if (!/^sha256:[a-f0-9]{64}$/.test(parsed.metadata.sourceContentSha256 || "")) {
    throw new TypeError("A source-file SHA-256 fingerprint is required before adding this layer.");
  }
  if (typeof reviewedAt !== "string" || Number.isNaN(Date.parse(reviewedAt))
      || new Date(reviewedAt).toISOString() !== reviewedAt) {
    throw new TypeError("Human review time must be an ISO 8601 timestamp.");
  }
  return Object.freeze({
    ...parsed,
    metadata: Object.freeze({
      ...parsed.metadata,
      accessReviewStatus: "user-attested-for-session-display",
      humanReviewedAt: reviewedAt,
      userAttestedAuthorized: true,
      verificationStatus: "unverified-user-import",
      metadataClaimsVerified: false,
    }),
  });
}

/** Enforce the review gate at the layer-rendering boundary. */
export function assertReviewedGeoJsonImport(importRecord) {
  object(importRecord, "import record");
  object(importRecord.metadata, "import record.metadata");
  if (!Array.isArray(importRecord.geojson?.features)
      || importRecord.geojson.features.length !== importRecord.featureCount) {
    throw new TypeError("Import record geometry is missing or inconsistent.");
  }
  const metadata = importRecord.metadata;
  if (metadata.userAttestedAuthorized !== true
      || metadata.accessReviewStatus !== "user-attested-for-session-display"
      || typeof metadata.humanReviewedAt !== "string"
      || Number.isNaN(Date.parse(metadata.humanReviewedAt))
      || new Date(metadata.humanReviewedAt).toISOString() !== metadata.humanReviewedAt
      || metadata.verificationStatus !== "unverified-user-import"
      || metadata.metadataClaimsVerified !== false
      || !/^sha256:[a-f0-9]{64}$/.test(metadata.sourceContentSha256 || "")) {
    throw new TypeError("Review the file provenance and attest local display authorization before adding this visual layer.");
  }
  return importRecord;
}

export const GEOJSON_IMPORT_LIMITS = Object.freeze({
  maxCharacters: MAX_TEXT_LENGTH,
  maxFeatures: MAX_FEATURES,
  maxPositions: MAX_POSITIONS,
  maxDeclaredPositionalAccuracyM: MAX_DECLARED_POSITIONAL_ACCURACY_M,
});
