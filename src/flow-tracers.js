// Presentation-only flow tracers advected through a solver-emitted velocity field.
// Tracers exist only when the active result declares fields.velocity.available;
// the synthetic screening model emits no velocity, so it never shows tracers.
// Motion is a declared time-lapse of one frozen timeline frame. Tracers never
// feed calculations, and velocity is only interpolated between wet source cells.
import { DEFAULT_RENDERER_VISIBILITY_THRESHOLD_M } from "./simulation-result.js";

export const FLOW_TRACER_SETTINGS = Object.freeze({
  count: 640,
  trailPoints: 14,
  trailSampleSeconds: 0.1,
  timeScale: 100,
  maxAgeSeconds: 4,
  minSpeedMps: 0.01,
  seed: 20261129,
});

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function cellIndex(grid, column, southRow) {
  const row = grid.rowOrder === "south-to-north" ? southRow : grid.rows - 1 - southRow;
  return row * grid.columns + column;
}

/**
 * Bilinear velocity between the wet cell centres around a point. Dry neighbours
 * drop out and the remaining weights are renormalised; with no wet neighbour,
 * or outside the raster, the result is null rather than an invented vector.
 */
export function sampleFlowVelocity(result, frameIndex, eastM, northM, {
  wetThresholdM = DEFAULT_RENDERER_VISIBILITY_THRESHOLD_M,
} = {}) {
  if (!result?.fields?.velocity?.available) return null;
  const frame = result.frames?.[frameIndex];
  if (!frame?.velocityEastMps) return null;
  const grid = result.grid;
  const maxEast = grid.originEastM + grid.columns * grid.cellSizeM;
  const maxNorth = grid.originNorthM + grid.rows * grid.cellSizeM;
  if (!(eastM >= grid.originEastM && eastM <= maxEast && northM >= grid.originNorthM && northM <= maxNorth)) return null;
  const fx = (eastM - grid.originEastM) / grid.cellSizeM - 0.5;
  const fy = (northM - grid.originNorthM) / grid.cellSizeM - 0.5;
  const c0 = Math.floor(fx);
  const r0 = Math.floor(fy);
  const tx = fx - c0;
  const ty = fy - r0;
  let weightSum = 0;
  let east = 0;
  let north = 0;
  let depth = 0;
  for (let dc = 0; dc <= 1; dc += 1) {
    const column = c0 + dc;
    if (column < 0 || column >= grid.columns) continue;
    for (let dr = 0; dr <= 1; dr += 1) {
      const southRow = r0 + dr;
      if (southRow < 0 || southRow >= grid.rows) continue;
      const index = cellIndex(grid, column, southRow);
      const cellDepth = frame.waterDepthM[index];
      if (!(cellDepth >= wetThresholdM)) continue;
      const weight = (dc ? tx : 1 - tx) * (dr ? ty : 1 - ty);
      if (weight <= 0) continue;
      east += weight * frame.velocityEastMps[index];
      north += weight * frame.velocityNorthMps[index];
      depth += weight * cellDepth;
      weightSum += weight;
    }
  }
  if (weightSum <= 1e-9) return null;
  return { eastMps: east / weightSum, northMps: north / weightSum, depthM: depth / weightSum };
}

export class FlowTracers {
  constructor(settings = {}) {
    this.settings = Object.freeze({ ...FLOW_TRACER_SETTINGS, ...settings });
    this.result = null;
    this.frameIndex = -1;
    this.spawnCells = [];
    this.particles = [];
    this.random = mulberry32(this.settings.seed);
  }

  get active() {
    return Boolean(this.result) && this.spawnCells.length > 0;
  }

  clear() {
    this.result = null;
    this.frameIndex = -1;
    this.spawnCells = [];
    this.particles = [];
  }

  /** Bind one frame of a velocity-bearing result; returns false when none applies. */
  setField(result, frameIndex) {
    if (!result?.fields?.velocity?.available || !result.frames?.[frameIndex]?.velocityEastMps) {
      this.clear();
      return false;
    }
    if (result === this.result && frameIndex === this.frameIndex) return this.active;
    const resultChanged = result !== this.result;
    this.result = result;
    this.frameIndex = frameIndex;
    const frame = result.frames[frameIndex];
    const { grid } = result;
    this.spawnCells = [];
    for (let southRow = 0; southRow < grid.rows; southRow += 1) {
      for (let column = 0; column < grid.columns; column += 1) {
        const index = cellIndex(grid, column, southRow);
        if (frame.waterDepthM[index] < DEFAULT_RENDERER_VISIBILITY_THRESHOLD_M) continue;
        if (Math.hypot(frame.velocityEastMps[index], frame.velocityNorthMps[index]) < this.settings.minSpeedMps) continue;
        this.spawnCells.push({ column, southRow });
      }
    }
    if (resultChanged || this.particles.length === 0) {
      this.random = mulberry32(this.settings.seed);
      this.particles = Array.from({ length: this.settings.count }, () => this.spawn(true));
    }
    return this.active;
  }

