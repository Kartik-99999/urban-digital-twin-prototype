import test from "node:test";
import assert from "node:assert/strict";
import { STUDY } from "../src/model.js";
import { stepStreetPose, STREET_NAVIGATION_LIMITS } from "../src/street-navigation.js";
import { createWgs84EnuFrame } from "../src/geodesy.js";

const centerPose = { longitudeDeg: STUDY.centerLon, latitudeDeg: STUDY.centerLat, headingRad: 0, pitchRad: -0.08 };
const studyFrame = createWgs84EnuFrame({ longitudeDeg: STUDY.centerLon, latitudeDeg: STUDY.centerLat });

test("first-person movement advances along the camera heading in local east/north metres", () => {
  const north = stepStreetPose(centerPose, { forward: true }, 0.05);
  const northLocal = studyFrame.geographicToEnu(north.longitudeDeg, north.latitudeDeg);
  assert.ok(Math.abs(northLocal.northM - 0.00875) < 1e-7);
  assert.ok(Math.abs(northLocal.eastM) < 1e-7);

  const east = stepStreetPose({ ...centerPose, headingRad: Math.PI / 2 }, { forward: true }, 0.05);
  const eastLocal = studyFrame.geographicToEnu(east.longitudeDeg, east.latitudeDeg);
  assert.ok(Math.abs(eastLocal.eastM - 0.00875) < 1e-7);
  assert.ok(Math.abs(eastLocal.northM) < 1e-7);
});

test("strafe, walk/run speeds, and frame-time clamping are deterministic", () => {
  const strafe = stepStreetPose(centerPose, { right: true }, 0.05);
  assert.ok(studyFrame.geographicToEnu(strafe.longitudeDeg, strafe.latitudeDeg).eastM > 0);
  let walk = centerPose;
  let run = centerPose;
  for (let frame = 0; frame < 10; frame += 1) {
    walk = stepStreetPose(walk, { forward: true }, 0.05);
    run = stepStreetPose(run, { forward: true, run: true }, 0.05);
  }
  assert.ok((run.latitudeDeg - centerPose.latitudeDeg) > (walk.latitudeDeg - centerPose.latitudeDeg));
  assert.deepEqual(stepStreetPose(centerPose, { forward: true }, 1), stepStreetPose(centerPose, { forward: true }, 0.05));
});

test("diagonal movement is normalized to the same speed as straight movement", () => {
  const diagonal = stepStreetPose(centerPose, { forward: true, right: true }, 0.05);
  const { eastM, northM } = studyFrame.geographicToEnu(diagonal.longitudeDeg, diagonal.latitudeDeg);
  assert.ok(Math.abs(Math.hypot(eastM, northM) - 0.00875) < 1e-7);
});

test("street movement accelerates smoothly and coasts to rest after input release", () => {
  let moving = centerPose;
  for (let frame = 0; frame < 12; frame += 1) moving = stepStreetPose(moving, { forward: true }, 0.05);
  assert.ok(moving.velocityNorthMps > 1.5);
  const released = stepStreetPose(moving, {}, 0.05);
  const movingNorth = studyFrame.geographicToEnu(moving.longitudeDeg, moving.latitudeDeg).northM;
  const releasedNorth = studyFrame.geographicToEnu(released.longitudeDeg, released.latitudeDeg).northM;
  assert.ok(releasedNorth > movingNorth);
  assert.ok(released.velocityNorthMps < moving.velocityNorthMps);

  let stopped = released;
  for (let frame = 0; frame < 10; frame += 1) stopped = stepStreetPose(stopped, {}, 0.05);
  assert.equal(stopped.velocityNorthMps, 0);
  assert.ok(studyFrame.geographicToEnu(stopped.longitudeDeg, stopped.latitudeDeg).northM > releasedNorth);
});

