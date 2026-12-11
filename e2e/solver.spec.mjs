import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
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

async function drawTrench(page) {
  const canvas = page.locator("#fallbackCanvas");
  const rect = await canvas.boundingBox();
  await page.locator("#excavateButton").click();
  await page.locator("#drawTrenchButton").click();
  await canvas.click({ position: { x: rect.width * 0.49, y: rect.height * 0.54 } });
  await canvas.click({ position: { x: rect.width * 0.52, y: rect.height * 0.55 } });
  await expect(page.locator("#excavationDialog")).toBeVisible();
}

function alternativesRow(page, label) {
  return page.locator("#excavationAlternativesTable tr", { has: page.locator("th", { hasText: label }) }).locator("td");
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
  // ANUGA capture does not converge under mesh refinement; the comparison must not present it as settled.
  await expect(solver.locator("tr[data-metric=drainedVolumeM3] td").last()).toContainText("not mesh-converged");
  await expect(solver.locator(".solver-hint").first()).toContainText("refinement study");
  const drainage = page.locator("#reportDrainageComparison");
  await expect(drainage).toBeVisible();
  await expect(drainage).toContainText("Verified ANUGA 4.2.0");
  await expect(drainage).toContainText("T+00:00 to T+03:00");
  await expect(drainage).toContainText(/Original · .*precomputed · solver-[0-9a-f]+/);
  await expect(drainage).toContainText(/Proposal · .*precomputed · solver-[0-9a-f]+/);
  await expect(drainage.locator("tr[data-metric=affectedAreaM2]")).toContainText("≥ 5 cm");
  await expect(drainage.locator("tr[data-metric=drainedVolumeM3] td").last()).toHaveText(/^−/);
  await expect(drainage).toContainText("Building proposal impacts remain unevaluated");
  await drainage.screenshot({ path: info.outputPath("verified-drainage-comparison.png") });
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
  // The canvas fallback repaints everything per tracer tick, so its interval follows the measured cost.
  expect(tracers.fallbackRedrawIntervalMs).toBeGreaterThanOrEqual(40);
  await screenshot(page, info, "solver-canvas-flow");

  // Branch-minus-baseline uses the two solver results; tracers give way to the Δ field.
  await page.locator("#waterFieldModeButton").click();
  await page.locator("#waterFieldModeButton").click();
  await expect(page.locator("#waterFieldModeButton")).toHaveText(/Δ Branch/);
  // Absolute velocity arrows would misread as the branch-minus-baseline field.
  expect(await page.evaluate(() => window.__urbanTwinFlowTracers())).toMatchObject({ active: false, velocityArrows: 0 });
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
  const submitted = await page.evaluate(() => {
    const { scene } = window.__urbanTwinRenderMetrics;
    const { BufferPolylineCollection, BufferPolyline } = window.Cesium;
    for (let index = 0; index < scene.primitives.length; index++) {
      const collection = scene.primitives.get(index);
      if (!(collection instanceof BufferPolylineCollection)) continue;
      window.__testFlowCollection = collection;
      const polyline = new BufferPolyline();
      let visible = 0;
      for (let trail = 0; trail < collection.primitiveCount; trail++) {
        if (collection.get(trail, polyline).show) visible++;
      }
      return { visible, trails: collection.primitiveCount, vertices: collection.vertexCount };
    }
  });
  expect(submitted).toMatchObject({ trails: 640, vertices: 640 * 14 });
  expect(submitted.visible).toBeGreaterThan(50);
  const before = await page.evaluate(() => window.__urbanTwinRenderMetrics.snapshot().totalPasses);
  await page.locator("#timeSlider").press("Home");
  expect(await page.evaluate(() => window.__testFlowCollection.show)).toBe(false);
  await page.locator("#timeSlider").press("End");
  await expect.poll(() => page.evaluate(() => window.__urbanTwinRenderMetrics.snapshot().totalPasses)).toBeGreaterThan(before);
  expect(await page.evaluate(() => {
    const { scene } = window.__urbanTwinRenderMetrics;
    return scene.primitives.contains(window.__testFlowCollection) && window.__testFlowCollection.show;
  })).toBe(true);
  await page.waitForTimeout(500);
  await screenshot(page, info, "solver-cesium-flow");
  await saveJson(info, "solver-cesium", { flowTracers: status, renderMetrics: await page.evaluate(() => window.__urbanTwinRenderMetrics.snapshot()) });
  const retained = await page.evaluate(() => {
    const scene = window.__urbanTwinRenderMetrics.scene;
    scene.renderError.raiseEvent(scene, new Error("Test canvas fallback"));
    return scene.primitives.contains(window.__testFlowCollection);
  });
  expect(retained).toBe(false);
  await expect(page.locator("#fallbackCanvas")).toBeVisible();
  expect(errors).toEqual([]);
});

