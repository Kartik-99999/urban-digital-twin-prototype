import assert from "node:assert/strict";
import test from "node:test";
import { buildPilotSolverCases } from "../src/pilot-solver-cases.js";
import { canonicalJson } from "../src/scenario.js";
import {
  VISUAL_EDIT_FORMAT,
  VISUAL_EDIT_LIMITS,
  VISUAL_EDIT_VERSION,
  VisualEditHistory,
  visualBuildingId,
} from "../src/visual-edit-history.js";

const FIRST = visualBuildingId(0);
const SECOND = visualBuildingId(1);
const buildings = () => [
  { x: -10, y: -15, widthM: 14, lengthM: 16, heightM: 16 },
  { x: 20, y: 25, widthM: 18, lengthM: 20, heightM: 24 },
];

function setHeight(history, assetId, heightM) {
  history.previewHeight(assetId, heightM);
  return history.commitPreview();
}

async function resign(artifact) {
  const { fingerprint, ...payload } = artifact;
  const bytes = new TextEncoder().encode(canonicalJson(payload));
  const hash = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return JSON.stringify({ ...payload, fingerprint: "sha256:" + Buffer.from(hash).toString("hex") });
}

test("the baseline is detached from the renderer and every public snapshot is immutable", () => {
  const source = buildings();
  const history = new VisualEditHistory(source);
  source[0].x = 90;
  source[1].heightM = 50;
  const baseline = history.snapshot().baseline;
  assert.equal(FIRST, "synthetic-building-0");
  assert.equal(baseline[0].x, -10);
  assert.equal(baseline[1].heightM, 24);
  assert.throws(() => { baseline[0].heightM = 60; }, TypeError);
  assert.throws(() => { baseline.push({}); }, TypeError);
  assert.throws(() => { history.snapshot().branches[0].name = "Elsewhere"; }, TypeError);
  assert.equal(history.snapshot().activeBranchName, "Option 1");
  assert.equal(source[0].heightM, 16);
});

test("preview is reversible, rounded to centimetres and excluded from committed history", () => {
  const history = new VisualEditHistory(buildings());
  assert.deepEqual(history.previewHeight(FIRST, 31.256), { assetId: FIRST, heightM: 31.26, previousHeightM: 16 });
  assert.deepEqual(history.snapshot().proposedHeights, { [FIRST]: 31.26 });
  assert.deepEqual(history.snapshot().committedHeights, {});
  assert.equal(history.snapshot().cursor, 0);
  assert.equal(history.cancelPreview(), true);
  assert.deepEqual(history.snapshot().proposedHeights, {});
  assert.equal(history.commitPreview(), null);
  assert.equal(history.previewHeight(FIRST, 16), null);

  const command = setHeight(history, FIRST, 33);
  assert.deepEqual(command, {
    id: "edit-1-1", schemaVersion: 1, type: "set-building-height", assetId: FIRST,
    previousHeightM: 16, proposedHeightM: 33, classification: "synthetic", modelImpact: "visual-only",
  });
  assert.equal(history.snapshot().preview, null);
  assert.equal(history.snapshot().baseline[0].heightM, 16);
  assert.deepEqual(history.snapshot().committedHeights, { [FIRST]: 33 });
  assert.throws(() => { command.proposedHeightM = 12; }, TypeError);
  assert.throws(() => { history.snapshot().committedHeights[FIRST] = 5; }, TypeError);
});

test("invalid proposals reject without damaging a prior valid preview", () => {
  const history = new VisualEditHistory(buildings());
  history.previewHeight(FIRST, 40);
  const snapshot = history.snapshot();
  for (const heightM of [NaN, Infinity, -Infinity, "12", {}, null, 3.99, 60.01]) {
    assert.throws(() => history.previewHeight(FIRST, heightM), /proposed height/);
    assert.deepEqual(history.snapshot(), snapshot);
  }
  for (const id of ["way/51", "synthetic-building-999", "__proto__", {}, null]) {
    assert.throws(() => history.previewHeight(id, 20), /synthetic building/);
    assert.deepEqual(history.snapshot(), snapshot);
  }
});

test("invalid baseline footprints and dimensions fail before editing", () => {
  for (const invalid of [
    { widthM: 0 }, { lengthM: NaN }, { x: 127 }, { y: -124 }, { y: "20" },
    { heightM: 10.001 }, { heightM: Infinity },
  ]) {
    assert.throws(() => new VisualEditHistory([{ ...buildings()[0], ...invalid }]), /footprint|height/);
  }
  assert.throws(() => visualBuildingId(-1), /index/);
  assert.throws(() => new VisualEditHistory(new Array(1)), /footprint/);
});

