import { expect, test } from "@playwright/test";
import { openScene, saveJson } from "./runtime.mjs";

function summarize(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const percentile = (q) => sorted[Math.ceil(q * sorted.length) - 1];
  return { samples: values.length, medianMs: percentile(0.5), p95Ms: percentile(0.95), maxMs: sorted.at(-1) };
}

test("measure Future entry, warm previews, undo, redo, and matched comparisons", async ({ page, browser }, info) => {
  const errors = await openScene(page, "cesium");
  const result = await page.evaluate(async () => {
    const { scene } = window.__urbanTwinRenderMetrics;
    const read = window.__urbanTwinVisualBuildingEdit;
    const element = (id) => document.getElementById(`future${id}`);
    const select = element("Asset");
    const input = element("Height");
    const initialPrimitives = scene.primitives.length;
    const heap = () => performance.memory?.usedJSHeapSize ?? null;
    const initialHeap = heap();
    const nextFrame = () => new Promise((resolve) => {
      const remove = scene.postRender.addEventListener(() => {
        remove();
        resolve(performance.now());
      });
      scene.requestRender();
    });
    const waitReady = async () => {
      for (let frame = 0; frame < 100; frame++) {
        await nextFrame();
        if (read().ready) return;
      }
      throw new Error("Future rendering did not reach ready state.");
    };
    const preview = (height) => {
      input.value = String(height);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const measure = async (operations) => {
      const prepareMs = [];
      const toFrameMs = [];
      for (const operation of operations) {
        const start = performance.now();
        operation();
        prepareMs.push(performance.now() - start);
        toFrameMs.push(await nextFrame() - start);
      }
      return { prepareMs, toFrameMs };
    };
    const settle = async () => {
      for (let frame = 0; frame < 3; frame++) await nextFrame();
    };
    const intervals = async () => {
      let previous = await nextFrame();
      const values = [];
      for (let frame = 0; frame < 120; frame++) {
        const now = await nextFrame();
        values.push(now - previous);
        previous = now;
      }
      return values;
    };

    const started = performance.now();
    document.querySelector('[data-mode="future"]').click();
    await waitReady();
    const entryMs = performance.now() - started;
    select.value = "synthetic-building-14";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    preview(48);
    await waitReady(); // Compile the single replacement before warm samples.

    const warmPreview = await measure(Array.from({ length: 24 }, (_, i) => () => preview(i % 2 ? 45 : 48)));
    element("Commit").click();
    const proposalIntervals = await intervals();
    const undoRedo = await measure(Array.from({ length: 24 }, (_, i) =>
      () => element(i % 2 ? "Redo" : "Undo").click()));
    element("Compare").click();
    await settle();
    const baselineIntervals = await intervals();
    const activeEdit = read();
    const activeHeap = heap();
    const activePrimitives = scene.primitives.length;
    document.querySelector('[data-mode="surface"]').click();
    await settle();
    const final = read();
    const gl = scene.canvas.getContext("webgl2") || scene.canvas.getContext("webgl");
    const info = gl.getExtension("WEBGL_debug_renderer_info");

    return { entryMs, warmPreview, undoRedo, proposalIntervals, baselineIntervals, activeEdit, final,
      initialHeap, activeHeap, exitHeap: heap(), initialPrimitives, activePrimitives, exitPrimitives: scene.primitives.length,
      renderer: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      viewport: [innerWidth, innerHeight], drawBuffer: [gl.drawingBufferWidth, gl.drawingBufferHeight], dpr: devicePixelRatio,
      cesium: window.Cesium.VERSION };
  });

  expect(result.activeEdit.overlayCount).toBe(1);
  expect(result.final.overlayCount).toBe(0);
  expect(result.exitPrimitives).toBe(result.initialPrimitives);
  expect(errors).toEqual([]);
  for (const stage of [result.warmPreview, result.undoRedo]) {
    stage.prepare = summarize(stage.prepareMs);
    stage.toFrame = summarize(stage.toFrameMs);
  }
  result.proposal = summarize(result.proposalIntervals);
  result.baseline = summarize(result.baselineIntervals);
  await saveJson(info, "visual-edit-performance", { browser: browser.version(), ...result });
});