test("inputs without a precomputed case stay on the screening model and say so", async ({ page }) => {
  const errors = await openScene(page, "fallback");
  await runStorm(page, { totalMm: "120" });
  await expect(page.locator("#reportSolver")).toHaveAttribute("data-status", "no-match");
  await expect(page.locator("#reportDrainageComparison")).toBeHidden();
  await expect(page.locator("#reportSolver")).toContainText("No precomputed solver case matches the baseline inputs");
  await expect(page.locator("#reportSolver .solver-hint")).toContainText("only for the catalogued cases listed above");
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

test("an excavation alternative keeps the run and time its ponding came from", async ({ page }) => {
  const errors = await openScene(page, "fallback");
  await page.evaluate(() => history.replaceState(null, "", "/?producer=solver"));
  await page.reload();
  await runStorm(page);
  await expect(page.locator("#reportEyebrow")).toHaveText(/ANUGA 2D SOLVER OUTPUT/);
  await page.locator("#reportClose").click();
  await drawTrench(page);
  await page.locator("[name=depth]").fill("1");
  await page.locator("#runExcavation").click();
  await expect(page.locator("#excavationResult")).toContainText("ANUGA 2D");
  await page.locator("#saveExcavationAlternative").click();
  await page.locator("#cancelExcavation").click();

  // A different storm replaces the result the cut was screened against.
  await runStorm(page, { totalMm: "120" });
  await expect(page.locator("#reportSolver")).toHaveAttribute("data-status", "no-match");
  await page.locator("#reportClose").click();
  await page.locator("#excavateButton").click();
  await page.locator("#saveExcavationAlternative").click(); // saved without pressing Check again
  await page.locator("#runExcavation").click();
  await page.locator("#saveExcavationAlternative").click(); // a fresh check of the same cut
  const ponding = await alternativesRow(page, "Modeled ponding at cut").allTextContents();
  const source = await alternativesRow(page, "Water result screened").allTextContents();
  expect(source[0]).toMatch(/^ANUGA 2D · run [0-9A-F]{8} · T\+\d\d:\d\d$/);
  expect(source[1]).toMatch(/^screening model · run [0-9A-F]{8} · T\+\d\d:\d\d$/);
  expect(ponding[1]).toBe(ponding[2]);
  expect(source[1]).toBe(source[2]);
  expect(errors).toEqual([]);
});

test("a failed catalogue load reports unavailable and the next run retries it", async ({ page }) => {
  const errors = await openScene(page, "fallback");
  let failures = 1;
  await page.route(/\/data\/solver-results\/anuga-pilot\/catalog\.json/, (route) => (failures-- > 0 ? route.abort() : route.fallback()));
  await runStorm(page);
  await expect(page.locator("#reportSolver")).toHaveAttribute("data-status", "unavailable");
  await page.locator("#reportClose").click();
  await runStorm(page);
  await expect(page.locator("#reportSolver")).toHaveAttribute("data-status", "ready");
  expect(errors).toEqual([]);
});

test("a redeploy between runs refetches the catalogue instead of reporting a false integrity failure", async ({ page }) => {
  const errors = await openScene(page, "fallback");
  await runStorm(page);
  await expect(page.locator("#reportSolver")).toHaveAttribute("data-status", "ready");
  await page.locator("#reportClose").click();
  // Redeploy: every result file gets new bytes (same content) and the catalogue new fingerprints.
  const directory = new URL("../data/solver-results/anuga-pilot/", import.meta.url);
  const redeployed = new Map();
  const nextCatalog = structuredClone(catalog);
  for (const item of nextCatalog.entries) {
    const bytes = Buffer.from(JSON.stringify(JSON.parse(await readFile(new URL(item.file, directory), "utf8"))));
    item.sha256 = "sha256:" + createHash("sha256").update(bytes).digest("hex");
    item.bytes = bytes.length;
    redeployed.set(item.file, bytes);
  }
  await page.route(/\/data\/solver-results\/anuga-pilot\/[^/?]+\.json/, (route) => {
    const name = new URL(route.request().url()).pathname.split("/").pop();
    const body = name === "catalog.json" ? JSON.stringify(nextCatalog) : redeployed.get(name);
    return body ? route.fulfill({ contentType: "application/json", body }) : route.abort();
  });
  // The blocked-inlet branch result was never fetched under the old catalogue.
  await runStorm(page, { blockGroup: "central-crossing" });
  await expect(page.locator("#reportSolver")).toHaveAttribute("data-status", "ready");
  expect(errors).toEqual([]);
});

test("loading a saved unmatched run after an ANUGA view drops the solver output", async ({ page }) => {
  const errors = await openScene(page, "fallback");
  await page.evaluate(() => history.replaceState(null, "", "/?renderMetrics=1&producer=solver"));
  await page.reload();
  await runStorm(page, { totalMm: "120" });
  await page.locator("#reportClose").click();
  await runStorm(page);
  await expect(page.locator("#reportEyebrow")).toHaveText(/ANUGA 2D SOLVER OUTPUT/);
  await page.locator("#reportClose").click();
  await expect(page.locator("#producerButton")).toHaveText("Model: ANUGA 2D");
  await page.locator("#openHistory").click();
  await page.locator(".history-item", { hasText: "120 mm" }).locator(".history-load").click();
  await expect(page.locator("#producerButton")).toBeHidden();
  await expect(page.locator("#timelineTitle")).toHaveText(/^Rainfall screening/);
  expect((await page.evaluate(() => window.__urbanTwinFlowTracers())).producerKind).not.toBe("external-solver");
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

const liveOrigin = "http://127.0.0.1:8787";

for (const corrupted of [false, true]) {
  test(`the browser ${corrupted ? "refuses changed" : "renders verified"} local solver response bytes`, async ({ page }, info) => {
    const errors = await openScene(page, "fallback", { solverOrigin: liveOrigin });
    const pinned = JSON.parse(await readFile(new URL("../data/solver-results/anuga-pilot/baseline-150mm-3h-uniform.json", import.meta.url)));
    const caseId = `live-${pinned.solverCaseKey.slice(7)}`;
    const bytes = Buffer.from(JSON.stringify({ ...pinned, caseId }));
    const result = Buffer.from(bytes);
    if (corrupted) result[result.length - 5] ^= 1;
    const status = { solverCaseKey: pinned.solverCaseKey };
    let polls = 0;
    let submits = 0;
    await page.route("**/anuga-pilot/catalog.json", route => route.fulfill({ json: { ...catalog, entries: [] } }));
    await page.route(`${liveOrigin}/cases**`, async route => {
      const headers = { "Access-Control-Allow-Origin": "http://127.0.0.1:4179",
        "Access-Control-Allow-Headers": "Content-Type, X-Urban-Twin-Solver", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
      const request = route.request();
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      expect(request.headers()["x-urban-twin-solver"]).toBe("1");
      if (request.method() === "POST") {
        submits++;
        expect(request.postDataJSON()).toMatchObject({ solverCaseKey: pinned.solverCaseKey, caseId, rainfall: { totalMm: 150 } });
        return route.fulfill({ status: 202, headers, json: { ...status, status: "queued" } });
      }
      if (request.url().endsWith("/result")) return route.fulfill({ headers, body: result });
      if (polls++ === 0) return route.fulfill({ status: 202, headers, json: { ...status, status: "running" } });
      return route.fulfill({ headers, json: { ...status, caseId, status: "complete", source: "computed",
        bytes: bytes.length, sha256: "sha256:" + createHash("sha256").update(bytes).digest("hex") } });
    });
    await runStorm(page);
    const report = page.locator("#reportSolver");
    await expect(report).toContainText("Baseline queued");
    await expect(report).toContainText("Baseline running");
    await expect(report).toHaveAttribute("data-status", corrupted ? "error" : "ready");
    if (corrupted) {
      await expect(report).toContainText("fingerprint");
      await expect(page.locator("#reportEyebrow")).toHaveText(/SCREENING OUTPUT/);
      await page.locator("#reportClose").click();
      await expect(page.locator("#producerButton")).toBeHidden();
    } else {
      await expect(report).toContainText("computed on demand");
      await expect(report).toContainText("8/8 solver checks passed");
      await page.locator("#reportClose").click();
      await expect(page.locator("#producerBadge")).toContainText("computed on demand");
      await screenshot(page, info, "local-solver-protocol-fixture");
    }
    expect(submits).toBe(1);
    expect(errors).toEqual([]);
  });
}

test("a genuine local 120 mm ANUGA result renders from the verified service cache", async ({ page }, info) => {
  test.skip(process.env.URBAN_TWIN_LIVE_SOLVER_TEST !== "1", "Requires the pinned ANUGA service and completed 120 mm run");
  const errors = await openScene(page, "fallback", { solverOrigin: liveOrigin });
  await runStorm(page, { totalMm: "120" });
  const report = page.locator("#reportSolver");
  await expect(report).toHaveAttribute("data-status", "ready");
  await expect(report).toContainText("verified on-demand cache");
  await expect(report).toContainText("8/8 solver checks passed");
  await expect(page.locator("#reportBalance")).toContainText("CLOSED");
  await screenshot(page, info, "genuine-120mm-anuga-report");
  await page.locator("#reportClose").click();
  await expect(page.locator("#timelineTitle")).toHaveText(/^ANUGA 2D · peak/);
  await page.locator("#timeSlider").press("End");
  await probeCanvasCentre(page);
  await expect(page.locator("#fieldInspectReadout")).toContainText("external-2d-solver-output-on-synthetic-inputs");
  await screenshot(page, info, "genuine-120mm-anuga-field");
  expect(errors).toEqual([]);
});
