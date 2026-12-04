import { test, expect } from "@playwright/test";
import { openScene, saveJson, screenshot } from "./runtime.mjs";

// Interval statistics between consecutive Cesium postRender events.
function summarize(intervals) {
  const sorted = [...intervals].sort((a, b) => a - b);
  const pick = (q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * q) - 1))];
  const total = intervals.reduce((a, b) => a + b, 0);
  return {
    samples: sorted.length,
    medianMs: pick(0.5),
    p95Ms: pick(0.95),
    maxMs: sorted[sorted.length - 1],
    effectiveFramesPerSecond: total > 0 ? 1000 * intervals.length / total : null,
  };
}

async function forcedFrames(page, count) {
  const intervals = await page.evaluate(async (target) => {
    const scene = window.__urbanTwinRenderMetrics.scene;
    const values = [];
    let previous;
    const remove = scene.postRender.addEventListener(() => {
      const now = performance.now();
      if (previous !== undefined) values.push(now - previous);
      previous = now;
    });
    try {
      while (values.length < target) {
        scene.requestRender();
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
    } finally { remove(); }
    return values;
  }, count);
  return summarize(intervals);
}

// Renders requested by the application itself (the flow tracer loop) over a fixed window.
async function appDrivenFrames(page, durationMs) {
  const intervals = await page.evaluate(async (duration) => {
    const scene = window.__urbanTwinRenderMetrics.scene;
    const values = [];
    let previous;
    const remove = scene.postRender.addEventListener(() => {
      const now = performance.now();
      if (previous !== undefined) values.push(now - previous);
      previous = now;
    });
    await new Promise((resolve) => setTimeout(resolve, duration));
    remove();
    return values;
  }, durationMs);
  return summarize(intervals);
}

test("measure aerial, solver-water and street rendering", async ({ page, browser }, info) => {
  const errors = await openScene(page, "cesium");
  await page.evaluate(() => history.replaceState(null, "", "/?renderMetrics=1&producer=solver"));
  await page.reload();
  await expect.poll(() => page.evaluate(() => window.__urbanTwinRenderMetrics?.totalPasses || 0)).toBeGreaterThan(2);
  await page.waitForFunction(() => window.__urbanTwinRenderMetrics.scene.globe.tilesLoaded);

  let mapped = null;
  if (process.env.URBAN_BENCH_MAPPED === "1") {
    await page.locator("#importGeoJsonButton").click();
    await page.locator("#reviewPilotBuildings").click();
    await expect(page.locator("#addGeoJsonLayer")).toBeDisabled();
    await page.locator("#geoJsonRightsConfirmed").check();
    await page.locator("#addGeoJsonLayer").click();
    await expect(page.locator("#geoJsonStatus")).toContainText("Added 51 visual features");
    await page.locator("#cancelGeoJson").click();
    await page.locator("#massingToggle").click();
    mapped = await page.evaluate(() => window.__urbanTwinStreetObstacles());
    expect(mapped).toMatchObject({ syntheticBuildingCount: 0, importedBuildingCount: 51 });
  }

  const environment = await page.evaluate(() => {
    const scene = window.__urbanTwinRenderMetrics.scene;
    const gl = scene.canvas.getContext("webgl2") || scene.canvas.getContext("webgl");
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    return {
      cesium: window.Cesium.VERSION,
      renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : "unavailable",
      vendor: debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : "unavailable",
      viewportCssPx: [innerWidth, innerHeight],
      devicePixelRatio,
      drawingBufferPx: [gl.drawingBufferWidth, gl.drawingBufferHeight],
      sceneTopLevelPrimitives: scene.primitives.length,
      hardwareConcurrency: navigator.hardwareConcurrency,
      imagery: "transparent one-pixel test tiles; no geographical imagery",
    };
  });

  const aerial = await forcedFrames(page, 120);

  const runStart = Date.now();
  await page.locator("#rainButton").click();
  await page.locator("#rainTotal").fill("150");
  await page.locator("#rainDuration").fill("3");
  await page.locator("#runRain").click();
  await expect(page.locator("#reportSolver")).toHaveAttribute("data-status", "ready");
  const stormToSolverReadyMs = Date.now() - runStart;
  await page.locator("#reportClose").click();
  await expect(page.locator("#timelineTitle")).toHaveText(/^ANUGA 2D/);
  const tracerStatus = await page.evaluate(() => window.__urbanTwinFlowTracers());
  expect(tracerStatus.animating).toBe(true);
  await page.waitForTimeout(1000);
  const solverWaterAnimated = await appDrivenFrames(page, 5000);
  const solverWaterForced = await forcedFrames(page, 120);
  await screenshot(page, info, "solver-water-" + info.project.name);

  let cinematicWater = null;
  if (process.env.URBAN_BENCH_CINEMATIC === "1") {
    const control = page.locator("#waterFieldModeButton");
    for (let attempt = 0; attempt < 6 && await control.textContent() !== "Field: Cinematic"; attempt++) {
      await control.click();
    }
    await expect(control).toHaveText("Field: Cinematic");
    await page.waitForFunction(() => {
      const { primitives } = window.__urbanTwinRenderMetrics.scene;
      for (let index = 0; index < primitives.length; index++) {
        const primitive = primitives.get(index);
        if (primitive.ready && primitive.appearance?.material?.type === "PilotCinematicWater") return true;
      }
      return false;
    });
    await expect(page.locator("#fallbackCanvas")).toBeHidden();
    cinematicWater = {
      appDriven: await appDrivenFrames(page, 5000),
      forced: await forcedFrames(page, 120),
    };
    await screenshot(page, info, "cinematic-water-" + info.project.name);
  }

  await page.locator("[data-mode='surface']").click();
  const shadowsRequested = process.env.URBAN_BENCH_SHADOWS === "1";
  if (shadowsRequested) {
    await page.getByRole("button", { name: "Street shadows" }).click();
  }
  await page.locator("#streetMode").click();
  await expect.poll(() => page.evaluate(() => window.__urbanTwinRenderMetrics.scene.camera.positionCartographic.height)).toBeLessThan(3);
  await page.waitForTimeout(1500);
  const streetShadows = await page.evaluate(() => window.__urbanTwinRenderMetrics.scene.shadowMap.enabled);
  expect(streetShadows).toBe(shadowsRequested);
  const street = await forcedFrames(page, 120);
  await screenshot(page, info, "street-" + info.project.name);

  const memory = await page.evaluate(() => (performance.memory
    ? { usedJSHeapMB: performance.memory.usedJSHeapSize / 1048576, totalJSHeapMB: performance.memory.totalJSHeapSize / 1048576 }
    : null));
  await saveJson(info, "rendering-" + info.project.name, {
    project: info.project.name,
    browser: browser.version(),
    mapped,
    measuredAt: new Date().toISOString(),
    environment,
    method: "Intervals between consecutive Cesium postRender events. 'forced' requests a render each animation frame; 'app-driven' counts renders the flow-tracer loop requests during 5 s. Display refresh caps intervals at roughly 16.7 ms on a 60 Hz path. No GPU timer queries are used.",
    aerialForced: aerial,
    stormToSolverReadyMs,
    flowTracers: tracerStatus,
    solverWaterAppDriven: solverWaterAnimated,
    solverWaterForced,
    cinematicWater,
    streetForced: street,
    streetShadows,
    renderPassMainThread: await page.evaluate(() => window.__urbanTwinRenderMetrics.snapshot()),
    jsHeap: memory,
  });
  expect(errors).toEqual([]);
});
