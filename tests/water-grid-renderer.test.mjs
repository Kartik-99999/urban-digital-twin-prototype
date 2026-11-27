import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_PRIMITIVE_WATER_CELLS,
  WATER_LAYER_OPACITY,
  WATER_DEPTH_VISIBILITY_THRESHOLD_M,
  WaterGridPrimitive,
  waterCellLocalBounds,
  waterDepthColorBytes,
} from "../src/water-grid-renderer.js";

function makeResult({ rows = 2, columns = 2, rowOrder = "south-to-north", values = [0, 0.001, 0.01, 0.02] } = {}) {
  return {
    grid: { rows, columns, rowOrder, cellSizeM: 8, originEastM: -8, originNorthM: 12 },
    frames: [
      { waterDepthM: values },
      { waterDepthM: values.map((depth) => depth / 2) },
    ],
    statistics: { maximumWaterDepthM: Math.max(...values) },
  };
}

class FakePrimitive {
  constructor(options) {
    this.options = options;
    this.ready = false;
    this.show = true;
    this.attributes = new Map(options.geometryInstances.map((instance) => [instance.id, {
      color: Uint8Array.of(0, 0, 0, 0),
      show: Uint8Array.of(0),
    }]));
  }

  getGeometryInstanceAttributes(id) {
    return this.attributes.get(id);
  }
}

function makeCesiumScene() {
  const listeners = new Set();
  const primitives = [];
  const removed = [];
  const scene = {
    primitives: {
      add(primitive) { primitives.push(primitive); return primitive; },
      remove(primitive) { removed.push(primitive); return true; },
    },
    postRender: {
      addEventListener(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      removeEventListener(listener) { listeners.delete(listener); },
      raiseEvent() { for (const listener of [...listeners]) listener(); },
    },
    requestRenderCount: 0,
    requestRender() { this.requestRenderCount += 1; },
  };
  const Cesium = {
    Color: { TRANSPARENT: { red: 0, green: 0, blue: 0, alpha: 0 } },
    ColorGeometryInstanceAttribute: { fromColor: (color) => ({ color }) },
    ShowGeometryInstanceAttribute: class { constructor(show) { this.value = Uint8Array.of(show ? 1 : 0); } },
    PerInstanceColorAppearance: class { static VERTEX_FORMAT = "per-instance-color"; constructor(options) { this.options = options; } },
    GeometryInstance: class { constructor(options) { Object.assign(this, options); } },
    RectangleGeometry: class { constructor(options) { Object.assign(this, options); } },
    Primitive: FakePrimitive,
  };
  return { Cesium, scene, primitives, removed, listeners };
}

test("water depth colors preserve the threshold and scale alpha with modeled depth", () => {
  assert.equal(WATER_DEPTH_VISIBILITY_THRESHOLD_M, 0.004);
  assert.equal(waterDepthColorBytes(0, 0.1), null);
  assert.equal(waterDepthColorBytes(0.00399, 0.1), null);
  const shallow = waterDepthColorBytes(0.01, 0.1);
  const deep = waterDepthColorBytes(0.1, 0.1);
  assert.equal(shallow.length, 4);
  assert.equal(deep.length, 4);
  assert.ok(deep[3] > shallow[3]);
  assert.deepEqual(waterDepthColorBytes(0.1, 0.1), Uint8Array.from([10, 201, 214, 158]));
  assert.equal(WATER_LAYER_OPACITY, 0.72);
  assert.throws(() => waterDepthColorBytes(-0.1, 1), /non-negative/);
  assert.throws(() => waterDepthColorBytes(0.1, Number.NaN), /finite and non-negative/);
});

test("cell bounds honor south-to-north and north-to-south raster rows", () => {
  const grid = { rows: 3, columns: 2, cellSizeM: 8, originEastM: 100, originNorthM: 200, rowOrder: "south-to-north" };
  assert.deepEqual(waterCellLocalBounds(grid, 0, 0), { westM: 100, southM: 200, eastM: 108, northM: 208 });
  assert.deepEqual(waterCellLocalBounds({ ...grid, rowOrder: "north-to-south" }, 0, 0), {
    westM: 100, southM: 216, eastM: 108, northM: 224,
  });
  assert.throws(() => waterCellLocalBounds(grid, 3, 0), /invalid/);
});

test("batched water primitive waits for readiness and applies the latest validated frame", () => {
  const { Cesium, scene, primitives, listeners } = makeCesiumScene();
  const rectangleCalls = [];
  const renderer = new WaterGridPrimitive({
    Cesium,
    scene,
    rectangleForCell: (grid, row, column) => {
      const bounds = waterCellLocalBounds(grid, row, column);
      rectangleCalls.push({ row, column, bounds });
      return bounds;
    },
  });
  const result = makeResult();
  renderer.setResult(result, 0);
  assert.equal(primitives.length, 1);
  assert.equal(primitives[0].options.geometryInstances.length, 4);
  assert.equal(rectangleCalls.length, 4);
  assert.equal(primitives[0].options.appearance.options.translucent, true);
  assert.equal(primitives[0].show, false);

  renderer.setFrame(1);
  primitives[0].ready = true;
  scene.postRender.raiseEvent();
  assert.equal(listeners.size, 0);
  assert.deepEqual(primitives[0].attributes.get("water-cell-0").show, Uint8Array.of(0));
  assert.deepEqual(primitives[0].attributes.get("water-cell-1").show, Uint8Array.of(0));
  assert.deepEqual(primitives[0].attributes.get("water-cell-2").show, Uint8Array.of(1));
  assert.deepEqual(primitives[0].attributes.get("water-cell-2").color, waterDepthColorBytes(0.005, 0.02));

  renderer.setVisible(true);
  assert.equal(primitives[0].show, true);
  assert.throws(() => renderer.setFrame(Number.NaN), /finite/);
  assert.equal(WaterGridPrimitive.supportsGrid(result.grid), true);
  assert.equal(WaterGridPrimitive.supportsGrid({ rows: MAX_PRIMITIVE_WATER_CELLS, columns: 2 }), false);
  renderer.destroy();
  assert.deepEqual(primitives.length, 1);
  assert.equal(listeners.size, 0);
});

test("same-grid scenario changes reuse geometry and changed grids replace it", () => {
  const { Cesium, scene, primitives, removed } = makeCesiumScene();
  const renderer = new WaterGridPrimitive({ Cesium, scene, rectangleForCell: (_, row, column) => [row, column] });
  const baseline = makeResult();
  renderer.setResult(baseline, 1);
  primitives[0].ready = true;
  scene.postRender.raiseEvent();
  const branch = makeResult({ values: [0, 0, 0.04, 0.08] });
  renderer.setResult(branch, 1);
  assert.equal(primitives.length, 1);
  assert.deepEqual(primitives[0].attributes.get("water-cell-3").color, waterDepthColorBytes(0.04, 0.08));

  renderer.setResult(makeResult({ rows: 1, columns: 2, values: [0, 0.02] }));
  assert.equal(primitives.length, 2);
  assert.equal(removed.length, 1);
  renderer.setResult(null);
  assert.equal(removed.length, 2);
  renderer.destroy();
});
