import { readFile } from "node:fs/promises";
import { test, expect } from "@playwright/test";
import { openScene, screenshot, saveJson } from "./runtime.mjs";

const catalog = JSON.parse(await readFile(new URL("../data/solver-results/anuga-pilot/catalog.json", import.meta.url), "utf8"));
const entry = (caseId) => catalog.entries.find((item) => item.caseId === caseId);

async function runStorm(page, { totalMm = "150", blockGroup = null } = {}) {
  await page.locator("#rainButton").click();
  await page.locator("#rainTotal").fill(totalMm);
  await page.locator("#rainDuration").fill("3");
  await page.locator("#rainPattern").selectOption("uniform");
  if (blockGroup) {
    await page.locator("#customDrainageDetails summary").click();
    await page.locator("#drainBlockGroup").selectOption(blockGroup);
    await page.locator("#drainBlockFraction").selectOption("1");
  }
  await page.locator("#runRain").click();
  await expect(page.locator("#reportDialog")).toBeVisible();
}

async function probeCanvasCentre(page) {
  const canvas = page.locator("#fallbackCanvas");
  const rect = await canvas.boundingBox();
  await canvas.click({ position: { x: rect.width * 0.5, y: rect.height * 0.55 } });
}

test("a blocked-inlet storm matches precomputed ANUGA results and switches every view to them", async ({ page }, info) => {
  const errors = await openScene(page, "fallback");
  await runStorm(page, { blockGroup: "central-crossing" });
  const solver = page.locator("#reportSolver");
  await expect(solver).toHaveAttribute("data-status", "ready");
  await expect(solver).toContainText("ANUGA 4.2.0");
  await expect(solver.locator("table")).toHaveCount(2);
  const branchCapture = entry("central-crossing-blocked-150mm-3h-uniform").inletCaptureM3;
  await expect(solver.locator("tr[data-metric=drainedVolumeM3]").nth(1))
    .toContainText(branchCapture.toLocaleString("en-IN", { maximumFractionDigits: 1 }));
  await expect(page.locator("#reportEyebrow")).toHaveText(/SCREENING OUTPUT/);
  await screenshot(page, info, "solver-report-screening");

  await page.locator("#reportProducerToggle").click();
  await expect(page.locator("#reportEyebrow")).toHaveText(/ANUGA 2D SOLVER OUTPUT/);
  await expect(page.locator("#reportConsequences")).toContainText(/ANUGA 4\.2\.0/);
  await expect(page.locator("#reportBalance")).toContainText("CLOSED");
  await screenshot(page, info, "solver-report-anuga");
  await page.locator("#reportClose").click();

  await expect(page.locator("#producerButton")).toBeVisible();
  await expect(page.locator("#producerButton")).toHaveText("Model: ANUGA 2D");
  await expect(page.locator("#timelineTitle")).toHaveText(/^ANUGA 2D · peak/);
  await expect(page.locator("#producerBadge")).toContainText("precomputed");
  await page.locator("#timeSlider").press("End");
  await probeCanvasCentre(page);
  await expect(page.locator("#fieldInspectReadout")).toContainText(/speed \d+\.\d\d m\/s/);
  await expect(page.locator("#fieldInspectReadout")).toContainText("external-2d-solver-output-on-synthetic-inputs");
  const tracers = await page.evaluate(() => window.__urbanTwinFlowTracers());
  expect(tracers).toMatchObject({ active: true, producerKind: "external-solver", animating: false });
  expect(tracers.visibleTrails).toBeGreaterThan(50);
  await screenshot(page, info, "solver-canvas-flow");

  // Branch-minus-baseline uses the two solver results; tracers give way to the Δ field.
  await page.locator("#waterFieldModeButton").click();
  await page.locator("#waterFieldModeButton").click();
  await expect(page.locator("#waterFieldModeButton")).toHaveText(/Δ Branch/);
  expect((await page.evaluate(() => window.__urbanTwinFlowTracers())).active).toBe(false);
  await screenshot(page, info, "solver-canvas-delta");

  await page.locator("#producerButton").click();
  await expect(page.locator("#timelineTitle")).toHaveText(/^Rainfall screening · peak/);
  await page.locator("#timeSlider").press("End");
  await probeCanvasCentre(page);
  await expect(page.locator("#fieldInspectReadout")).toContainText("velocity not emitted");
  expect((await page.evaluate(() => window.__urbanTwinFlowTracers())).active).toBe(false);
  expect(errors).toEqual([]);
});

