import { test, expect } from "@playwright/test";
import { openScene, screenshot } from "./runtime.mjs";

const editor = (page) => page.locator("#futurePanel");
const assets = (page) => page.getByLabel("Synthetic building", { exact: true });
const proposal = (page) => page.getByLabel("Proposed height (m)", { exact: true });
const action = (page, name) => editor(page).getByRole("button", { name, exact: true });
const mode = (page, view) => page.locator(`[data-mode="${view}"]`);
const editStatus = (page) => page.evaluate(() => window.__urbanTwinVisualBuildingEdit());

async function enterFuture(page) {
  await mode(page, "future").click();
  await expect(editor(page)).toBeVisible();
  await expect(page.locator(".bottom-dock")).toBeHidden();
}

async function pickFromScene(page) {
  await expect.poll(async () => (await editStatus(page)).ready).toBe(true);
  const point = await page.evaluate(() => {
    const { scene } = window.__urbanTwinRenderMetrics;
    const rect = scene.canvas.getBoundingClientRect();
    const candidates = [];
    const target = { x: rect.left + rect.width * 0.47, y: rect.top + rect.height * 0.47 };
    for (let index = 0; index < 30; index++) {
      const id = `synthetic-building-${index}`;
      const point = window.__urbanTwinVisualBuildingEdit(id).roofPosition;
      if (!point || document.elementFromPoint(point.x, point.y) !== scene.canvas) continue;
      candidates.push({ ...point, id, distance: Math.hypot(point.x - target.x, point.y - target.y) });
    }
    for (const point of candidates.sort((a, b) => a.distance - b.distance)) {
      const position = new window.Cesium.Cartesian2(point.x - rect.left, point.y - rect.top);
      if (scene.pick(position)?.id === point.id) return point;
    }
    return null;
  });
  expect(point).not.toBeNull();
  await page.mouse.click(point.x, point.y);
  await expect(assets(page)).toHaveValue(point.id);
  return point.id;
}

async function settledScreenshot(page, info, name) {
  await page.evaluate(async () => {
    const { scene } = window.__urbanTwinRenderMetrics ?? {};
    if (!scene) return;
    for (let i = 0; i < 2; i++) {
      await new Promise((resolve) => {
        const remove = scene.postRender.addEventListener(() => { remove(); resolve(); });
        scene.requestRender();
      });
    }
  });
  await screenshot(page, info, name);
}

