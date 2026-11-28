import test from "node:test";
import assert from "node:assert/strict";
import {
  clipSegmentToExcavationFootprint,
  createExcavationAssetTraces,
  createExcavationCutaway,
  orientedExcavationFootprint,
  excavationCenterline,
} from "../src/excavation-geometry.js";
import { checkExcavation } from "../src/model.js";

test("excavation footprint uses the requested local dimensions and center", () => {
  assert.deepEqual(orientedExcavationFootprint({ x: 10, y: -4, widthM: 2, lengthM: 8 }), [
    [6, -5], [14, -5], [14, -3], [6, -3],
  ]);
});

test("excavation footprint rotates in the local east/north plane", () => {
  const points = orientedExcavationFootprint({ x: 0, y: 0, widthM: 2, lengthM: 8, angleDeg: 90 });
  const expected = [[1, -4], [1, 4], [-1, 4], [-1, -4]];
  points.forEach((point, index) => point.forEach((value, axis) => assert.ok(Math.abs(value - expected[index][axis]) < 1e-10)));
});

test("cutaway geometry closes four vertical walls to a floor at the requested depth", () => {
  const geometry = createExcavationCutaway({ x: 3, y: 5, widthM: 2, lengthM: 4, depthM: 2.5 });
  assert.equal(geometry.footprint.length, 4);
  assert.equal(geometry.floor.length, 4);
  assert.equal(geometry.walls.length, 4);
  assert.ok(geometry.floor.every((point) => point[2] === -2.5));
  for (let index = 0; index < 4; index += 1) {
    assert.deepEqual(geometry.walls[index][0], [...geometry.footprint[index], 0]);
    assert.deepEqual(geometry.walls[index][3], geometry.floor[index]);
  }
  assert.ok(Object.isFrozen(geometry) && Object.isFrozen(geometry.walls[0][0]));
});

test("synthetic conflict screening and display cutaway use the identical footprint", () => {
  const intervention = { x: 7, y: -11, widthM: 1.4, lengthM: 17, depthM: 2, angleDeg: 37 };
  const cutaway = createExcavationCutaway(intervention);
  const screening = checkExcavation(intervention, []);
  assert.deepEqual(screening.footprint, cutaway.footprint);
});

test("utility traces are clipped to the rotated footprint at their declared depth overlap", () => {
  const intervention = { x: 0, y: 0, widthM: 2, lengthM: 4, depthM: 1.2 };
  const asset = {
    id: "test-main",
    name: "Test main",
    type: "water",
    color: "#65c9ee",
    depthTopM: 0.8,
    depthBottomM: 1.6,
    coordinates: [[-3, 0], [3, 0]],
  };
  const traces = createExcavationAssetTraces([asset], intervention);
  assert.equal(traces.length, 1);
  assert.deepEqual(traces[0].coordinates, [[-2, 0], [2, 0]]);
  assert.equal(traces[0].depthM, 1);
  assert.deepEqual(clipSegmentToExcavationFootprint([-3, 0], [3, 0], { ...intervention, angleDeg: 90 }), [[-1, 0], [1, 0]]);
});

test("utility trace omits non-overlapping depth and preserves a point-touch conflict marker", () => {
  const intervention = { x: 0, y: 0, widthM: 2, lengthM: 4, depthM: 1.2 };
  const tooDeep = {
    id: "deep",
    name: "Deep main",
    type: "water",
    color: "#65c9ee",
    depthTopM: 1.3,
    depthBottomM: 1.8,
    coordinates: [[-3, 0], [3, 0]],
  };
  const floorTouching = { ...tooDeep, id: "floor-touching", depthTopM: 1.2, depthBottomM: 1.8 };
  const touching = { ...tooDeep, id: "touching", depthTopM: 0.5, depthBottomM: 0.8, coordinates: [[-3, 0], [-1, 2]] };
  const traces = createExcavationAssetTraces([tooDeep, floorTouching, touching], intervention);
  assert.equal(traces.length, 2);
  assert.deepEqual(traces[0].coordinates, [[-2, 0], [2, 0]]);
  assert.equal(traces[0].depthM, 1.2);
  assert.deepEqual(traces[1].coordinates, [[-2, 1]]);
  assert.deepEqual(checkExcavation(intervention, [tooDeep, floorTouching, touching]).direct.map((asset) => asset.id), ["floor-touching", "touching"]);
  assert.equal(clipSegmentToExcavationFootprint([4, 4], [5, 5], intervention), null);
});

test("cutaway geometry rejects invalid coordinates, dimensions, and depth", () => {
  assert.throws(() => orientedExcavationFootprint({ x: Number.NaN, y: 0, widthM: 1, lengthM: 2 }), /must be finite/);
  assert.throws(() => orientedExcavationFootprint({ x: 0, y: 0, widthM: 0, lengthM: 2 }), /must be positive/);
  assert.throws(() => createExcavationCutaway({ x: 0, y: 0, widthM: 1, lengthM: 2, depthM: 0 }), /depth must be positive/);
});

test("map-drawn centerline preserves midpoint, ENU orientation and footprint length", () => {
  const start = { x: 7, y: -4 };
  const end = { x: -2, y: 8 };
  const cut = excavationCenterline(start, end);
  const corners = orientedExcavationFootprint({ ...cut, widthM: 2 });
  assert.equal(cut.lengthM, 15);
  for (const [point, a, b] of [[start, corners[0], corners[3]], [end, corners[1], corners[2]]]) {
    assert.ok(Math.abs((a[0] + b[0]) / 2 - point.x) < 1e-9);
    assert.ok(Math.abs((a[1] + b[1]) / 2 - point.y) < 1e-9);
  }
  assert.throws(() => excavationCenterline(start, start), /1 and 80/);
  assert.throws(() => excavationCenterline(start, { x: 100, y: 0 }), /1 and 80/);
  assert.throws(() => excavationCenterline(start, { x: NaN, y: 0 }), /finite/);
});
