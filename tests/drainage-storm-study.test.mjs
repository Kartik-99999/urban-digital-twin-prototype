import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildDrainageAlternative } from "../benchmarks/anuga/evaluate-drainage-options.mjs";
import { analyzeStormSensitivity, buildStormAlternative } from "../benchmarks/anuga/drainage-storm-study.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const storms = ["uniform-120", "uniform-150", "early-burst-120"];
const options = ["baseline", "west", "center", "east"];
const placements = [null, { eastM: -36, northM: -52, cellIndex: 299 }, { eastM: -4, northM: -52, cellIndex: 303 },
  { eastM: 28, northM: -52, cellIndex: 307 }];
const hash = (label) => "sha256:" + createHash("sha256").update(label).digest("hex");
const byId = (a, b) => a.id.localeCompare(b.id);

test("each registered storm changes only the declared rainfall and holds all four interventions fixed", async () => {
  const cases = [];
  const original = await Promise.all(options.map(buildDrainageAlternative));
  for (const [stormIndex, storm] of storms.entries()) {
    const choices = await Promise.all(options.map((option) => buildStormAlternative(storm, option)));
    const baseline = choices[0].input;
    const weights = stormIndex === 2 ? [3, 2.2, 1.5, 0.9, 0.55, 0.35] : [1, 1, 1, 1, 1, 1];
    for (const [index, { input, intervention }] of choices.entries()) {
      cases.push(input);
      assert.deepEqual(input.keyInputs.rainfall.hyetograph_interval_weights, weights);
      assert.equal(input.rainfall.totalMm, stormIndex === 1 ? 150 : 120);
      assert.equal(input.rainfall.spatialDistribution, "uniform");
      assert.equal(input.rainfall.durationSeconds, 10_800);
      assert.deepEqual(input.rainfall, baseline.rainfall);
      assert.deepEqual(input.grid, baseline.grid);
      assert.equal(input.grid.gridFingerprint, original[0].input.grid.gridFingerprint);
      assert.equal(input.boundary, baseline.boundary);
      assert.deepEqual(input.output, { intervalSeconds: 300, finalTimeSeconds: 10_800 });
      assert.equal(input.parentCaseId, index === 0 ? null : baseline.caseId);
      assert.deepEqual(intervention, index === 0 ? null : { id: "custom-virtual-1", capacityM3s: 0.012, ...placements[index] });
      assert.deepEqual(input.inlets.filter(({ id }) => id !== intervention?.id).sort(byId), [...baseline.inlets].sort(byId));
      assert.equal(input.inlets.length, baseline.inlets.length + Number(index !== 0));
      if (stormIndex === 0) assert.deepEqual(input, original[index].input);
    }
    assert.deepEqual(baseline.rainfall.intervals.map(({ endSeconds }) => endSeconds), [1800, 3600, 5400, 7200, 9000, 10800]);
    assert.ok(Math.abs(baseline.rainfall.intervals.reduce((sum, { depthMm }) => sum + depthMm, 0) - baseline.rainfall.totalMm) < 1e-10);
  }
  assert.equal(new Set(cases.map(({ solverCaseKey }) => solverCaseKey)).size, 12);
  await assert.rejects(buildStormAlternative("unregistered", "west"), /registered storm and drainage option/);
  await assert.rejects(buildStormAlternative("uniform-120", "unknown"), /registered storm and drainage option/);
});

test("the named archived 150 mm baseline binds to the validated case file and verified result", async () => {
  const { input } = await buildStormAlternative("uniform-150", "baseline");
  const caseName = "baseline-150mm-3h-uniform";
  const casePath = "benchmarks/anuga/pilot-cases/" + caseName + ".json";
  const resultPath = "data/solver-results/anuga-pilot/" + caseName + ".json";
  const raw = await readFile(new URL("../" + casePath, import.meta.url));
  const saved = JSON.parse(raw);
  assert.equal(input.caseId, saved.caseId);
  assert.equal(input.solverCaseKey, saved.solverCaseKey);
  assert.deepEqual(input.inlets, saved.inlets);
  assert.deepEqual(input.rainfall, saved.rainfall);
  const program = [
    "from pathlib import Path",
    "import sys",
    "from services.solver.case_validation import PilotCaseValidator, json_object",
    "from services.solver.jobs import verify_result",
    "case, result = (Path(path).read_bytes() for path in sys.argv[1:])",
    "assert PilotCaseValidator().validate(case)['caseId'] != json_object(case)['caseId']",
    "verify_result(result, json_object(case), case, expected_refinement=2)",
  ].join("\n");
  const check = spawnSync(process.env.ANUGA_PYTHON || "python3", ["-c", program, casePath, resultPath], {
    cwd: root, encoding: "utf8", timeout: 20_000,
  });
  assert.equal(check.status, 0, check.error?.message ?? check.stderr);
});

