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

test("measure construction preview, branch changes and proposal cleanup", async ({ page, browser }, info) => {
  const errors = await openScene(page, "cesium");
  const softwareProbe = process.env.URBAN_TWIN_SOFTWARE_EDITOR_PROBE === "1";
  if (softwareProbe) page.on("console", (message) => {
    if (message.text().startsWith("Editor benchmark ")) console.log(message.text());
  });
  const result = await page.evaluate(async ({ samples, logStages }) => {
    const { scene } = window.__urbanTwinRenderMetrics;
    const status = window.__urbanTwinVisualBuildingEdit;
    const control = (name) => document.getElementById(`future${name}`);
    const click = (name) => control(name).click();
    const set = (name, value, event = "input") => {
      const input = control(name);
      input.value = String(value);
      input.dispatchEvent(new Event(event, { bubbles: true }));
    };
    const frames = () => new Promise((resolve) => {
      const stop = scene.postRender.addEventListener(() => {
        stop();
        resolve(performance.now());
      });
      scene.requestRender();
    });
    const record = async (operation, ready = () => true) => {
      const started = performance.now();
      operation();
      const synchronousMs = performance.now() - started;
      for (let index = 0; index < 60; index++) {
        const now = await frames();
        if (ready()) return { synchronousMs, visibleMs: now - started };
      }
      throw new Error("Construction renderer did not become ready.");
    };
    const measure = async (count, operation, ready) => {
      const values = [];
      for (let index = 0; index < count; index++) values.push(await record(() => operation(index), ready));
      return values;
    };
    const intervals = async (label) => {
      if (logStages) console.log(`Editor benchmark sampling ${label} over ${samples} frames.`);
      const values = [];
      let previous = await frames();
      for (let index = 0; index < samples; index++) {
        const current = await frames();
        values.push(current - previous);
        previous = current;
      }
      return values;
    };
    const statistics = () => ({
      primitives: scene.primitives.length,
      heapBytes: performance.memory?.usedJSHeapSize ?? null,
      status: status(),
    });
    const original = statistics();
    await record(() => document.querySelector('[data-mode="future"]').click(), () => status().ready);
    const toolEntry = await record(() => click("Construct"));
    const firstPreview = await record(() => {
      set("East", 0);
      set("North", 0);
    }, () => status().constructionPreviewReady);
    const footprint = await measure(16, (index) => set("Width", index % 2 ? 12 : 16), () => status().constructionPreviewReady);
    const rotation = await measure(16, (index) => set("Rotation", index % 2 ? 20 : 38), () => status().constructionPreviewReady);
    const commit = await record(() => click("Build"), () => status().ready);
    const undoRedo = await measure(16, (index) => click(index % 2 ? "Redo" : "Undo"), () => status().ready);
    click("Fork");
    click("Undo");
    const branches = await measure(12, (index) => set("Branch", index % 2 ? "branch-2" : "branch-1", "change"), () => status().ready);
    set("Branch", "branch-1", "change");
    for (const east of [-42, 48, 94]) {
      click("Construct");
      set("East", east);
      set("North", 0);
      if (control("Build").disabled) throw new Error(control("ConstructionStatus").textContent);
      await record(() => click("Build"), () => status().ready);
    }
    const populated = statistics();
    const proposal = await intervals("construction proposal");
    click("Compare");
    await frames();
    const comparison = await intervals("baseline before demolition");
    click("Compare");
    const beforeDemolition = statistics();
    const originalId = "synthetic-building-14";
    const demolitionDrafts = await measure(16, (index) => {
      if (index % 2) click("CancelDemolition");
      else {
        set("Asset", originalId, "change");
        click("Demolish");
      }
    }, () => !status().demolitionPreview || status().demolitionPreviewReady);
    const afterDrafts = statistics();
    click("Demolish");
    const demolitionCommit = await record(() => click("CommitDemolition"), () => !status(originalId).visible);
    const demolitionUndoRedo = await measure(16, (index) => click(index % 2 ? "Redo" : "Undo"), () => status().ready);
    const demolished = statistics();
    click("Fork");
    const restoredBranchId = control("Branch").value;
    click("Undo");
    const demolitionBranches = await measure(12, (index) =>
      set("Branch", index % 2 ? "branch-1" : restoredBranchId, "change"), () => status().ready);
    const afterDemolition = statistics();
    const demolitionProposal = await intervals("demolition proposal");
    click("Compare");
    await frames();
    const demolitionComparison = await intervals("baseline after demolition");
    document.querySelector('[data-mode="surface"]').click();
    await frames();
    const released = statistics();
    const gl = scene.canvas.getContext("webgl2") || scene.canvas.getContext("webgl");
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    return { toolEntry, firstPreview, footprint, rotation, commit, undoRedo, branches, proposal, comparison,
      beforeDemolition, demolitionDrafts, afterDrafts, demolitionCommit, demolitionUndoRedo, demolished,
      demolitionBranches, afterDemolition,
      demolitionProposal, demolitionComparison,
      original, populated, released,
      renderer: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      viewport: [innerWidth, innerHeight], drawBuffer: [gl.drawingBufferWidth, gl.drawingBufferHeight], dpr: devicePixelRatio,
      cesium: window.Cesium.VERSION };
  }, { samples: softwareProbe ? 32 : 120, logStages: softwareProbe });

  const actions = Object.fromEntries(["footprint", "rotation", "undoRedo", "branches", "demolitionDrafts",
    "demolitionUndoRedo", "demolitionBranches"].map((name) => [name, {
    synchronous: summarize(result[name].map(({ synchronousMs }) => synchronousMs)),
    visible: summarize(result[name].map(({ visibleMs }) => visibleMs)),
  }]));
  expect(result.populated.status.constructionCount).toBe(4);
  expect(result.afterDrafts.status.primitiveCount).toBe(result.beforeDemolition.status.primitiveCount);
  expect(result.afterDrafts.status.demolitionPreview).toBeNull();
  expect(result.afterDemolition.status.removedBuildingIds).toEqual(["synthetic-building-14"]);
  expect(result.afterDemolition.status.primitiveCount).toBe(result.demolished.status.primitiveCount);
  expect(result.released.status.primitiveCount).toBe(0);
  expect(result.released.status.constructionCount).toBe(0);
  expect(result.released.status.constructionPreviewReady).toBe(false);
  expect(result.released.primitives).toBe(result.original.primitives);
  expect(errors).toEqual([]);
  await saveJson(info, "construction-performance", { browser: browser.version(), ...result, actions,
    proposalFrameIntervals: summarize(result.proposal), comparisonFrameIntervals: summarize(result.comparison),
    demolitionFrameIntervals: summarize(result.demolitionProposal),
    demolitionComparisonFrameIntervals: summarize(result.demolitionComparison) });
});
