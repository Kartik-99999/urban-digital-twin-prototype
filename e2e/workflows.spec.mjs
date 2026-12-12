import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { test, expect } from "@playwright/test";
import { openScene, screenshot, saveJson } from "./runtime.mjs";

async function pickOnCanvas(page, x, y) {
  const canvas = page.locator("#fallbackCanvas");
  const rect = await canvas.boundingBox();
  await canvas.click({ position: { x: rect.width * x, y: rect.height * y } });
}

test("draw, rotate and screen a two-metre trench on the local canvas", async ({ page }, info) => {
  const errors = await openScene(page, "fallback");
  await page.locator("#excavateButton").click();
  await page.locator("#drawTrenchButton").click();
  await expect(page.locator("#excavationDialog")).toBeHidden();
  await pickOnCanvas(page, 0.49, 0.54);
  await pickOnCanvas(page, 0.52, 0.55);
  await expect(page.locator("#excavationDialog")).toBeVisible();
  const length = Number(await page.locator("[name=length]").inputValue());
  expect(length).toBeGreaterThan(1);
  await page.locator("[name=width]").fill("1.5");
  await page.locator("[name=depth]").fill("2");
  const angle = Number(await page.locator("[name=angle]").inputValue());
  await page.locator("[data-dangle='15']").click();
  expect(Number(await page.locator("[name=angle]").inputValue())).toBeCloseTo(angle + 15, 1);
  await page.locator("#runExcavation").click();
  await expect(page.locator("#excavationResult")).toContainText(/unknown/i);
  expect(parseFloat(await page.locator("#excavationVolume").textContent())).toBeCloseTo(length * 1.5 * 2, 0);
  await screenshot(page, info, "excavation");

  // Compare two depths of the same alignment, then restore the first.
  await page.locator("#saveExcavationAlternative").click();
  await page.locator("[name=depth]").fill("0.3");
  await page.locator("#runExcavation").click();
  await page.locator("#saveExcavationAlternative").click();
  const table = page.locator("#excavationAlternativesTable");
  await expect(page.locator("#excavationAlternatives")).toBeVisible();
  await expect(table.locator(".excavation-alt-focus")).toHaveText(["Option A", "Option B"]);
  await expect(table).toContainText("Unmapped infrastructure");
  await expect(table).toContainText("none of them establishes that a cut is safe");
  await screenshot(page, info, "excavation-alternatives");
  await table.locator(".excavation-alt-focus", { hasText: "Option A" }).click();
  await expect(page.locator("[name=depth]")).toHaveValue("2");

  // The table keeps four cuts; labels keep counting instead of repeating.
  for (let save = 0; save < 4; save += 1) await page.locator("#saveExcavationAlternative").click();
  await expect(table.locator(".excavation-alt-focus")).toHaveText(["Option C", "Option D", "Option E", "Option F"]);
  // An invalid edit leaves nothing valid to save.
  await page.locator("[name=width]").fill("0");
  await expect(page.locator("#saveExcavationAlternative")).toBeDisabled();
  // A disabled action must look disabled, not like Cancel.
  await expect(page.locator("#saveExcavationAlternative")).toHaveCSS("cursor", "not-allowed");
  expect(errors).toEqual([]);
});

