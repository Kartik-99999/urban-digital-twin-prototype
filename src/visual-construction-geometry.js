import { orientedExcavationFootprint } from "./excavation-geometry.js";
import { STUDY } from "./model.js";

const CONTACT_TOLERANCE_M = 1e-6;

export const CONSTRUCTION_GEOMETRY_LIMITS = Object.freeze({
  minimumHeightM: 4,
  maximumHeightM: 60,
  minimumDimensionM: 0.01,
  maximumDimensionM: STUDY.extentM,
  halfExtentM: STUDY.extentM / 2,
  maximumPreviewCoordinateM: 1000,
});

function boundedHundredths(value, min, max, label, unit) {
  if (!Number.isFinite(value) || value < min || value > max || Math.round(value * 100) / 100 !== value) {
    throw new TypeError(`${label} must be from ${min} to ${max} ${unit}, in 0.01 ${unit} increments.`);
  }
  return value === 0 ? 0 : value;
}

/** Canonical preview inputs may be outside the placement domain. */
export function normalizeConstructionGeometry(candidate) {
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    throw new TypeError("Proposed construction geometry must be an object.");
  }
  const { maximumPreviewCoordinateM, minimumDimensionM, maximumDimensionM, minimumHeightM, maximumHeightM } =
    CONSTRUCTION_GEOMETRY_LIMITS;
  return Object.freeze({
    eastM: boundedHundredths(candidate.eastM, -maximumPreviewCoordinateM, maximumPreviewCoordinateM, "East position", "m"),
    northM: boundedHundredths(candidate.northM, -maximumPreviewCoordinateM, maximumPreviewCoordinateM, "North position", "m"),
    widthM: boundedHundredths(candidate.widthM, minimumDimensionM, maximumDimensionM, "Building width", "m"),
    lengthM: boundedHundredths(candidate.lengthM, minimumDimensionM, maximumDimensionM, "Building length", "m"),
    rotationDeg: boundedHundredths(candidate.rotationDeg, 0, 359.99, "Building rotation", "degrees"),
    heightM: boundedHundredths(candidate.heightM, minimumHeightM, maximumHeightM, "Building height", "m"),
  });
}

function footprint({ eastM, northM, widthM, lengthM, rotationDeg }) {
  // The shared rectangle helper puts its length along east at zero rotation.
  // Buildings have width along east and length along north at zero rotation.
  return orientedExcavationFootprint({ x: eastM, y: northM, lengthM: widthM, widthM: lengthM, angleDeg: rotationDeg });
}

/** Counterclockwise footprint corners in the existing local east/north frame. */
export function constructionFootprint(candidate) {
  return footprint(normalizeConstructionGeometry(candidate));
}

function occupiedFootprint(record) {
  if (!record || typeof record !== "object" || Array.isArray(record)
      || typeof record.id !== "string" || record.id.trim().length === 0) {
    throw new TypeError("Occupied construction footprints require a building ID and valid geometry.");
  }
  if (Object.hasOwn(record, "eastM") || Object.hasOwn(record, "northM") || Object.hasOwn(record, "rotationDeg")) {
    return constructionFootprint(record);
  }
  const { x, y, widthM, lengthM, heightM } = record;
  const { halfExtentM, maximumDimensionM } = CONSTRUCTION_GEOMETRY_LIMITS;
  if (![x, y, widthM, lengthM, heightM].every(Number.isFinite)
      || Math.abs(x) > halfExtentM || Math.abs(y) > halfExtentM
      || widthM <= 0 || widthM > maximumDimensionM || lengthM <= 0 || lengthM > maximumDimensionM
      || heightM <= 0) {
    throw new TypeError(`Invalid synthetic building geometry for ${record.id}.`);
  }
  return footprint({ eastM: x, northM: y, widthM, lengthM, rotationDeg: 0 });
}

function rectangleAxes(corners) {
  // The first two edges of a rectangle give the two distinct SAT directions.
  return [0, 1].map(index => {
    const east = corners[index + 1][0] - corners[index][0];
    const north = corners[index + 1][1] - corners[index][1];
    const length = Math.hypot(east, north);
    if (length === 0) throw new TypeError("Occupied construction footprint has a degenerate edge.");
    return [east / length, north / length];
  });
}

function projection(corners, [east, north]) {
  const positions = corners.map(([x, y]) => x * east + y * north);
  return [Math.min(...positions), Math.max(...positions)];
}

function footprintsOverlap(corners, axes, other) {
  return [...axes, ...rectangleAxes(other)].every(axis => {
    const [min, max] = projection(corners, axis);
    const [otherMin, otherMax] = projection(other, axis);
    return Math.min(max, otherMax) - Math.max(min, otherMin) > CONTACT_TOLERANCE_M;
  });
}

/** Validate a placement against the original study domain and displayed buildings. */
export function validateConstructionGeometry(candidate, occupied = []) {
  if (!Array.isArray(occupied)) throw new TypeError("Occupied construction footprints must be an array.");
  const normalized = normalizeConstructionGeometry(candidate);
  const corners = footprint(normalized);
  const { halfExtentM } = CONSTRUCTION_GEOMETRY_LIMITS;
  if (corners.some(([east, north]) =>
    Math.max(Math.abs(east), Math.abs(north)) > halfExtentM + CONTACT_TOLERANCE_M)) {
    throw new RangeError(`Place the entire footprint inside the synthetic study domain (±${halfExtentM} m east and north).`);
  }
  const axes = rectangleAxes(corners);
  for (const record of occupied) {
    if (footprintsOverlap(corners, axes, occupiedFootprint(record))) {
      throw new RangeError(`Proposed construction overlaps ${record.id}.`);
    }
  }
  return normalized;
}