function rows() {
  const storage = [[100, 98, 97, 96], [100, 98, 96, 97], [100, 98, 96, 96]];
  const area = [[128, 64, 64, 64], [128, 64, 64, 64], [0, 0, 0, 0]];
  const depth = [[0.1, 0.09, 0.08, 0.08], [0.1, 0.09, 0.08, 0.07], [0.1, 0.09, 0.08, 0.08]];
  return storms.flatMap((stormId, stormIndex) => options.map((option, index) => ({
    stormId, option, refinement: 2, intervention: placements[index], caseKey: hash(stormId + option),
    resultSha256: hash("result " + stormId + option), gridFingerprint: hash("grid"),
    solver: { solver: "ANUGA", solverVersion: "4.2.0", flowAlgorithm: "DE0", pythonVersion: "3.12.14",
      numpyVersion: "2.5.5", platform: "Linux-6.14-azure-x86_64-with-glibc2.39", refinement: 2, triangles: 16_384 },
    metrics: {
      finalStorageM3: storage[stormIndex][index], finalInundatedAreaM2: area[stormIndex][index],
      finalProbeDepthM: depth[stormIndex][index], finalInletCaptureM3: 10 + index, finalResidualM3: 0,
    },
  })));
}

test("compare preserves exact frontiers, relative changes, ties and rank reversals", () => {
  const result = analyzeStormSensitivity(rows().reverse());
  assert.deepEqual(result.storms.map(({ nondominated }) => nondominated), [["east"], ["center", "east"], ["center", "east"]]);
  assert.equal(result.stableFrontier, false);
  const [uniform, , early] = result.storms;
  const east = uniform.options[3];
  assert.equal(east.deltaFromBaseline.finalStorageM3, -4);
  assert.equal(east.relativeObjectiveChangePercent.finalStorageM3, -4);
  assert.equal(east.deltaFromBaseline.finalInletCaptureM3, 3);
  assert.equal(early.options[3].relativeObjectiveChangePercent.finalInundatedAreaM2, null);
  assert.equal(early.options[2].exactObjectiveRanks.finalStorageM3, early.options[3].exactObjectiveRanks.finalStorageM3);
  const pair = result.pairwise.find(({ first, second }) => first === "center" && second === "east");
  assert.deepEqual(pair.objectives.finalStorageM3, {
    values: storms.map((stormId, index) => ({ stormId, firstMinusSecond: [1, -1, 0][index] })),
    minimum: -1, maximum: 1, reversesSign: true,
  });
  assert.equal(pair.objectives.finalProbeDepthM.reversesSign, false);
});

test("comparison rejects missing pairs, grid or runtime drift, and altered interventions", () => {
  assert.throws(() => analyzeStormSensitivity(rows().slice(1)), /twelve/);
  const duplicate = rows();
  duplicate[4].option = "west";
  duplicate[4].intervention = placements[1];
  assert.throws(() => analyzeStormSensitivity(duplicate), /storm and option pair/);
  const reusedDigest = rows();
  reusedDigest[4].resultSha256 = reusedDigest[0].resultSha256;
  assert.throws(() => analyzeStormSensitivity(reusedDigest), /distinct verified case and result/);
  const changedGrid = rows();
  changedGrid[4].gridFingerprint = hash("other grid");
  assert.throws(() => analyzeStormSensitivity(changedGrid), /same grid/);
  const wrongRuntime = rows();
  wrongRuntime[4].solver.platform = "macOS-26.5-arm64";
  assert.throws(() => analyzeStormSensitivity(wrongRuntime), /pinned Linux/);
  const moved = rows();
  moved[5].intervention = placements[2];
  assert.throws(() => analyzeStormSensitivity(moved), /keep its intervention/);
  const unbalanced = rows();
  unbalanced[0].metrics.finalResidualM3 = -0.01;
  assert.throws(() => analyzeStormSensitivity(unbalanced), /volume evidence/);
});
