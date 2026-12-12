import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  ANUGA_OBSTRUCTION_ASSET_ID,
  createObstructionExperimentWorkspace,
  prepareObstructionExperiment,
} from "../benchmarks/anuga/obstruction-adapter.mjs";
import { createBuildingFootprints } from "../src/map-scene.js";
import { canonicalJson } from "../src/scenario.js";
import { VisualEditHistory } from "../src/visual-edit-history.js";

const id = ANUGA_OBSTRUCTION_ASSET_ID;
const ringM = [[-10, -33], [8, -33], [8, -17], [-10, -17]];
const cli = fileURLToPath(new URL("../scripts/prepare-anuga-obstruction-experiment.mjs", import.meta.url));

function newHistory() {
  return new VisualEditHistory(createBuildingFootprints());
}

function demolish(history, assetId = id) {
  history.previewDemolition(assetId);
  history.commitPreview();
}

function hash(value) {
  return "sha256:" + createHash("sha256").update(canonicalJson(value)).digest("hex");
}

test("converts the verified original into an exact reflective hole and a matched demolition case", async () => {
  const workspace = await createObstructionExperimentWorkspace(id);
  const replay = newHistory();
  const before = await replay.importArtifact(workspace);
  const output = await prepareObstructionExperiment(workspace, id);
  const { original, proposal } = output.cases;
  assert.equal(output.format, "urban-anuga-obstruction-experiment");
  assert.equal(output.version, 1);
  assert.equal(output.sourceClassification, "synthetic-experiment");
  assert.equal(output.lineage.baselineFingerprint, JSON.parse(workspace).baselineFingerprint);
  assert.equal(output.lineage.appliedHeadCommandId, "edit-1-1");
  assert.deepEqual(output.intervention, {
    type: "demolish-building",
    assetId: id,
    originalFootprintM: ringM,
    modifiedFootprintM: null,
  });
  assert.equal(original.inputs.horizontalFrame.id, "LOCAL:WGS84-ENU");
  assert.deepEqual(original.inputs.horizontalFrame.anchorWgs84,
    { longitudeDeg: 80.265, latitudeDeg: 13.075, ellipsoidHeightM: 0 });
  assert.equal(original.inputs.verticalDatum, "unknown-relative-synthetic");
  assert.deepEqual(original.inputs.reflectiveHolesM, [ringM]);
  assert.deepEqual(proposal.inputs, { ...original.inputs, reflectiveHolesM: [] });
  assert.equal(original.expectedActiveAreaM2, 2592);
  assert.equal(proposal.expectedActiveAreaM2, 2880);
  assert.equal(original.physicsFingerprint, hash(original.inputs));
  assert.equal(proposal.physicsFingerprint, hash(proposal.inputs));
  assert.notEqual(original.physicsFingerprint, proposal.physicsFingerprint);
  assert.deepEqual(original.inputs.numerics.maximumTriangleAreasM2, [4, 1, 0.25]);
  assert.deepEqual(original.inputs.commonSupportExclusionsM, [ringM]);
  assert.deepEqual(original.inputs.rainfall, {
    intensityMmHr: 60, durationSeconds: 1800,
    supportRingM: [[-21, 8], [19, 8], [19, 18], [-21, 18]],
  });
  assert.equal(output.verification.expectedRainVolumeM3, 12);
  assert.equal(output.verification.expectedRainAreaM2, 400);
  assert.deepEqual(replay.snapshot().baseline, before.baseline);
  assert.equal(await replay.exportArtifact(), workspace);
});

test("physically equivalent demolitions on independently edited branches have the same physics identity", async () => {
  const history = newHistory();
  const child = history.fork("Independent option");
  demolish(history);
  const first = await prepareObstructionExperiment(await history.exportArtifact(), id);
  history.switchBranch("branch-1");
  demolish(history);
  const second = await prepareObstructionExperiment(await history.exportArtifact(), id);
  assert.equal(first.lineage.activeBranchId, child);
  assert.notEqual(first.lineage.appliedProposalFingerprint, second.lineage.appliedProposalFingerprint);
  assert.deepEqual(first.cases, second.cases);
});

test("the analytical forcing and fixed probes use common ground support", async () => {
  const workspace = await createObstructionExperimentWorkspace(id);
  const output = await prepareObstructionExperiment(workspace, id);
  const { inputs, expectedActiveAreaM2 } = output.cases.original;
  const signedArea = (ring) => ring.reduce((sum, [x, y], index) => {
    const [nextX, nextY] = ring[(index + 1) % ring.length];
    return sum + x * nextY - nextX * y;
  }, 0) / 2;
  const [hole] = inputs.reflectiveHolesM;
  const outerArea = signedArea(inputs.outerBoundaryRingM);
  assert.equal(signedArea(hole), 288);
  assert.equal(outerArea - signedArea(hole), expectedActiveAreaM2);
  assert.equal(signedArea(inputs.rainfall.supportRingM), output.verification.expectedRainAreaM2);
  const [west, south] = hole[0];
  const [east, north] = hole[2];
  const clearance = output.verification.minimumProbeClearanceM;
  for (const { pointM: [x, y] } of output.verification.exteriorProbes) {
    assert(x > -21 && x < 19 && y > -54 && y < 18);
    assert(west - x >= clearance || x - east >= clearance || south - y >= clearance || y - north >= clearance);
  }
  assert(Object.isFrozen(hole[0]));
  assert(Object.isFrozen(inputs.horizontalFrame.anchorWgs84));
});

