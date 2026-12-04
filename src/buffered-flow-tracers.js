import { resampleTrailInto } from "./flow-tracers.js";

export function supportsBufferedFlowTracers(Cesium, webgl2) {
  return Boolean(webgl2 && Cesium.BufferPolyline && Cesium.BufferPolylineMaterial
    && typeof Cesium.BufferPolylineCollection?.prototype?.setPositions === "function");
}

/** Publishes fixed-size tracer paths through Cesium's batched position API. */
export class BufferedFlowTracers {
  constructor(Cesium, { frame, count, trailPoints, color }) {
    this.frame = frame;
    this.count = count;
    this.trailPoints = trailPoints;
    this.collection = new Cesium.BufferPolylineCollection({
      show: false,
      primitiveCountMax: count,
      vertexCountMax: count * trailPoints,
      allowPicking: false,
    });
    this.polyline = new Cesium.BufferPolyline();
    this.local = new Float64Array(trailPoints * 2);
    this.world = new Float64Array(count * trailPoints * 3);
    this.vertex = new Cesium.Cartesian3();
    this.resampleScratch = { cumulative: new Float64Array(trailPoints) };

    const material = new Cesium.BufferPolylineMaterial({ color, width: 2 });
    const initial = new Float64Array(trailPoints * 3);
    for (let point = 0; point < trailPoints; point += 1) {
      // Use short, hidden paths near the pilot so even inactive slots stay
      // inside a tight collection bounding volume.
      frame.groundToCartesian(point * 0.01, 0, 0.2, this.vertex);
      initial[point * 3] = this.vertex.x;
      initial[point * 3 + 1] = this.vertex.y;
      initial[point * 3 + 2] = this.vertex.z;
    }
    for (let index = 0; index < count; index += 1) {
      this.world.set(initial, index * initial.length);
      this.collection.add({ show: false, positions: initial, material }, this.polyline);
    }
  }

  update(particles) {
    const { collection, count, frame, local, polyline, resampleScratch, trailPoints, vertex, world } = this;
    let hasVisibleTrail = false;
    for (let index = 0; index < count; index += 1) {
      collection.get(index, polyline);
      const particle = particles[index];
      const visible = Boolean(particle?.active
        && resampleTrailInto(particle.trail, trailPoints, local, resampleScratch));
      if (polyline.show !== visible) polyline.show = visible;
      if (!visible) continue;

      hasVisibleTrail = true;
      const start = index * trailPoints * 3;
      for (let point = 0; point < trailPoints; point += 1) {
        frame.groundToCartesian(local[point * 2], local[point * 2 + 1], 0.2, vertex);
        const offset = start + point * 3;
        world[offset] = vertex.x;
        world[offset + 1] = vertex.y;
        world[offset + 2] = vertex.z;
      }
    }
    collection.show = hasVisibleTrail;
    if (hasVisibleTrail) collection.setPositions(world, 0, count);
  }
}
