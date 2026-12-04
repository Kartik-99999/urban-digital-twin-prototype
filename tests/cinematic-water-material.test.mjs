import test from "node:test";
import assert from "node:assert/strict";
import {
  createCinematicWaterAppearance,
  writeCinematicWaterCell,
} from "../src/materials/cinematic-water.js";
import { DEFAULT_RENDERER_VISIBILITY_THRESHOLD_M } from "../src/simulation-result.js";

test("cinematic cell packing preserves the analytical display cutoff and reuses its buffer", () => {
  const rgba = Uint8Array.of(255, 255, 255, 255);
  assert.equal(writeCinematicWaterCell(DEFAULT_RENDERER_VISIBILITY_THRESHOLD_M - 0.000001, 9, 19, rgba), false);
  assert.deepEqual([...rgba], [0, 0, 0, 0]);
  assert.equal(writeCinematicWaterCell(DEFAULT_RENDERER_VISIBILITY_THRESHOLD_M, 4, 255, rgba), true);
  assert.deepEqual([...rgba], [8, 4, 255, 255]);
  const shallow = rgba[0];
  assert.equal(writeCinematicWaterCell(0.12, 255, 0, rgba), true);
  assert.deepEqual([...rgba], [128, 255, 0, 255]);
  assert.ok(rgba[0] > shallow);
  assert.equal(writeCinematicWaterCell(0.8, 0, 1, rgba), true);
  assert.ok(rgba[0] > 128 && rgba[0] < 255);
  assert.equal(writeCinematicWaterCell(0, 0, 1, rgba), false);
  assert.deepEqual([...rgba], [0, 0, 0, 0]);
});

test("invalid depths or byte-limited cell indices fail instead of moving wet cells", () => {
  const rgba = new Uint8Array(4);
  for (const depth of [-0.5, NaN, Infinity]) {
    assert.throws(() => writeCinematicWaterCell(depth, 0, 0, rgba), /Water depth/);
  }
  for (const [column, row] of [[256, 0], [0, 256], [-1, 3], [0, 0.5]]) {
    assert.throws(() => writeCinematicWaterCell(0.2, column, row, rgba), /coordinates/);
  }
});

test("cinematic appearance builds a fixed local basis and independent presentation uniforms", () => {
  const Cesium = {
    Cartesian3: class {
      constructor(x, y, z) { Object.assign(this, { x, y, z }); }
    },
    Material: class {
      constructor({ fabric, translucent }) {
        this.uniforms = fabric.uniforms;
        this.translucent = translucent;
      }
    },
    Appearance: class {
      constructor(options) { Object.assign(this, options); }
    },
  };
  const upWC = { x: 1, y: 2, z: 3 };
  const options = { upWC, cellSizeM: 8 };
  const first = createCinematicWaterAppearance(Cesium, options);
  const second = createCinematicWaterAppearance(Cesium, options);
  const { waterUpWC, waterEastWC, cellSizeM } = first.material.uniforms;
  assert.equal(cellSizeM, 8);
  assert.ok(Math.abs(Math.hypot(waterUpWC.x, waterUpWC.y, waterUpWC.z) - 1) < 1e-12);
  assert.ok(Math.abs(waterUpWC.x * waterEastWC.x + waterUpWC.y * waterEastWC.y) < 1e-12);
  assert.equal(first.renderState.depthTest.enabled, true);
  assert.equal(first.renderState.depthMask, false);
  assert.equal(first.translucent, true);
  first.material.uniforms.timeSeconds = 2;
  first.material.uniforms.rainStrength = 0.5;
  assert.equal(second.material.uniforms.timeSeconds, 0);
  assert.equal(second.material.uniforms.rainStrength, 0);
  assert.deepEqual(upWC, { x: 1, y: 2, z: 3 });
  assert.throws(() => createCinematicWaterAppearance(Cesium, { ...options, cellSizeM: 0 }), /cell size/);
  assert.throws(() => createCinematicWaterAppearance(Cesium, {
    ...options, upWC: { x: 0, y: 0, z: 0 },
  }), /up vector/);
});