test("Future edits geometry reversibly and saves isolated branches and portable history", async ({ page }, info) => {
  const errors = await openScene(page, "cesium");
  const beforeObstacles = await page.evaluate(() => window.__urbanTwinStreetObstacles());
  await settledScreenshot(page, info, "01-original-city");
  await enterFuture(page);
  const assetId = await pickFromScene(page);
  const original = Number.parseFloat(await page.locator("#futureOriginal").textContent());
  await expect(page.locator("#futureIdentity")).toHaveText(/synthetic-building-\d+ · branch-1 · \d+ × \d+ m footprint/);
  await expect(page.locator("#futureScope")).toContainText("Proposal impacts are unevaluated");
  await settledScreenshot(page, info, "02-building-inspector");

  await proposal(page).fill("54");
  await expect.poll(async () => (await editStatus(page)).heightM).toBe(54);
  await settledScreenshot(page, info, "03-height-preview");
  await proposal(page).fill("600");
  await expect(action(page, "Commit height")).toBeDisabled();
  await expect.poll(async () => (await editStatus(page)).heightM).toBe(original);
  await action(page, "Cancel preview").click();
  await expect(proposal(page)).toHaveValue(String(original));
  await expect(proposal(page)).toHaveAttribute("aria-invalid", "false");
  await proposal(page).fill("54");
  await action(page, "Cancel preview").click();
  await expect(proposal(page)).toHaveValue(String(original));

  await proposal(page).fill("52");
  await action(page, "Commit height").click();
  await expect(page.locator("#futureCommitted")).toHaveText("52 m");
  await settledScreenshot(page, info, "04-committed-proposal");
  await action(page, "Undo").click();
  await expect.poll(async () => (await editStatus(page)).heightM).toBe(original);
  await settledScreenshot(page, info, "05-undo");
  await action(page, "Redo").click();
  await expect.poll(async () => (await editStatus(page)).heightM).toBe(52);
  await settledScreenshot(page, info, "06-redo");
  await action(page, "Show baseline").click();
  await expect.poll(async () => (await editStatus(page)).heightM).toBe(original);
  await settledScreenshot(page, info, "07-compare-original");
  await action(page, "Show proposal").click();
  await expect.poll(async () => (await editStatus(page)).heightM).toBe(52);

  await editor(page).getByText("History, branches and files", { exact: true }).click();
  await page.getByLabel("New branch name").fill("Shorter alternative");
  await action(page, "Fork branch").click();
  await action(page, "Undo").click();
  await expect(page.locator("#futureCommitted")).toHaveText(`${original} m`);
  await page.getByLabel("Branch", { exact: true }).selectOption({ label: "Option 1" });
  await expect(page.locator("#futureCommitted")).toHaveText("52 m");
  await action(page, "Save locally").click();
  await expect(page.locator("#futureStatus")).toContainText("saved in this browser");
  const [download] = await Promise.all([page.waitForEvent("download"), action(page, "Export edits").click()]);
  const artifactPath = info.outputPath("visual-edits-v1.json");
  await download.saveAs(artifactPath);

  await page.reload();
  await enterFuture(page);
  await assets(page).selectOption(assetId);
  await editor(page).getByText("History, branches and files", { exact: true }).click();
  await action(page, "Restore local").click();
  await expect(page.locator("#futureCommitted")).toHaveText("52 m");
  await action(page, "Reset to baseline").click();
  await expect(page.locator("#futureCommitted")).toHaveText(`${original} m`);
  await page.locator("#futureFile").setInputFiles({ name: "invalid.json", mimeType: "application/json", buffer: Buffer.from("{}") });
  await expect(page.locator("#futureCommitted")).toHaveText(`${original} m`);
  await expect(page.locator("#futureStatus")).toContainText(/unsupported|fields|format/i);
  await page.locator("#futureFile").setInputFiles(artifactPath);
  await expect(page.locator("#futureStatus")).toContainText("Imported visual edits replayed");
  await expect(page.locator("#futureCommitted")).toHaveText("52 m");

  await mode(page, "surface").click();
  await expect(editor(page)).toBeHidden();
  expect(await page.evaluate(() => window.__urbanTwinStreetObstacles())).toEqual(beforeObstacles);
  await page.locator("#streetMode").click();
  await expect(page.locator("body")).toHaveClass(/is-street-mode/);
  await settledScreenshot(page, info, "08-original-street");
  expect(errors).toEqual([]);
});

test("Future keeps a pinned ANUGA probe and run identity on the original synthetic geometry", async ({ page }, info) => {
  const errors = await openScene(page, "cesium");
  await page.evaluate(() => history.replaceState(null, "", "/?renderMetrics=1&producer=solver"));
  await page.reload();
  await page.locator("#rainButton").click();
  await page.locator("#runRain").click();
  await expect(page.locator("#reportSolver")).toHaveAttribute("data-status", "ready");
  await page.locator("#reportClose").click();
  await expect(page.locator("#timelineTitle")).toHaveText(/^ANUGA 2D/);
  const canvas = page.locator("#cesiumContainer .cesium-widget > canvas");
  const bounds = await canvas.boundingBox();
  const position = { x: bounds.width * 0.52, y: bounds.height * 0.52 };
  const run = await page.locator("#runIdentifier").textContent();
  const frame = await page.locator("#clockReadout").textContent();
  await canvas.click({ position });
  const field = page.locator("#fieldInspectReadout");
  await expect(field).toContainText("Cell [");
  const sample = await field.textContent();

  await enterFuture(page);
  await assets(page).selectOption("synthetic-building-0");
  await proposal(page).fill("52");
  await action(page, "Commit height").click();
  await expect.poll(async () => (await editStatus(page)).heightM).toBe(52);
  await action(page, "Preview demolition").click();
  await action(page, "Commit demolition").click();
  await action(page, "Construct building").click();
  await setConstructionCentre(page, 0, 0);
  await action(page, "Commit construction").click();
  await expect(assets(page)).toHaveValue(/^proposed-building-/);
  await expect(field).toBeHidden();

  await mode(page, "rainfall").click();
  await expect(page.locator("#timelineTitle")).toHaveText(/^ANUGA 2D/);
  await expect(page.locator("#modeNote")).toContainText("original synthetic geometry");
  await expect(page.locator("#runIdentifier")).toHaveText(run);
  await expect(page.locator("#clockReadout")).toHaveText(frame);
  await canvas.click({ position });
  await expect(field).toHaveText(sample);
  await settledScreenshot(page, info, "09-original-scientific-water");
  expect(errors).toEqual([]);
});

