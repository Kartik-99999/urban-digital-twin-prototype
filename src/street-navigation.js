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
const PLAYER_CLEARANCE_RADIUS_M = 0.45;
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

function validateObstacles(obstacles) {
  if (obstacles === undefined) return [];
  if (!Array.isArray(obstacles)) throw new TypeError("Street navigation obstacles must be an array.");
  return obstacles.map((obstacle, index) => {
    if (!obstacle || typeof obstacle !== "object") {
      throw new TypeError(`Street navigation obstacle ${index} must be an object.`);
    }
    const x = finite(obstacle.x, `obstacles[${index}].x`);
    const y = finite(obstacle.y, `obstacles[${index}].y`);
    const widthM = finite(obstacle.widthM, `obstacles[${index}].widthM`);
    const lengthM = finite(obstacle.lengthM, `obstacles[${index}].lengthM`);
    const rotationRad = finite(obstacle.rotationRad ?? 0, `obstacles[${index}].rotationRad`);
    if (widthM <= 0 || lengthM <= 0) {
      throw new RangeError(`Street navigation obstacle ${index} dimensions must be positive.`);
    }
    return { x, y, widthM, lengthM, rotationRad };
  });
}

function clampToExtent(eastM, northM, extent) {
  return {
    eastM: Math.max(-extent, Math.min(extent, eastM)),
    northM: Math.max(-extent, Math.min(extent, northM)),
  };
}

function obstaclePenaltyAndNormal(eastM, northM, obstacle) {
  const deltaEast = eastM - obstacle.x;
  const deltaNorth = northM - obstacle.y;
  const cosine = Math.cos(obstacle.rotationRad);
  const sine = Math.sin(obstacle.rotationRad);
  const localEast = deltaEast * cosine + deltaNorth * sine;
  const localNorth = -deltaEast * sine + deltaNorth * cosine;
  const halfWidth = obstacle.widthM / 2;
  const halfLength = obstacle.lengthM / 2;
  const outsideEast = Math.abs(localEast) - halfWidth;
  const outsideNorth = Math.abs(localNorth) - halfLength;

  let signedDistanceM;
  let normalLocalEast;
  let normalLocalNorth;
  if (outsideEast > 0 || outsideNorth > 0) {
    const clampedEast = Math.max(-halfWidth, Math.min(halfWidth, localEast));
    const clampedNorth = Math.max(-halfLength, Math.min(halfLength, localNorth));
    const diffEast = localEast - clampedEast;
    const diffNorth = localNorth - clampedNorth;
    signedDistanceM = Math.hypot(diffEast, diffNorth);
    normalLocalEast = signedDistanceM > 0 ? diffEast / signedDistanceM : 0;
    normalLocalNorth = signedDistanceM > 0 ? diffNorth / signedDistanceM : 0;
  } else {
    signedDistanceM = Math.max(outsideEast, outsideNorth);
    if (outsideEast > outsideNorth) {
      normalLocalEast = localEast >= 0 ? 1 : -1;
      normalLocalNorth = 0;
    } else {
      normalLocalEast = 0;
      normalLocalNorth = localNorth >= 0 ? 1 : -1;
    }
  }

  return {
    penaltyM: Math.max(0, PLAYER_CLEARANCE_RADIUS_M - signedDistanceM),
    normalEast: normalLocalEast * cosine - normalLocalNorth * sine,
    normalNorth: normalLocalEast * sine + normalLocalNorth * cosine,
  };
}

function findWorstViolation(eastM, northM, obstacles, startPenalties) {
  let worst = null;
  for (let index = 0; index < obstacles.length; index += 1) {
    const evaluation = obstaclePenaltyAndNormal(eastM, northM, obstacles[index]);
    const increase = evaluation.penaltyM - startPenalties[index];
    if (increase > 1e-9 && (!worst || increase > worst.increase)) {
      worst = { index, increase, ...evaluation };
    }
  }
  return worst;
}

function projectAlongWall(deltaEast, deltaNorth, normalEast, normalNorth) {
  const dot = deltaEast * normalEast + deltaNorth * normalNorth;
  if (dot >= 0) return { eastM: deltaEast, northM: deltaNorth };
  const projectedEast = deltaEast - dot * normalEast;
  const projectedNorth = deltaNorth - dot * normalNorth;
  return {
    eastM: Math.abs(projectedEast) < 1e-12 ? 0 : projectedEast,
    northM: Math.abs(projectedNorth) < 1e-12 ? 0 : projectedNorth,
  };
}

