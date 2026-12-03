import { test, expect } from "@playwright/test";
import { openScene } from "./runtime.mjs";

test("street shadows are optional and suspend for analytical views", async ({ page }) => {
  const errors = await openScene(page, "cesium");
  const button = page.getByRole("button", { name: "Street shadows" });
  const active = () => page.evaluate(() => window.__urbanTwinRenderMetrics.scene.shadowMap.enabled);

  await expect(button).toBeVisible({ timeout: 2000 });
  expect(await active()).toBe(false);
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  expect(await active()).toBe(true);

  await page.locator("#streetMode").click();
  await expect.poll(() => page.evaluate(
    () => window.__urbanTwinRenderMetrics.scene.camera.positionCartographic.height,
  )).toBeLessThan(3);
  await page.keyboard.press("Escape");

  for (const mode of ["underground", "terrain", "rainfall"]) {
    await page.locator(`[data-mode=${mode}]`).click();
    expect(await active()).toBe(false);
    await expect(button).toBeDisabled();
  }
  await page.locator("#cancelRain").click();
  await page.locator("[data-mode=surface]").click();
  expect(await active()).toBe(true);

  await page.locator("#massingToggle").click();
  expect(await active()).toBe(false);
  await expect(button).toBeDisabled();
  await page.locator("#massingToggle").click();
  expect(await active()).toBe(true);

  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "false");
  expect(await active()).toBe(false);
  await expect(page.locator("#fallbackCanvas")).toBeHidden();
  expect(errors).toEqual([]);
});

test("street shadow control is absent in the local fallback", async ({ page }) => {
  await openScene(page, "fallback");
  await expect(page.getByRole("button", { name: "Street shadows" })).toBeHidden();
});
