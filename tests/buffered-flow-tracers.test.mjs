import assert from "node:assert/strict";
import test from "node:test";
import { BufferedFlowTracers, supportsBufferedFlowTracers } from "../src/buffered-flow-tracers.js";
import { resampleTrail } from "../src/flow-tracers.js";
import { createWgs84EnuFrame } from "../src/geodesy.js";

class BufferPolyline {
  get show() { return this.slot.show; }
  set show(value) { this.slot.show = value; }
}

class BufferPolylineCollection {
  constructor(options) {
    this.options = options;
    this.show = options.show;
    this.slots = [];
    this.writes = [];
  }

  add(options, polyline) {
    this.slots.push({ ...options, positions: options.positions.slice() });
    return this.get(this.slots.length - 1, polyline);
  }

  get(index, polyline) {
    polyline.slot = this.slots[index];
    return polyline;
  }

  setPositions(positions, offset, count) {
    this.writes.push({ positions, offset, count });
  }
}

const Cesium = {
  BufferPolyline,
  BufferPolylineCollection,
  BufferPolylineMaterial: class {
    constructor(options) { Object.assign(this, options); }
  },
  Cartesian3: class {},
};

test("the buffered tracer requires WebGL2 and Cesium's batched update API", () => {
  assert.equal(supportsBufferedFlowTracers(Cesium, true), true);
  assert.equal(supportsBufferedFlowTracers(Cesium, false), false);
  assert.equal(supportsBufferedFlowTracers({ ...Cesium, BufferPolylineCollection: class {} }, true), false);
});

test("buffered tracers preserve the fixed resampled WGS84 paths and reuse one upload range", () => {
  const frame = createWgs84EnuFrame({ longitudeDeg: 80.265, latitudeDeg: 13.075 });
  const renderer = new BufferedFlowTracers(Cesium, { frame, count: 3, trailPoints: 5, color: "test" });
  const { collection } = renderer;
  const trail = [[30, -100], [33, -98], [38, -83]];
  const particles = [
    { active: true, trail },
    { active: false, trail },
    { active: true, trail: [[1, 1], [1, 1]] },
  ];
  assert.equal(collection.options.primitiveCountMax, 3);
  assert.equal(collection.options.vertexCountMax, 15);
  assert.equal(collection.options.allowPicking, false);
  assert.equal(collection.slots[0].material.width, 2);
  assert.equal(collection.show, false);

  renderer.update(particles);
  assert.equal(collection.show, true);
  assert.deepEqual(collection.slots.map(slot => slot.show), [true, false, false]);
  assert.equal(collection.writes.length, 1);
  assert.deepEqual([collection.writes[0].offset, collection.writes[0].count], [0, 3]);
  const { positions } = collection.writes[0];
  const expected = resampleTrail(trail, 5).flatMap(([eastM, northM]) => {
    const { x, y, z } = frame.groundToCartesian(eastM, northM, 0.2, {});
    return [x, y, z];
  });
  assert.deepEqual(Array.from(positions.subarray(0, 15)), expected);

  renderer.update([undefined, { active: true, trail }]);
  assert.equal(collection.writes.length, 2);
  assert.equal(collection.writes[1].positions, positions);
  assert.deepEqual(Array.from(positions.subarray(15, 30)), expected);
  assert.deepEqual(collection.slots.map(slot => slot.show), [false, true, false]);

  renderer.update([]);
  assert.deepEqual(collection.slots.map(slot => slot.show), [false, false, false]);
  assert.equal(collection.show, false);
  assert.equal(collection.writes.length, 2);
});
