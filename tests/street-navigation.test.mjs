import test from "node:test";
import assert from "node:assert/strict";
import { STUDY } from "../src/model.js";
import { stepStreetPose, STREET_NAVIGATION_LIMITS } from "../src/street-navigation.js";

const centerPose = { longitudeDeg: STUDY.centerLon, latitudeDeg: STUDY.centerLat, headingRad: 0, pitchRad: -0.08 };

test("first-person movement advances along the camera heading in local east/north metres", () => {
  const north = stepStreetPose(centerPose, { forward: true }, 0.05);
  assert.ok(north.latitudeDeg > centerPose.latitudeDeg);
  assert.ok(Math.abs((north.latitudeDeg - centerPose.latitudeDeg) * 111_132 - 0.25) < 1e-6);

  const east = stepStreetPose({ ...centerPose, headingRad: Math.PI / 2 }, { forward: true }, 0.05);
  assert.ok(east.longitudeDeg > centerPose.longitudeDeg);
  assert.ok(Math.abs((east.longitudeDeg - centerPose.longitudeDeg) * 111_320 * Math.cos(STUDY.centerLat * Math.PI / 180) - 0.25) < 1e-6);
});

test("strafe, walk/run speeds, and frame-time clamping are deterministic", () => {
  const strafe = stepStreetPose(centerPose, { right: true }, 0.05);
  assert.ok(strafe.longitudeDeg > centerPose.longitudeDeg);
  const walk = stepStreetPose(centerPose, { forward: true }, 0.05);
  const run = stepStreetPose(centerPose, { forward: true, run: true }, 0.05);
  assert.ok((run.latitudeDeg - centerPose.latitudeDeg) > (walk.latitudeDeg - centerPose.latitudeDeg));
  assert.deepEqual(stepStreetPose(centerPose, { forward: true }, 1), walk);
});

test("diagonal movement is normalized to the same speed as straight movement", () => {
  const diagonal = stepStreetPose(centerPose, { forward: true, right: true }, 0.05);
  const eastM = (diagonal.longitudeDeg - centerPose.longitudeDeg) * 111_320 * Math.cos(STUDY.centerLat * Math.PI / 180);
  const northM = (diagonal.latitudeDeg - centerPose.latitudeDeg) * 111_132;
  assert.ok(Math.abs(Math.hypot(eastM, northM) - 0.25) < 1e-6);
});

test("look controls wrap heading, clamp pitch, and keep movement inside the pilot extent", () => {
  const looked = stepStreetPose(centerPose, { lookDeltaX: -1000, lookDeltaY: 1000 }, 0.01);
  assert.ok(looked.headingRad >= 0 && looked.headingRad < 2 * Math.PI);
  assert.equal(looked.pitchRad, STREET_NAVIGATION_LIMITS.minimumPitchRad);

  const edge = {
    ...centerPose,
    longitudeDeg: STUDY.centerLon + STREET_NAVIGATION_LIMITS.localExtentM / (2 * 111_320 * Math.cos(STUDY.centerLat * Math.PI / 180)),
  };
  const bounded = stepStreetPose(edge, { right: true }, 0.05);
  assert.ok(bounded.longitudeDeg <= edge.longitudeDeg + 1e-12);
});

test("street navigation rejects invalid poses and non-finite frame durations", () => {
  assert.throws(() => stepStreetPose({ ...centerPose, latitudeDeg: 91 }, {}, 0.01), /outside valid bounds/);
  assert.throws(() => stepStreetPose(centerPose, {}, Number.NaN), /deltaSeconds must be finite/);
});
