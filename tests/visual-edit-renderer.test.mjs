import assert from "node:assert/strict";
import test from "node:test";
import {
  paintFutureBuildings, pickFutureBuilding, syntheticBuildingId, visualBuildingDimensions,
  visualProposedBuildingDimensions, VisualBuildingEditRenderer,
} from "../src/visual-edit-renderer.js";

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

const proposed = Object.freeze({
  id: "proposed-test", eastM: 37, northM: -23, widthM: 10, lengthM: 20, rotationDeg: 90, heightM: 12,
});

test("proposal dimensions preserve the absence of an original asset and support reversible heights", () => {
  const dimensions = { baselineHeightM: null, constructionHeightM: 12, heightM: 12,
    widthM: 10, lengthM: 20, eastM: 37, northM: -23, rotationDeg: 90 };
  assert.deepEqual(visualProposedBuildingDimensions(proposed, edit), dimensions);
  const committed = { ...edit, heights: { [proposed.id]: 15 } };
  assert.deepEqual(visualProposedBuildingDimensions(proposed, committed), { ...dimensions, heightM: 15 });
  const preview = { ...committed, preview: { assetId: proposed.id, heightM: 21 } };
  assert.deepEqual(visualProposedBuildingDimensions(proposed, preview), { ...dimensions, heightM: 21 });
  assert.equal(proposed.heightM, 12);
});

test("canvas picking uses the rotated footprint drawn for committed construction", () => {
  const click = (buildings, point) => pickFutureBuilding([], { ...edit, proposedBuildings: buildings }, project, ...point);
  const expandedSide = project(proposed.eastM - 8, proposed.northM, proposed.heightM);
  assert.equal(click([proposed], expandedSide), proposed.id);
  assert.equal(click([{ ...proposed, rotationDeg: 0 }], expandedSide), null);
  assert.equal(click([], expandedSide), null);
});

test("an invalid placement preview is drawn distinctly and cannot be selected as an asset", () => {
  const candidate = { ...proposed, id: undefined, valid: false };
  const screen = project(candidate.eastM, candidate.northM, candidate.heightM);
  const editWithPreview = { ...edit, constructionPreview: candidate };
  const strokes = [];
  const context = {
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {},
    stroke() { strokes.push(this.strokeStyle); },
  };
  paintFutureBuildings(context, [], editWithPreview, project);
  assert.ok(strokes.length >= 2);
  assert.deepEqual(new Set(strokes), new Set(["#ff927f"]));
  assert.equal(pickFutureBuilding([], editWithPreview, project, ...screen), null);
});

test("clearing a construction draft releases the ghost and pending render hook", () => {
  const renderer = Object.create(VisualBuildingEditRenderer.prototype);
  const ghost = { show: true };
  let removed;
  let listenerRemoved = false;
  Object.assign(renderer, {
    edit: { constructionPreview: null },
    constructionGhost: ghost,
    collection: { remove(primitive) { removed = primitive; } },
    removeWaitForGhost() { listenerRemoved = true; },
  });
  renderer.updateConstructionGhost();
  assert.equal(removed, ghost);
  assert.equal(renderer.constructionGhost, null);
  assert.equal(listenerRemoved, true);
  assert.equal(renderer.removeWaitForGhost, null);
});
