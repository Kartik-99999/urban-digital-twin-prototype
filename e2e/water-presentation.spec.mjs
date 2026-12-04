import { test, expect } from "@playwright/test";
import { openScene, screenshot } from "./runtime.mjs";

async function selectField(page, label) {
  const control = page.locator("#waterFieldModeButton");
  for (let attempt = 0; attempt < 6 && await control.textContent() !== `Field: ${label}`; attempt++) {
    await control.click();
  }
  await expect(control).toHaveText(`Field: ${label}`);
}

async function startStorm(page) {
  await page.locator("#rainButton").click();
  await page.locator("#rainTotal").fill("150");
  await page.locator("#rainDuration").fill("3");
  await page.locator("#runRain").click();
  await expect(page.locator("#reportDialog")).toBeVisible();
}

function visibleCells(page, cinematic = false) {
  return page.evaluate(cinematic => {
    const { primitives } = window.__urbanTwinRenderMetrics.scene;
    for (let index = 0; index < primitives.length; index++) {
      const primitive = primitives.get(index);
      if (!primitive.ready || !primitive.getGeometryInstanceAttributes?.("water-cell-0")) continue;
      if (cinematic && primitive.appearance.material?.type !== "PilotCinematicWater") return null;
      return Array.from({ length: 1024 }, (_, cell) => primitive.getGeometryInstanceAttributes(`water-cell-${cell}`).show[0]);
    }
    return null;
  }, cinematic);
}

test("cinematic water preserves the ANUGA mask and probe across time and scientific views", async ({ page }, info) => {
  const errors = await openScene(page, "cesium");
  await page.evaluate(() => history.replaceState(null, "", "/?renderMetrics=1&producer=solver"));
  await page.reload();
  await startStorm(page);
  await expect(page.locator("#reportSolver")).toHaveAttribute("data-status", "ready");
  const run = await page.locator("#reportRunId").textContent();
  await page.locator("#reportClose").click();
  await expect(page.locator("#timelineTitle")).toHaveText(/^ANUGA 2D/);
  await expect.poll(async () => (await visibleCells(page))?.some(Boolean)).toBe(true);
  const analytical = await visibleCells(page);
  const canvas = page.locator("#cesiumContainer .cesium-widget > canvas");
  const bounds = await canvas.boundingBox();
  await canvas.click({ position: { x: bounds.width * 0.52, y: bounds.height * 0.52 } });
  const field = page.locator("#fieldInspectReadout");
  await expect(field).toContainText("Cell [");
  const sample = await field.textContent();
  await screenshot(page, info, "01-scientific-depth");

  await selectField(page, "Cinematic");
  await expect.poll(() => visibleCells(page, true)).toEqual(analytical);
  await expect(field).toHaveText(sample);
  await expect(page.locator("#waterDisplayLegend")).toContainText("decorative");
  await expect(page.locator("#fallbackCanvas")).toBeHidden();
  await screenshot(page, info, "02-cinematic-water");
  await page.locator("#timeSlider").press("Home");
  await expect(page.locator("#clockReadout")).toHaveText("00:00");
  await expect.poll(async () => (await visibleCells(page, true))?.every(value => value === 0)).toBe(true);
  await page.locator("#timeSlider").press("End");
  await expect.poll(() => visibleCells(page, true)).toEqual(analytical);
  await expect(field).toHaveText(sample);

  await selectField(page, "Flood extent");
  await expect(page.locator("#waterDisplayLegend")).toContainText("reporting threshold");
  await screenshot(page, info, "03-flood-extent");
  await selectField(page, "Solver flow");
  await expect.poll(async () => (await page.evaluate(() => window.__urbanTwinFlowTracers())).velocityArrows).toBeGreaterThan(0);
  await screenshot(page, info, "04-solver-flow");
  await page.locator("#producerButton").click();
  await expect(page.locator("#waterFieldModeButton")).toHaveText("Field: Depth");
  await expect(page.locator("#waterFieldModeButton")).not.toHaveAttribute("title", /Solver flow/);
  expect(await page.evaluate(() => window.__urbanTwinFlowTracers())).toMatchObject({ active: false, velocityArrows: 0 });
  expect(run).toMatch(/^solver-/);
  expect(errors).toEqual([]);
});

test("mobile canvas fallback retains analytical fields and comparison controls", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await openScene(page, "fallback");
  await startStorm(page);
  await page.locator("#reportClose").click();
  await selectField(page, "Flood extent");
  await expect(page.locator("#waterFieldModeButton")).not.toHaveAttribute("title", /Cinematic|Solver flow/);
  await expect(page.locator("#waterDisplayLegend")).toContainText("5 cm");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await screenshot(page, info, "05-mobile-fallback-extent");

  await page.locator("#producerButton").click();
  await expect(page.locator("#timelineTitle")).toHaveText(/^ANUGA 2D/);
  // Count the actual headed canvas paths drawn by the solver-flow view.
  await page.evaluate(() => {
    const context = document.querySelector("#fallbackCanvas").getContext("2d");
    let segments = 0;
    const { beginPath, lineTo, setTransform, stroke } = context;
    window.headedFlowPaths = 0;
    context.setTransform = function (...transform) {
      window.headedFlowPaths = 0;
      return setTransform.apply(this, transform);
    };
    context.beginPath = function () {
      segments = 0;
      return beginPath.call(this);
    };
    context.lineTo = function (x, y) {
      segments++;
      return lineTo.call(this, x, y);
    };
    context.stroke = function () {
      if (Math.abs(this.lineWidth - 1.4) < 1e-4 && segments === 3) window.headedFlowPaths++;
      return stroke.call(this);
    };
  });
  await selectField(page, "Solver flow");
  const { headed, expected } = await page.evaluate(() => ({
    headed: window.headedFlowPaths,
    expected: window.__urbanTwinFlowTracers().velocityArrows,
  }));
  expect(expected).toBeGreaterThan(0);
  expect(headed).toBe(expected);
  await screenshot(page, info, "06-mobile-fallback-flow");
  expect(errors).toEqual([]);
});