function resolveMovementWithObstacles(
  startEast,
  startNorth,
  localEast,
  localNorth,
  velocityEastMps,
  velocityNorthMps,
  obstacles,
  extent,
) {
  const bounded = clampToExtent(localEast, localNorth, extent);
  let nextVelEast = bounded.eastM !== localEast ? 0 : velocityEastMps;
  let nextVelNorth = bounded.northM !== localNorth ? 0 : velocityNorthMps;

  if (obstacles.length === 0) {
    return {
      eastM: bounded.eastM,
      northM: bounded.northM,
      velocityEastMps: nextVelEast,
      velocityNorthMps: nextVelNorth,
    };
  }

  const startPenalties = obstacles.map((obs) => obstaclePenaltyAndNormal(startEast, startNorth, obs).penaltyM);
  const fullViolation = findWorstViolation(bounded.eastM, bounded.northM, obstacles, startPenalties);
  if (!fullViolation) {
    return {
      eastM: bounded.eastM,
      northM: bounded.northM,
      velocityEastMps: nextVelEast,
      velocityNorthMps: nextVelNorth,
    };
  }

  let safeEast = startEast;
  let safeNorth = startNorth;
  let contactProbe = bounded;
  let remainingFraction = 1;
  const startClear = startPenalties.every((penalty) => penalty === 0);
  if (startClear) {
    let lo = 0;
    let hi = 1;
    const stepEast = bounded.eastM - startEast;
    const stepNorth = bounded.northM - startNorth;
    for (let iter = 0; iter < 10; iter += 1) {
      const mid = (lo + hi) * 0.5;
      const probe = clampToExtent(startEast + stepEast * mid, startNorth + stepNorth * mid, extent);
      if (findWorstViolation(probe.eastM, probe.northM, obstacles, startPenalties)) {
        hi = mid;
        contactProbe = probe;
      } else {
        lo = mid;
      }
    }
    const safePoint = clampToExtent(startEast + stepEast * lo, startNorth + stepNorth * lo, extent);
    safeEast = safePoint.eastM;
    safeNorth = safePoint.northM;
    remainingFraction = 1 - lo;
  }

  const remEast = (bounded.eastM - startEast) * remainingFraction;
  const remNorth = (bounded.northM - startNorth) * remainingFraction;
  const contactNormal = startClear
    ? obstaclePenaltyAndNormal(contactProbe.eastM, contactProbe.northM, obstacles[fullViolation.index])
    : obstaclePenaltyAndNormal(safeEast, safeNorth, obstacles[fullViolation.index]);

  const slid = projectAlongWall(remEast, remNorth, contactNormal.normalEast, contactNormal.normalNorth);
  const slidVel = projectAlongWall(nextVelEast, nextVelNorth, contactNormal.normalEast, contactNormal.normalNorth);
  nextVelEast = slidVel.eastM;
  nextVelNorth = slidVel.northM;

  let candidate = clampToExtent(safeEast + slid.eastM, safeNorth + slid.northM, extent);
  if (candidate.eastM !== safeEast + slid.eastM) nextVelEast = 0;
  if (candidate.northM !== safeNorth + slid.northM) nextVelNorth = 0;

  const secondViolation = findWorstViolation(candidate.eastM, candidate.northM, obstacles, startPenalties);
  if (!secondViolation) {
    return {
      eastM: candidate.eastM,
      northM: candidate.northM,
      velocityEastMps: nextVelEast,
      velocityNorthMps: nextVelNorth,
    };
  }

  const secondNormal = obstaclePenaltyAndNormal(candidate.eastM, candidate.northM, obstacles[secondViolation.index]);
  const secondSlid = projectAlongWall(slid.eastM, slid.northM, secondNormal.normalEast, secondNormal.normalNorth);
  const secondVel = projectAlongWall(nextVelEast, nextVelNorth, secondNormal.normalEast, secondNormal.normalNorth);
  candidate = clampToExtent(safeEast + secondSlid.eastM, safeNorth + secondSlid.northM, extent);
  if (!findWorstViolation(candidate.eastM, candidate.northM, obstacles, startPenalties)) {
    return {
      eastM: candidate.eastM,
      northM: candidate.northM,
      velocityEastMps: candidate.eastM !== safeEast + secondSlid.eastM ? 0 : secondVel.eastM,
      velocityNorthMps: candidate.northM !== safeNorth + secondSlid.northM ? 0 : secondVel.northM,
    };
  }

  const axisCandidates = [
    { eastM: bounded.eastM, northM: safeNorth, velEast: nextVelEast, velNorth: 0 },
    { eastM: safeEast, northM: bounded.northM, velEast: 0, velNorth: nextVelNorth },
  ].filter((item) => !findWorstViolation(item.eastM, item.northM, obstacles, startPenalties));

  if (axisCandidates.length > 0) {
    axisCandidates.sort((a, b) => (
      Math.hypot(b.eastM - safeEast, b.northM - safeNorth)
      - Math.hypot(a.eastM - safeEast, a.northM - safeNorth)
    ));
    const [best] = axisCandidates;
    return {
      eastM: best.eastM,
      northM: best.northM,
      velocityEastMps: best.velEast,
      velocityNorthMps: best.velNorth,
    };
  }

  return { eastM: safeEast, northM: safeNorth, velocityEastMps: 0, velocityNorthMps: 0 };
}

/** Advance a ground-level camera pose using local east/north movement. */
export function stepStreetPose(pose, input, deltaSeconds, rawObstacles = []) {
  if (!pose || typeof pose !== "object" || !input || typeof input !== "object") {
    throw new TypeError("Street navigation requires a pose and input state.");
  }
  const obstacles = validateObstacles(rawObstacles);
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
  const resolved = resolveMovementWithObstacles(
    currentLocal.eastM,
    currentLocal.northM,
    localEast,
    localNorth,
    velocityEastMps,
    velocityNorthMps,
    obstacles,
    STUDY.extentM / 2,
  );
  const geographic = STUDY_FRAME.groundToGeographic(resolved.eastM, resolved.northM);

  return Object.freeze({
    longitudeDeg: geographic.longitudeDeg,
    latitudeDeg: geographic.latitudeDeg,
    headingRad: heading,
    pitchRad: pitch,
    velocityEastMps: resolved.velocityEastMps,
    velocityNorthMps: resolved.velocityNorthMps,
  });
}

export const STREET_NAVIGATION_LIMITS = Object.freeze({
  walkSpeedMps: WALK_SPEED_MPS,
  runSpeedMps: RUN_SPEED_MPS,
  accelerationMps2: ACCELERATION_MPS2,
  brakingMps2: BRAKING_MPS2,
  playerClearanceRadiusM: PLAYER_CLEARANCE_RADIUS_M,
  localExtentM: STUDY.extentM,
  minimumPitchRad: MIN_PITCH_RAD,
  maximumPitchRad: MAX_PITCH_RAD,
});
