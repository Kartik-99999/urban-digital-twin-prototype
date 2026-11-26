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
  assert.ok(Math.abs(northLocal.northM - 0.25) < 1e-7);
  assert.ok(Math.abs(northLocal.eastM) < 1e-7);

  const east = stepStreetPose({ ...centerPose, headingRad: Math.PI / 2 }, { forward: true }, 0.05);
  const eastLocal = studyFrame.geographicToEnu(east.longitudeDeg, east.latitudeDeg);
  assert.ok(Math.abs(eastLocal.eastM - 0.25) < 1e-7);
  assert.ok(Math.abs(eastLocal.northM) < 1e-7);
});

test("strafe, walk/run speeds, and frame-time clamping are deterministic", () => {
  const strafe = stepStreetPose(centerPose, { right: true }, 0.05);
  assert.ok(studyFrame.geographicToEnu(strafe.longitudeDeg, strafe.latitudeDeg).eastM > 0);
  const walk = stepStreetPose(centerPose, { forward: true }, 0.05);
  const run = stepStreetPose(centerPose, { forward: true, run: true }, 0.05);
  assert.ok((run.latitudeDeg - centerPose.latitudeDeg) > (walk.latitudeDeg - centerPose.latitudeDeg));
  assert.deepEqual(stepStreetPose(centerPose, { forward: true }, 1), walk);
});

test("diagonal movement is normalized to the same speed as straight movement", () => {
  const diagonal = stepStreetPose(centerPose, { forward: true, right: true }, 0.05);
  const { eastM, northM } = studyFrame.geographicToEnu(diagonal.longitudeDeg, diagonal.latitudeDeg);
  assert.ok(Math.abs(Math.hypot(eastM, northM) - 0.25) < 1e-7);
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
});

test("street navigation rejects invalid poses and non-finite frame durations", () => {
  assert.throws(() => stepStreetPose({ ...centerPose, latitudeDeg: 91 }, {}, 0.01), /outside valid bounds/);
  assert.throws(() => stepStreetPose(centerPose, {}, Number.NaN), /deltaSeconds must be finite/);
});
