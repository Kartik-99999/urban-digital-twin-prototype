import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_PRIMITIVE_WATER_CELLS,
  WATER_DELTA_VISIBILITY_THRESHOLD_M,
  WATER_LAYER_OPACITY,
  WATER_DEPTH_VISIBILITY_THRESHOLD_M,
  WaterGridPrimitive,
  extractVelocityArrows,
  waterCellLocalBounds,
  waterDeltaColorBytes,
  waterDepthColorBytes,
  waterResultCellColorBytes,
  waterStageColorBytes,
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

test("stage color mode, primitive field switching, and explicit velocity arrows respect missing and present fields", () => {
  assert.equal(waterStageColorBytes(0.002, 10, 9, 11), null);
  const lowStage = waterStageColorBytes(0.05, 9, 9, 11);
  const highStage = waterStageColorBytes(0.05, 11, 9, 11);
  assert.notDeepEqual(lowStage, highStage);

  const stageAndVelocityResult = {
    grid: { rows: 2, columns: 2, rowOrder: "south-to-north", cellSizeM: 10, originEastM: 0, originNorthM: 0 },
    fields: {
      waterSurfaceStage: { available: true, source: "derived-from-bed-plus-depth" },
      velocity: { available: true, components: ["east", "north"] },
    },
    staticFields: { bedElevationM: [10, 12, 10, 11] },
    frames: [{
      waterDepthM: [0.001, 0.05, 0.08, 0],
      velocityEastMps: [0.2, 0.4, 0, 0],
      velocityNorthMps: [0, 0, -0.2, 0],
    }],
    statistics: {
      maximumWaterDepthM: 0.08,
      minimumWaterSurfaceStageM: 10,
      maximumWaterSurfaceStageM: 12.05,
      maximumSpeedMps: 0.4,
    },
  };

  assert.equal(waterResultCellColorBytes(stageAndVelocityResult, 0, 0, "stage"), null);
  assert.deepEqual(
    waterResultCellColorBytes(stageAndVelocityResult, 0, 1, "stage"),
    waterStageColorBytes(0.05, 12.05, 10, 12.05),
  );
  assert.throws(() => waterResultCellColorBytes(stageAndVelocityResult, 0, 1, "temperature"), /Unsupported water display field mode/);

  const arrows = extractVelocityArrows(stageAndVelocityResult, 0, { stride: 1, minSpeedMps: 0.05 });
  assert.equal(arrows.length, 2);
  assert.equal(arrows[0].azimuthDeg, 90);
  assert.equal(arrows[1].azimuthDeg, 180);
  assert.deepEqual(extractVelocityArrows(makeResult(), 0), []);

  const { Cesium, scene, primitives } = makeCesiumScene();
  const renderer = new WaterGridPrimitive({ Cesium, scene, rectangleForCell: (_, row, column) => [row, column] });
  renderer.setResult(stageAndVelocityResult, 0);
  primitives[0].ready = true;
  scene.postRender.raiseEvent();
  const depthColor = Uint8Array.from(primitives[0].attributes.get("water-cell-1").color);
  renderer.setFieldMode("stage");
  const stageColor = Uint8Array.from(primitives[0].attributes.get("water-cell-1").color);
  assert.notDeepEqual(stageColor, depthColor);
  renderer.destroy();
});

