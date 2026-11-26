import test from "node:test";
import assert from "node:assert/strict";
import { createExcavationCutaway, orientedExcavationFootprint } from "../src/excavation-geometry.js";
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

test("cutaway geometry rejects invalid coordinates, dimensions, and depth", () => {
  assert.throws(() => orientedExcavationFootprint({ x: Number.NaN, y: 0, widthM: 1, lengthM: 2 }), /must be finite/);
  assert.throws(() => orientedExcavationFootprint({ x: 0, y: 0, widthM: 0, lengthM: 2 }), /must be positive/);
  assert.throws(() => createExcavationCutaway({ x: 0, y: 0, widthM: 1, lengthM: 2, depthM: 0 }), /depth must be positive/);
});
