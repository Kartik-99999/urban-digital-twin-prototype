/**
 * Opt-in measurement of Cesium's synchronous main-thread render pass.
 * This is not GPU time, end-to-end frame time, or FPS.
 */
export class RenderPassMetrics {
  constructor({ scene, clock = () => globalThis.performance.now(), sampleWindow = 180 }) {
    if (!scene?.preRender?.addEventListener || !scene?.preRender?.removeEventListener
        || !scene?.postRender?.addEventListener || !scene?.postRender?.removeEventListener) {
      throw new TypeError("A scene with preRender and postRender events is required.");
    }
    if (typeof clock !== "function") throw new TypeError("A render metrics clock function is required.");
    if (!Number.isInteger(sampleWindow) || sampleWindow < 1) {
      throw new RangeError("Render metrics sampleWindow must be a positive integer.");
    }
    this.scene = scene;
    this.clock = clock;
    this.sampleWindow = sampleWindow;
    this.samples = [];
    this.totalPasses = 0;
    this.passStartMs = null;
    this.destroyed = false;
    this.handlePreRender = () => { this.passStartMs = this.clock(); };
    this.handlePostRender = () => this.finishPass();
    scene.preRender.addEventListener(this.handlePreRender);
    scene.postRender.addEventListener(this.handlePostRender);
  }

  finishPass() {
    if (this.passStartMs === null) return;
    const elapsedMs = this.clock() - this.passStartMs;
    this.passStartMs = null;
    if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return;
    this.totalPasses += 1;
    this.samples.push(elapsedMs);
    if (this.samples.length > this.sampleWindow) this.samples.shift();
  }

  snapshot() {
    const sorted = [...this.samples].sort((left, right) => left - right);
    const percentile = (fraction) => sorted.length
      ? sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)]
      : null;
    const meanMs = sorted.length
      ? sorted.reduce((sum, value) => sum + value, 0) / sorted.length
      : null;
    return Object.freeze({
      metric: "Cesium preRender-to-postRender main-thread duration",
      unit: "ms",
      gpuTimeIncluded: false,
      endToEndFrameTime: false,
      fps: false,
      totalPasses: this.totalPasses,
      retainedSamples: sorted.length,
      sampleWindow: this.sampleWindow,
      minimumMs: sorted[0] ?? null,
      medianMs: sorted.length
        ? (sorted.length % 2
          ? sorted[(sorted.length - 1) / 2]
          : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2)
        : null,
      p95Ms: percentile(0.95),
      maximumMs: sorted.at(-1) ?? null,
      meanMs,
    });
  }

  reset() {
    this.samples.length = 0;
    this.totalPasses = 0;
    this.passStartMs = null;
  }

  destroy() {
    if (this.destroyed) return;
    this.scene.preRender.removeEventListener(this.handlePreRender);
    this.scene.postRender.removeEventListener(this.handlePostRender);
    this.destroyed = true;
    this.reset();
  }
}
