import { expect } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const cesiumPackage = require("cesium/package.json");
const build = join(dirname(require.resolve("cesium/package.json")), "Build/Cesium");
const release = cesiumPackage.version.replace(/\.0$/, "");
const origin = `https://cesium.com/downloads/cesiumjs/releases/${release}/Build/Cesium/`;
const clearPixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg==", "base64");

export async function openScene(page, renderer, { solverOrigin } = {}) {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  // Use the version from the actual page. A stale test dependency must fail.
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  expect(html).toContain(`src="${origin}Cesium.js"`);
  await page.route("**/*", async route => {
    const url = route.request().url();
    if (url.startsWith("http://127.0.0.1:4179/")) return route.continue();
    if (solverOrigin && url.startsWith(solverOrigin + "/cases")) return route.continue();
    if (url.startsWith(origin)) {
      if (renderer === "fallback") return route.abort();
      const file = new URL(url).pathname.slice(new URL(origin).pathname.length);
      return route.fulfill({ path: join(build, file), headers: { "Access-Control-Allow-Origin": "*" } });
    }
    if (url.startsWith("https://tile.openstreetmap.org/")) {
      return route.fulfill({ contentType: "image/png", body: clearPixel, headers: { "Access-Control-Allow-Origin": "*" } });
    }
    // All other outbound requests, including optional font styles, are disabled.
    return route.abort();
  });
  const options = new URLSearchParams({ renderMetrics: "1" });
  if (solverOrigin) {
    options.set("solver", solverOrigin);
    options.set("producer", "solver");
  }
  await page.goto(`/?${options}`);
  if (renderer === "cesium") {
    await expect(page.locator("#streetMode")).toBeEnabled();
    await expect(page.locator("#fallbackCanvas")).toBeHidden();
    await expect.poll(() => page.evaluate(() => window.__urbanTwinRenderMetrics?.totalPasses || 0)).toBeGreaterThan(2);
  } else {
    await expect(page.locator("#fallbackCanvas")).toBeVisible();
    await expect(page.locator("#streetMode")).toBeDisabled();
  }
  return errors;
}

export async function screenshot(page, info, name) {
  await page.screenshot({ path: info.outputPath(name + ".png"), animations: "disabled" });
}

export async function saveJson(info, name, data) {
  await writeFile(info.outputPath(name + ".json"), JSON.stringify(data, null, 2) + "\n");
}
