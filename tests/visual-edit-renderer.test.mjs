import assert from "node:assert/strict";
import test from "node:test";
import { pickFutureBuilding, syntheticBuildingId, visualBuildingDimensions } from "../src/visual-edit-renderer.js";

const main = Object.freeze({ x: 0, y: 0, widthM: 12, lengthM: 10, heightM: 10, color: "#526c62" });
const project = (x, y, height) => [x - y, (x + y) * 0.5 - height];
const edit = { selectedId: syntheticBuildingId(0), heights: {}, preview: null };

test("visual heights leave native footprints and baseline dimensions available", () => {
  const committed = { ...edit, heights: { [edit.selectedId]: 25 } };
  const preview = { ...committed, preview: { assetId: edit.selectedId, heightM: 32 } };
  const base = { baselineHeightM: 10, heightM: 10, widthM: 12, lengthM: 10 };
  assert.deepEqual(visualBuildingDimensions(main, edit.selectedId), base);
  assert.deepEqual(visualBuildingDimensions(main, edit.selectedId, committed), { ...base, heightM: 25 });
  assert.deepEqual(visualBuildingDimensions(main, edit.selectedId, preview), { ...base, heightM: 32 });
  assert.deepEqual(visualBuildingDimensions(main, edit.selectedId, edit), base);
  assert.equal(main.heightM, 10);
});

test("canvas picking follows the actual preview roof and visible walls", () => {
  const preview = { ...edit, preview: { assetId: edit.selectedId, heightM: 25 } };
  const click = (state, points) => pickFutureBuilding([main], state, project, ...project(...points));
  assert.equal(click(edit, [0, 0, 25]), null);
  assert.equal(click(preview, [0, 0, 25]), edit.selectedId);
  assert.equal(click(preview, [6, 0, 18]), edit.selectedId);
  assert.equal(click(preview, [45, 45, 25]), null);
});

test("canvas picks the nearer volume at a shared projected point", () => {
  const near = { ...main, x: 10, y: 10, heightM: 20 };
  const screenPoint = project(0, 0, 10);
  assert.deepEqual(project(10, 10, 20), screenPoint);
  assert.equal(pickFutureBuilding([near, main], edit, project, ...screenPoint), syntheticBuildingId(0));
});
