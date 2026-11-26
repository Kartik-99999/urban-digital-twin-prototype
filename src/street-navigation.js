import { STUDY } from "./model.js";
import { createWgs84EnuFrame } from "./geodesy.js";

const STUDY_FRAME = createWgs84EnuFrame({
  longitudeDeg: STUDY.centerLon,
  latitudeDeg: STUDY.centerLat,
  ellipsoidHeightM: 0,
});
const WALK_SPEED_MPS = 5;
const RUN_SPEED_MPS = 14;
const TURN_RATE_RADPS = 1.35;
const MOUSE_SENSITIVITY = 0.0025;
const MIN_PITCH_RAD = -1.1;
const MAX_PITCH_RAD = 0.32;

function finite(value, label) {
  if (!Number.isFinite(value)) throw new TypeError(`${label} must be finite.`);
  return value;
}

function wrapHeading(heading) {
  return ((heading % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
}

/** Advance a ground-level camera pose using local east/north movement. */
export function stepStreetPose(pose, input, deltaSeconds) {
  if (!pose || typeof pose !== "object" || !input || typeof input !== "object") {
    throw new TypeError("Street navigation requires a pose and input state.");
  }
  const longitudeDeg = finite(pose.longitudeDeg, "pose.longitudeDeg");
  const latitudeDeg = finite(pose.latitudeDeg, "pose.latitudeDeg");
  const headingRad = finite(pose.headingRad, "pose.headingRad");
  const pitchRad = finite(pose.pitchRad, "pose.pitchRad");
  const elapsed = finite(deltaSeconds, "deltaSeconds");
  if (latitudeDeg < -90 || latitudeDeg > 90 || longitudeDeg < -180 || longitudeDeg > 180 || elapsed < 0) {
    throw new RangeError("Street navigation pose or elapsed time is outside valid bounds.");
  }

  const dt = Math.min(elapsed, 0.05);
  const heading = wrapHeading(headingRad
    + ((input.turnRight ? 1 : 0) - (input.turnLeft ? 1 : 0)) * TURN_RATE_RADPS * dt
    + finite(input.lookDeltaX ?? 0, "input.lookDeltaX") * MOUSE_SENSITIVITY);
  const pitch = Math.max(MIN_PITCH_RAD, Math.min(MAX_PITCH_RAD,
    pitchRad - finite(input.lookDeltaY ?? 0, "input.lookDeltaY") * MOUSE_SENSITIVITY));

  const forward = (input.forward ? 1 : 0) - (input.backward ? 1 : 0);
  const right = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  const magnitude = Math.hypot(forward, right);
  const directionScale = magnitude > 1 ? 1 / magnitude : 1;
  const speed = input.run ? RUN_SPEED_MPS : WALK_SPEED_MPS;
  const distance = speed * dt * directionScale;
  const eastM = forward * Math.sin(heading) * distance + right * Math.cos(heading) * distance;
  const northM = forward * Math.cos(heading) * distance - right * Math.sin(heading) * distance;

  const currentLocal = STUDY_FRAME.geographicToEnu(longitudeDeg, latitudeDeg);
  const localEast = currentLocal.eastM + eastM;
  const localNorth = currentLocal.northM + northM;
  const extent = STUDY.extentM / 2;
  const boundedEast = Math.max(-extent, Math.min(extent, localEast));
  const boundedNorth = Math.max(-extent, Math.min(extent, localNorth));
  const geographic = STUDY_FRAME.groundToGeographic(boundedEast, boundedNorth);

  return Object.freeze({
    longitudeDeg: geographic.longitudeDeg,
    latitudeDeg: geographic.latitudeDeg,
    headingRad: heading,
    pitchRad: pitch,
  });
}

export const STREET_NAVIGATION_LIMITS = Object.freeze({
  walkSpeedMps: WALK_SPEED_MPS,
  runSpeedMps: RUN_SPEED_MPS,
  localExtentM: STUDY.extentM,
  minimumPitchRad: MIN_PITCH_RAD,
  maximumPitchRad: MAX_PITCH_RAD,
});
