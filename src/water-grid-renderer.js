export const WATER_DEPTH_VISIBILITY_THRESHOLD_M = 0.004;
export const WATER_LAYER_OPACITY = 0.72;
export const MAX_PRIMITIVE_WATER_CELLS = 4096;

function assertFiniteNonNegative(value, label) {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(`${label} must be finite and non-negative.`);
}

function hslToRgb(hueDegrees, saturation, lightness) {
  const hue = ((hueDegrees % 360) + 360) % 360 / 360;
  if (saturation === 0) return [lightness, lightness, lightness];
  const q = lightness < 0.5
    ? lightness * (1 + saturation)
    : lightness + saturation - lightness * saturation;
  const p = 2 * lightness - q;
  const channel = (offset) => {
    let t = hue + offset;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [channel(1 / 3), channel(0), channel(-1 / 3)];
}

/** Convert an authoritative depth value to the renderer's display-only cell color. */
export function waterDepthColorBytes(depthM, peakDepthM) {
  assertFiniteNonNegative(depthM, "Water depth");
  assertFiniteNonNegative(peakDepthM, "Peak water depth");
  if (depthM < WATER_DEPTH_VISIBILITY_THRESHOLD_M) return null;

  const intensity = Math.min(1, depthM / Math.max(peakDepthM, 0.001));
  const hue = 196 - intensity * 12;
  const saturation = 0.91;
  const lightness = (58 - intensity * 14) / 100;
  const alpha = (0.18 + 0.68 * Math.sqrt(intensity)) * WATER_LAYER_OPACITY;
  return Uint8Array.from([
    ...hslToRgb(hue, saturation, lightness).map((channel) => Math.round(channel * 255)),
    Math.round(alpha * 255),
  ]);
}

/** Return a cell's local east/north bounds, honoring the declared raster row order. */
export function waterCellLocalBounds(grid, row, column) {
  if (!grid || !Number.isInteger(grid.rows) || !Number.isInteger(grid.columns)
      || !Number.isFinite(grid.originEastM) || !Number.isFinite(grid.originNorthM)
      || !Number.isFinite(grid.cellSizeM) || grid.cellSizeM <= 0
      || !["south-to-north", "north-to-south"].includes(grid.rowOrder)
      || !Number.isInteger(row) || row < 0 || row >= grid.rows
      || !Number.isInteger(column) || column < 0 || column >= grid.columns) {
    throw new RangeError("Water grid cell coordinates or metadata are invalid.");
  }
  const southwardRow = grid.rowOrder === "south-to-north" ? row : grid.rows - row - 1;
  const westM = grid.originEastM + column * grid.cellSizeM;
  const southM = grid.originNorthM + southwardRow * grid.cellSizeM;
  return {
    westM,
    southM,
    eastM: westM + grid.cellSizeM,
    northM: southM + grid.cellSizeM,
  };
}

function gridSignature(grid) {
  return JSON.stringify([
    grid.rows,
    grid.columns,
    grid.cellSizeM,
    grid.originEastM,
    grid.originNorthM,
    grid.rowOrder,
  ]);
}

export class WaterGridPrimitive {
  constructor({ Cesium, scene, rectangleForCell }) {
    if (!Cesium || !scene?.primitives || !scene?.postRender || typeof rectangleForCell !== "function") {
      throw new TypeError("A Cesium scene, post-render event, and cell rectangle mapper are required.");
    }
    this.Cesium = Cesium;
    this.scene = scene;
    this.rectangleForCell = rectangleForCell;
    this.result = null;
    this.frameIndex = 0;
    this.primitive = null;
    this.signature = null;
    this.visible = false;
    this.readyListener = null;
  }

  static supportsGrid(grid) {
    return Number.isInteger(grid?.rows) && Number.isInteger(grid?.columns)
      && grid.rows > 0 && grid.columns > 0
      && grid.rows * grid.columns <= MAX_PRIMITIVE_WATER_CELLS;
  }

  setResult(result, frameIndex = result ? result.frames.length - 1 : 0) {
    if (!Number.isFinite(frameIndex)) throw new RangeError("Water frame index must be finite.");
    if (result && (!Array.isArray(result.frames) || result.frames.length === 0
        || !Number.isFinite(result.statistics?.maximumWaterDepthM)
        || result.frames.some((frame) => !ArrayBuffer.isView(frame.waterDepthM)
          && !Array.isArray(frame.waterDepthM)))) {
      throw new TypeError("Water result must contain depth frames and a finite maximum depth.");
    }
    this.result = result;
    this.frameIndex = result
      ? Math.max(0, Math.min(result.frames.length - 1, Math.trunc(frameIndex)))
      : 0;
    if (!result) {
      this.removePrimitive();
      return;
    }
    if (!WaterGridPrimitive.supportsGrid(result.grid)) {
      throw new RangeError(`The batched water primitive supports at most ${MAX_PRIMITIVE_WATER_CELLS} cells.`);
    }

    const nextSignature = gridSignature(result.grid);
    if (!this.primitive || nextSignature !== this.signature) {
      this.removePrimitive();
      this.createPrimitive(result.grid);
      return;
    }
    this.applyFrameIfReady();
  }

  setFrame(index) {
    if (!this.result) return;
    if (!Number.isFinite(index)) throw new RangeError("Water frame index must be finite.");
    this.frameIndex = Math.max(0, Math.min(this.result.frames.length - 1, Math.trunc(index)));
    this.applyFrameIfReady();
  }

  setVisible(visible) {
    this.visible = Boolean(visible);
    if (this.primitive) {
      this.primitive.show = this.visible;
      this.scene.requestRender();
    }
  }

  createPrimitive(grid) {
    const Cesium = this.Cesium;
    const geometryInstances = new Array(grid.rows * grid.columns);
    for (let row = 0; row < grid.rows; row += 1) {
      for (let column = 0; column < grid.columns; column += 1) {
        const index = row * grid.columns + column;
        geometryInstances[index] = new Cesium.GeometryInstance({
          id: `water-cell-${index}`,
          geometry: new Cesium.RectangleGeometry({
            rectangle: this.rectangleForCell(grid, row, column),
            height: 0.08,
            vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
          }),
          attributes: {
            color: Cesium.ColorGeometryInstanceAttribute.fromColor(Cesium.Color.TRANSPARENT),
            show: new Cesium.ShowGeometryInstanceAttribute(false),
          },
        });
      }
    }

    const primitive = new Cesium.Primitive({
      geometryInstances,
      appearance: new Cesium.PerInstanceColorAppearance({ translucent: true, flat: true, closed: false }),
      asynchronous: true,
      allowPicking: false,
      releaseGeometryInstances: true,
      compressVertices: true,
    });
    this.primitive = this.scene.primitives.add(primitive);
    this.signature = gridSignature(grid);
    this.primitive.show = this.visible;
    this.readyListener = () => {
      if (this.primitive !== primitive || !primitive.ready) return;
      this.scene.postRender.removeEventListener(this.readyListener);
      this.readyListener = null;
      this.applyFrameIfReady();
    };
    this.scene.postRender.addEventListener(this.readyListener);
    this.scene.requestRender();
  }

  applyFrameIfReady() {
    if (!this.primitive?.ready || !this.result) return;
    const frame = this.result.frames[this.frameIndex];
    const grid = this.result.grid;
    const peakDepthM = Math.max(this.result.statistics.maximumWaterDepthM, 0.001);
    for (let index = 0; index < frame.waterDepthM.length; index += 1) {
      const attributes = this.primitive.getGeometryInstanceAttributes(`water-cell-${index}`);
      if (!attributes) throw new Error(`Cesium water cell ${index} is missing from the batched primitive.`);
      const color = waterDepthColorBytes(frame.waterDepthM[index], peakDepthM);
      attributes.show = Uint8Array.of(color ? 1 : 0);
      if (color) attributes.color = color;
    }
    this.scene.requestRender();
  }

  removePrimitive() {
    if (this.readyListener) this.scene.postRender.removeEventListener(this.readyListener);
    this.readyListener = null;
    if (this.primitive) this.scene.primitives.remove(this.primitive);
    this.primitive = null;
    this.signature = null;
  }

  destroy() {
    this.result = null;
    this.removePrimitive();
  }
}
