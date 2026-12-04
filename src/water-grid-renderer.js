import { createCinematicWaterAppearance, writeCinematicWaterCell } from "./materials/cinematic-water.js";
import { DEFAULT_RENDERER_VISIBILITY_THRESHOLD_M } from "./simulation-result.js";

export const WATER_DEPTH_VISIBILITY_THRESHOLD_M = DEFAULT_RENDERER_VISIBILITY_THRESHOLD_M;
export const WATER_DELTA_VISIBILITY_THRESHOLD_M = 0.002;
export const WATER_LAYER_OPACITY = 0.72;
export const MAX_PRIMITIVE_WATER_CELLS = 4096;
export const WATER_FIELD_MODES = Object.freeze(["depth", "stage", "delta", "extent", "flow", "cinematic"]);

export function availableWaterFieldModes(result, { comparison = false, cinematic = false } = {}) {
  const modes = ["depth"];
  if (!result) return modes;
  if (result.fields?.waterSurfaceStage?.available) modes.push("stage");
  if (comparison) modes.push("delta");
  if (result.fields?.waterDepth?.reportingThresholdM > 0) modes.push("extent");
  if (result.fields?.velocity?.available) modes.push("flow");
  if (cinematic) modes.push("cinematic");
  return modes;
}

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

/**
 * Convert an explicit or bed+depth water-surface stage into a display-only cell color.
 * Dry cells below the display visibility cutoff remain transparent.
 */
export function waterStageColorBytes(depthM, stageM, minStageM, maxStageM) {
  assertFiniteNonNegative(depthM, "Water depth");
  if (!Number.isFinite(stageM) || !Number.isFinite(minStageM) || !Number.isFinite(maxStageM)) {
    throw new TypeError("Water stage bounds must be finite.");
  }
  if (depthM < WATER_DEPTH_VISIBILITY_THRESHOLD_M) return null;
  const span = Math.max(maxStageM - minStageM, 0.01);
  const normalized = Math.max(0, Math.min(1, (stageM - minStageM) / span));
  const hue = 166 + normalized * 46;
  const saturation = 0.84;
  const lightness = (40 + normalized * 20) / 100;
  const alpha = (0.42 + 0.4 * Math.sqrt(Math.min(1, depthM / 0.15))) * WATER_LAYER_OPACITY;
  return Uint8Array.from([
    ...hslToRgb(hue, saturation, lightness).map((channel) => Math.round(channel * 255)),
    Math.round(alpha * 255),
  ]);
}

/**
 * Convert a branch-minus-baseline depth delta into a diverging display-only cell color:
 * cool mint/cyan for depth reduction (< 0), coral/red for depth increase (> 0).
 */
export function waterDeltaColorBytes(deltaM, maxAbsDeltaM) {
  if (!Number.isFinite(deltaM)) throw new TypeError("Water depth delta must be finite.");
  assertFiniteNonNegative(maxAbsDeltaM, "Maximum absolute water depth delta");
  if (Math.abs(deltaM) < WATER_DELTA_VISIBILITY_THRESHOLD_M) return null;
  const intensity = Math.min(1, Math.abs(deltaM) / Math.max(maxAbsDeltaM, WATER_DELTA_VISIBILITY_THRESHOLD_M));
  const hue = deltaM < 0 ? 168 : 12;
  const saturation = deltaM < 0 ? 0.86 : 0.9;
  const lightness = (deltaM < 0 ? 54 - intensity * 14 : 58 - intensity * 12) / 100;
  const alpha = (0.28 + 0.64 * Math.sqrt(intensity)) * WATER_LAYER_OPACITY;
  return Uint8Array.from([
    ...hslToRgb(hue, saturation, lightness).map((channel) => Math.round(channel * 255)),
    Math.round(alpha * 255),
  ]);
}