test("MapScene inspects source cells across frames and resets invalid stage field modes", async () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevResizeObserver = globalThis.ResizeObserver;
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
    devicePixelRatio: 1,
    matchMedia: () => ({ matches: false }),
  };
  globalThis.document = {
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };

  try {
    const { MapScene } = await import("../src/map-scene.js");
    const noopContext = new Proxy({}, { get: () => () => {} });
    const inspected = [];
    const scene = new MapScene({
      container: { clientWidth: 0, clientHeight: 0, style: {} },
      canvas: { hidden: true, clientWidth: 0, clientHeight: 0, getContext: () => noopContext, addEventListener() {} },
      errorBanner: { hidden: true, textContent: "" },
      grid: [],
      onPick: () => {},
      onFieldInspect: (sample) => inspected.push(sample),
    });

    const result = {
      format: "urban-simulation-result",
      version: 2,
      run: { runId: "run-a", scenarioId: "scen-a", scenarioName: "Inspect", modelId: "m", modelVersion: "1", producerKind: "synthetic" },
      spatialReference: {
        horizontal: {
          id: "LOCAL:WGS84-ENU",
          axisOrder: ["east", "north"],
          units: "m",
          anchorWgs84: { longitudeDeg: 80.265, latitudeDeg: 13.075, ellipsoidHeightM: 0 },
          transform: "WGS 84 geodetic coordinates transformed through WGS 84 ellipsoid ECEF into a local East-North-Up tangent frame.",
        },
        vertical: { datum: "unknown-relative-synthetic", units: "m", description: "Relative" },
      },
      grid: { kind: "regular-raster", rows: 1, columns: 2, cellSizeM: 10, originEastM: -10, originNorthM: -5, rowOrder: "south-to-north", cellValueLocation: "cell-center" },
      time: { unit: "s", epoch: "relative-to-simulation-start", frameCount: 2, nominalStepSeconds: 60 },
      fields: {
        waterDepth: { available: true, units: "m", location: "cell-center", wetDryThresholdM: 0.0001 },
        bedElevation: { available: true, units: "m", location: "cell-center", verticalDatum: "unknown-relative-synthetic" },
        waterSurfaceStage: { available: true, units: "m", location: "cell-center", source: "derived-from-bed-plus-depth", verticalDatum: "unknown-relative-synthetic" },
        velocity: { available: false, units: "m/s", location: "cell-center", components: null },
      },
      staticFields: { bedElevationM: [8, 9] },
      frames: [
        { index: 0, timeSeconds: 0, waterDepthM: [0.01, 0] },
        { index: 1, timeSeconds: 60, waterDepthM: [0.05, 0.02] },
      ],
      statistics: { maximumWaterDepthM: 0.05, minimumWaterSurfaceStageM: 8.01, maximumWaterSurfaceStageM: 9.02 },
      quality: { classification: "synthetic-screening-output", validationStatus: "not-calibrated-or-field-validated", warnings: [] },
    };

    scene.setSimulationResult(result);
    scene.setWaterFieldMode("stage");
    assert.equal(scene.waterFieldMode, "stage");

    const sample1 = scene.inspectSimulationAtLocal(-5, 0);
    assert.equal(sample1.waterDepthM, 0.05);
    assert.equal(sample1.waterSurfaceStageM, 8.05);

    scene.setFrame(0);
    assert.equal(inspected.at(-1).waterDepthM, 0.01);
    assert.equal(inspected.at(-1).waterSurfaceStageM, 8.01);

    const branchResult = structuredClone(result);
    branchResult.run.runId = "run-b";
    branchResult.frames[0].waterDepthM = [0.03, 0.01];
    branchResult.frames[1].waterDepthM = [0.01, 0.06];
    branchResult.statistics.maximumWaterDepthM = 0.06;
    branchResult.statistics.minimumWaterSurfaceStageM = 8.03;
    branchResult.statistics.maximumWaterSurfaceStageM = 9.06;

    const delta = scene.setComparisonResults(result, branchResult);
    assert.ok(delta);
    assert.equal(scene.setWaterFieldMode("delta"), "delta");
    scene.setFrame(1);
    const deltaSample = scene.inspectSimulationAtLocal(-5, 0);
    assert.ok(Math.abs(deltaSample.depthDeltaM + 0.04) < 1e-6);
    assert.equal(deltaSample.baselineDepthM, 0.05);
    assert.equal(deltaSample.branchDepthM, 0.01);

    scene.setComparisonResults(null, null);
    assert.equal(scene.waterFieldMode, "depth");
    assert.equal(scene.inspectSimulationAtLocal(-5, 0).depthDeltaM, undefined);
    scene.destroy();
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.ResizeObserver = prevResizeObserver;
  }
});