test("the 390 px canvas fallback supports keyboard editing and baseline comparison", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await openScene(page, "fallback");
  await enterFuture(page);
  await assets(page).selectOption("synthetic-building-0");
  await expect(assets(page)).toHaveValue("synthetic-building-0");
  await proposal(page).fill("48");
  await proposal(page).press("Tab");
  await expect(action(page, "Commit height")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#futureCommitted")).toHaveText("48 m");
  await action(page, "Show baseline").click();
  await expect(page.locator("#futureStatus")).toContainText("original city");
  await action(page, "Show proposal").click();
  await expect.poll(async () => (await editStatus(page)).heightM).toBe(48);
  await screenshot(page, info, "10-mobile-edit-fallback");
  await editor(page).getByText("History, branches and files", { exact: true }).click();
  await page.getByLabel("New branch name").fill("Option 1");
  await action(page, "Fork branch").click();
  const duplicates = page.getByLabel("Branch", { exact: true }).locator("option");
  await expect(duplicates).toHaveText(["Option 1 · branch-1", "Option 1 · branch-2"]);
  await expect(page.locator("#fallbackCanvas")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  expect(errors).toEqual([]);
});

const constructionInput = (page, label) => editor(page).getByRole("spinbutton", { name: label, exact: true });
const constructionStatus = (page) => editor(page).locator("#futureConstructionStatus");

async function setConstructionCentre(page, east, north) {
  await constructionInput(page, "East (m)").fill(String(east));
  await constructionInput(page, "North (m)").fill(String(north));
}

test("Future constructs a rotated building and replays portable proposals", async ({ page }, info) => {
  const errors = await openScene(page, "cesium");
  await enterFuture(page);
  await expect.poll(async () => (await editStatus(page)).ready).toBe(true);
  await settledScreenshot(page, info, "11-original-construction-camera");
  await action(page, "Construct building").click();
  await expect(constructionInput(page, "East (m)")).toBeFocused();
  await settledScreenshot(page, info, "12-construction-tool");
  const point = await page.evaluate(() => window.__urbanTwinConstructionGround(0, 0));
  expect(point).not.toBeNull();
  await page.mouse.click(point.x, point.y);
  const east = await constructionInput(page, "East (m)").inputValue();
  expect(east).not.toBe("");
  expect(Math.abs(Number(east))).toBeLessThan(1);
  await setConstructionCentre(page, 0, 0);
  await constructionInput(page, "Rotation (°)").fill("35");
  await expect(constructionStatus(page)).toContainText("Footprint checks passed");
  await expect(action(page, "Show baseline")).toBeDisabled();
  await expect.poll(async () => (await editStatus(page)).constructionPreviewReady).toBe(true);
  await settledScreenshot(page, info, "13-valid-construction");

  await setConstructionCentre(page, -112, -111);
  await expect(constructionStatus(page)).toContainText(/overlap.*synthetic-building-0/i);
  await expect(action(page, "Commit construction")).toBeDisabled();
  await settledScreenshot(page, info, "14-overlap-rejection");
  await setConstructionCentre(page, 125, 0);
  await expect(constructionStatus(page)).toContainText(/bound|study/i);
  await expect(action(page, "Commit construction")).toBeDisabled();
  await action(page, "Cancel construction").click();
  await expect(action(page, "Construct building")).toBeFocused();
  expect((await editStatus(page)).constructionPreview).toBeNull();
  await expect(assets(page).locator("option")).toHaveCount(31);

  await action(page, "Construct building").click();
  await setConstructionCentre(page, 0, 0);
  await constructionInput(page, "Width (m)").fill("14");
  await constructionInput(page, "Length (m)").fill("20");
  await constructionInput(page, "Rotation (°)").fill("35");
  await constructionInput(page, "Height (m)").fill("24");
  await action(page, "Commit construction").click();
  const assetId = await assets(page).inputValue();
  expect(assetId).toMatch(/^proposed-building-/);
  await expect(page.locator("#futureIdentity")).toContainText("14 × 20 m footprint");
  await expect.poll(async () => (await editStatus(page)).ready).toBe(true);
  const committed = await editStatus(page);
  expect(committed).toMatchObject({ kind: "proposed", constructionCount: 1, constructionPreview: null });
  await assets(page).selectOption("");
  await page.mouse.click(committed.roofPosition.x, committed.roofPosition.y);
  await expect(assets(page)).toHaveValue(assetId);
  await settledScreenshot(page, info, "15-construction-committed");

  await action(page, "Undo").click();
  await expect(assets(page).locator("option")).toHaveCount(31);
  expect((await editStatus(page)).constructionCount).toBe(0);
  await settledScreenshot(page, info, "16-construction-undo");
  await action(page, "Redo").click();
  await assets(page).selectOption(assetId);
  await expect.poll(async () => (await editStatus(page)).heightM).toBe(24);
  await settledScreenshot(page, info, "17-construction-redo");
  await proposal(page).fill("30");
  await action(page, "Commit height").click();
  await expect.poll(async () => (await editStatus(page)).heightM).toBe(30);
  await action(page, "Show baseline").click();
  await expect(assets(page).locator("option")).toHaveCount(31);
  await settledScreenshot(page, info, "18-compared-original");
  await action(page, "Show proposal").click();
  await expect.poll(async () => (await editStatus(page)).heightM).toBe(30);
  await settledScreenshot(page, info, "19-compared-proposal");

  await editor(page).getByText("History, branches and files").click();
  await page.getByLabel("New branch name").fill("Alternative footprint");
  await action(page, "Fork branch").click();
  await action(page, "Undo").click();
  await action(page, "Undo").click();
  await expect(assets(page).locator("option")).toHaveCount(31);
  await settledScreenshot(page, info, "20-independent-branch");
  await page.getByLabel("Branch", { exact: true }).selectOption({ label: "Option 1" });
  await assets(page).selectOption(assetId);
  await expect(page.locator("#futureCommitted")).toHaveText("30 m");
  await action(page, "Save locally").click();
  await expect(page.locator("#futureStatus")).toContainText("saved in this browser");
  const [download] = await Promise.all([page.waitForEvent("download"), action(page, "Export edits").click()]);
  expect(download.suggestedFilename()).toBe("urban-visual-edits-v2.json");
  const artifactPath = info.outputPath("construction-workspace-v2.json");
  await download.saveAs(artifactPath);

  await page.reload();
  await enterFuture(page);
  await editor(page).getByText("History, branches and files").click();
  await action(page, "Restore local").click();
  await assets(page).selectOption(assetId);
  await expect(page.locator("#futureCommitted")).toHaveText("30 m");
  await action(page, "Reset to baseline").click();
  await expect(assets(page).locator("option")).toHaveCount(31);
  await page.locator("#futureFile").setInputFiles(artifactPath);
  await expect(page.locator("#futureStatus")).toContainText("Imported visual edits replayed");
  await assets(page).selectOption(assetId);
  await expect(page.locator("#futureCommitted")).toHaveText("30 m");
  await page.getByLabel("Branch", { exact: true }).selectOption({ label: "Alternative footprint" });
  await expect(assets(page).locator("option")).toHaveCount(31);
  await action(page, "Redo").click();
  await assets(page).selectOption(assetId);
  await expect(page.locator("#futureCommitted")).toHaveText("24 m");
  expect(errors).toEqual([]);
});

test("the 390 px fallback constructs and compares a building through keyboard controls", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await openScene(page, "fallback");
  await enterFuture(page);
  await action(page, "Construct building").click();
  const ground = await page.evaluate(() => window.__urbanTwinConstructionGround(0, 0));
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id, ground)).toBe("fallbackCanvas");
  await page.mouse.click(ground.x, ground.y);
  const east = await constructionInput(page, "East (m)").inputValue();
  expect(east).not.toBe("");
  expect(Math.abs(Number(east))).toBeLessThan(1);
  await setConstructionCentre(page, 0, 0);
  await constructionInput(page, "Rotation (°)").fill("45");
  await expect(constructionStatus(page)).toContainText("Footprint checks passed");
  await screenshot(page, info, "21-mobile-construction");
  await action(page, "Commit construction").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#futureCommitted")).toHaveText("18 m");
  await action(page, "Show baseline").click();
  await expect(assets(page).locator("option")).toHaveCount(31);
  await action(page, "Show proposal").click();
  await expect(page.locator("#futureCommitted")).toHaveText("18 m");
  await expect(page.locator("#fallbackCanvas")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  expect(errors).toEqual([]);
});

