import { expect, test } from "@playwright/test";
import { openScene, screenshot } from "./runtime.mjs";

async function captureTerrain(page, info, name) {
  await page.evaluate(async () => {
    const { scene } = window.__urbanTwinRenderMetrics;
    for (let frame = 0; frame < 2; frame++) {
      await new Promise((resolve) => {
        const stop = scene.postRender.addEventListener(() => { stop(); resolve(); });
        scene.requestRender();
      });
    }
  });
  await screenshot(page, info, name);
}

test("3D terrain switches between analytical grid and Copernicus relief without replacing the globe provider", async ({ page }, info) => {
  const errors = await openScene(page, "cesium");
  await page.evaluate(() => {
    const { scene } = window.__urbanTwinRenderMetrics;
    window.terrainProviderBeforeContext = scene.globe.terrainProvider;
    window.primitivesBeforeContext = scene.primitives.length;
  });

  await page.locator(".mode-button[data-mode='terrain']").click();
  const source = page.getByLabel("Elevation source");
  await expect(source).toHaveValue("analytical");
  await expect(page.locator("#modeNote")).toContainText("synthetic 8 m analytical grid");
  await captureTerrain(page, info, "synthetic-analytical-terrain");

  await source.selectOption("copernicus");
  await expect(page.locator("#modeNote")).toContainText("relative display");
  await expect(page.locator("#terrainAttribution")).toContainText("Airbus Defence and Space");
  await expect(page.locator("#fallbackCanvas")).toBeHidden();
  await expect.poll(() => page.evaluate(() => {
    const { scene } = window.__urbanTwinRenderMetrics;
    return scene.globe.terrainProvider === window.terrainProviderBeforeContext
      && scene.primitives.length > window.primitivesBeforeContext;
  })).toBe(true);
  await page.getByLabel("Inspect native sample").selectOption("0");
  await expect(page.locator("#terrainSampleReadout")).toContainText("11.36 m EGM2008");
  await expect(page.locator("#terrainSampleReadout")).toContainText("+10.36 m relative relief");
  await source.press("1");
  await source.press("e");
  await expect(page.locator("#terrainPanel")).toBeVisible();
  await expect(page.locator("#excavationDialog")).toBeHidden();
  await expect(page.locator("#fieldInspectReadout")).toBeHidden();
  await captureTerrain(page, info, "copernicus-relative-surface");

  await source.selectOption("analytical");
  await expect(page.locator("#terrainSourceDetails")).toBeHidden();
  await expect(page.locator("#streetMode")).toBeEnabled();
  await source.selectOption("copernicus");
  await expect(page.locator("#terrainSourceDetails")).toBeVisible();
  await page.locator(".mode-button[data-mode='surface']").click();
  await expect(page.locator("#terrainPanel")).toBeHidden();
  expect(errors).toEqual([]);
});

test("mobile fallback displays the native relief and rejects tampered context independently", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await openScene(page, "fallback");
  await page.locator(".mode-button[data-mode='terrain']").click();
  const source = page.getByLabel("Elevation source");
  await page.route("**/data/chennai-surface/pantheon-glo30.json", (route) => route.fulfill({ json: {} }), { times: 1 });
  await source.selectOption("copernicus");
  await expect(page.getByText(/Source unavailable.*fingerprint mismatch/)).toBeVisible();
  await expect(source).toHaveValue("analytical");

  await source.selectOption("copernicus");
  await expect(page.locator("#fallbackCanvas")).toBeVisible();
  await expect(page.locator("#terrainSourceDetails")).toBeVisible();
  await expect(page.locator("#cesiumError")).toContainText("local canvas");
  const creditFits = await page.locator("#terrainAttribution").evaluate((credit) =>
    credit.getBoundingClientRect().bottom < credit.closest("aside").getBoundingClientRect().bottom);
  expect(creditFits).toBe(true);
  await page.getByLabel("Inspect native sample").selectOption("40");
  await expect(page.locator("#terrainSampleReadout")).toContainText("m EGM2008");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await screenshot(page, info, "mobile-copernicus-fallback");
  expect(errors).toEqual([]);
});
