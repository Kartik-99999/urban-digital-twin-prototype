import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { openScene, screenshot } from "./runtime.mjs";

test.use({ video: "on" });

test("review a verified drainage comparison and inspect roads on the same baseline", async ({ page }, info) => {
  const errors = await openScene(page, "cesium", { solverOrigin: "http://127.0.0.1:8787" });
  const posts = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/cases") posts.push(request.url());
  });

  await screenshot(page, info, "01-chennai-context");
  await page.getByRole("button", { name: "Plan drainage" }).click();
  const planning = page.getByRole("dialog", { name: "Plan drainage" });
  await planning.getByLabel("Describe a synthetic drainage experiment")
    .fill("Simulate 150 mm of uniform rainfall over three hours and compare blocking central-crossing.");
  await planning.getByRole("button", { name: "Review experiment" }).click();
  await expect(planning.locator("#planningCases li")).toHaveCount(2);
  await expect(planning.locator("#planningReviewForcing")).toContainText("150 mm over 180 minutes");
  expect(posts).toEqual([]);
  await screenshot(page, info, "02-reviewed-inputs");
  await planning.getByRole("button", { name: "Confirm experiment" }).click();
  await expect(planning.getByRole("status")).toHaveAttribute("data-status", "verified");
  await expect(planning.locator("#planningOutcomes")).toContainText("precomputed");
  await screenshot(page, info, "03-comparison");
  await planning.getByRole("button", { name: "View final water field" }).last().click();
  await expect(page.locator("#planningPreview")).toContainText("final saved frame");
  await screenshot(page, info, "04-alternative-flood-field");
  await page.getByRole("button", { name: "Return to results" }).click();

  const downloadEvent = page.waitForEvent("download");
  await planning.getByRole("button", { name: "Export experiment record" }).click();
  const exportPath = info.outputPath("verified-planning-experiment.json");
  await (await downloadEvent).saveAs(exportPath);
  const evidence = JSON.parse(await readFile(exportPath, "utf8"));
  const baseline = evidence.outcomes.find(({ id }) => id === "baseline").result;
  expect(baseline.producer.source).toBe("precomputed");
  expect(baseline.resultSha256).toMatch(/^sha256:[a-f0-9]{64}$/);
  await planning.getByRole("button", { name: "Close drainage planning" }).click();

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
  await expect(roads.locator("#roadExposureSource")).toContainText(baseline.resultSha256);
  await expect(roads.locator("#roadExposureSource")).toContainText("T+10800 s");
  await roads.getByLabel("Start point").selectOption("b:way/1177893279:2:start");
  await roads.getByLabel("Destination").selectOption("v:80.2649227,13.0745248");
  await roads.getByRole("button", { name: "Compare routes" }).click();
  await expect(roads.locator("#roadExposureResult")).toContainText("344.8 m");
  await roads.screenshot({ path: info.outputPath("05-pinned-baseline-road-evidence.png") });
  expect(posts).toEqual([]);
  expect(errors).toEqual([]);
});
