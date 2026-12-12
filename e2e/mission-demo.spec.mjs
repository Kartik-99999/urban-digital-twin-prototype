import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { openScene, screenshot } from "./runtime.mjs";

test.use({ video: "on" });

test("walk through visual proposals and verified synthetic drainage consequences", async ({ page }, info) => {
  test.skip(process.env.URBAN_TWIN_DEMO !== "1", "Requires the verified local ANUGA demo case");
  test.setTimeout(420_000);
  const errors = await openScene(page, "cesium", { solverOrigin: "http://127.0.0.1:8787" });
  const editor = page.locator("#futurePanel");
  const assets = page.getByLabel("Synthetic building", { exact: true });
  const buildingOption = assets.locator('option[value="synthetic-building-14"]');
  const future = (name) => editor.getByRole("button", { name, exact: true });

  await test.step("Explore the original and preserve two independent proposals", async () => {
    await screenshot(page, info, "01-original-city");
    await page.locator('[data-mode="future"]').click();
    await assets.selectOption("synthetic-building-14");
    await future("Preview demolition").click();
    await expect.poll(() => page.evaluate(() =>
      window.__urbanTwinVisualBuildingEdit().demolitionPreviewReady)).toBe(true);
    await screenshot(page, info, "02-demolition-preview");
    await future("Commit demolition").click();
    await expect(buildingOption).toHaveCount(0);
    await expect(editor.locator("#futureScope")).toContainText("Proposal impacts are unevaluated");
    await screenshot(page, info, "03-demolition-proposal");

    await editor.getByText("History, branches and files", { exact: true }).click();
    await page.getByLabel("New branch name").fill("Construction alternative");
    await future("Fork branch").click();
    await future("Undo").click();
    await expect(buildingOption).toHaveCount(1);
    await future("Construct building").click();
    await page.locator("#futureEast").fill("0");
    await page.locator("#futureNorth").fill("0");
    await page.locator("#futureRotation").fill("35");
    await future("Commit construction").click();
    await expect(assets).toHaveValue(/^proposed-building-/);
    await expect.poll(() => page.evaluate(() => window.__urbanTwinVisualBuildingEdit().visible)).toBe(true);
    await screenshot(page, info, "04-construction-alternative");
    await future("Show baseline").click();
    await expect(assets.locator('option[value^="proposed-building-"]')).toHaveCount(0);
    await screenshot(page, info, "05-immutable-baseline");
    await future("Show proposal").click();
    await page.getByLabel("Branch", { exact: true }).selectOption({ label: "Option 1" });
    await expect(buildingOption).toHaveCount(0);
    await page.locator('[data-mode="surface"]').click();
  });

  const runStorm = async (amount, trialDrains = false) => {
    await page.locator("#rainButton").click();
    await page.locator("#rainTotal").fill(String(amount));
    await page.locator("#rainDuration").fill("3");
    await page.locator("#rainPattern").selectOption("uniform");
    if (trialDrains) await page.locator("#drainToggle").click();
    await page.locator("#runRain").click();
    await expect(page.locator("#reportSolver")).toHaveAttribute("data-status", "ready");
  };

  await test.step("See a genuine uncatalogued event and the verified local cache", async () => {
    await runStorm(120);
    await expect(page.locator("#reportSolver")).toContainText("verified on-demand cache");
    await expect(page.locator("#reportSolver")).toContainText("8/8 solver checks passed");
    await screenshot(page, info, "06-genuine-120mm-report");
    await page.locator("#reportClose").click();
    await expect(page.locator("#timelineTitle")).toHaveText(/^ANUGA 2D/);
    await page.locator("#timeSlider").press("End");
    await screenshot(page, info, "07-genuine-120mm-model-frame");
  });

  await test.step("Compare a supported drainage intervention against the same rainfall", async () => {
    await runStorm(150, true);
    const table = page.locator("#reportDrainageComparison");
    await expect(table).toContainText("Two virtual drains");
    await expect(table).toContainText("T+00:00 to T+03:00");
    await expect(table).toContainText("Building proposal impacts remain unevaluated");
    await table.locator("summary").click();
    await expect(table).toContainText("m³/s");
    await table.screenshot({ path: info.outputPath("08-verified-drainage-comparison.png") });
    await page.locator("#reportClose").click();
    await expect(page.locator("#timelineTitle")).toHaveText(/^ANUGA 2D/);
    await page.locator("#timeSlider").press("End");
    await screenshot(page, info, "09-modelled-drainage-proposal");
  });
  expect(errors).toEqual([]);
});

