import test from "node:test";
import assert from "node:assert/strict";
import { screenExcavationWithContext } from "../src/excavation-screening.js";
import { MAX_EXCAVATION_ALTERNATIVES, addExcavationAlternative, alternativeLabel, formatModelTime, summarizeExcavationAlternative } from "../src/excavation-alternatives.js";
import { createSyntheticDrains, createSyntheticGrid } from "../src/model.js";
import { runRainfallScenario } from "../src/scenario.js";
import { createSyntheticRenderResult } from "../src/simulation-result.js";

test("alternatives keep screening counts separate and carry no score", () => {
  const across = { x: 20, y: 18, lengthM: 30, widthM: 1.5, depthM: 2, angleDeg: 90 };
  const shallow = { x: 20, y: 18, lengthM: 30, widthM: 1.5, depthM: 0.3, angleDeg: 90 };
  const a = summarizeExcavationAlternative(across, screenExcavationWithContext(across), { label: "Option A" });
  const b = summarizeExcavationAlternative(shallow, screenExcavationWithContext(shallow), { label: "Option B" });
  assert.ok(a.syntheticUtilitiesIntersected.length > 0, "a 2 m cut across the storm drain and sewer corridor intersects synthetic lines");
  assert.equal(b.syntheticUtilitiesIntersected.length, 0, "a 0.3 m cut stays above every synthetic utility top");
  assert.equal(b.status === "no-recorded-conflict" || b.status === "nearby", true);
  assert.equal(a.volumeM3, 90);
  assert.equal(a.unmappedInfrastructure, "unknown");
  for (const key of Object.keys(a)) assert.ok(!/score|risk|safe/i.test(key), `no derived score field: ${key}`);
  assert.ok(Object.isFrozen(a));
});

test("the comparison keeps the four most recent alternatives", () => {
  const dims = { x: 0, y: 0, lengthM: 4, widthM: 1, depthM: 1, angleDeg: 0 };
  const screening = screenExcavationWithContext(dims);
  let list = Object.freeze([]);
  for (let index = 0; index < MAX_EXCAVATION_ALTERNATIVES + 2; index += 1) {
    list = addExcavationAlternative(list, summarizeExcavationAlternative(dims, screening, { label: `Option ${index}` }));
  }
  assert.equal(list.length, MAX_EXCAVATION_ALTERNATIVES);
  assert.deepEqual(list.map((item) => item.label), ["Option 2", "Option 3", "Option 4", "Option 5"]);
  assert.throws(() => summarizeExcavationAlternative(dims, null), TypeError);
});

test("labels keep counting past the four kept alternatives", () => {
  assert.deepEqual([1, 2, 5, 6, 26, 27, 28, 52, 53].map(alternativeLabel),
    ["Option A", "Option B", "Option E", "Option F", "Option Z", "Option AA", "Option AB", "Option AZ", "Option BA"]);
  assert.throws(() => alternativeLabel(0), RangeError);
  assert.equal(formatModelTime(10800), "T+03:00");
  assert.equal(formatModelTime(300), "T+00:05");
  assert.equal(formatModelTime(null), "time unknown");
});

test("an alternative names the run, producer and frame its ponding came from", async () => {
  const dims = { x: 0, y: 0, lengthM: 30, widthM: 4, depthM: 1, angleDeg: 0 };
  const noRun = summarizeExcavationAlternative(dims, screenExcavationWithContext(dims), { label: "Option A" });
  assert.equal(noRun.pondingState, "no-run");
  assert.equal(noRun.waterSource, null);
  assert.equal(noRun.modeledPondingM, null);

  const cells = createSyntheticGrid();
  const { output, manifest } = await runRainfallScenario({
    scenarioName: "Fixture storm", rainfallMm: 150, durationHours: 3, cells, drains: createSyntheticDrains(false),
  });
  const result = createSyntheticRenderResult(output, manifest, { cells });
  const frameIndex = result.frames.length - 1;
  const screening = screenExcavationWithContext(dims, { simulationRenderResult: result, frameIndex });
  const alt = summarizeExcavationAlternative(dims, screening, {
    label: "Option B", producerLabel: "screening model", timeSeconds: result.frames[frameIndex].timeSeconds,
  });
  assert.ok(["advisory", "below-advisory"].includes(alt.pondingState));
  assert.equal(alt.modeledPondingM === null, alt.pondingState !== "advisory");
  assert.deepEqual({ ...alt.waterSource }, {
    producerLabel: "screening model", runLabel: manifest.runId.slice(-8).toUpperCase(), timeLabel: "T+03:00",
  });
  assert.ok(Object.isFrozen(alt.waterSource));
});