test("diverging delta color mapping and primitive delta mode distinguish depth gain vs reduction", () => {
  assert.equal(waterDeltaColorBytes(WATER_DELTA_VISIBILITY_THRESHOLD_M / 2, 0.05), null);
  const reduced = waterDeltaColorBytes(-0.04, 0.05);
  const increased = waterDeltaColorBytes(0.04, 0.05);
  assert.ok(reduced && increased);
  assert.ok(reduced[1] > reduced[0]);
  assert.ok(increased[0] > increased[2]);

  const base = {
    run: { runId: "base" },
    grid: { rows: 1, columns: 2, rowOrder: "south-to-north", cellSizeM: 8, originEastM: -8, originNorthM: -4 },
    fields: { waterDepth: { available: true, units: "m", location: "cell-center" } },
    frames: [{ index: 0, timeSeconds: 0, waterDepthM: [0.05, 0.02] }],
    statistics: { maximumWaterDepthM: 0.05 },
  };
  const delta = {
    format: "urban-simulation-comparison-delta",
    version: 1,
    baselineRunId: "base",
    branchRunId: "branch",
    grid: base.grid,
    frames: [{ index: 0, timeSeconds: 0, deltaDepthM: Float32Array.from([-0.03, 0.04]) }],
    statistics: { maximumIncreaseM: 0.04, maximumDecreaseM: -0.03, maximumAbsDeltaM: 0.04 },
  };
  const negCell = waterResultCellColorBytes(base, 0, 0, "delta", delta);
  const posCell = waterResultCellColorBytes(base, 0, 1, "delta", delta);
  assert.ok(negCell[1] > negCell[0]);
  assert.ok(posCell[0] > posCell[2]);

  const { Cesium, scene, primitives } = makeCesiumScene();
  const renderer = new WaterGridPrimitive({ Cesium, scene, rectangleForCell: (_, row, column) => [row, column] });
  renderer.setResult(base, 0);
  primitives[0].ready = true;
  renderer.setComparisonDelta(delta);
  renderer.setFieldMode("delta");
  assert.deepEqual(Uint8Array.from(primitives[0].attributes.get("water-cell-1").color), posCell);
  renderer.setComparisonDelta(null);
  assert.equal(renderer.fieldMode, "depth");
  renderer.destroy();
});

test("analytical extent uses the result's reporting threshold and leaves dry cells clear", async () => {
  const { availableWaterFieldModes, waterResultCellColorBytes } = await import("../src/water-grid-renderer.js");
  const result = {
    frames: [{ waterDepthM: [0, 0.049, 0.05, 0.2] }],
    statistics: { maximumWaterDepthM: 0.2 },
    fields: { waterDepth: { reportingThresholdM: 0.05 }, velocity: { available: false } },
  };
  assert.deepEqual(availableWaterFieldModes(result), ["depth", "extent"]);
  assert.equal(waterResultCellColorBytes(result, 0, 0, "extent"), null);
  assert.equal(waterResultCellColorBytes(result, 0, 1, "extent"), null);
  assert.deepEqual(waterResultCellColorBytes(result, 0, 2, "extent"), waterResultCellColorBytes(result, 0, 3, "extent"));
  assert.deepEqual(result.frames[0].waterDepthM, [0, 0.049, 0.05, 0.2]);
});

test("water controls expose comparison, flow and the 3D material only when supplied", async () => {
  const { availableWaterFieldModes } = await import("../src/water-grid-renderer.js");
  const result = { fields: { waterSurfaceStage: { available: true }, velocity: { available: true } } };
  assert.deepEqual(availableWaterFieldModes(null, { cinematic: true, comparison: true }), ["depth"]);
  assert.deepEqual(availableWaterFieldModes(result, { cinematic: true, comparison: true }),
    ["depth", "stage", "delta", "flow", "cinematic"]);
});