test("undo, redo and reset replay from an immutable baseline", () => {
  const history = new VisualEditHistory(buildings());
  setHeight(history, FIRST, 47);
  setHeight(history, SECOND, 22);
  setHeight(history, FIRST, 16);
  assert.deepEqual(history.snapshot().committedHeights, { [SECOND]: 22 });
  for (let attempt = 0; attempt < 4; attempt += 1) {
    history.previewHeight(SECOND, 24);
    assert.equal(history.undo(), true);
    assert.equal(history.snapshot().preview, null);
    assert.deepEqual(history.snapshot().committedHeights, { [FIRST]: 47, [SECOND]: 22 });
    assert.equal(history.redo(), true);
    assert.deepEqual(history.snapshot().committedHeights, { [SECOND]: 22 });
  }
  assert.equal(history.reset(), true);
  assert.equal(history.snapshot().canUndo, false);
  assert.equal(history.snapshot().canRedo, true);
  assert.deepEqual(history.snapshot().committedHeights, {});
  assert.equal(history.undo(), false);
  assert.equal(history.redo(), true);
  assert.deepEqual(history.snapshot().committedHeights, { [FIRST]: 47 });
});

test("a new edit after undo replaces the redo path without reusing its command ID", () => {
  const history = new VisualEditHistory(buildings());
  setHeight(history, FIRST, 34);
  const discarded = setHeight(history, FIRST, 45);
  history.undo();
  const replacement = setHeight(history, SECOND, 21);
  assert.equal(discarded.id, "edit-1-2");
  assert.equal(replacement.id, "edit-1-3");
  assert.equal(history.snapshot().canRedo, false);
  assert.equal(history.redo(), false);
  assert.deepEqual(history.snapshot().committedHeights, { [FIRST]: 34, [SECOND]: 21 });
});

test("branches copy only applied commands and subsequent changes stay isolated", () => {
  const history = new VisualEditHistory(buildings());
  const inherited = setHeight(history, FIRST, 31);
  setHeight(history, SECOND, 45);
  history.undo();
  history.previewHeight(FIRST, 48);
  const child = history.fork("Courtyard proposal");
  assert.equal(child, "branch-2");
  assert.equal(history.snapshot().activeBranchName, "Courtyard proposal");
  assert.deepEqual(history.snapshot().commands, [inherited]);
  assert.deepEqual(history.snapshot().branches[1].forkedFrom, { branchId: "branch-1", headCommandId: inherited.id });
  assert.equal(history.snapshot().preview, null);
  const improvement = setHeight(history, FIRST, 36);
  assert.equal(improvement.id, "edit-2-1");
  history.switchBranch("branch-1");
  history.redo();
  assert.deepEqual(history.snapshot().committedHeights, { [FIRST]: 31, [SECOND]: 45 });
  history.switchBranch(child);
  assert.deepEqual(history.snapshot().committedHeights, { [FIRST]: 36 });
  history.reset();
  assert.deepEqual(history.snapshot().committedHeights, {});
  history.switchBranch("branch-1");
  assert.deepEqual(history.snapshot().committedHeights, { [FIRST]: 31, [SECOND]: 45 });
});

test("the visual artifact round-trips branches, cursors, identities and replay without preserving previews", async () => {
  const editor = new VisualEditHistory(buildings());
  setHeight(editor, FIRST, 41);
  const child = editor.fork();
  setHeight(editor, FIRST, 36);
  setHeight(editor, SECOND, 25);
  editor.undo();
  editor.previewHeight(SECOND, 38);
  const bytes = await editor.exportArtifact();
  const envelope = JSON.parse(bytes);
  assert.equal(envelope.format, VISUAL_EDIT_FORMAT);
  assert.equal(envelope.version, VISUAL_EDIT_VERSION);
  assert.match(envelope.fingerprint, /^sha256:[0-9a-f]{64}$/);
  assert.match(envelope.baselineFingerprint, /^sha256:[0-9a-f]{64}$/);
  assert.notEqual(envelope.fingerprint, envelope.baselineFingerprint);

  const restored = new VisualEditHistory(buildings());
  restored.previewHeight(FIRST, 21);
  const snapshot = await restored.importArtifact(bytes);
  assert.equal(snapshot.activeBranchId, child);
  assert.equal(snapshot.preview, null);
  assert.deepEqual(snapshot.committedHeights, { [FIRST]: 36 });
  assert.equal(snapshot.cursor, 2);
  assert.equal(snapshot.commands[2].id, "edit-2-2");
  assert.equal(await restored.exportArtifact(), bytes);
  restored.redo();
  assert.deepEqual(restored.snapshot().committedHeights, { [FIRST]: 36, [SECOND]: 25 });
  restored.switchBranch("branch-1");
  assert.deepEqual(restored.snapshot().committedHeights, { [FIRST]: 41 });
});