test("the active prefix alone determines physical candidate and redo entries are inert", async () => {
  const history = newHistory();
  const originalWorkspace = await history.exportArtifact();
  const baseline = await prepareObstructionExperiment(originalWorkspace, id);
  demolish(history);
  history.undo();
  const undoWorkspace = await history.exportArtifact();
  const undone = await prepareObstructionExperiment(undoWorkspace, id);
  assert.equal(undone.intervention.type, "unchanged-original");
  assert.deepEqual(undone.intervention.modifiedFootprintM, ringM);
  assert.deepEqual(undone.cases.original, undone.cases.proposal);
  assert.deepEqual(undone.cases, baseline.cases);
  assert.deepEqual(undone.lineage.appliedProposalFingerprint, baseline.lineage.appliedProposalFingerprint);
  assert.notEqual(undone.lineage.workspaceFingerprint, baseline.lineage.workspaceFingerprint);
});

test("rejects unsupported applied interventions and out-of-fixture asset selection", async () => {
  const baseline = await newHistory().exportArtifact();
  await assert.rejects(prepareObstructionExperiment(baseline, "synthetic-building-13"), /eligib/i);
  await assert.rejects(prepareObstructionExperiment(baseline, "osm-way-14"), /eligib/i);

  const height = newHistory();
  height.previewHeight(id, 42);
  height.commitPreview();
  await assert.rejects(prepareObstructionExperiment(await height.exportArtifact(), id), /applied.*demolition/i);
  height.undo();
  assert.equal((await prepareObstructionExperiment(await height.exportArtifact(), id)).intervention.type,
    "unchanged-original");

  const construction = newHistory();
  construction.previewConstruction({ eastM: 0, northM: 0, widthM: 3, lengthM: 4, rotationDeg: 0, heightM: 9 });
  construction.commitPreview();
  await assert.rejects(prepareObstructionExperiment(await construction.exportArtifact(), id), /applied.*demolition/i);

  const other = newHistory();
  demolish(other, "synthetic-building-13");
  await assert.rejects(prepareObstructionExperiment(await other.exportArtifact(), id), /applied.*demolition/i);
  demolish(other);
  await assert.rejects(prepareObstructionExperiment(await other.exportArtifact(), id), /applied.*demolition/i);
});

test("rejects rehashed impossible geometry and does not trust another synthetic baseline", async () => {
  const document = JSON.parse(await createObstructionExperimentWorkspace(id));
  document.branches[0].commands[0].previousGeometry.widthM += 1;
  const { fingerprint, ...payload } = document;
  await assert.rejects(prepareObstructionExperiment(JSON.stringify({ ...payload, fingerprint: hash(payload) }), id),
    /prior geometry/i);

  const buildings = createBuildingFootprints();
  buildings[14].heightM += 1;
  const otherBaseline = await new VisualEditHistory(buildings).exportArtifact();
  await assert.rejects(prepareObstructionExperiment(otherBaseline, id), /different synthetic building baseline/i);
});

test("exports identical fixture and portable workspace JSON through the offline command", async (t) => {
  const json = execFileSync(process.execPath, [cli, "--asset", id, "--fixture"], { encoding: "utf8" });
  const workspace = await createObstructionExperimentWorkspace(id);
  assert.equal(json, JSON.stringify(await prepareObstructionExperiment(workspace, id), null, 2) + "\n");
  const directory = await mkdtemp(join(tmpdir(), "urban-anuga-obstruction-"));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const path = join(directory, "normal-editor-export-v3.json");
  await writeFile(path, workspace);
  assert.equal(execFileSync(process.execPath, [cli, "--asset", id, "--workspace", path], { encoding: "utf8" }), json);
  await writeFile(path, " ".repeat(4 * 256 * 1024 + 1));
  const tooLarge = spawnSync(process.execPath, [cli, "--asset", id, "--workspace", path], { encoding: "utf8" });
  assert.equal(tooLarge.status, 1);
  assert.equal(tooLarge.stdout, "");
  assert.match(tooLarge.stderr, /bounded regular file/);
  const invalid = spawnSync(process.execPath, [cli, "--asset", id], { encoding: "utf8" });
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stdout, "");
  assert.match(invalid.stderr, /--fixture or --workspace/);
});