test("Cesium renders the ANUGA baseline with solver-driven flow tracers", async ({ page }, info) => {
  const errors = await openScene(page, "cesium");
  await page.evaluate(() => history.replaceState(null, "", "/?renderMetrics=1&producer=solver"));
  await page.reload();
  await expect.poll(() => page.evaluate(() => window.__urbanTwinRenderMetrics?.totalPasses || 0)).toBeGreaterThan(2);
  await runStorm(page);
  await expect(page.locator("#reportSolver")).toHaveAttribute("data-status", "ready");
  await expect(page.locator("#reportEyebrow")).toHaveText(/ANUGA 2D SOLVER OUTPUT/);
  await expect(page.locator("#reportSolver table")).toHaveCount(1);
  await page.locator("#reportClose").click();
  await expect(page.locator("#timelineTitle")).toHaveText(/^ANUGA 2D · peak/);
  const status = await page.evaluate(() => window.__urbanTwinFlowTracers());
  expect(status).toMatchObject({ active: true, producerKind: "external-solver" });
  expect(status.visibleTrails).toBeGreaterThan(50);
  const before = await page.evaluate(() => window.__urbanTwinRenderMetrics.snapshot().totalPasses);
  await page.locator("#timeSlider").press("Home");
  await page.locator("#timeSlider").press("End");
  await expect.poll(() => page.evaluate(() => window.__urbanTwinRenderMetrics.snapshot().totalPasses)).toBeGreaterThan(before);
  await page.waitForTimeout(500);
  await screenshot(page, info, "solver-cesium-flow");
  await saveJson(info, "solver-cesium", { flowTracers: status, renderMetrics: await page.evaluate(() => window.__urbanTwinRenderMetrics.snapshot()) });
  expect(errors).toEqual([]);
});

test("inputs without a precomputed case stay on the screening model and say so", async ({ page }) => {
  const errors = await openScene(page, "fallback");
  await runStorm(page, { totalMm: "120" });
  await expect(page.locator("#reportSolver")).toHaveAttribute("data-status", "no-match");
  await expect(page.locator("#reportSolver")).toContainText("No precomputed solver case matches the baseline inputs");
  await page.locator("#reportClose").click();
  await expect(page.locator("#producerButton")).toBeHidden();
  await expect(page.locator("#timelineTitle")).toHaveText(/^Rainfall screening/);
  expect(errors).toEqual([]);
});

test("an unmatched rerun after an ANUGA view drops the previous solver output", async ({ page }) => {
  const errors = await openScene(page, "fallback");
  await page.evaluate(() => history.replaceState(null, "", "/?producer=solver"));
  await page.reload();
  await runStorm(page);
  await expect(page.locator("#reportEyebrow")).toHaveText(/ANUGA 2D SOLVER OUTPUT/);
  await page.locator("#reportClose").click();
  await runStorm(page, { totalMm: "120" });
  await expect(page.locator("#reportSolver")).toHaveAttribute("data-status", "no-match");
  await expect(page.locator("#reportEyebrow")).toHaveText(/SCREENING OUTPUT/);
  await expect(page.locator("#reportConsequences")).toContainText("Depths: synthetic screening model.");
  expect(errors).toEqual([]);
});

test("a result file that fails its fingerprint is refused and the screening model stays", async ({ page }) => {
  const errors = await openScene(page, "fallback");
  await page.route("**/data/solver-results/anuga-pilot/baseline-150mm-3h-uniform.json", async (route) => {
    const response = await route.fetch();
    const body = Buffer.from(await response.body());
    body[body.length - 5] ^= 1;
    await route.fulfill({ response, body });
  });
  await runStorm(page);
  await expect(page.locator("#reportSolver")).toHaveAttribute("data-status", "error");
  await expect(page.locator("#reportSolver")).toContainText("does not match its catalogue fingerprint");
  await expect(page.locator("#reportEyebrow")).toHaveText(/SCREENING OUTPUT/);
  await page.locator("#reportClose").click();
  await expect(page.locator("#producerButton")).toBeHidden();
  expect(errors).toEqual([]);
});
