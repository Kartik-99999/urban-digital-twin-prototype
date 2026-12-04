const RAINFALL_INTERVAL_COUNT = 6;
const WET_FILM_RESPONSE_MINUTES = 12;
const RAIN_LAYERS = [
  { count: 96, length: 7, speed: 300, wind: 35, width: 0.55, opacity: 0.18 },
  { count: 44, length: 17, speed: 550, wind: 65, width: 0.9, opacity: 0.27 },
];

function finite(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite number.`);
  }
  return value;
}

function rainfallSchedule({ totalMm, durationMinutes, weights }, elapsedMinutes) {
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
  const eventMeanMmHr = totalMm * 60 / durationMinutes;
  return {
    intervalMinutes: durationMinutes / RAINFALL_INTERVAL_COUNT,
    intensityPerWeight: eventMeanMmHr / (weightSum / RAINFALL_INTERVAL_COUNT),
    weights,
  };
}

/** Piecewise-constant rainfall forcing for decorative rendering. */
export function rainfallIntensityMmHr(forcing, elapsedMinutes) {
  const { intervalMinutes, intensityPerWeight, weights } = rainfallSchedule(forcing, elapsedMinutes);
  if (elapsedMinutes >= forcing.durationMinutes) return 0;
  const intervalIndex = Math.min(RAINFALL_INTERVAL_COUNT - 1, Math.floor(elapsedMinutes / intervalMinutes));
  return intensityPerWeight * weights[intervalIndex];
}

/** Rain exposure in intensity-equivalent units for decorative surface finishes. */
export function rainfallSurfaceExposureMmHr(forcing, elapsedMinutes) {
  const { intervalMinutes, intensityPerWeight, weights } = rainfallSchedule(forcing, elapsedMinutes);
  const wetEndMinutes = Math.min(elapsedMinutes, forcing.durationMinutes);
  let exposure = 0;
  // Evaluate the lag from elapsed model time so seeking and replay agree.
  for (let index = 0; index < RAINFALL_INTERVAL_COUNT; index++) {
    const minutes = Math.min(intervalMinutes, wetEndMinutes - index * intervalMinutes);
    if (minutes <= 0) break;
    const response = -Math.expm1(-minutes / WET_FILM_RESPONSE_MINUTES);
    exposure += (intensityPerWeight * weights[index] - exposure) * response;
  }
  return exposure * Math.exp(-(elapsedMinutes - wetEndMinutes) / WET_FILM_RESPONSE_MINUTES);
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
    this.strength = 0;
    this.targetStrength = 0;
    this.cinematic = false;
    this.night = false;
    this.frameHandle = null;
    this.previousFrameMs = null;
    this.width = 0;
    this.height = 0;
    this.pixelRatio = 1;
    this.reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    this.random = seededRandom(0x5241494e);
    this.layers = RAIN_LAYERS.map((layer) => ({
      ...layer,
      particles: Array.from({ length: layer.count }, () => this.resetParticle({}, layer, true)),
    }));
    this.handleResize = () => this.resize();
    window.addEventListener("resize", this.handleResize);
    this.resize();
  }

  resetParticle(particle, layer, scattered = false) {
    particle.x = this.random();
    particle.y = scattered ? this.random() : -0.02;
    particle.streakLengthPx = layer.length * (0.65 + this.random() * 0.65);
    particle.speedPxS = layer.speed * (0.75 + this.random() * 0.55);
    particle.windPxS = layer.wind * (0.75 + this.random() * 0.55);
    return particle;
  }

  resize() {
    if (!this.canvas || !this.context) return;
    this.width = this.canvas.clientWidth || this.canvas.parentElement?.clientWidth || 0;
    this.height = this.canvas.clientHeight || this.canvas.parentElement?.clientHeight || 0;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    this.canvas.width = Math.round(this.width * this.pixelRatio);
    this.canvas.height = Math.round(this.height * this.pixelRatio);
    this.context.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);
    this.dayVeil = this.createVeil("#a5b3b7", "rgba(165, 179, 183, 0)");
    this.nightVeil = this.createVeil("#4a6b88", "rgba(74, 107, 136, 0)");
    if (this.active && this.width > 0 && this.height > 0) {
      if (this.reducedMotion) {
        this.strength = this.targetStrength;
        this.draw(0, true);
      } else if (this.frameHandle === null && this.targetStrength > 0) {
        this.frameHandle = window.requestAnimationFrame(this.handleFrame);
      }
    }
  }

  createVeil(color, clear) {
    const gradient = this.context.createLinearGradient(0, 0, 0, this.height);
    gradient.addColorStop(0, color);
    gradient.addColorStop(0.8, clear);
    return gradient;
  }

  setState({ active, intensityMmHr, cinematic = false, night = false }) {
    if (typeof active !== "boolean") throw new TypeError("active must be a boolean.");
    finite(intensityMmHr, "intensityMmHr");
    this.active = active;
    this.cinematic = cinematic;
    this.night = night;
    this.targetStrength = Math.sqrt(Math.min(1, Math.max(0, intensityMmHr / 150)));
    if (!this.context) return;

    if (!this.active || this.width === 0 || this.height === 0) {
      this.stop();
      this.strength = 0;
      this.context.clearRect(0, 0, this.width, this.height);
      return;
    }
    if (this.reducedMotion) {
      this.stop();
      this.strength = this.targetStrength;
      this.draw(0, true);
      return;
    }
    if (this.frameHandle === null && (this.strength > 0 || this.targetStrength > 0)) {
      this.frameHandle = window.requestAnimationFrame(this.handleFrame);
    }
  }

  handleFrame = (timeMs) => this.tick(timeMs);

  tick(timeMs) {
    this.frameHandle = null;
    if (!this.active || !this.context || this.width === 0 || this.height === 0) {
      this.previousFrameMs = null;
      return;
    }
    const elapsedSeconds = this.previousFrameMs === null
      ? 0
      : Math.min(0.05, Math.max(0, (timeMs - this.previousFrameMs) / 1000));
    this.previousFrameMs = timeMs;
    const responseSeconds = this.targetStrength > this.strength ? 0.16 : 0.24;
    this.strength += (this.targetStrength - this.strength) * -Math.expm1(-elapsedSeconds / responseSeconds);
    if (Math.abs(this.strength - this.targetStrength) < 0.005) this.strength = this.targetStrength;
    this.draw(elapsedSeconds, false);
    if (this.strength > 0 || this.targetStrength > 0) {
      this.frameHandle = window.requestAnimationFrame(this.handleFrame);
    } else {
      this.previousFrameMs = null;
    }
  }

  draw(elapsedSeconds, staticFrame) {
    const context = this.context;
    if (!context) return;
    context.clearRect(0, 0, this.width, this.height);
    const { strength, width, height } = this;
    if (strength === 0) return;
    if (this.cinematic) {
      context.fillStyle = this.night ? this.nightVeil : this.dayVeil;
      context.globalAlpha = strength * (this.night ? 0.23 : 0.35);
      context.fillRect(0, 0, width, height);
    }

    context.lineCap = "round";
    context.strokeStyle = this.night ? "#afcfe9" : "#d7e9f0";
    for (const layer of this.layers) {
      context.globalAlpha = strength * layer.opacity * (this.night ? 0.72 : 1);
      context.lineWidth = layer.width;
      context.beginPath();
      const particleCount = Math.ceil(strength * layer.count);
      for (let index = 0; index < particleCount; index++) {
        const particle = layer.particles[index];
        if (!staticFrame) {
          particle.y += particle.speedPxS * elapsedSeconds / height;
          particle.x += particle.windPxS * elapsedSeconds / width;
          if (particle.y > 1.03) this.resetParticle(particle, layer);
          else if (particle.x > 1.03) particle.x = -0.03;
        }
        const x = particle.x * width;
        const y = particle.y * height;
        const length = particle.streakLengthPx * (0.78 + strength * 0.52);
        context.moveTo(x, y);
        context.lineTo(x + length * particle.windPxS / particle.speedPxS, y + length);
      }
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
