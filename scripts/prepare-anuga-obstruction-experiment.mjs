#!/usr/bin/env node
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { parseArgs } from "node:util";
import {
  createObstructionExperimentWorkspace,
  prepareObstructionExperiment,
} from "../benchmarks/anuga/obstruction-adapter.mjs";
import { VISUAL_EDIT_LIMITS } from "../src/visual-edit-history.js";

async function readWorkspace(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    const byteLimit = 4 * VISUAL_EDIT_LIMITS.maxArtifactChars;
    if (!stat.isFile() || stat.size > byteLimit) {
      throw new Error("Workspace must be a bounded regular file.");
    }
    const chunks = [];
    let bytes = 0;
    for await (const chunk of file.createReadStream({ autoClose: false, end: byteLimit })) {
      bytes += chunk.length;
      if (bytes > byteLimit) throw new Error("Workspace exceeds the import size limit.");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, bytes).toString("utf8");
  } finally {
    await file.close();
  }
}

try {
  const { values } = parseArgs({
    options: {
      asset: { type: "string" },
      fixture: { type: "boolean", default: false },
      workspace: { type: "string" },
    },
  });
  if (values.fixture === Boolean(values.workspace)) {
    throw new Error("Specify exactly one source with --fixture or --workspace <path>.");
  }
  const workspace = values.fixture
    ? await createObstructionExperimentWorkspace(values.asset)
    : await readWorkspace(values.workspace);
  const experiment = await prepareObstructionExperiment(workspace, values.asset);
  process.stdout.write(JSON.stringify(experiment, null, 2) + "\n");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
