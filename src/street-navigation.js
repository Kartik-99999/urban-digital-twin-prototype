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

function validateRing(ring, label) {
  if (!Array.isArray(ring) || ring.length < 3) {
    throw new TypeError(`${label} must contain at least 3 vertices.`);
  }
  return ring.map((point, index) => {
    if (!Array.isArray(point) || point.length < 2) {
      throw new TypeError(`${label}[${index}] must contain east and north metres.`);
    }
    return [finite(point[0], `${label}[${index}][0]`), finite(point[1], `${label}[${index}][1]`)];
  });
}

function computePolygonBounds(rings) {
  let minEastM = Infinity;
  let maxEastM = -Infinity;
  let minNorthM = Infinity;
  let maxNorthM = -Infinity;
  for (const ring of rings) {
    for (const [eastM, northM] of ring) {
      if (eastM < minEastM) minEastM = eastM;
      if (eastM > maxEastM) maxEastM = eastM;
      if (northM < minNorthM) minNorthM = northM;
      if (northM > maxNorthM) maxNorthM = northM;
    }
  }
  return { minEastM, maxEastM, minNorthM, maxNorthM };
}

function validateObstacles(obstacles) {
  if (obstacles === undefined) return [];
  if (!Array.isArray(obstacles)) throw new TypeError("Street navigation obstacles must be an array.");
  return obstacles.map((obstacle, index) => {
    if (!obstacle || typeof obstacle !== "object") {
      throw new TypeError(`Street navigation obstacle ${index} must be an object.`);
    }
    if (obstacle.kind === "polygon") {
      if (!Array.isArray(obstacle.rings) || obstacle.rings.length === 0) {
        throw new TypeError(`Street navigation obstacle ${index} polygon requires at least one ring.`);
      }
      const rings = obstacle.rings.map((ring, ringIndex) => validateRing(ring, `obstacles[${index}].rings[${ringIndex}]`));
      const bounds = obstacle.bounds && typeof obstacle.bounds === "object"
        ? {
            minEastM: finite(obstacle.bounds.minEastM, `obstacles[${index}].bounds.minEastM`),
            maxEastM: finite(obstacle.bounds.maxEastM, `obstacles[${index}].bounds.maxEastM`),
            minNorthM: finite(obstacle.bounds.minNorthM, `obstacles[${index}].bounds.minNorthM`),
            maxNorthM: finite(obstacle.bounds.maxNorthM, `obstacles[${index}].bounds.maxNorthM`),
          }
        : computePolygonBounds(rings);
      return { kind: "polygon", rings, bounds };
    }
    const x = finite(obstacle.x, `obstacles[${index}].x`);
    const y = finite(obstacle.y, `obstacles[${index}].y`);
    const widthM = finite(obstacle.widthM, `obstacles[${index}].widthM`);
    const lengthM = finite(obstacle.lengthM, `obstacles[${index}].lengthM`);
    const rotationRad = finite(obstacle.rotationRad ?? 0, `obstacles[${index}].rotationRad`);
    if (widthM <= 0 || lengthM <= 0) {
      throw new RangeError(`Street navigation obstacle ${index} dimensions must be positive.`);
    }
    return { kind: "box", x, y, widthM, lengthM, rotationRad };
  });
}

function clampToExtent(eastM, northM, extent) {
  return {
    eastM: Math.max(-extent, Math.min(extent, eastM)),
    northM: Math.max(-extent, Math.min(extent, northM)),
  };
}

function pointInPolygonRings(eastM, northM, rings) {
  let inside = false;
  for (const ring of rings) {
    for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
      const a = ring[index];
      const b = ring[previous];
      const crosses = (a[1] > northM) !== (b[1] > northM)
        && eastM < (b[0] - a[0]) * (northM - a[1]) / (b[1] - a[1] || 1e-12) + a[0];
      if (crosses) inside = !inside;
    }
  }
  return inside;
}

function polygonPenaltyAndNormal(eastM, northM, obstacle) {
  const { bounds, rings } = obstacle;
  const dxBox = eastM < bounds.minEastM ? bounds.minEastM - eastM : eastM > bounds.maxEastM ? eastM - bounds.maxEastM : 0;
  const dyBox = northM < bounds.minNorthM ? bounds.minNorthM - northM : northM > bounds.maxNorthM ? northM - bounds.maxNorthM : 0;
  if (Math.hypot(dxBox, dyBox) >= PLAYER_CLEARANCE_RADIUS_M) {
    return { penaltyM: 0, normalEast: 0, normalNorth: 0 };
  }

  let bestDistSq = Infinity;
  let bestProjEast = eastM;
  let bestProjNorth = northM;
  let bestEdgeA = null;
  let bestEdgeB = null;

  for (const ring of rings) {
    for (let index = 0; index < ring.length; index += 1) {
      const a = ring[index];
      const b = ring[(index + 1) % ring.length];
      const abEast = b[0] - a[0];
      const abNorth = b[1] - a[1];
      const lenSq = abEast * abEast + abNorth * abNorth;
      const t = lenSq > 0
        ? Math.max(0, Math.min(1, ((eastM - a[0]) * abEast + (northM - a[1]) * abNorth) / lenSq))
        : 0;
      const projEast = a[0] + t * abEast;
      const projNorth = a[1] + t * abNorth;
      const diffEast = eastM - projEast;
      const diffNorth = northM - projNorth;
      const distSq = diffEast * diffEast + diffNorth * diffNorth;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestProjEast = projEast;
        bestProjNorth = projNorth;
        bestEdgeA = a;
        bestEdgeB = b;
      }
    }
  }

  const inside = pointInPolygonRings(eastM, northM, rings);
  const minDist = Math.sqrt(bestDistSq);
  const signedDistanceM = inside ? -minDist : minDist;
  let normalEast = 0;
  let normalNorth = 0;
  if (minDist > 1e-12) {
    const sign = inside ? -1 : 1;
    normalEast = sign * (eastM - bestProjEast) / minDist;
    normalNorth = sign * (northM - bestProjNorth) / minDist;
  } else if (bestEdgeA && bestEdgeB) {
    const edgeEast = bestEdgeB[0] - bestEdgeA[0];
    const edgeNorth = bestEdgeB[1] - bestEdgeA[1];
    const edgeLen = Math.hypot(edgeEast, edgeNorth);
    if (edgeLen > 0) {
      const candEast = edgeNorth / edgeLen;
      const candNorth = -edgeEast / edgeLen;
      const probeInside = pointInPolygonRings(eastM + candEast * 1e-4, northM + candNorth * 1e-4, rings);
      normalEast = probeInside ? -candEast : candEast;
      normalNorth = probeInside ? -candNorth : candNorth;
    }
  }

  return {
    penaltyM: Math.max(0, PLAYER_CLEARANCE_RADIUS_M - signedDistanceM),
    normalEast,
    normalNorth,
  };
}

function obstaclePenaltyAndNormal(eastM, northM, obstacle) {
  if (obstacle.kind === "polygon") return polygonPenaltyAndNormal(eastM, northM, obstacle);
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
