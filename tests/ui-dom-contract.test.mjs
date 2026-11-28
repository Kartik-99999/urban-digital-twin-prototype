import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

test("every DOM ID queried by browser entrypoints exists in index.html", async () => {
  const html = await fs.readFile(path.join(ROOT, "index.html"), "utf8");
  const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]));

  const appSource = await fs.readFile(path.join(ROOT, "src/app.js"), "utf8");
  const appIds = [...appSource.matchAll(/\$\("#([A-Za-z0-9_-]+)/g)].map((match) => match[1]);
  assert.ok(appIds.length > 50);
  for (const id of appIds) {
    assert.ok(htmlIds.has(id), `index.html is missing #${id} referenced by src/app.js`);
  }

  const georefSource = await fs.readFile(path.join(ROOT, "src/page-georeferencing-ui.js"), "utf8");
  const georefIds = [...georefSource.matchAll(/element\(root,\s*"([A-Za-z0-9_-]+)"\)/g)].map((match) => match[1]);
  assert.ok(georefIds.length > 10);
  for (const id of georefIds) {
    assert.ok(htmlIds.has(id), `index.html is missing #${id} referenced by src/page-georeferencing-ui.js`);
  }
});

test("all static ES module imports in src/ resolve to existing files", async () => {
  const srcDir = path.join(ROOT, "src");
  const files = (await fs.readdir(srcDir)).filter((name) => name.endsWith(".js"));
  for (const file of files) {
    const fullPath = path.join(srcDir, file);
    const content = await fs.readFile(fullPath, "utf8");
    const imports = [...content.matchAll(/from\s+["'](\.[^"']+)["']/g)].map((match) => match[1]);
    for (const specifier of imports) {
      const target = path.resolve(srcDir, specifier);
      await assert.doesNotReject(() => fs.access(target), `${file} imports missing module ${specifier}`);
    }
  }
});
