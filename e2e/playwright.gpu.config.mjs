// Opt-in rendering measurements on the local machine's GPU, compared with
// SwiftShader on the same host. Hosted CI runners have no GPU, so this is not
// part of `npm test`. Run: npx playwright test -c playwright.gpu.config.mjs
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.perf.mjs",
  workers: 1,
  timeout: 240_000,
  expect: { timeout: 30_000 },
  use: {
    baseURL: "http://127.0.0.1:4179",
    viewport: { width: 1280, height: 800 },
    // Motion stays on: flow tracers and camera transitions are part of the measurement.
    contextOptions: { reducedMotion: "no-preference" },
  },
  projects: [
    { name: "gpu-angle-metal", use: { launchOptions: { args: ["--use-angle=metal", "--ignore-gpu-blocklist", "--enable-gpu"] } } },
    { name: "swiftshader", use: { launchOptions: { args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } } },
  ],
  webServer: {
    command: "python3 -m http.server 4179 --bind 127.0.0.1 --directory ..",
    url: "http://127.0.0.1:4179",
    reuseExistingServer: false,
    stderr: "ignore",
  },
});
