import { readdir, readFile } from "node:fs/promises";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { createSyntheticDrains, createSyntheticGrid } from "../src/model.js";
import { runRainfallScenario } from "../src/scenario.js";
import { exportScenarioBundle } from "../src/scenario-bundle.js";
import { createHydrologyEvidenceGraph } from "../src/hydrology-evidence.js";
import { createConsequenceGraph } from "../src/consequence-engine.js";
import { createSyntheticRenderResult } from "../src/simulation-result.js";

const directory = new URL("../docs/schemas/", import.meta.url);
const validator = new Ajv2020({ allErrors: true, allowUnionTypes: true });
addFormats(validator);
const contracts = new Map();
for (const filename of (await readdir(directory)).filter((name) => name.endsWith(".schema.json")).sort()) {
  const schema = JSON.parse(await readFile(new URL(filename, directory), "utf8"));
  validator.addSchema(schema);
  contracts.set(filename, schema.$id);
}
for (const id of contracts.values()) {
  validator.getSchema(id); // Compile each resource, including every local and cross-schema reference.
}
console.log(`Compiled ${contracts.size} Draft 2020-12 schemas.`);

function check(filename, value) {
  const validate = validator.getSchema(contracts.get(filename));
  if (!validate(value)) {
    throw new Error(`${filename}\n${validator.errorsText(validate.errors, { separator: "\n" })}`);
  }
}

const cells = createSyntheticGrid();
const inputs = { cells, rainfallMm: 50, durationHours: 1 };
const baseline = await runRainfallScenario({
  ...inputs,
  scenarioName: "Contract baseline",
  drains: createSyntheticDrains(false),
});
const branch = await runRainfallScenario({
  ...inputs,
  scenarioName: "Contract intervention",
  parentRunId: baseline.manifest.runId,
  drains: createSyntheticDrains(true),
  changes: [{ type: "add_virtual_drains", count: 2, provenance_status: "synthetic" }],
});
const baselineRenderResult = createSyntheticRenderResult(baseline.output, baseline.manifest, { cells });
const branchRenderResult = createSyntheticRenderResult(branch.output, branch.manifest, { cells });
for (const alternative of [null, branch]) {
  const runSet = {
    baselineRunId: baseline.manifest.runId,
    activeScenario: alternative ? "branch" : "baseline",
    baseline,
    branch: alternative,
  };
  check("scenario-bundle.schema.json", JSON.parse(await exportScenarioBundle(runSet)));
  check("hydrology-evidence-graph.schema.json", createHydrologyEvidenceGraph(runSet));
  check("consequence-graph.schema.json", createConsequenceGraph({
    ...runSet,
    baselineRenderResult,
    branchRenderResult: alternative ? branchRenderResult : null,
  }));
}
console.log("Validated emitted scenario bundles, embedded run manifests and both evidence graphs for baseline and branch.");

const intentContract = "planning-intent.schema.json";
const intent = {
  version: 1,
  type: "compareSyntheticDrainage",
  rainfall: { totalMm: 150, durationMinutes: 180, pattern: "uniform" },
  alternatives: [
    { type: "addSyntheticInlet", eastM: -36, northM: -52, capacityM3s: 0.012 },
    { type: "derateSyntheticInletGroup", group: "central-crossing", blockedFraction: 0.5 },
  ],
};
check(intentContract, intent);
const validateIntent = validator.getSchema(contracts.get(intentContract));
for (const invalid of [
  { ...intent, solver: "/tmp/worker.py" },
  { ...intent, rainfall: { ...intent.rainfall, pattern: "earlyBurst", durationMinutes: 35 } },
  { ...intent, alternatives: [{ ...intent.alternatives[0], storageM3: 0 }] },
  { ...intent, alternatives: [{ ...intent.alternatives[0], eastM: 1000 }] },
  { ...intent, alternatives: [{ ...intent.alternatives[1], group: "municipal-record" }] },
  { ...intent, alternatives: intent.alternatives.concat(intent.alternatives) },
]) {
  if (validateIntent(invalid)) throw new Error("Planning intent admitted an unsupported or unbounded request.");
}
console.log("Validated the draft planning intent and rejected six unsupported cases.");