test("run a storm, change drainage, follow evidence and replay the exported branch", async ({ page, browser }, info) => {
  const errors = await openScene(page, "fallback");
  await page.locator("#rainButton").click();
  await page.locator("#rainTotal").fill("150");
  await page.locator("#rainPattern").selectOption("midEventPeak");
  await page.locator("#customDrainageDetails summary").click();
  await page.locator("#drainBlockGroup").selectOption("central-crossing");
  await page.locator("#drainBlockFraction").selectOption("0.5");
  await page.locator("#addCustomDrainButton").click();
  await expect(page.locator("#customDrainList")).toContainText("12.0 L/s");
  const start = await page.evaluate(() => performance.now());
  await page.locator("#runRain").click();
  await expect(page.locator("#reportDialog")).toBeVisible();
  const elapsed = await page.evaluate(t => performance.now() - t, start);
  await expect(page.locator("#reportEvidence")).toContainText(/rainfall/i);
  await expect(page.locator("#reportConsequences")).toContainText(/conditional/i);
  const reportId = await page.locator("#reportRunId").textContent();
  const downloadEvent = page.waitForEvent("download");
  await page.locator("#reportBundleExport").click();
  const download = await downloadEvent;
  const file = await download.path();
  const bundle = JSON.parse(await readFile(file, "utf8"));
  expect(bundle.branch.manifest.runId).toBe(reportId);
  expect(bundle.branch.manifest.parentRunId).toBe(bundle.baselineRunId);
  expect(bundle.branch.output.metrics.rainfallVolumeM3).toBeCloseTo(0.15 * 256 ** 2, 3);
  expect(bundle.branch.output.metrics.storedVolumeM3).not.toBe(bundle.baseline.output.metrics.storedVolumeM3);
  await page.locator(".consequence-focus").first().click();
  await expect(page.locator("#reportDialog")).toBeHidden();
  await page.locator("#compareButton").click();
  await expect(page.locator("#scenarioState")).toHaveText("BASELINE");
  await page.locator("#compareButton").click();
  await expect(page.locator("#scenarioState")).not.toHaveText("BASELINE");
  await page.locator("#resetTimelineButton").click();
  await expect(page.locator("#clockReadout")).toHaveText("00:00");
  await page.locator("#playButton").click();
  await expect(page.locator("#clockReadout")).not.toHaveText("00:00");
  await page.locator("#playButton").click();
  await page.locator("#timeSlider").press("End");
  await expect(page.locator("#clockReadout")).toHaveText("03:00");
  await page.locator("#waterFieldModeButton").click();
  await page.locator("#waterFieldModeButton").click();
  await expect(page.locator("#waterFieldModeButton")).toHaveText(/Δ Branch/);
  await pickOnCanvas(page, 0.49, 0.54);
  await expect(page.locator("#fieldInspectReadout")).toContainText(/cm/);
  await screenshot(page, info, "rainfall-comparison");
  await saveJson(info, "storm-ui", { rainfallMm: 150, scenarioCalculationThroughReportMs: elapsed,
    includes: "button action, two synthetic runs, report generation, IndexedDB write and browser assertion" });

  // An isolated context verifies the file can rebuild history on another browser profile.
  const fresh = await browser.newContext({ baseURL: "http://127.0.0.1:4179", reducedMotion: "reduce" });
  try {
    const replay = await fresh.newPage();
    const replayErrors = await openScene(replay, "fallback");
    await replay.locator("#openHistory").click();
    await expect(replay.locator("#historyList .history-load")).toHaveCount(0);
    await replay.locator("#bundleFile").setInputFiles({ name: download.suggestedFilename(),
      mimeType: "application/json", buffer: await readFile(file) });
    await expect(replay.locator("#historyStatus")).toContainText("replay-checked");
    await replay.locator("#historyList").getByRole("button", { name: "Load", exact: true }).click();
    await expect(replay.locator("#historyDialog")).toBeHidden();
    await expect(replay.locator("#clockReadout")).toHaveText("03:00");
    await expect(replay.locator("#runIdentifier")).toContainText(reportId.slice(-8).toUpperCase());
    expect(replayErrors).toEqual([]);
  } finally { await fresh.close(); }
  expect(errors).toEqual([]);
});

test("review a local vector, attest its source and control visibility", async ({ page }, info) => {
  const errors = await openScene(page, "fallback");
  const file = Buffer.from(JSON.stringify({ type: "FeatureCollection", features: [{
    type: "Feature", properties: { name: "Browser fixture street" },
    geometry: { type: "LineString", coordinates: [[80.265, 13.075], [80.2651, 13.0751]] },
  }] }));
  const digest = createHash("sha256").update(file).digest("hex");
  await page.locator("#importGeoJsonButton").click();
  await page.locator("#geoJsonFile").setInputFiles({ name: "fixture.geojson", mimeType: "application/geo+json", buffer: file });
  await page.locator("#geoJsonLayerName").fill("Browser fixture");
  await page.locator("#geoJsonSourceName").fill("Synthetic regression fixture");
  await page.locator("#geoJsonAssetCategory").selectOption("roads");
  await page.locator("#reviewGeoJsonButton").click();
  await expect(page.locator("#geoJsonReview")).toBeVisible();
  await expect(page.locator("#geoJsonReviewSummary")).toContainText(digest);
  await expect(page.locator("#addGeoJsonLayer")).toBeDisabled();
  await page.locator("#geoJsonRightsConfirmed").check();
  await page.locator("#addGeoJsonLayer").click();
  await expect(page.locator("#geoJsonStatus")).toContainText("Added 1 visual features");
  const readiness = page.locator(".promotion-readiness").first();
  await expect(readiness).toHaveAttribute("data-status", "blocked");
  await expect(readiness.locator("summary")).toContainText("not promoted");
  await readiness.locator("summary").click();
  await expect(readiness).toContainText("Independent geometry check");
  await page.getByRole("button", { name: "Hide Browser fixture" }).click();
  await page.getByRole("button", { name: "Show Browser fixture" }).click();
  await page.locator("#cancelGeoJson").click();
  await page.locator("#pilotSearchInput").fill("Browser fixture street");
  await expect(page.locator("#pilotSearchResults")).toContainText(/UNVERIFIED IMPORT/i);
  await page.locator("#pilotSearchResults button").first().click();
  expect(errors).toEqual([]);
});
