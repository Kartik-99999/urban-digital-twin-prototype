import { createWgs84EnuFrame } from "./geodesy.js";
import { STUDY } from "./model.js";
import { isVerifiedSolverRunRecord } from "./solver-results.js";

const BOOKMARK_FORMAT = "urban-presentation-bookmark";
const COLLECTION_FORMAT = "urban-presentation-bookmarks";
const VERSION = 1;
export const PRESENTATION_BOOKMARK_LIMITS = Object.freeze({ maxEntries: 12, maxImportBytes: 48 * 1024 });
const PILOT_RADIUS_M = 2_000;
const FRAME = createWgs84EnuFrame({ longitudeDeg: STUDY.centerLon, latitudeDeg: STUDY.centerLat });
const SHA256 = /^sha256:[a-f0-9]{64}$/u;
const ID = /^[a-z0-9][a-z0-9-]{0,47}$/u;
const BRANCH_ID = /^branch-[1-9][0-9]{0,5}$/u;
const RUN_CONTEXTS = new Set(["drainage-intervention", "flood-observation", "road-exposure"]);

function dataRecord(value, fields, label) {
  const prototype = value && typeof value === "object" ? Object.getPrototypeOf(value) : undefined;
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError(label + " must be a record.");
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).length !== fields.length) throw new TypeError(label + " fields do not match version 1.");
  return Object.fromEntries(fields.map((key) => {
    const field = Object.hasOwn(descriptors, key) && descriptors[key];
    if (!field || !field.enumerable || !Object.hasOwn(field, "value")) {
      throw new TypeError(label + " fields must be data.");
    }
    return [key, field.value];
  }));
}

function boundedNumber(value, minimum, maximum, label) {
  if (!Number.isFinite(value) || value < minimum || value > maximum) {
    throw new RangeError(label + " is outside the bookmark bounds.");
  }
  return value === 0 ? 0 : value;
}

function validateCamera(value) {
  const camera = dataRecord(value, [
    "longitudeDeg", "latitudeDeg", "ellipsoidHeightM", "headingDeg", "pitchDeg", "rollDeg",
  ], "Camera");
  const longitudeDeg = boundedNumber(camera.longitudeDeg, -180, 180, "Longitude");
  const latitudeDeg = boundedNumber(camera.latitudeDeg, -90, 90, "Latitude");
  const ellipsoidHeightM = boundedNumber(camera.ellipsoidHeightM, 130, 6_000, "Ellipsoid height");
  const { eastM, northM, upM } = FRAME.geographicToEnu(longitudeDeg, latitudeDeg);
  if (Math.hypot(eastM, northM, upM) > PILOT_RADIUS_M) throw new RangeError("The camera must stay within the pilot area.");
  const headingDeg = boundedNumber(camera.headingDeg, 0, 360, "Heading") % 360;
  const pitchDeg = boundedNumber(camera.pitchDeg, -90, 0, "Pitch");
  const roll = boundedNumber(camera.rollDeg, -180, 180, "Roll");
  return Object.freeze({
    longitudeDeg, latitudeDeg, ellipsoidHeightM, headingDeg, pitchDeg, rollDeg: roll === 180 ? -180 : roll,
  });
}

function validateContext(value) {
  const descriptor = value && typeof value === "object" && Object.getOwnPropertyDescriptor(value, "kind");
  const kind = descriptor?.value;
  if (kind === "original-city") return Object.freeze(dataRecord(value, ["kind"], "Original city context"));
  if (kind === "alternative-proposal") {
    const context = dataRecord(value, ["kind", "workspaceSha256", "branchId"], "Proposal context");
    if (typeof context.workspaceSha256 !== "string" || !SHA256.test(context.workspaceSha256)
        || typeof context.branchId !== "string" || !BRANCH_ID.test(context.branchId)) {
      throw new TypeError("Use a workspace fingerprint and a supported proposal branch identity.");
    }
    return Object.freeze(context);
  }
  if (!RUN_CONTEXTS.has(kind)) throw new TypeError("Unsupported bookmark context.");
  const fields = ["kind", "runId", "resultSha256", "frameTimeSeconds"];
  if (kind === "road-exposure") fields.push("thresholdM");
  const context = dataRecord(value, fields, "Solver result context");
  if (typeof context.resultSha256 !== "string" || !SHA256.test(context.resultSha256)
      || context.runId !== "solver-" + context.resultSha256.slice(7, 27)) {
    throw new TypeError("Use a solver run identity that matches its result fingerprint.");
  }
  if (!Number.isInteger(context.frameTimeSeconds) || context.frameTimeSeconds < 0 || context.frameTimeSeconds > 43_200
      || context.frameTimeSeconds % 300 !== 0) {
    throw new RangeError("Use a saved five-minute pilot frame.");
  }
  if (kind === "road-exposure") context.thresholdM = boundedNumber(context.thresholdM, 0, Number.MAX_VALUE, "Depth exclusion threshold");
  return Object.freeze(context);
}

