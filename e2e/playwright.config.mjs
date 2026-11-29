import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.spec.mjs",
  workers: 1,
  timeout: 150_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: "http://127.0.0.1:4179",
    viewport: { width: 1280, height: 800 },
    // Playwright Test has no top-level reducedMotion option; it must be a context option.
    contextOptions: { reducedMotion: "reduce" },
    screenshot: "only-on-failure",
    launchOptions: {
      args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    },
  },
  webServer: {
    command: "python3 -m http.server 4179 --bind 127.0.0.1 --directory ..",
    url: "http://127.0.0.1:4179",
    reuseExistingServer: false,
    stderr: "ignore",
  },
});