test("Future previews, removes and restores an original building in WebGL", async ({ page }, info) => {
  const errors = await openScene(page, "cesium");
  await enterFuture(page);
  const assetId = await pickFromScene(page);
  const original = await editStatus(page);
  const option = assets(page).locator(`option[value="${assetId}"]`);
  const pickId = (point = original.roofPosition) => page.evaluate(({ x, y }) => {
    const { scene } = window.__urbanTwinRenderMetrics;
    const bounds = scene.canvas.getBoundingClientRect();
    return scene.pick(new Cesium.Cartesian2(x - bounds.left, y - bounds.top))?.id ?? null;
  }, point);

  await action(page, "Preview demolition").click();
  await expect(action(page, "Commit demolition")).toBeFocused();
  await expect(action(page, "Show baseline")).toBeDisabled();
  await expect.poll(async () => (await editStatus(page)).demolitionPreviewReady).toBe(true);
  expect(await pickId()).not.toBe(assetId);
  await settledScreenshot(page, info, "demolition-preview");
  await action(page, "Cancel demolition").click();
  await expect(action(page, "Preview demolition")).toBeFocused();
  await expect.poll(pickId).toBe(assetId);
  await expect(option).toHaveCount(1);

  await action(page, "Preview demolition").click();
  await mode(page, "surface").click();
  await enterFuture(page);
  await expect(action(page, "Commit demolition")).toBeHidden();
  await expect.poll(pickId).toBe(assetId);

  await action(page, "Preview demolition").click();
  await action(page, "Commit demolition").click();
  await expect(option).toHaveCount(0);
  await expect(assets(page)).toHaveValue("");
  expect(await pickId()).not.toBe(assetId);
  await page.mouse.click(original.roofPosition.x, original.roofPosition.y);
  expect(await assets(page).inputValue()).not.toBe(assetId);
  await settledScreenshot(page, info, "demolition-committed");

  await action(page, "Undo").click();
  await expect.poll(pickId).toBe(assetId);
  await page.mouse.click(original.roofPosition.x, original.roofPosition.y);
  await expect(assets(page)).toHaveValue(assetId);
  expect((await editStatus(page)).heightM).toBe(original.heightM);
  await action(page, "Redo").click();
  await expect(option).toHaveCount(0);

  await action(page, "Show baseline").click();
  await expect.poll(pickId).toBe(assetId);
  await page.mouse.click(original.roofPosition.x, original.roofPosition.y);
  await expect(action(page, "Preview demolition")).toBeDisabled();
  await settledScreenshot(page, info, "demolition-original-comparison");
  await action(page, "Show proposal").click();
  await expect(option).toHaveCount(0);
  expect(await pickId()).not.toBe(assetId);

  await action(page, "Construct building").click();
  await setConstructionCentre(page, 0, 0);
  await constructionInput(page, "Rotation (°)").fill("35");
  await action(page, "Commit construction").click();
  const proposedId = await assets(page).inputValue();
  await expect.poll(async () => (await editStatus(page)).visible).toBe(true);
  const proposed = await editStatus(page);
  await expect.poll(() => pickId(proposed.roofPosition)).toBe(proposedId);
  await action(page, "Preview demolition").click();
  await action(page, "Commit demolition").click();
  expect(await pickId(proposed.roofPosition)).not.toBe(proposedId);
  expect((await editStatus(page)).constructionCount).toBe(0);
  await action(page, "Undo").click();
  await expect.poll(() => pickId(proposed.roofPosition)).toBe(proposedId);
  expect(errors).toEqual([]);
});

