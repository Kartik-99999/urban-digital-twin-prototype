import { STUDY } from "./model.js";
import { createWgs84EnuFrame } from "./geodesy.js";

const STUDY_FRAME = createWgs84EnuFrame({
  longitudeDeg: STUDY.centerLon,
  latitudeDeg: STUDY.centerLat,
  ellipsoidHeightM: 0,
});
const WALK_SPEED_MPS = 1.6;
const RUN_SPEED_MPS = 4.8;
const ACCELERATION_MPS2 = 7;
const BRAKING_MPS2 = 10;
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
  const priorEastVelocityMps = finite(pose.velocityEastMps ?? 0, "pose.velocityEastMps");
  const priorNorthVelocityMps = finite(pose.velocityNorthMps ?? 0, "pose.velocityNorthMps");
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
  const targetEastVelocityMps = (forward * Math.sin(heading) + right * Math.cos(heading)) * speed * directionScale;
  const targetNorthVelocityMps = (forward * Math.cos(heading) - right * Math.sin(heading)) * speed * directionScale;
  const deltaEastVelocity = targetEastVelocityMps - priorEastVelocityMps;
  const deltaNorthVelocity = targetNorthVelocityMps - priorNorthVelocityMps;
  const velocityDeltaMagnitude = Math.hypot(deltaEastVelocity, deltaNorthVelocity);
  const acceleration = magnitude === 0 ? BRAKING_MPS2 : ACCELERATION_MPS2;
  const maximumVelocityDelta = acceleration * dt;
  const deltaScale = velocityDeltaMagnitude > maximumVelocityDelta && velocityDeltaMagnitude > 0
    ? maximumVelocityDelta / velocityDeltaMagnitude
    : 1;
  let velocityEastMps = priorEastVelocityMps + deltaEastVelocity * deltaScale;
  let velocityNorthMps = priorNorthVelocityMps + deltaNorthVelocity * deltaScale;
  const eastM = (priorEastVelocityMps + velocityEastMps) * 0.5 * dt;
  const northM = (priorNorthVelocityMps + velocityNorthMps) * 0.5 * dt;

  const currentLocal = STUDY_FRAME.geographicToEnu(longitudeDeg, latitudeDeg);
  const localEast = currentLocal.eastM + eastM;
  const localNorth = currentLocal.northM + northM;
  const extent = STUDY.extentM / 2;
  const boundedEast = Math.max(-extent, Math.min(extent, localEast));
  const boundedNorth = Math.max(-extent, Math.min(extent, localNorth));
  if (boundedEast !== localEast) velocityEastMps = 0;
  if (boundedNorth !== localNorth) velocityNorthMps = 0;
  const geographic = STUDY_FRAME.groundToGeographic(boundedEast, boundedNorth);

  return Object.freeze({
    longitudeDeg: geographic.longitudeDeg,
    latitudeDeg: geographic.latitudeDeg,
    headingRad: heading,
    pitchRad: pitch,
    velocityEastMps,
    velocityNorthMps,
  });
}

export const STREET_NAVIGATION_LIMITS = Object.freeze({
  walkSpeedMps: WALK_SPEED_MPS,
  runSpeedMps: RUN_SPEED_MPS,
  accelerationMps2: ACCELERATION_MPS2,
  brakingMps2: BRAKING_MPS2,
  localExtentM: STUDY.extentM,
  minimumPitchRad: MIN_PITCH_RAD,
  maximumPitchRad: MAX_PITCH_RAD,
});