export function validatePresentationBookmark(value) {
  const bookmark = dataRecord(value, ["format", "version", "id", "label", "context", "camera"], "Bookmark");
  if (bookmark.format !== BOOKMARK_FORMAT || bookmark.version !== VERSION) {
    throw new TypeError("Unsupported presentation bookmark format or version.");
  }
  if (typeof bookmark.id !== "string" || !ID.test(bookmark.id)) throw new TypeError("Use a bounded bookmark identifier.");
  if (typeof bookmark.label !== "string" || bookmark.label.length > 80 || !bookmark.label.trim()
      || /[\p{Cc}\p{Cf}]/u.test(bookmark.label)) {
    throw new TypeError("Use a plain bookmark label of up to 80 characters.");
  }
  const { id, label } = bookmark;
  return Object.freeze({
    format: BOOKMARK_FORMAT, version: VERSION, id, label: label.trim(),
    context: validateContext(bookmark.context), camera: validateCamera(bookmark.camera),
  });
}

export function createPresentationBookmark(value) {
  const input = dataRecord(value, ["id", "label", "context", "camera"], "New bookmark");
  return validatePresentationBookmark({ format: BOOKMARK_FORMAT, version: VERSION, ...input });
}

function validateCollection(value) {
  const collection = dataRecord(value, ["format", "version", "bookmarks"], "Bookmark collection");
  if (collection.format !== COLLECTION_FORMAT || collection.version !== VERSION) {
    throw new TypeError("Unsupported presentation bookmark collection.");
  }
  const entries = collection.bookmarks;
  if (!Array.isArray(entries) || Object.getPrototypeOf(entries) !== Array.prototype) {
    throw new TypeError("Bookmarks must be an array.");
  }
  const { value: length } = Object.getOwnPropertyDescriptor(entries, "length");
  if (length > PRESENTATION_BOOKMARK_LIMITS.maxEntries || Reflect.ownKeys(entries).length !== length + 1) {
    throw new RangeError("A collection accepts up to twelve bookmark entries.");
  }
  const ids = new Set();
  const bookmarks = Array.from({ length }, (_, index) => {
    const entry = Object.getOwnPropertyDescriptor(entries, String(index));
    if (!entry || !entry.enumerable || !Object.hasOwn(entry, "value")) throw new TypeError("Supply only bookmark records.");
    const bookmark = validatePresentationBookmark(entry.value);
    if (ids.has(bookmark.id)) throw new RangeError("Bookmark identifiers must be unique.");
    ids.add(bookmark.id);
    return bookmark;
  });
  return Object.freeze({ format: COLLECTION_FORMAT, version: VERSION, bookmarks: Object.freeze(bookmarks) });
}

export function exportPresentationBookmarks(bookmarks) {
  return JSON.stringify(validateCollection({ format: COLLECTION_FORMAT, version: VERSION, bookmarks }), null, 2) + "\n";
}

export function parsePresentationBookmarks(text) {
  const { maxImportBytes } = PRESENTATION_BOOKMARK_LIMITS;
  if (typeof text !== "string" || text.length > maxImportBytes || new TextEncoder().encode(text).length > maxImportBytes) {
    throw new RangeError("The bookmark file exceeds its size limit.");
  }
  return validateCollection(JSON.parse(text));
}

const degrees = (radians) => radians * 180 / Math.PI;
const radians = (angle) => angle * Math.PI / 180;
const bearing = (angle) => ((angle % 360) + 360) % 360;

/** Capture the existing Cesium aerial camera; the canvas renderer has no 3D camera. */
export function captureBookmarkCamera(camera) {
  const position = camera?.positionCartographic;
  if (!position) return null;
  return validateCamera({
    longitudeDeg: degrees(position.longitude), latitudeDeg: degrees(position.latitude),
    ellipsoidHeightM: position.height, headingDeg: bearing(degrees(camera.heading)),
    pitchDeg: degrees(camera.pitch), rollDeg: bearing(degrees(camera.roll) + 180) - 180,
  });
}

/** Restore only the validated viewpoint. The caller owns active app mode and presentation state. */
export function applyBookmarkCamera(camera, Cesium, bookmark) {
  const view = validatePresentationBookmark(bookmark).camera;
  if (!camera || typeof camera.setView !== "function" || typeof Cesium?.Cartesian3?.fromDegrees !== "function"
      || !Cesium.Matrix4?.IDENTITY) return false;
  const destination = Cesium.Cartesian3.fromDegrees(view.longitudeDeg, view.latitudeDeg, view.ellipsoidHeightM);
  camera.cancelFlight?.();
  camera.setView({
    destination,
    orientation: { heading: radians(view.headingDeg), pitch: radians(view.pitchDeg), roll: radians(view.rollDeg) },
    endTransform: Cesium.Matrix4.IDENTITY,
  });
  return true;
}

/** Resolve informational result references only against the supplied, already verified run. */
export function resolvePresentationBookmarkRun(bookmark, record) {
  const context = validatePresentationBookmark(bookmark).context;
  if (!RUN_CONTEXTS.has(context.kind)) return Object.freeze({ status: "not-applicable" });
  if (!isVerifiedSolverRunRecord(record) || context.runId !== record.manifest.runId
      || context.resultSha256 !== record.renderResult.provenance.resultSha256) {
    return Object.freeze({ status: "unavailable", reason: "The referenced verified result is unavailable." });
  }
  if (context.kind === "drainage-intervention" && !record.manifest.parentRunId) {
    return Object.freeze({ status: "unavailable", reason: "The verified result does not have a drainage baseline reference." });
  }
  const frameIndex = record.renderResult.frames.findIndex(({ timeSeconds }) => timeSeconds === context.frameTimeSeconds);
  if (frameIndex < 0) return Object.freeze({ status: "unavailable", reason: "The referenced saved frame is unavailable." });
  return Object.freeze({ status: "available", frameIndex });
}