test("replayed branches remain portable when the parent replaces the original fork history", async () => {
  const history = new VisualEditHistory(buildings());
  setHeight(history, FIRST, 28);
  const descendant = history.fork();
  history.switchBranch("branch-1");
  history.reset();
  setHeight(history, FIRST, 36);
  history.switchBranch(descendant);
  assert.deepEqual(history.snapshot().committedHeights, { [FIRST]: 28 });
  const copy = new VisualEditHistory(buildings());
  await copy.importArtifact(await history.exportArtifact());
  assert.deepEqual(copy.snapshot(), history.snapshot());
});

test("malformed, incompatible, or corrupted files preserve the entire existing workspace", async () => {
  const donor = new VisualEditHistory(buildings());
  setHeight(donor, FIRST, 25);
  const portable = await donor.exportArtifact();
  const target = new VisualEditHistory(buildings());
  setHeight(target, SECOND, 37);
  const unchanged = target.snapshot();
  for (const [mutate, reason] of [
    [(doc) => { doc.version = 2; }, /version/],
    [(doc) => { doc.format = "urban-digital-twin-scenario-bundle"; }, /format/],
    [(doc) => { doc.activeBranchId = "missing"; }, /active branch/],
    [(doc) => { doc.branches[0].name = "Altered"; }, /integrity/],
  ]) {
    const edited = JSON.parse(portable);
    mutate(edited);
    await assert.rejects(target.importArtifact(JSON.stringify(edited)), reason);
    assert.deepEqual(target.snapshot(), unchanged);
  }
  await assert.rejects(target.importArtifact("{["), /valid JSON/);
  await assert.rejects(target.importArtifact(" ".repeat(VISUAL_EDIT_LIMITS.maxArtifactChars + 1)), /import size limit/);
  const wrongBaseline = buildings();
  wrongBaseline[0].lengthM += 1;
  await assert.rejects(new VisualEditHistory(wrongBaseline).importArtifact(portable), /different synthetic building baseline/);
  assert.deepEqual(target.snapshot(), unchanged);
});

test("replay validation rejects re-signed invalid commands even in a branch's redo suffix", async () => {
  const history = new VisualEditHistory(buildings());
  setHeight(history, FIRST, 25);
  history.undo();
  const portable = await history.exportArtifact();
  const target = new VisualEditHistory(buildings());
  const unchanged = target.snapshot();
  for (const [mutate, reason] of [
    [(command) => { command.assetId = "way/42"; }, /unknown synthetic building/],
    [(command) => { command.id = "edit-9-1"; }, /does not belong/],
    [(command) => { command.id = "edit-1-2"; }, /does not belong/],
    [(command) => { command.previousHeightM = 17; }, /prior height/],
    [(command) => { command.proposedHeightM = 40.123; }, /supported precision/],
    [(command) => { command.proposedHeightM = 61; }, /proposed height/],
    [(command) => { command.modelImpact = "hydraulic"; }, /unsupported/],
    [(command) => { command.type = "move-building"; }, /unsupported/],
    [(command) => { command.classification = "surveyed"; }, /unsupported/],
    [(command) => { command.geometry = [[1, 2]]; }, /unsupported fields/],
    [(command) => { command.schemaVersion = 99; }, /unsupported/],
  ]) {
    const edited = JSON.parse(portable);
    mutate(edited.branches[0].commands[0]);
    await assert.rejects(target.importArtifact(await resign(edited)), reason);
    assert.deepEqual(target.snapshot(), unchanged);
  }
});

