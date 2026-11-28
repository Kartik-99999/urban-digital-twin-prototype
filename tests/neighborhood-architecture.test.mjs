import test from "node:test";
import assert from "node:assert/strict";
import { createNeighborhoodArchitecture } from "../src/neighborhood-architecture.js";
import { nearestStreetEntrance } from "../src/pilot-streetscape.js";
import { MapScene } from "../src/map-scene.js";
import { waterResultCellColorBytes } from "../src/water-grid-renderer.js";
import { STUDY, SYNTHETIC_ROAD_CORRIDORS } from "../src/model.js";

test("facades preserve source masses and build deterministic, finite outward-facing roof and wall meshes", () => {
  const footprint = Object.freeze({ x: 17, y: -9, widthM: 20, lengthM: 16, heightM: 12 });
  const [model] = createNeighborhoodArchitecture([footprint]);
  assert.deepEqual(createNeighborhoodArchitecture([footprint]), [model]);
  const wallsAndRoof = model.faces.slice(0, 5);
  assert.deepEqual(wallsAndRoof.map(f => f.normal.map(v => v || 0)),
    [[0,-1,0], [1,0,0], [0,1,0], [-1,0,0], [0,0,1]]);
  assert.deepEqual(wallsAndRoof.at(-1).vertices,
    [[7,-17,12], [27,-17,12], [27,-1,12], [7,-1,12]]);
  for (const { vertices, normal } of model.faces) {
    assert.ok(vertices.every(point => point.every(Number.isFinite)));
    assert.ok(Math.abs(Math.hypot(...normal) - 1) < 1e-10);
  }
  assert.ok(model.faces.some(({ vertices }) => vertices.every(([, , z]) => z > footprint.heightM + 2)));
});

test("street entry projects the aerial look point onto an interior road facing into the pilot", () => {
  const north = nearestStreetEntrance({ x: -70, y: 310 }, SYNTHETIC_ROAD_CORRIDORS, STUDY.extentM / 2);
  assert.deepEqual(north.position, { x: -80, y: 126 });
  assert.ok(Math.cos(north.headingRad) < -0.99);
  const center = nearestStreetEntrance({ x: 0, y: 0 }, SYNTHETIC_ROAD_CORRIDORS, STUDY.extentM / 2);
  assert.equal(center.position.x, 0);
  assert.ok(Math.abs(center.position.y) < 25);
  assert.ok(Math.abs(Math.sin(center.headingRad)) > 0.99);
});

test("canvas water pixels preserve source opacity and north-up rows, and invalidate on frame or field changes", () => {
  const prior = globalThis.document;
  const context = {
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData(image) { this.pixels = image.data; },
  };
  try {
    globalThis.document = { createElement: () => ({ getContext: () => context }) };
    const result = {
      grid: { rows: 2, columns: 1, rowOrder: "south-to-north" },
      statistics: { maximumWaterDepthM: 0.5 },
      frames: [{ waterDepthM: [0, 0.2] }, { waterDepthM: [0.5, 0] }],
    };
    const scene = { result, frameIndex: 0, waterFieldMode: "depth", comparisonDelta: null };
    const render = () => MapScene.prototype.makeWaterCanvas.call(scene);
    const first = render();
    assert.deepEqual([...context.pixels], [...waterResultCellColorBytes(result, 0, 1), 0, 0, 0, 0]);
    assert.equal(render(), first);
    scene.frameIndex = 1;
    assert.notEqual(render(), first);
    assert.deepEqual([...context.pixels], [0, 0, 0, 0, ...waterResultCellColorBytes(result, 1, 0)]);
    scene.waterFieldMode = "delta";
    scene.comparisonDelta = { frames: [{}, { deltaDepthM: [-0.1, 0] }], statistics: { maximumAbsDeltaM: 0.1 } };
    render();
    assert.deepEqual([...context.pixels], [0, 0, 0, 0, ...waterResultCellColorBytes(result, 1, 0, "delta", scene.comparisonDelta)]);
    scene.result = { ...result, grid: { ...result.grid, rowOrder: "north-to-south" } };
    render();
    assert.deepEqual([...context.pixels.slice(4)], [0,0,0,0]);
  } finally { globalThis.document = prior; }
});