/** Resolve the cell color for depth, stage, or delta display mode without altering model values. */
export function waterResultCellColorBytes(result, frameIndex, cellIndex, fieldMode = "depth", comparisonDelta = null) {
  if (!WATER_FIELD_MODES.includes(fieldMode)) {
    throw new TypeError(`Unsupported water display field mode: ${String(fieldMode)}.`);
  }
  if (fieldMode === "delta" && comparisonDelta?.frames?.[frameIndex]?.deltaDepthM) {
    const deltaM = comparisonDelta.frames[frameIndex].deltaDepthM[cellIndex];
    const maxAbsDeltaM = Math.max(comparisonDelta.statistics?.maximumAbsDeltaM ?? 0, WATER_DELTA_VISIBILITY_THRESHOLD_M);
    return waterDeltaColorBytes(deltaM, maxAbsDeltaM);
  }
  const frame = result.frames[frameIndex];
  const depthM = frame.waterDepthM[cellIndex];
  if (fieldMode === "extent") {
    const threshold = result.fields?.waterDepth?.reportingThresholdM;
    if (threshold > 0) return depthM >= threshold ? Uint8Array.of(55, 219, 202, 150) : null;
  }
  if (fieldMode === "stage" && result.fields?.waterSurfaceStage?.available) {
    const stageM = frame.waterSurfaceStageM
      ? frame.waterSurfaceStageM[cellIndex]
      : (result.staticFields?.bedElevationM ? result.staticFields.bedElevationM[cellIndex] + depthM : null);
    if (stageM !== null && Number.isFinite(stageM)) {
      const minStageM = Number.isFinite(result.statistics?.minimumWaterSurfaceStageM)
        ? result.statistics.minimumWaterSurfaceStageM
        : stageM - 0.1;
      const maxStageM = Number.isFinite(result.statistics?.maximumWaterSurfaceStageM)
        ? result.statistics.maximumWaterSurfaceStageM
        : stageM + 0.1;
      return waterStageColorBytes(depthM, stageM, minStageM, maxStageM);
    }
  }
  const peakDepthM = Math.max(result.statistics.maximumWaterDepthM, 0.001);
  return waterDepthColorBytes(depthM, peakDepthM);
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

/**
 * Extract display arrow geometry from solver-emitted velocity fields.
 * Never fabricates flow directions when the simulation result omits velocity.
 */
export function extractVelocityArrows(result, frameIndex, { stride = 2, minSpeedMps = 0.01, maxArrowLengthM = null } = {}) {
  if (!result?.fields?.velocity?.available) return Object.freeze([]);
  const frame = result.frames?.[frameIndex];
  if (!frame?.velocityEastMps || !frame?.velocityNorthMps) return Object.freeze([]);
  const { grid } = result;
  const step = Math.max(1, Math.trunc(stride));
  const peakSpeedMps = Math.max(result.statistics?.maximumSpeedMps || 0, minSpeedMps);
  const limitLengthM = maxArrowLengthM ?? grid.cellSizeM * step * 0.75;
  const arrows = [];

  for (let row = 0; row < grid.rows; row += step) {
    for (let column = 0; column < grid.columns; column += step) {
      const index = row * grid.columns + column;
      const depthM = frame.waterDepthM[index];
      if (depthM < WATER_DEPTH_VISIBILITY_THRESHOLD_M) continue;
      const vx = frame.velocityEastMps[index];
      const vy = frame.velocityNorthMps[index];
      const speedMps = Math.hypot(vx, vy);
      if (!Number.isFinite(speedMps) || speedMps < minSpeedMps) continue;
      const bounds = waterCellLocalBounds(grid, row, column);
      const centerEastM = (bounds.westM + bounds.eastM) * 0.5;
      const centerNorthM = (bounds.southM + bounds.northM) * 0.5;
      const arrowLengthM = Math.max(grid.cellSizeM * 0.35, (speedMps / peakSpeedMps) * limitLengthM);
      const ux = vx / speedMps;
      const uy = vy / speedMps;
      arrows.push(Object.freeze({
        row,
        column,
        startEastM: centerEastM,
        startNorthM: centerNorthM,
        endEastM: centerEastM + ux * arrowLengthM,
        endNorthM: centerNorthM + uy * arrowLengthM,
        speedMps,
        azimuthDeg: ((Math.atan2(vx, vy) * 180 / Math.PI) + 360) % 360,
      }));
    }
  }
  return Object.freeze(arrows);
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
  constructor({ Cesium, scene, rectangleForCell, upWC = null }) {
    if (!Cesium || !scene?.primitives || !scene?.postRender || typeof rectangleForCell !== "function") {
      throw new TypeError("A Cesium scene, post-render event, and cell rectangle mapper are required.");
    }
    this.Cesium = Cesium;
    this.scene = scene;
    this.rectangleForCell = rectangleForCell;
    this.upWC = upWC;
    this.cinematicAppearance = null;
    this.cinematicColor = new Uint8Array(4);
    this.cinematicTimer = null;
    this.wetCinematicCells = false;
    this.rainStrength = 0;
    this.result = null;
    this.comparisonDelta = null;
    this.frameIndex = 0;
    this.fieldMode = "depth";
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

  supportsCinematic(grid) {
    return Boolean(this.upWC) && WaterGridPrimitive.supportsGrid(grid)
      && grid.rows <= 256 && grid.columns <= 256;
  }

  setRainIntensity(intensityMmHr) {
    this.rainStrength = Math.min(1, Math.max(0, intensityMmHr / 150));
    const uniforms = this.cinematicAppearance?.material.uniforms;
    if (uniforms && uniforms.rainStrength !== this.rainStrength) {
      uniforms.rainStrength = this.rainStrength;
      if (this.visible && this.fieldMode === "cinematic") this.scene.requestRender();
    }
  }

  syncCinematicMotion() {
    const active = this.visible && this.fieldMode === "cinematic" && this.wetCinematicCells
      && globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches !== true;
    if (!active) {
      if (this.cinematicTimer !== null) clearInterval(this.cinematicTimer);
      this.cinematicTimer = null;
    } else if (this.cinematicTimer === null) {
      // Cap decorative updates independently of model commits and camera frames.
      this.cinematicTimer = setInterval(() => {
        if (globalThis.document?.hidden) return;
        this.cinematicAppearance.material.uniforms.timeSeconds = (performance.now() / 1000) % 600;
        this.scene.requestRender();
      }, 1000 / 30);
    }
  }

  setComparisonDelta(delta) {
    this.comparisonDelta = delta ?? null;
    if (this.fieldMode === "delta" && !this.comparisonDelta) {
      this.fieldMode = "depth";
    }
    this.applyFrameIfReady();
  }

  setFieldMode(mode) {
    if (!WATER_FIELD_MODES.includes(mode)) {
      throw new TypeError(`Unsupported water display field mode: ${String(mode)}.`);
    }
    const nextMode = mode === "delta" && !this.comparisonDelta ? "depth" : mode;
    if (this.fieldMode === nextMode) return;
    this.fieldMode = nextMode;
    this.applyFrameIfReady();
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
    this.syncCinematicMotion();
    if (this.primitive) {
      this.primitive.show = this.visible;
      this.scene.requestRender();
    }
  }

  createPrimitive(grid) {
    const Cesium = this.Cesium;
    const geometryInstances = new Array(grid.rows * grid.columns);
    const supportsCinematic = this.supportsCinematic(grid);
    const vertexFormat = supportsCinematic ? Cesium.VertexFormat.POSITION_AND_ST
      : Cesium.PerInstanceColorAppearance.VERTEX_FORMAT;
    for (let row = 0; row < grid.rows; row += 1) {
      for (let column = 0; column < grid.columns; column += 1) {
        const index = row * grid.columns + column;
        geometryInstances[index] = new Cesium.GeometryInstance({
          id: `water-cell-${index}`,
          geometry: new Cesium.RectangleGeometry({
            rectangle: this.rectangleForCell(grid, row, column),
            height: 0.08,
            vertexFormat,
          }),
          attributes: {
            color: Cesium.ColorGeometryInstanceAttribute.fromColor(Cesium.Color.TRANSPARENT),
            show: new Cesium.ShowGeometryInstanceAttribute(false),
          },
        });
      }
    }

    this.analyticalAppearance = new Cesium.PerInstanceColorAppearance({ translucent: true, flat: true, closed: false });
    const primitive = new Cesium.Primitive({
      geometryInstances,
      appearance: this.analyticalAppearance,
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
    const { grid } = this.result;
    const frame = this.result.frames[this.frameIndex];
    const cinematic = this.fieldMode === "cinematic" && this.supportsCinematic(grid);
    if (cinematic && !this.cinematicAppearance) {
      this.cinematicAppearance = createCinematicWaterAppearance(this.Cesium, { upWC: this.upWC, cellSizeM: grid.cellSizeM });
      this.cinematicAppearance.material.uniforms.rainStrength = this.rainStrength;
    }
    this.primitive.appearance = cinematic ? this.cinematicAppearance : this.analyticalAppearance;
    this.wetCinematicCells = false;
    for (let index = 0; index < frame.waterDepthM.length; index += 1) {
      const attributes = this.primitive.getGeometryInstanceAttributes(`water-cell-${index}`);
      if (!attributes) throw new Error(`Cesium water cell ${index} is missing from the batched primitive.`);
      if (cinematic) {
        const row = Math.floor(index / grid.columns);
        const southRow = grid.rowOrder === "south-to-north" ? row : grid.rows - 1 - row;
        const visible = writeCinematicWaterCell(frame.waterDepthM[index], index % grid.columns, southRow, this.cinematicColor);
        attributes.show = Uint8Array.of(visible ? 1 : 0);
        if (visible) attributes.color = this.cinematicColor;
        this.wetCinematicCells ||= visible;
      } else {
        const color = waterResultCellColorBytes(this.result, this.frameIndex, index, this.fieldMode, this.comparisonDelta);
        attributes.show = Uint8Array.of(color ? 1 : 0);
        if (color) attributes.color = color;
      }
    }
    this.syncCinematicMotion();
    this.scene.requestRender();
  }

  removePrimitive() {
    this.wetCinematicCells = false;
    this.syncCinematicMotion();
    this.cinematicAppearance?.material.destroy();
    this.cinematicAppearance = null;
    if (this.readyListener) this.scene.postRender.removeEventListener(this.readyListener);
    this.readyListener = null;
    if (this.primitive) this.scene.primitives.remove(this.primitive);
    this.primitive = null;
    this.signature = null;
  }

  destroy() {
    this.result = null;
    this.comparisonDelta = null;
    this.removePrimitive();
  }
}
