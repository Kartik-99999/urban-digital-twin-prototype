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

test("canvas removes original and rotated proposed solids during demolition preview and commit", () => {
  for (const [buildings, proposals, assetId, roof] of [
    [[main], [], edit.selectedId, project(0, 0, main.heightM)],
    [[], [proposed], proposed.id, project(proposed.eastM, proposed.northM, proposed.heightM)],
  ]) {
    const state = { ...edit, selectedId: assetId, proposedBuildings: proposals };
    const preview = { ...state, demolitionPreview: { assetId } };
    const committed = { ...state, removedBuildingIds: [assetId] };
    const paint = (editState) => {
      const paints = { fills: 0, strokes: [] };
      const context = {
        beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
        fill() { paints.fills++; },
        stroke() { paints.strokes.push(this.strokeStyle); },
      };
      paintFutureBuildings(context, buildings, editState, project);
      return paints;
    };
    const pick = (editState) => pickFutureBuilding(buildings, editState, project, ...roof);

    assert.equal(pick(state), assetId);
    assert.ok(paint(state).fills > 0);
    assert.equal(pick(preview), null);
    assert.equal(paint(preview).fills, 0);
    assert.ok(paint(preview).strokes.length > 0);
    assert.equal(pick(committed), null);
    assert.deepEqual(paint(committed), { fills: 0, strokes: [] });
    assert.equal(pick(state), assetId);
    assert.ok(paint(state).fills > 0);
  }
});

test("Cesium hides both original and height replacement, releases the replacement on commit and can restore it", () => {
  const id = edit.selectedId;
  const model = { id, building: main };
  const attributes = { show: Uint8Array.of(0) };
  const overlay = { show: true, ready: true };
  const renderer = Object.create(VisualBuildingEditRenderer.prototype);
  const state = { ...edit, heights: { [id]: 30 } };
  const released = [];
  Object.assign(renderer, {
    Cesium: { ShowGeometryInstanceAttribute: { toValue: (show) => Uint8Array.of(Number(show)) } },
    scene: { pick: () => ({ id }), requestRender() {} },
    models: new Map([[id, model]]),
    constructions: new Map(),
    replacements: new Map([[id, overlay]]),
    lastHeights: new Map([[id, 30]]),
    batch: { ready: true, getGeometryInstanceAttributes: () => attributes },
    collection: { remove(primitive) { released.push(primitive); } },
    updateConstructions() {}, updateOutline() {}, updateDemolitionGhost() {},
    applyHeight(buildingModel, heightM, baselineHeightM, existing) {
      assert.equal(buildingModel, model);
      assert.equal(heightM, 30);
      assert.equal(baselineHeightM, main.heightM);
      if (!existing) this.replacements.set(id, { show: true, ready: true });
    },
  });
  renderer.update(state);
  assert.equal(renderer.pick({}), id);
  assert.equal(renderer.isBuildingRendered(id), true);
  renderer.update({ ...state, demolitionPreview: { assetId: id } });
  assert.equal(renderer.pick({}), null);
  assert.equal(renderer.isBuildingRendered(id), false);
  assert.equal(attributes.show[0], 0);
  assert.equal(overlay.show, false);
  assert.deepEqual(released, []);
  renderer.update({ ...state, removedBuildingIds: [id] });
  assert.equal(renderer.isBuildingRendered(id), false);
  assert.deepEqual(released, [overlay]);
  assert.equal(renderer.overlayCount, 0);
  renderer.update(state);
  assert.equal(renderer.pick({}), id);
  assert.equal(renderer.isBuildingRendered(id), true);
  assert.equal(renderer.overlayCount, 1);
  renderer.update(edit);
  assert.equal(attributes.show[0], 1);
  assert.equal(renderer.isBuildingRendered(id), true);
});

test("Cesium cancels a proposal demolition without recreating the construction", () => {
  const { id } = proposed;
  const state = { ...edit, proposedBuildings: [proposed] };
  const primitive = { show: true, ready: true };
  const renderer = Object.create(VisualBuildingEditRenderer.prototype);
  const released = [];
  Object.assign(renderer, {
    scene: { pick: () => ({ id }) },
    models: new Map(),
    constructions: new Map([[id, { primitive, signature: "37/-23/10/20/90/12" }]]),
    collection: { remove(value) { released.push(value); } },
    updateConstructionGhost() {},
  });

  for (const editState of [state, { ...state, demolitionPreview: { assetId: id } }, state]) {
    renderer.edit = editState;
    renderer.updateConstructions();
    assert.equal(renderer.constructions.get(id).primitive, primitive);
    assert.equal(primitive.show, !editState.demolitionPreview);
    assert.equal(renderer.pick({}), editState.demolitionPreview ? null : id);
  }
  assert.deepEqual(released, []);

  renderer.edit = { ...state, proposedBuildings: [], removedBuildingIds: [id] };
  renderer.updateConstructions();
  assert.equal(renderer.constructions.size, 0);
  assert.equal(renderer.pick({}), null);
  assert.deepEqual(released, [primitive]);
});