test("re-signed cross-branch identity conflicts and false ancestry reject", async () => {
  const history = new VisualEditHistory(buildings());
  setHeight(history, FIRST, 25);
  history.fork();
  const portable = await history.exportArtifact();
  for (const [mutate, reason] of [
    [(doc) => { doc.branches[1].commands[0].proposedHeightM = 36; }, /conflicting changes/],
    [(doc) => { doc.branches[1].forkedFrom.branchId = "branch-2"; }, /earlier branch/],
    [(doc) => { doc.branches[1].forkedFrom.headCommandId = null; }, /does not belong/],
  ]) {
    const edited = JSON.parse(portable);
    mutate(edited);
    await assert.rejects(history.importArtifact(await resign(edited)), reason);
  }
});

test("a descendant cannot inherit an ancestor command beyond its parent's fork cutoff", async () => {
  const history = new VisualEditHistory(buildings());
  setHeight(history, FIRST, 25);
  const childId = history.fork();
  setHeight(history, SECOND, 31);
  const grandchildId = history.fork();
  history.switchBranch("branch-1");
  const laterRootCommand = setHeight(history, FIRST, 38);
  const portable = await history.exportArtifact();
  const target = new VisualEditHistory(buildings());
  await target.importArtifact(portable);
  assert.deepEqual(target.switchBranch(childId).committedHeights, { [FIRST]: 25, [SECOND]: 31 });
  const original = target.switchBranch(grandchildId);

  const falseFork = JSON.parse(portable);
  falseFork.branches[2].forkedFrom.headCommandId = laterRootCommand.id;
  falseFork.branches[2].commands = [falseFork.branches[0].commands[0], laterRootCommand];
  await assert.rejects(target.importArtifact(await resign(falseFork)), /branch origin command/);
  assert.deepEqual(target.snapshot(), original);

  const falsePrefix = JSON.parse(portable);
  falsePrefix.branches[2].commands.splice(1, 0, laterRootCommand);
  falsePrefix.branches[2].cursor += 1;
  await assert.rejects(target.importArtifact(await resign(falsePrefix)), /does not belong/);
  assert.deepEqual(target.snapshot(), original);
});

test("branch and history limits reject atomically and undo permits a bounded new path", async () => {
  const history = new VisualEditHistory(buildings());
  for (let index = 0; index < VISUAL_EDIT_LIMITS.maxCommandsPerBranch; index += 1) {
    setHeight(history, FIRST, index % 2 === 0 ? 24 : 32);
  }
  history.previewHeight(FIRST, 22);
  const full = history.snapshot();
  assert.throws(() => history.commitPreview(), /history limit/);
  assert.deepEqual(history.snapshot(), full);
  history.undo();
  setHeight(history, SECOND, 27);
  assert.equal(history.snapshot().commands.length, VISUAL_EDIT_LIMITS.maxCommandsPerBranch);

  for (let index = 1; index < VISUAL_EDIT_LIMITS.maxBranches; index += 1) history.fork();
  const allBranches = history.snapshot();
  assert.throws(() => history.fork(), /branch limit/);
  assert.deepEqual(history.snapshot(), allBranches);
  const payload = JSON.parse(await history.exportArtifact());
  const restored = new VisualEditHistory(buildings());
  assert.deepEqual(await restored.importArtifact(JSON.stringify(payload)), history.snapshot());
  payload.branches[0].commands.push(payload.branches[0].commands.at(-1));
  await assert.rejects(restored.importArtifact(JSON.stringify(payload)), /history length/);
  payload.branches.push(payload.branches.at(-1));
  await assert.rejects(restored.importArtifact(JSON.stringify(payload)), /number of branches/);
});

test("imports cannot overwrite a workspace edited while cryptographic validation is pending", async () => {
  const donor = new VisualEditHistory(buildings());
  const portable = await donor.exportArtifact();
  const live = new VisualEditHistory(buildings());
  const importing = live.importArtifact(portable);
  setHeight(live, FIRST, 45);
  await assert.rejects(importing, /state changed during import/);
  assert.deepEqual(live.snapshot().committedHeights, { [FIRST]: 45 });
});

test("visual-only height commands preserve the existing physics-only case keys and grid fingerprints", async () => {
  const physicsBeforeEdit = await buildPilotSolverCases();
  const editor = new VisualEditHistory(buildings());
  setHeight(editor, FIRST, 44);
  const physicsAfterEdit = await buildPilotSolverCases();
  const keys = (cases) => cases.map(({ solverCaseKey, grid }) => [solverCaseKey, grid.gridFingerprint]);
  assert.deepEqual(keys(physicsBeforeEdit), keys(physicsAfterEdit));
  assert.equal(editor.snapshot().commands[0].modelImpact, "visual-only");
  assert.equal(editor.snapshot().committedHeights[FIRST], 44);
});