test("mobile canvas demolishes original and rotated proposal buildings and replays workspace v3", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await openScene(page, "fallback");
  await enterFuture(page);
  const original = "synthetic-building-0";
  const rendered = (id) => page.evaluate(assetId => window.__urbanTwinVisualBuildingEdit(assetId), id);
  await assets(page).selectOption(original);
  await action(page, "Preview demolition").click();
  await action(page, "Cancel demolition").click();
  await expect(assets(page)).toHaveValue(original);
  await action(page, "Preview demolition").click();
  await page.keyboard.press("Enter");
  const originalOption = assets(page).locator(`option[value="${original}"]`);
  await expect(originalOption).toHaveCount(0);
  expect((await rendered(original)).visible).toBe(false);

  await action(page, "Construct building").click();
  await setConstructionCentre(page, 0, 0);
  await action(page, "Commit construction").click();
  const central = await assets(page).inputValue();
  const roof = (await rendered(central)).roofPosition;
  const assertCanvasTarget = async () => {
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id, roof)).toBe("fallbackCanvas");
  };
  await assets(page).selectOption("");
  await assertCanvasTarget();
  await page.mouse.click(roof.x, roof.y);
  await expect(assets(page)).toHaveValue(central);
  await action(page, "Preview demolition").click();
  await action(page, "Commit demolition").click();
  expect((await rendered(central)).visible).toBe(false);
  await assertCanvasTarget();
  await page.mouse.click(roof.x, roof.y);
  // The oblique projection places this roof in front of building 13.
  await expect(assets(page)).toHaveValue("synthetic-building-13");
  await action(page, "Undo").click();
  await action(page, "Undo").click();

  await action(page, "Construct building").click();
  await setConstructionCentre(page, -112, -111);
  await constructionInput(page, "Width (m)").fill("8");
  await constructionInput(page, "Length (m)").fill("12");
  await constructionInput(page, "Rotation (°)").fill("35");
  await action(page, "Commit construction").click();
  const replacement = await assets(page).inputValue();
  expect(replacement).toMatch(/^proposed-building-/);
  const replacementOption = assets(page).locator(`option[value="${replacement}"]`);
  await proposal(page).fill("31");
  await action(page, "Commit height").click();
  await action(page, "Preview demolition").click();
  await screenshot(page, info, "mobile-proposal-demolition-preview");
  await action(page, "Commit demolition").click();
  await expect(replacementOption).toHaveCount(0);
  await expect(proposal(page)).toBeHidden();
  expect((await rendered(replacement)).visible).toBe(false);

  await editor(page).getByText("History, branches and files", { exact: true }).click();
  await page.getByLabel("New branch name").fill("Restore replacement");
  await action(page, "Fork branch").click();
  await action(page, "Undo").click();
  await assets(page).selectOption(replacement);
  await expect(page.locator("#futureCommitted")).toHaveText("31 m");
  await expect(page.locator("#futureIdentity")).toContainText("8 × 12 m footprint");
  expect(await rendered(replacement)).toMatchObject({ visible: true, rotationDeg: 35, heightM: 31 });
  await action(page, "Undo").click();
  await expect(page.locator("#futureCommitted")).toHaveText("18 m");
  await action(page, "Undo").click();
  await expect(replacementOption).toHaveCount(0);
  await action(page, "Redo").click();
  await action(page, "Redo").click();
  await assets(page).selectOption(replacement);
  await expect(page.locator("#futureCommitted")).toHaveText("31 m");
  await expect(action(page, "Redo")).toBeEnabled();

  const branches = page.getByLabel("Branch", { exact: true });
  await branches.selectOption({ label: "Option 1" });
  await expect(replacementOption).toHaveCount(0);
  await action(page, "Show baseline").click();
  await expect(originalOption).toHaveCount(1);
  await action(page, "Show proposal").click();
  await expect(originalOption).toHaveCount(0);
  await action(page, "Save locally").click();
  await expect(page.locator("#futureStatus")).toContainText("saved in this browser");
  const [download] = await Promise.all([page.waitForEvent("download"), action(page, "Export edits").click()]);
  expect(download.suggestedFilename()).toBe("urban-visual-edits-v3.json");
  const artifact = info.outputPath(download.suggestedFilename());
  await download.saveAs(artifact);

  await page.reload();
  await enterFuture(page);
  await expect(originalOption).toHaveCount(1);
  await editor(page).getByText("History, branches and files", { exact: true }).click();
  await action(page, "Restore local").click();
  await expect(originalOption).toHaveCount(0);
  await action(page, "Reset to baseline").click();
  await expect(originalOption).toHaveCount(1);
  await page.locator("#futureFile").setInputFiles(artifact);
  await expect(page.locator("#futureStatus")).toContainText("Imported visual edits replayed");
  await expect(replacementOption).toHaveCount(0);
  await branches.selectOption({ label: "Restore replacement" });
  await assets(page).selectOption(replacement);
  await expect(page.locator("#futureCommitted")).toHaveText("31 m");
  await action(page, "Redo").click();
  await expect(replacementOption).toHaveCount(0);
  await expect(page.locator("#fallbackCanvas")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  expect(errors).toEqual([]);
});
