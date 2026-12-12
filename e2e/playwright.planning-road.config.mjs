import { defineConfig } from "@playwright/test";
import standard from "./playwright.config.mjs";

export default defineConfig({ ...standard, testMatch: "**/planning-road.demo.mjs" });
