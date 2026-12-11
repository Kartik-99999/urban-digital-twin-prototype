import { test, expect } from "@playwright/test";
import { openScene, saveJson, screenshot } from "./runtime.mjs";

function pilotSurfaceState(page) {
  return page.evaluate(() => {
    const { primitives } = window.__urbanTwinRenderMetrics.scene;
    const surfaces = [];
    for (let index = 0; index < primitives.length; index++) {
      const primitive = primitives.get(index);
      const material = primitive.appearance?.material;
      if (material?.type === "PilotUrbanSurface") {
        surfaces.push({ ready: primitive.ready, show: primitive.show, wetness: material.uniforms.wetness });
      }
    }
    return surfaces;
  });
}

test("Cesium loads the neighborhood and displays the three aerial modes", async ({ page }, info) => {
  const errors = await openScene(page, "cesium");
  await expect.poll(() => page.evaluate(() => {
    const scene = window.__urbanTwinRenderMetrics.scene;
    const C = window.Cesium;
    const target = C.Cartesian3.fromDegrees(80.265, 13.075);
    const hit = scene.camera.pickEllipsoid(new C.Cartesian2(scene.canvas.clientWidth / 2, scene.canvas.clientHeight / 2));
    return hit ? C.Cartesian3.distance(hit, target) : Infinity;
  })).toBeLessThan(50);
  await page.waitForFunction(() => window.__urbanTwinRenderMetrics.scene.globe.tilesLoaded);
  const dry = { ready: true, show: true, wetness: 0 };
  await expect.poll(() => pilotSurfaceState(page)).toEqual([dry, dry]);
  await screenshot(page, info, "aerial");
  for (const mode of ["underground", "terrain", "surface"]) {
    const button = page.locator(`[data-mode="${mode}"]`);
    await button.click();
    await expect(button).toHaveClass(/is-active/);
    const visible = mode === "surface";
    await expect.poll(() => pilotSurfaceState(page)).toEqual([
      { ...dry, show: visible }, { ...dry, show: visible },
    ]);
    if (mode === "underground") await screenshot(page, info, "underground");
  }
  await expect(page.locator(".cesium-widget-errorPanel")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("street navigation keeps the camera near ground and supports day and night lighting", async ({ page }, info) => {
  const errors = await openScene(page, "cesium");
  await page.locator("#streetMode").click();
  await expect(page.locator("#streetMode")).toHaveAttribute("aria-pressed", "true");
  const cameraPosition = () => page.evaluate(() => {
    const { x, y, z } = window.__urbanTwinRenderMetrics.scene.camera.positionWC;
    return [x, y, z];
  });
  await expect.poll(() => page.evaluate(
    () => window.__urbanTwinRenderMetrics.scene.camera.positionCartographic.height
  )).toBeLessThan(3);
  // Regression: the aerial controller's 130 m collision clamp must not own the street camera.
  const collisionDetection = () => page.evaluate(
    () => window.__urbanTwinRenderMetrics.scene.screenSpaceCameraController.enableCollisionDetection);
  expect(await collisionDetection()).toBe(false);
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => window.__urbanTwinRenderMetrics.scene.camera.positionCartographic.height)).toBeLessThan(3);
  const before = await cameraPosition();
  await page.keyboard.down("w");
  try { await expect.poll(cameraPosition).not.toEqual(before); }
  finally { await page.keyboard.up("w"); }
  await screenshot(page, info, "street-day");
  await page.locator("#lightingToggle").click();
  await expect(page.locator("#lightingToggle")).toHaveAttribute("aria-pressed", "true");
  await screenshot(page, info, "street-night");
  await page.locator("#lightingToggle").click();
  expect(await page.evaluate(() => window.__urbanTwinRenderMetrics.scene.camera.positionCartographic.height)).toBeLessThan(3);
  await page.keyboard.press("Escape");
  await expect(page.locator("#streetMode")).toHaveAttribute("aria-pressed", "false");
  expect(await collisionDetection()).toBe(true);
  // Reset exits street mode without restoring collision at a low rendered pose.
  await page.locator("#streetMode").click();
  await expect.poll(() => page.evaluate(
    () => window.__urbanTwinRenderMetrics.scene.camera.positionCartographic.height)).toBeLessThan(3);
  await page.evaluate(() => document.querySelector("#resetView").click());
  await expect(page.locator("#streetMode")).toHaveAttribute("aria-pressed", "false");
  expect(await collisionDetection()).toBe(true);
  expect(await page.evaluate(() => window.__urbanTwinRenderMetrics.scene.camera.positionCartographic.height)).toBeGreaterThan(100);
  await page.locator("#lightingToggle").click();
  await expect(page.locator("#lightingToggle")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".cesium-widget-errorPanel")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("record forced street frame intervals on the active Chromium renderer", async ({ page, browser }, info) => {
  const errors = await openScene(page, "cesium");
  await page.locator("#streetMode").click();
  await expect.poll(() => page.evaluate(
    () => window.__urbanTwinRenderMetrics.scene.camera.positionCartographic.height)).toBeLessThan(3);
  const measurements = await page.evaluate(async () => {
    const metrics = window.__urbanTwinRenderMetrics;
    const scene = metrics.scene;
    const canvas = scene.canvas;
    const gl = canvas.getContext("webgl2");
    const extension = gl.getExtension("WEBGL_debug_renderer_info");
    const navigation = performance.getEntriesByType("navigation")[0];
    metrics.reset();
    const intervals = [];
    let previous;
    const remove = scene.postRender.addEventListener(() => {
      const now = performance.now();
      if (previous !== undefined) intervals.push(now - previous);
      previous = now;
    });
    try {
      while (intervals.length < 24) {
        scene.requestRender();
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
    } finally { remove(); }
    const sorted = [...intervals].sort((a, b) => a - b);
    return {
      cesium: window.Cesium.VERSION,
      renderer: extension ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : "unavailable",
      viewportCssPx: [innerWidth, innerHeight],
      drawingBufferPx: [gl.drawingBufferWidth, gl.drawingBufferHeight],
      imagery: "transparent one-pixel test tiles; no geographical imagery",
      loadEventMs: navigation.loadEventEnd - navigation.startTime,
      forcedStreetFrameIntervals: {
        samples: sorted.length, medianMs: (sorted[11] + sorted[12]) / 2, p95Ms: sorted[22],
        effectiveFramesPerSecond: 1000 * intervals.length / intervals.reduce((a, b) => a + b, 0),
      },
      renderPass: metrics.snapshot(),
    };
  });
  await saveJson(info, "street-performance", { browser: browser.version(), ...measurements });
  expect(await page.evaluate(() => window.__urbanTwinRenderMetrics.scene.camera.positionCartographic.height)).toBeLessThan(3);
  await expect(page.locator(".cesium-widget-errorPanel")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("resetting from street mode never renders the street-level eye with collision restored", async ({ page }) => {
  // With motion enabled the reset flies to the overview; Cesium's collision clamp would
  // jerk any frame rendered at street height once collision detection is back on.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const errors = await openScene(page, "cesium");
  await page.locator("#streetMode").click();
  await expect.poll(() => page.evaluate(
    () => window.__urbanTwinRenderMetrics.scene.camera.positionCartographic.height)).toBeLessThan(3);
  await page.evaluate(() => {
    const scene = window.__urbanTwinRenderMetrics.scene;
    window.__resetFrames = [];
    scene.postRender.addEventListener(() => window.__resetFrames.push({
      heightM: scene.camera.positionCartographic.height,
      collision: scene.screenSpaceCameraController.enableCollisionDetection,
    }));
  });
  await page.evaluate(() => document.querySelector("#resetView").click());
  await page.waitForTimeout(1500);
  const frames = await page.evaluate(() => window.__resetFrames);
  expect(frames.length).toBeGreaterThan(0);
  expect(frames.filter((frame) => frame.collision && frame.heightM < 100)).toEqual([]);
  expect(errors).toEqual([]);
});

async function addReviewedPilotGeography(page) {
  await page.locator("#importGeoJsonButton").click();
  await page.locator("#reviewPilotStreets").click();
  await expect(page.locator("#geoJsonReviewSummary")).toContainText("Open Database License");
  await expect(page.locator("#geoJsonReviewSummary")).toContainText("20");
  await expect(page.locator("#addGeoJsonLayer")).toBeDisabled();
  await page.locator("#geoJsonRightsConfirmed").check();
  await page.locator("#addGeoJsonLayer").click();
  await expect(page.locator("#geoJsonStatus")).toContainText("Added 20 visual features");
  await page.locator("#reviewPilotBuildings").click();
  await expect(page.locator("#geoJsonReviewSummary")).toContainText("51");
  await expect(page.locator("#geoJsonReviewSummary")).toContainText("0 source-backed · 51 unknown");
  await expect(page.locator("#geoJsonReviewSummary")).toContainText("Height evidence SHA-256");
  await expect(page.locator("#addGeoJsonLayer")).toBeDisabled();
  await page.locator("#geoJsonRightsConfirmed").check();
  await page.locator("#addGeoJsonLayer").click();
  await expect(page.locator("#geoJsonStatus")).toContainText("Added 51 visual features");
  await page.locator("#cancelGeoJson").click();
  await expect(page.locator("#importedAttribution")).toContainText("OpenStreetMap");
}

test("display the reviewed Chennai roads and preserve mapped footprint provenance", async ({ page }, info) => {
  const errors = await openScene(page, "cesium");
  await expect(page.locator("#compareButton")).toBeHidden();
  await addReviewedPilotGeography(page);
  await screenshot(page, info, "reviewed-streets");
  await page.locator("#massingToggle").click();
  await expect(page.locator("#massingToggle")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#modeNote")).toContainText("reference only");
  const obstacles = await page.evaluate(() => window.__urbanTwinStreetObstacles());
  expect(obstacles.syntheticBuildingCount).toBe(0);
  expect(obstacles.importedBuildingCount).toBeGreaterThan(40);
  await page.waitForTimeout(500);
  await screenshot(page, info, "mapped-footprints");
  await page.getByRole("button", { name: "Inspect mapped buildings" }).click();
  const buildingInspector = page.getByRole("dialog", { name: "Mapped building" });
  await expect(buildingInspector).toBeVisible();
  await buildingInspector.getByLabel("Footprint").selectOption("way/1108157142");
  await expect(buildingInspector).toContainText("Unknown · shown as a flat footprint");
  await expect(buildingInspector.getByRole("link")).toHaveText(/way\/1108157142/);
  await expect(buildingInspector.locator("dd").filter({ hasText: /^3$/ })).toHaveText("3");
  await screenshot(page, info, "building-provenance");
  await buildingInspector.getByRole("button", { name: "Close building details" }).click();
  await expect(buildingInspector).toBeHidden();
  await page.locator("#massingToggle").click();
  expect((await page.evaluate(() => window.__urbanTwinStreetObstacles())).syntheticBuildingCount).toBeGreaterThan(0);
  await expect(page.locator(".cesium-widget-errorPanel")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("render a calculated water frame alongside reviewed geography", async ({ page }, info) => {
  const errors = await openScene(page, "cesium");
  await addReviewedPilotGeography(page);
  await page.locator("#rainButton").click();
  await page.locator("#runRain").click();
  await expect(page.locator("#reportDialog")).toBeVisible();
  await page.locator("#reportClose").click();
  await expect(page.locator("#clockReadout")).toHaveText("03:00");
  // Inspect actual Cesium per-instance attributes after GPU geometry creation.
  await expect.poll(() => page.evaluate(() => {
    const { primitives } = window.__urbanTwinRenderMetrics.scene;
    for (let i = 0; i < primitives.length; i++) {
      const p = primitives.get(i);
      if (!p.ready || !p.show || !p.getGeometryInstanceAttributes) continue;
      for (let cell = 0; cell < 1024; cell++) {
        const attributes = p.getGeometryInstanceAttributes(`water-cell-${cell}`);
        if (!attributes) break;
        if (attributes.show[0] && attributes.color[3] > 0) return true;
      }
    }
    return false;
  }), { timeout: 45_000 }).toBe(true);
  const [street, buildings] = await pilotSurfaceState(page);
  expect(street).toMatchObject({ ready: true, show: true });
  expect(street.wetness).toBeGreaterThan(0);
  expect(buildings).toEqual({ ready: true, show: true, wetness: 0 });
  await screenshot(page, info, "water-depth");
  await expect(page.locator(".cesium-widget-errorPanel")).toHaveCount(0);
  expect(errors).toEqual([]);
});
