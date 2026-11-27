const RAINFALL_INTERVAL_COUNT = 6;

function finite(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite number.`);
  }
  return value;
}

/**
 * Return the scenario's piecewise-constant rainfall intensity at elapsed minutes.
 * This is forcing metadata for a decorative screen-space effect; it does not
 * calculate or modify any hydrology result.
 */
export function rainfallIntensityMmHr({ totalMm, durationMinutes, weights }, elapsedMinutes) {
  finite(totalMm, "totalMm");
  finite(durationMinutes, "durationMinutes");
  finite(elapsedMinutes, "elapsedMinutes");
  if (totalMm < 0) throw new RangeError("totalMm cannot be negative.");
  if (durationMinutes <= 0) throw new RangeError("durationMinutes must be greater than zero.");
  if (elapsedMinutes < 0) throw new RangeError("elapsedMinutes cannot be negative.");
  if (!Array.isArray(weights) || weights.length !== RAINFALL_INTERVAL_COUNT) {
    throw new TypeError(`weights must contain ${RAINFALL_INTERVAL_COUNT} interval values.`);
  }
  const weightSum = weights.reduce((sum, weight, index) => {
    finite(weight, `weights[${index}]`);
    if (weight < 0) throw new RangeError(`weights[${index}] cannot be negative.`);
    return sum + weight;
  }, 0);
  if (!(weightSum > 0)) throw new RangeError("At least one rainfall interval weight must be greater than zero.");
  if (totalMm === 0 || elapsedMinutes >= durationMinutes) return 0;

  const intervalMinutes = durationMinutes / RAINFALL_INTERVAL_COUNT;
  const intervalIndex = Math.min(RAINFALL_INTERVAL_COUNT - 1, Math.floor(elapsedMinutes / intervalMinutes));
  const eventMeanIntensityMmHr = totalMm * 60 / durationMinutes;
  const meanWeight = weightSum / RAINFALL_INTERVAL_COUNT;
  return eventMeanIntensityMmHr * weights[intervalIndex] / meanWeight;
}

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** Decorative rain overlay. It consumes only scenario forcing and never edits model output. */
export class RainOverlay {
  constructor(canvas) {
    this.canvas = canvas;
    this.context = canvas?.getContext("2d", { alpha: true }) || null;
    this.active = false;
    this.intensityMmHr = 0;
    this.frameHandle = null;
    this.previousFrameMs = null;
    this.width = 0;
    this.height = 0;
    this.pixelRatio = 1;
    this.reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    this.random = seededRandom(0x5241494e);
    this.particles = Array.from({ length: 140 }, () => this.createParticle(true));
    this.handleResize = () => this.resize();
    window.addEventListener("resize", this.handleResize);
    this.resize();
  }

  createParticle(scattered = false) {
    return {
      x: this.random(),
      y: scattered ? this.random() : -0.02,
      streakLengthPx: 5 + this.random() * 13,
      speedPxS: 260 + this.random() * 500,
      windPxS: -12 + this.random() * 24,
      opacity: 0.4 + this.random() * 0.6,
    };
  }

  resize() {
    if (!this.canvas || !this.context) return;
    this.width = this.canvas.clientWidth || this.canvas.parentElement?.clientWidth || 0;
    this.height = this.canvas.clientHeight || this.canvas.parentElement?.clientHeight || 0;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    this.canvas.width = Math.round(this.width * this.pixelRatio);
    this.canvas.height = Math.round(this.height * this.pixelRatio);
    this.context.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);
    if (this.active && this.intensityMmHr > 0 && this.reducedMotion) this.draw(0, true);
  }

  setState({ active, intensityMmHr }) {
    if (typeof active !== "boolean") throw new TypeError("active must be a boolean.");
    finite(intensityMmHr, "intensityMmHr");
    this.active = active;
    this.intensityMmHr = Math.max(0, intensityMmHr);
    if (!this.context) return;

    if (!this.active || this.intensityMmHr === 0 || this.width === 0 || this.height === 0) {
      this.stop();
      this.context.clearRect(0, 0, this.width, this.height);
      return;
    }
    if (this.reducedMotion) {
      this.stop();
      this.draw(0, true);
      return;
    }
    if (this.frameHandle === null) {
      this.previousFrameMs = null;
      this.frameHandle = window.requestAnimationFrame((time) => this.tick(time));
    }
  }

  tick(timeMs) {
    this.frameHandle = null;
    if (!this.active || this.intensityMmHr <= 0 || !this.context) return;
    const elapsedSeconds = this.previousFrameMs === null
      ? 0
      : Math.min(0.05, Math.max(0, (timeMs - this.previousFrameMs) / 1000));
    this.previousFrameMs = timeMs;
    this.draw(elapsedSeconds, false);
    this.frameHandle = window.requestAnimationFrame((time) => this.tick(time));
  }

  draw(elapsedSeconds, staticFrame) {
    const context = this.context;
    if (!context) return;
    context.clearRect(0, 0, this.width, this.height);
    const strength = Math.min(1, this.intensityMmHr / 150);
    const particleCount = Math.round(16 + 112 * Math.sqrt(strength));
    context.lineCap = "round";
    context.strokeStyle = "#d7e9f0";
    for (let index = 0; index < particleCount; index += 1) {
      const particle = this.particles[index];
      if (!staticFrame) {
        particle.y += particle.speedPxS * elapsedSeconds / Math.max(this.height, 1);
        particle.x += particle.windPxS * elapsedSeconds / Math.max(this.width, 1);
        if (particle.y > 1.03) this.particles[index] = this.createParticle(false);
        else if (particle.x < -0.03) particle.x = 1.03;
        else if (particle.x > 1.03) particle.x = -0.03;
      }
      const current = this.particles[index];
      const length = current.streakLengthPx * (0.65 + strength * 0.55);
      context.globalAlpha = (0.035 + strength * 0.085) * current.opacity;
      context.lineWidth = 0.55 + strength * 0.45;
      context.beginPath();
      context.moveTo(current.x * this.width, current.y * this.height);
      context.lineTo(current.x * this.width + current.windPxS * 0.035, current.y * this.height + length);
      context.stroke();
    }
    context.globalAlpha = 1;
  }

  stop() {
    if (this.frameHandle !== null) window.cancelAnimationFrame(this.frameHandle);
    this.frameHandle = null;
    this.previousFrameMs = null;
  }

  destroy() {
    this.stop();
    window.removeEventListener("resize", this.handleResize);
    this.context?.clearRect(0, 0, this.width, this.height);
  }
}
