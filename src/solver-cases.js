// Identify externally computed solver results by the physical inputs of a run.
// Scenario names, timestamps and lineage are deliberately excluded: two runs with
// the same rainfall, synthetic grid descriptor, inlet set and output interval
// describe the same hydraulic case, whatever the user called them.
import { canonicalJson } from "./scenario.js";
import { STUDY } from "./model.js";

export const SOLVER_CASE_FORMAT = "urban-pilot-solver-case";
export const SOLVER_CASE_VERSION = 1;
export const SOLVER_CASE_KEY_VERSION = "urban-solver-case-key-1";

async function sha256Hex(text) {
  if (!globalThis.crypto?.subtle) {
    throw new Error("Web Crypto SHA-256 is required to match precomputed solver results.");
  }
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The exact manifest fields that determine the hydraulic problem. */
export function solverCaseKeyMaterial(manifest) {
  if (!manifest?.inputs?.rainfall || !manifest.inputs.grid || !manifest.inputs.drainage || !manifest.model) {
    throw new TypeError("A complete run manifest is required to derive a solver case key.");
  }
  const minutes = manifest.model.time_step_minutes;
  if (!Number.isFinite(minutes) || minutes <= 0) throw new RangeError("The manifest must declare a positive output interval.");
  return {
    keyVersion: SOLVER_CASE_KEY_VERSION,
    rainfall: manifest.inputs.rainfall,
    grid: manifest.inputs.grid,
    drainage: manifest.inputs.drainage,
    outputIntervalSeconds: minutes * 60,
  };
}

export async function computeSolverCaseKey(manifest) {
  return "sha256:" + await sha256Hex(canonicalJson(solverCaseKeyMaterial(manifest)));
}

/** Column-major-free, row-ordered arrays of the static synthetic grid inputs. */
export function gridArrays(cells) {
  if (!Array.isArray(cells) || cells.length !== STUDY.rows * STUDY.cols) {
    throw new RangeError(`A complete ${STUDY.rows} × ${STUDY.cols} synthetic grid is required.`);
  }
  cells.forEach((cell, index) => {
    if (cell.row * STUDY.cols + cell.col !== index) throw new RangeError("Grid cells must be ordered south-to-north, west-to-east.");
  });
  return {
    elevationM: cells.map((cell) => cell.elevationM),
    infiltrationMmHr: cells.map((cell) => cell.infiltrationMmHr),
    manningN: cells.map((cell) => cell.roughness),
  };
}

// Elevations come from Math.exp/sin/cos, whose last bit can differ between
// JavaScript engines (Chrome 158 and Node 24 disagree by 8.9e-16 m on one
// cell). Fingerprint values at 1e-6 so engines agree; that is far finer than
// any physical meaning of these synthetic inputs.
export const GRID_FINGERPRINT_VERSION = "urban-grid-fingerprint-2";
const FINGERPRINT_DECIMALS = 6;

export async function computeGridFingerprint(cells) {
  const arrays = gridArrays(cells);
  const rounded = Object.fromEntries(Object.entries(arrays)
    .map(([key, values]) => [key, values.map((value) => value.toFixed(FINGERPRINT_DECIMALS))]));
  return "sha256:" + await sha256Hex(canonicalJson({
    fingerprintVersion: GRID_FINGERPRINT_VERSION,
    rows: STUDY.rows,
    columns: STUDY.cols,
    cellSizeM: STUDY.cellSizeM,
    originEastM: -STUDY.extentM / 2,
    originNorthM: -STUDY.extentM / 2,
    rowOrder: "south-to-north",
    ...rounded,
  }));
}

/**
 * Structural JSON equality with a relative tolerance for numbers. Case files store the
 * synthetic grid at full precision, and engines can differ in the last bit of
 * Math.exp/sin/cos, so a freshness check must not demand bit-identical floats.
 */
export function jsonEqualWithin(a, b, tolerance = 1e-9) {
  if (typeof a === "number" && typeof b === "number") {
    return a === b || Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(a), Math.abs(b));
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length
      && a.every((item, index) => jsonEqualWithin(item, b[index], tolerance));
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length
      && keys.every((key) => Object.hasOwn(b, key) && jsonEqualWithin(a[key], b[key], tolerance));
  }
  return a === b;
}