test("describe, approve, compare and export a real planning experiment", async ({ page }, info) => {
  test.skip(process.env.URBAN_TWIN_DEMO !== "1", "Requires the verified loopback ANUGA demo service");
  test.setTimeout(540_000);
  const errors = await openScene(page, "cesium", { solverOrigin: "http://127.0.0.1:8787" });
  const postedCases = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/cases") postedCases.push(request.url());
  });

  await screenshot(page, info, "planning-01-explore");
  await page.getByRole("button", { name: "Plan drainage" }).click();
  const dialog = page.getByRole("dialog", { name: "Plan drainage" });
  const input = dialog.getByLabel("Describe a synthetic drainage experiment");
  const status = dialog.getByRole("status");
  await input.fill("Simulate 120 mm of rainfall over three hours and compare alternative drainage locations.");
  await dialog.getByRole("button", { name: "Review experiment" }).click();
  await expect(status).toHaveAttribute("data-status", "needsClarification");
  expect(postedCases).toEqual([]);
  await screenshot(page, info, "planning-02-clarification");

  await input.fill("Simulate 120 mm of uniform rainfall over three hours and compare adding a synthetic inlet at east 28 m, north -52 m, capacity 0.012 m³/s or adding a synthetic inlet at east -4 m, north -52 m, capacity 0.012 m³/s.");
  await dialog.getByRole("button", { name: "Review experiment" }).click();
  await expect(dialog.locator("#planningCases li")).toHaveCount(3);
  await expect(dialog.locator("#planningReviewForcing")).toContainText("120 mm over 180 minutes");
  expect(postedCases).toEqual([]);
  await screenshot(page, info, "planning-03-review");

  await dialog.getByRole("button", { name: "Confirm experiment" }).click();
  await expect(status).toHaveAttribute("data-status", "verified", { timeout: 510_000 });
  expect(postedCases).toHaveLength(3);
  const results = dialog.locator("#planningOutcomes");
  await expect(results.locator("article")).toHaveCount(3);
  await expect(results).toContainText("verified on-demand cache");
  await expect(results).toContainText("computed on demand");
  await expect(results).toContainText("Nondominated in this experiment");
  await expect(results.getByRole("rowheader", { name: "Surface storage at event end" })).toHaveCount(2);
  await screenshot(page, info, "planning-04-comparison");

  await results.getByRole("button", { name: "View final water field" }).first().click();
  await expect(page.locator("#planningPreview")).toContainText("Baseline");
  await screenshot(page, info, "planning-05-baseline-field");
  await page.getByRole("button", { name: "Return to results" }).click();
  await results.getByRole("button", { name: "View final water field" }).nth(1).click();
  await expect(page.locator("#planningPreview")).toContainText("final saved frame");
  await screenshot(page, info, "planning-06-alternative-field");
  await page.getByRole("button", { name: "Return to results" }).click();
  await results.getByText("Inspect run evidence", { exact: true }).nth(1).click();
  await screenshot(page, info, "planning-07-alternative-evidence");

  const waiting = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Export experiment record" }).click();
  const download = await waiting;
  const path = info.outputPath("planning-experiment.json");
  await download.saveAs(path);
  const evidence = JSON.parse(await readFile(path, "utf8"));
  expect(evidence.status).toBe("verified");
  expect(evidence.approved.cases).toHaveLength(3);
  expect(evidence.outcomes.every(({ result }) => /^sha256:[0-9a-f]{64}$/.test(result?.resultSha256))).toBe(true);
  expect(evidence.outcomes.map(({ result }) => result.producer.source)).toEqual(["on-demand-cache", "on-demand-cache", "on-demand"]);
  expect(evidence.pareto.nondominated.length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
