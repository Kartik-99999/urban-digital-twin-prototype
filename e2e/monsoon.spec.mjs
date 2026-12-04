import { expect, test } from "@playwright/test";
import { openScene, screenshot } from "./runtime.mjs";

function visualConditions(page) {
  return page.evaluate(() => {
    const { primitives } = window.__urbanTwinRenderMetrics.scene;
    const wetness = [];
    for (let i = 0; i < primitives.length; i++) {
      const material = primitives.get(i).appearance?.material;
      if (material?.type === "PilotUrbanSurface") wetness.push(material.uniforms.wetness);
    }
    const canvas = document.querySelector("#weatherCanvas");
    const rows = Math.floor(canvas.height / 4);
    const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, rows);
    let alpha = 0;
    for (let i = 3; i < data.length; i += 4) alpha += data[i];
    return { wetness, meanSkyAlpha: alpha / (canvas.width * rows) };
  });
}

test("rain exposes the road finish and cinematic veil independently of the ANUGA frame", async ({ page }, info) => {
  const errors = await openScene(page, "cesium");
  await page.evaluate(() => history.replaceState(null, "", "/?renderMetrics=1&producer=solver"));
  await page.reload();
  await page.locator("#rainButton").click();
  await page.locator("#runRain").click();
  await expect(page.locator("#reportSolver")).toHaveAttribute("data-status", "ready");
  await page.locator("#reportClose").click();

  const timeline = page.locator("#timeSlider");
  await timeline.press("Home");
  const dry = await visualConditions(page);
  expect(dry.wetness).toEqual([0, 0]);
  await timeline.press("ArrowRight");
  await expect(page.locator("#clockReadout")).toHaveText("00:05");
  const analytical = await visualConditions(page);
  expect(analytical.wetness[0]).toBeGreaterThan(0);
  expect(analytical.wetness[1]).toBe(0);
  expect(analytical.meanSkyAlpha).toBeGreaterThan(0);

  const control = page.locator("#waterFieldModeButton");
  for (let i = 0; i < 6 && await control.textContent() !== "Field: Cinematic"; i++) await control.click();
  await expect(control).toHaveText("Field: Cinematic");
  const cinematic = await visualConditions(page);
  expect(cinematic.wetness).toEqual(analytical.wetness);
  expect(cinematic.meanSkyAlpha).toBeGreaterThan(analytical.meanSkyAlpha + 1);
  await expect(page.locator("#clockReadout")).toHaveText("00:05");
  await expect(page.locator("#timelineTitle")).toContainText("ANUGA 2D");
  await screenshot(page, info, "cinematic-monsoon");

  await page.locator("#lightingToggle").click();
  await expect(page.locator("#lightingToggle")).toHaveAttribute("aria-pressed", "true");
  expect((await visualConditions(page)).meanSkyAlpha).toBeLessThan(cinematic.meanSkyAlpha);
  await screenshot(page, info, "night-monsoon");
  await page.locator("[data-mode='surface']").click();
  expect(await visualConditions(page)).toEqual({ wetness: [0, 0], meanSkyAlpha: 0 });
  expect(errors).toEqual([]);
});