test("street camera clearance blocks building penetration and allows escape from an overlap", () => {
  const building = { x: 0, y: 0, widthM: 10, lengthM: 10 };
  const atSouthWall = {
    ...centerPose,
    ...studyFrame.groundToGeographic(0, -5.3),
    velocityNorthMps: 1,
  };
  const blocked = stepStreetPose(atSouthWall, { forward: true }, 0.05, [building]);
  const blockedLocal = studyFrame.geographicToEnu(blocked.longitudeDeg, blocked.latitudeDeg);
  assert.ok(blockedLocal.northM <= -5.3 + 1e-7);
  assert.equal(blocked.velocityNorthMps, 0);

  const insideBuilding = { ...centerPose, ...studyFrame.groundToGeographic(0, 0) };
  const escaping = stepStreetPose(insideBuilding, { backward: true }, 0.05, [building]);
  const escapingLocal = studyFrame.geographicToEnu(escaping.longitudeDeg, escaping.latitudeDeg);
  assert.ok(escapingLocal.northM < 0);
});

test("street camera clearance permits movement around oriented building footprints", () => {
  const building = { x: 0, y: 0, widthM: 10, lengthM: 4, rotationRad: Math.PI / 4 };
  const onClearSide = { ...centerPose, ...studyFrame.groundToGeographic(6, 0) };
  const moved = stepStreetPose(onClearSide, { forward: true }, 0.05, [building]);
  const local = studyFrame.geographicToEnu(moved.longitudeDeg, moved.latitudeDeg);
  assert.ok(local.northM > 0);

  const outwardLocal = { eastM: 0, northM: -2.3 };
  const angle = building.rotationRad;
  const outwardWorld = studyFrame.groundToGeographic(
    outwardLocal.eastM * Math.cos(angle) - outwardLocal.northM * Math.sin(angle),
    outwardLocal.eastM * Math.sin(angle) + outwardLocal.northM * Math.cos(angle),
  );
  const facingBuilding = {
    ...centerPose,
    ...outwardWorld,
    headingRad: Math.PI * 7 / 4,
    velocityEastMps: -0.7,
    velocityNorthMps: 0.7,
  };
  const blocked = stepStreetPose(facingBuilding, { forward: true }, 0.05, [building]);
  const blockedWorld = studyFrame.geographicToEnu(blocked.longitudeDeg, blocked.latitudeDeg);
  const relativeEast = blockedWorld.eastM - building.x;
  const relativeNorth = blockedWorld.northM - building.y;
  const blockedLocalNorth = -relativeEast * Math.sin(angle) + relativeNorth * Math.cos(angle);
  assert.ok(blockedLocalNorth <= outwardLocal.northM + 1e-7);
  assert.equal(blocked.velocityEastMps, 0);
  assert.equal(blocked.velocityNorthMps, 0);
});

test("street camera slides smoothly along oriented walls and avoids second-obstacle masking", () => {
  const angled = { x: 0, y: 0, widthM: 10, lengthM: 4, rotationRad: Math.PI / 4 };
  const angle = angled.rotationRad;
  const startLocal = { eastM: 0, northM: -2.46 };
  const startWorld = studyFrame.groundToGeographic(
    startLocal.eastM * Math.cos(angle) - startLocal.northM * Math.sin(angle),
    startLocal.eastM * Math.sin(angle) + startLocal.northM * Math.cos(angle),
  );
  // Walking straight north into a 45-degree rotated face slides NE along the wall tangent without penetrating.
  const sliding = stepStreetPose(
    { ...centerPose, ...startWorld, headingRad: 0, velocityNorthMps: 1.6 },
    { forward: true },
    0.05,
    [angled],
  );
  const slidingWorld = studyFrame.geographicToEnu(sliding.longitudeDeg, sliding.latitudeDeg);
  const slidingLocalEast = slidingWorld.eastM * Math.cos(angle) + slidingWorld.northM * Math.sin(angle);
  const slidingLocalNorth = -slidingWorld.eastM * Math.sin(angle) + slidingWorld.northM * Math.cos(angle);
  assert.ok(slidingLocalEast > 0.03);
  assert.ok(slidingLocalNorth <= -2.45 + 1e-7);
  assert.ok(sliding.velocityEastMps > 0.5 && sliding.velocityNorthMps > 0.5);

  // Overlapping building A must not allow entering a separate building B.
  const overlapA = { x: -4, y: 0, widthM: 10, lengthM: 10 };
  const neighborB = { x: 2, y: 0, widthM: 2, lengthM: 10 };
  const insideA = { ...centerPose, ...studyFrame.groundToGeographic(0.5, 0), headingRad: Math.PI / 2, velocityEastMps: 1.6 };
  const blockedAtB = stepStreetPose(insideA, { forward: true }, 0.05, [overlapA, neighborB]);
  const blockedBLocal = studyFrame.geographicToEnu(blockedAtB.longitudeDeg, blockedAtB.latitudeDeg);
  assert.ok(blockedBLocal.eastM <= 0.55 + 1e-7);
  assert.equal(blockedAtB.velocityEastMps, 0);

  // Coasting into an obstacle stops cleanly at the clearance boundary.
  const approaching = { ...centerPose, ...studyFrame.groundToGeographic(0, -5.6), velocityNorthMps: 4.8 };
  const coastBlocked = stepStreetPose(approaching, {}, 0.05, [{ x: 0, y: 0, widthM: 10, lengthM: 10 }]);
  const coastLocal = studyFrame.geographicToEnu(coastBlocked.longitudeDeg, coastBlocked.latitudeDeg);
  assert.ok(coastLocal.northM <= -5.45 + 1e-7);
  assert.ok(coastLocal.northM > -5.59);
  assert.equal(coastBlocked.velocityNorthMps, 0);
});

