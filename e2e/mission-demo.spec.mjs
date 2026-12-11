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
