import { expect, test } from "@playwright/test";
import { openScene, screenshot } from "./runtime.mjs";

test("compare verified synthetic road exposure and route geometry on the mobile canvas", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await openScene(page, "fallback", { solverOrigin: "http://127.0.0.1:8787" });
  await page.locator("#rainButton").click();
  await page.locator("#rainTotal").fill("150");
  await page.locator("#rainDuration").fill("3");
  await page.locator("#rainPattern").selectOption("uniform");
  await page.locator("#runRain").click();
  await expect(page.locator("#reportSolver")).toHaveAttribute("data-status", "ready");

  const roads = page.locator("#reportRoadExposure");
  await roads.locator("summary").click();
  await roads.getByLabel("Exclusion depth (m)").fill("0.20");
  await roads.getByRole("button", { name: "Build road comparison" }).click();
  await expect(roads.locator("#roadExposureStatus")).toHaveText("85 fully modeled · 10 clipped · 7 outside · 3 exceed 0.2 m");
  await expect(roads.locator("#roadExposureSource")).toContainText("OpenStreetMap");
  await expect(roads.locator("#roadExposureSource")).toContainText("T+10800 s");
  await roads.getByLabel("Start point").selectOption("b:way/1177893279:2:start");
  await roads.getByLabel("Destination").selectOption("v:80.2649227,13.0745248");
  await roads.getByRole("button", { name: "Compare routes" }).click();
  await expect(roads.locator("#roadExposureResult")).toHaveText(
    "Original geometry · 286.8 m. Depth-filtered geometry · 344.8 m. Change 57.9 m.");
  await expect(roads.locator("canvas")).toBeVisible();
  await screenshot(page, info, "verified-road-accessibility");

  await roads.getByLabel("Exclusion depth (m)").fill("0.21");
  await expect(roads.locator("#roadExposureResult")).toBeHidden();
  expect(errors).toEqual([]);
});