test("street camera slides along angled polygon edges and stops in concave corners", () => {
  const lShape = {
    kind: "polygon",
    rings: [[
      [-10, 0], [0, 0], [0, -10], [10, -10], [10, 10], [-10, 10],
    ]],
  };
  // Walking diagonally NE into the inner concave corner (-0.45, -0.45) stops cleanly without entering either wall.
  const atNook = {
    ...centerPose,
    ...studyFrame.groundToGeographic(-0.5, -0.5),
    headingRad: Math.PI / 4,
    velocityEastMps: 1.1,
    velocityNorthMps: 1.1,
  };
  const stoppedAtCorner = stepStreetPose(atNook, { forward: true }, 0.05, [lShape]);
  const cornerLocal = studyFrame.geographicToEnu(stoppedAtCorner.longitudeDeg, stoppedAtCorner.latitudeDeg);
  assert.ok(cornerLocal.eastM <= -0.45 + 1e-7);
  assert.ok(cornerLocal.northM <= -0.45 + 1e-7);
  assert.equal(stoppedAtCorner.velocityEastMps, 0);
  assert.equal(stoppedAtCorner.velocityNorthMps, 0);

  // Escaping from inside a polygon moves toward the nearest boundary without sticking.
  const insideL = { ...centerPose, ...studyFrame.groundToGeographic(2, 2), headingRad: Math.PI };
  const escaped = stepStreetPose(insideL, { forward: true }, 0.05, [lShape]);
  const escapedLocal = studyFrame.geographicToEnu(escaped.longitudeDeg, escaped.latitudeDeg);
  assert.ok(escapedLocal.northM < 2);
});

test("look controls wrap heading, clamp pitch, and keep movement inside the pilot extent", () => {
  const looked = stepStreetPose(centerPose, { lookDeltaX: -1000, lookDeltaY: 1000 }, 0.01);
  assert.ok(looked.headingRad >= 0 && looked.headingRad < 2 * Math.PI);
  assert.equal(looked.pitchRad, STREET_NAVIGATION_LIMITS.minimumPitchRad);

  const edgeLocation = studyFrame.groundToGeographic(STREET_NAVIGATION_LIMITS.localExtentM / 2, 0);
  const edge = { ...centerPose, ...edgeLocation };
  const bounded = stepStreetPose(edge, { right: true }, 0.05);
  const boundedLocal = studyFrame.geographicToEnu(bounded.longitudeDeg, bounded.latitudeDeg);
  assert.ok(boundedLocal.eastM <= STREET_NAVIGATION_LIMITS.localExtentM / 2 + 1e-7);
  assert.equal(bounded.velocityEastMps, 0);
});

test("street navigation rejects invalid poses and non-finite frame durations", () => {
  assert.throws(() => stepStreetPose({ ...centerPose, latitudeDeg: 91 }, {}, 0.01), /outside valid bounds/);
  assert.throws(() => stepStreetPose(centerPose, {}, Number.NaN), /deltaSeconds must be finite/);
  assert.throws(() => stepStreetPose(centerPose, {}, 0.01, [{ x: 0, y: 0, widthM: -1, lengthM: 5 }]), /dimensions must be positive/);
});