  spawn(randomAge = false) {
    if (!this.spawnCells.length) return { active: false, trail: [], age: 0 };
    const cell = this.spawnCells[Math.floor(this.random() * this.spawnCells.length)];
    const { grid } = this.result;
    const eastM = grid.originEastM + (cell.column + this.random()) * grid.cellSizeM;
    const northM = grid.originNorthM + (cell.southRow + this.random()) * grid.cellSizeM;
    return {
      active: true,
      trail: [[eastM, northM]],
      age: randomAge ? this.random() * this.settings.maxAgeSeconds : 0,
      sinceSampleSeconds: 0,
    };
  }

  /** Advance every tracer by dtSeconds of wall time using a midpoint (RK2) step. */
  step(dtSeconds) {
    if (!this.active) return;
    const h = Math.min(Math.max(dtSeconds, 0), 0.1) * this.settings.timeScale;
    for (let index = 0; index < this.particles.length; index += 1) {
      let particle = this.particles[index];
      if (!particle.active) {
        this.particles[index] = this.spawn(false);
        continue;
      }
      const [east, north] = particle.trail[particle.trail.length - 1];
      const first = sampleFlowVelocity(this.result, this.frameIndex, east, north);
      if (!first || Math.hypot(first.eastMps, first.northMps) < this.settings.minSpeedMps
          || particle.age > this.settings.maxAgeSeconds) {
        this.particles[index] = this.spawn(false);
        continue;
      }
      const mid = sampleFlowVelocity(this.result, this.frameIndex, east + first.eastMps * h / 2, north + first.northMps * h / 2) || first;
      // The head moves every step; a trail point is committed once per sample interval,
      // so streak length shows distance travelled over a fixed span of wall time.
      const next = [east + mid.eastMps * h, north + mid.northMps * h];
      particle.sinceSampleSeconds += dtSeconds;
      if (particle.trail.length === 1 || particle.sinceSampleSeconds >= this.settings.trailSampleSeconds - 1e-9) {
        particle.trail.push(next);
        particle.sinceSampleSeconds = 0;
        if (particle.trail.length > this.settings.trailPoints) particle.trail.shift();
      } else {
        particle.trail[particle.trail.length - 1] = next;
      }
      particle.age += dtSeconds;
    }
  }

  /** Deterministic static streaks for reduced-motion displays and screenshots. */
  settle(steps = this.settings.trailPoints, dtSeconds = this.settings.trailSampleSeconds) {
    if (!this.active) return;
    this.random = mulberry32(this.settings.seed);
    this.particles = Array.from({ length: this.settings.count }, () => this.spawn(false));
    for (let index = 0; index < steps; index += 1) this.step(dtSeconds);
  }

  trails() {
    return this.particles.filter((particle) => particle.active && particle.trail.length > 1);
  }
}

/**
 * Resample a trail to exactly `count` points evenly spaced by arc length, or
 * return null for a trail too short to draw. A fixed point count lets a renderer
 * update vertex positions without reallocating its buffers.
 */
export function resampleTrail(trail, count) {
  const out = new Float64Array(count * 2);
  if (!resampleTrailInto(trail, count, out)) return null;
  return Array.from({ length: count }, (_, index) => [out[index * 2], out[index * 2 + 1]]);
}

/**
 * Allocation-free form of resampleTrail for per-frame rendering: writes `count`
 * east/north pairs into `out` (length ≥ 2·count) and returns false for a trail too
 * short to draw. `scratch` holds cumulative distances and grows only when needed.
 */
export function resampleTrailInto(trail, count, out, scratch = { cumulative: new Float64Array(16) }) {
  if (!Array.isArray(trail) || trail.length < 2 || count < 2) return false;
  if (scratch.cumulative.length < trail.length) scratch.cumulative = new Float64Array(trail.length * 2);
  const cumulative = scratch.cumulative;
  cumulative[0] = 0;
  for (let index = 1; index < trail.length; index += 1) {
    cumulative[index] = cumulative[index - 1] + Math.hypot(trail[index][0] - trail[index - 1][0], trail[index][1] - trail[index - 1][1]);
  }
  const total = cumulative[trail.length - 1];
  if (!(total > 1e-6)) return false;
  let segment = 1;
  for (let index = 0; index < count; index += 1) {
    const distance = total * index / (count - 1);
    while (segment < trail.length - 1 && cumulative[segment] < distance) segment += 1;
    const span = cumulative[segment] - cumulative[segment - 1];
    const t = span > 0 ? (distance - cumulative[segment - 1]) / span : 0;
    const start = trail[segment - 1];
    const end = trail[segment];
    out[index * 2] = start[0] + (end[0] - start[0]) * t;
    out[index * 2 + 1] = start[1] + (end[1] - start[1]) * t;
  }
  return true;
}
