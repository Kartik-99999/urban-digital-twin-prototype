import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { analyzeMeshSensitivity } from "../benchmarks/anuga/robust-drainage-study.mjs";

const key = (label) => "sha256:" + createHash("sha256").update(label).digest("hex");

function inputs() {
  return [1, 2, 4].flatMap((refinement) => ["baseline", "west", "center", "east"].map((option, index) => {
    const order = option === "east" && refinement === 4 ? 1 : index;
    return {
      option, refinement, caseKey: key(option), resultSha256: key(option + refinement), gridFingerprint: key("grid"),
      solver: { pythonVersion: "3.12.14", numpyVersion: "2.5.5" },
      metrics: {
        finalStorageM3: 100 - order, finalInundatedAreaM2: 128 - order,
        finalProbeDepthM: 0.08 - order * 0.001,
        finalInletCaptureM3: 10 + order, finalResidualM3: 0,
      },
    };
  }));
}

test("the bounded study reports rank changes, pairwise signs and observed numerical spread", () => {
  const result = analyzeMeshSensitivity(inputs());
  assert.deepEqual(result.meshes.map(({ nondominated }) => nondominated), [["east"], ["east"], ["center"]]);
  assert.equal(result.stableFrontier, false);
  const pair = result.pairwise.find(({ first, second }) => first === "center" && second === "east");
  assert.deepEqual(pair.objectives.finalStorageM3.values.map(({ firstMinusSecond }) => firstMinusSecond), [1, 1, -1]);
  assert.equal(pair.objectives.finalStorageM3.reversesSign, true);
  assert.equal(result.optionSpreads.find(({ option }) => option === "east").objectives.finalStorageM3.spread, 2);
  assert.equal(result.meshes[2].options[2].deltaFromBaseline.finalStorageM3, -2);
});

test("the study rejects missing, mismatched and reused case or result identities", () => {
  assert.throws(() => analyzeMeshSensitivity(inputs().slice(1)), /twelve/);
  const wrongCase = inputs();
  wrongCase[5].caseKey = key("changed storm");
  assert.throws(() => analyzeMeshSensitivity(wrongCase), /physics case identity/);
  const duplicate = inputs();
  duplicate[9].resultSha256 = duplicate[5].resultSha256;
  assert.throws(() => analyzeMeshSensitivity(duplicate), /unique option and resolution/);
  const inconsistent = inputs();
  inconsistent[9].gridFingerprint = key("other grid");
  assert.throws(() => analyzeMeshSensitivity(inconsistent), /declared grid/);
  const runtimeDrift = inputs();
  runtimeDrift[9].solver.numpyVersion = "2.5.4";
  assert.throws(() => analyzeMeshSensitivity(runtimeDrift), /Runtime versions differ/);
});
