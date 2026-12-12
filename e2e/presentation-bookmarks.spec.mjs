import { test, expect } from "@playwright/test";
import { createPresentationBookmark, exportPresentationBookmarks } from "../src/presentation-bookmarks.js";
import { openScene } from "./runtime.mjs";

const pilotPose = {
  longitudeDeg: 80.2652, latitudeDeg: 13.0749, ellipsoidHeightM: 440,
  headingDeg: 41, pitchDeg: -66, rollDeg: 4,
};
const openButton = (page) => page.getByRole("button", { name: "Camera bookmarks", exact: true });
const dialog = (page) => page.getByRole("dialog", { name: "Camera bookmarks", exact: true });

async function setCamera(page, pose) {
  await page.evaluate((view) => {
    const { scene } = window.__urbanTwinRenderMetrics;
    const { Cartesian3, Math: CesiumMath, Matrix4 } = window.Cesium;
    scene.camera.cancelFlight();
    scene.camera.setView({
      destination: Cartesian3.fromDegrees(view.longitudeDeg, view.latitudeDeg, view.ellipsoidHeightM),
      orientation: {
        heading: CesiumMath.toRadians(view.headingDeg), pitch: CesiumMath.toRadians(view.pitchDeg),
        roll: CesiumMath.toRadians(view.rollDeg),
      },
      endTransform: Matrix4.IDENTITY,
    });
    scene.requestRender();
  }, pose);
}

async function cameraPose(page) {
  return page.evaluate(async () => {
    const { captureBookmarkCamera } = await import("/src/presentation-bookmarks.js");
    return captureBookmarkCamera(window.__urbanTwinRenderMetrics.scene.camera);
  });
}

test("Cesium restores a persisted aerial position and orientation through the keyboard", async ({ page }) => {
  const errors = await openScene(page, "cesium");
  await setCamera(page, pilotPose);
  await openButton(page).focus();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
  await dialog(page).getByLabel("Viewpoint name").fill("Neighborhood overview");
  await dialog(page).getByRole("button", { name: "Save current view" }).click();
  await expect(dialog(page).getByRole("status")).toContainText("Viewpoint saved.");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await page.reload();
  await expect(page.locator("#streetMode")).toBeEnabled();
  await setCamera(page, { ...pilotPose, headingDeg: 150, ellipsoidHeightM: 800 });
  await page.locator('[data-mode="underground"]').click();
  await openButton(page).click();
  await dialog(page).getByRole("button", { name: "Restore Neighborhood overview" }).focus();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator('[data-mode="surface"]')).toHaveAttribute("aria-pressed", "true");
  const actual = await cameraPose(page);
  for (const [axis, value] of Object.entries(pilotPose)) {
    expect(actual[axis]).toBeCloseTo(value, axis === "ellipsoidHeightM" ? 3 : 6);
  }
  expect(errors).toEqual([]);
});

test("Cesium road exposure restores an existing verified solver frame without changing its run", async ({ page }) => {
  const errors = await openScene(page, "cesium");
  await page.evaluate(() => history.replaceState(null, "", "/?renderMetrics=1&producer=solver"));
  await page.reload();
  await page.locator("#rainButton").click();
  await page.locator("#runRain").click();
  await expect(page.locator("#reportSolver")).toHaveAttribute("data-status", "ready");
  await page.locator("#reportClose").click();
  await expect(page.locator("#timelineTitle")).toHaveText(/^ANUGA 2D/);
  const run = await page.locator("#runIdentifier").textContent();
  const timeline = page.getByRole("slider", { name: "Simulation time" });
  await timeline.fill("3");
  await setCamera(page, pilotPose);
  await openButton(page).click();
  await dialog(page).getByLabel("Viewpoint name").fill("Street crossing");
  await dialog(page).getByLabel("Context").selectOption("road-exposure");
  await dialog(page).getByLabel("Road exposure threshold (m)").fill("0.08");
  await dialog(page).getByRole("button", { name: "Save current view" }).click();
  await expect(dialog(page).getByRole("list")).toContainText("Road exposure · 15 min · threshold 0.08 m");
  await page.keyboard.press("Escape");
  await timeline.fill("18");
  await setCamera(page, { ...pilotPose, headingDeg: 150 });
  await openButton(page).click();
  await dialog(page).getByRole("button", { name: "Restore Street crossing" }).click();
  await expect(timeline).toHaveValue("3");
  await expect(page.locator("#runIdentifier")).toHaveText(run);
  expect((await cameraPose(page)).headingDeg).toBeCloseTo(pilotPose.headingDeg, 6);
  expect(errors).toEqual([]);
});

test("the 390 px canvas can exchange collections and reports unavailable aerial actions", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await openScene(page, "fallback");
  const entry = createPresentationBookmark({
    id: "pilot-approach", label: "Pilot approach", context: { kind: "original-city" }, camera: pilotPose,
  });
  const json = exportPresentationBookmarks([entry]);
  await openButton(page).click();
  await expect(dialog(page).getByRole("status")).toContainText("Aerial camera capture and restore require the 3D view.");
  await expect(dialog(page).getByRole("button", { name: "Save current view" })).toBeDisabled();
  const putFile = (text) => page.locator("#bookmarkFile").setInputFiles({
    name: "views.json", mimeType: "application/json", buffer: Buffer.from(text),
  });
  await putFile(json);
  await expect(dialog(page).getByRole("button", { name: "Restore Pilot approach" })).toBeDisabled();
  await putFile(json);
  await expect(dialog(page).getByRole("status")).toContainText("Bookmark identifiers must be unique.");
  await expect(dialog(page).getByRole("listitem")).toHaveCount(1);
  const [download] = await Promise.all([
    page.waitForEvent("download"), dialog(page).getByRole("button", { name: "Export JSON" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("presentation-bookmarks.json");
  const stream = await download.createReadStream();
  const contents = [];
  for await (const chunk of stream) contents.push(chunk);
  expect(Buffer.concat(contents).toString("utf8")).toBe(json);
  const bounds = await dialog(page).boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  await dialog(page).getByRole("button", { name: "Remove Pilot approach" }).click();
  await expect(dialog(page).getByRole("list")).toContainText("No saved viewpoints.");
  expect(errors).toEqual([]);
});
