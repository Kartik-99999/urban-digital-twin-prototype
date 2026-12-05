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
const SITE = Object.freeze({ eastM: 0, northM: 52, widthM: 8, lengthM: 12, rotationDeg: 30, heightM: 18 });
const OTHER_SITE = Object.freeze({ ...SITE, eastM: 70, northM: -40 });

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
  assert.equal(envelope.version, 1);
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
    [(doc) => { doc.version = VISUAL_EDIT_VERSION + 1; }, /version/],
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

test("visual-only height and construction commands preserve physics-only case keys and grid fingerprints", async () => {
  const physicsBeforeEdit = await buildPilotSolverCases();
  const editor = new VisualEditHistory(buildings());
  setHeight(editor, FIRST, 44);
  editor.previewConstruction(SITE);
  assert.equal(editor.commitPreview().modelImpact, "visual-only");
  const physicsAfterEdit = await buildPilotSolverCases();
  const keys = (cases) => cases.map(({ solverCaseKey, grid }) => [solverCaseKey, grid.gridFingerprint]);
  assert.deepEqual(keys(physicsBeforeEdit), keys(physicsAfterEdit));
  assert.equal(editor.snapshot().commands[0].modelImpact, "visual-only");
  assert.equal(editor.snapshot().committedHeights[FIRST], 44);
});

test("height-only history exports the exact legacy workspace artifact", async () => {
  const legacy = {
    format: VISUAL_EDIT_FORMAT,
    version: 1,
    baselineFingerprint: "sha256:5391b3fad497316e29f75ced82d56b56cde791eb4f524d54692f25265eb0f520",
    activeBranchId: "branch-1",
    branches: [{
      id: "branch-1",
      name: "Option 1",
      forkedFrom: null,
      commands: [{
        id: "edit-1-1",
        schemaVersion: 1,
        type: "set-building-height",
        assetId: FIRST,
        previousHeightM: 16,
        proposedHeightM: 25,
        classification: "synthetic",
        modelImpact: "visual-only",
      }],
      cursor: 1,
      nextCommandNumber: 2,
    }],
    fingerprint: "sha256:133533034e7c315be548a26c1e1b4ea3af6a21c175cc26f524fbf66e752f0447",
  };
  const bytes = JSON.stringify(legacy, null, 2) + "\n";
  const history = new VisualEditHistory(buildings());
  const state = await history.importArtifact(bytes);
  assert.deepEqual(state.proposedBuildings, []);
  assert.equal(state.committedHeights[FIRST], 25);
  assert.equal(await history.exportArtifact(), bytes);
});

test("construction preview is detached, frozen, optional and separate from committed geometry", () => {
  const history = new VisualEditHistory(buildings());
  const geometry = { ...SITE, widthM: 8.13 };
  assert.equal(history.previewConstruction(geometry).widthM, 8.13);
  geometry.widthM = 22;
  const view = history.snapshot();
  assert.equal(view.constructionPreview.widthM, 8.13);
  assert.deepEqual(view.proposedBuildings, []);
  assert.throws(() => { view.constructionPreview.widthM = 30; }, TypeError);
  assert.throws(() => history.previewConstruction({ ...SITE, northM: -15, eastM: -10 }), /overlaps/);
  assert.throws(() => history.previewConstruction({ ...SITE, northM: 127 }), /study domain/);
  assert.throws(() => history.previewConstruction({ ...SITE, heightM: NaN }), /Building height/);
  assert.throws(() => history.previewConstruction({ ...SITE, widthM: 8.126 }), /0.01 m increments/);
  assert.throws(() => history.previewConstruction({ ...SITE, assetId: FIRST }), /unsupported fields/);
  assert.deepEqual(history.snapshot(), view);
  assert.equal(history.cancelPreview(), true);
  assert.equal(history.snapshot().constructionPreview, null);
  assert.equal(history.commitPreview(), null);

  history.previewHeight(FIRST, 20);
  history.previewConstruction(SITE);
  assert.equal(history.snapshot().preview, null);
  history.previewHeight(FIRST, 20);
  assert.equal(history.snapshot().constructionPreview, null);
});

test("committed construction has an origin ID and replays through height edits, undo, redo and reset", () => {
  const history = new VisualEditHistory(buildings());
  const baseline = history.snapshot().baseline;
  history.previewConstruction(SITE);
  const built = history.commitPreview();
  assert.deepEqual(built, {
    id: "edit-1-1", schemaVersion: 2, type: "construct-building",
    assetId: "proposed-building-1-1", geometry: SITE,
    classification: "proposed", modelImpact: "visual-only",
  });
  const { assetId } = built;
  assert.throws(() => { built.geometry.widthM = 30; }, TypeError);
  assert.deepEqual(history.snapshot().proposedBuildings, [{ id: assetId, ...SITE }]);
  assert.deepEqual(history.snapshot().baseline, baseline);
  assert.throws(() => history.previewConstruction(SITE), /overlaps proposed-building-1-1/);
  const raised = setHeight(history, assetId, 25);
  assert.equal(raised.classification, "proposed");
  assert.equal(raised.schemaVersion, 2);
  assert.equal(raised.previousHeightM, SITE.heightM);
  assert.equal(history.snapshot().committedHeights[assetId], 25);

  history.undo();
  assert.equal(history.snapshot().committedHeights[assetId], undefined);
  history.undo();
  assert.deepEqual(history.snapshot().proposedBuildings, []);
  assert.throws(() => history.previewHeight(assetId, 44), /committed proposal/);
  history.redo();
  history.redo();
  assert.equal(history.snapshot().committedHeights[assetId], 25);
  history.reset();
  assert.deepEqual(history.snapshot().proposedBuildings, []);
  assert.equal(history.snapshot().canRedo, true);
});

test("construction occupies only its branch and replacement history creates a new origin ID", () => {
  const history = new VisualEditHistory(buildings());
  history.previewConstruction(SITE);
  const original = history.commitPreview();
  const fork = history.fork();
  history.reset();
  history.previewConstruction(SITE);
  const replacement = history.commitPreview();
  assert.equal(replacement.assetId, "proposed-building-2-1");
  assert.equal(history.snapshot().canRedo, false);
  assert.deepEqual(history.snapshot().proposedBuildings.map(({ id }) => id), [replacement.assetId]);
  history.switchBranch("branch-1");
  assert.deepEqual(history.snapshot().proposedBuildings.map(({ id }) => id), [original.assetId]);
  history.switchBranch(fork);
  assert.throws(() => history.previewHeight(original.assetId, 40), /committed proposal/);
});

test("v2 restores construction from redo and preserves immutable inherited origins", async () => {
  const history = new VisualEditHistory(buildings());
  setHeight(history, FIRST, 23);
  history.previewConstruction(SITE);
  const { assetId } = history.commitPreview();
  const fork = history.fork();
  setHeight(history, assetId, 31);
  history.previewConstruction(OTHER_SITE);
  history.commitPreview();
  history.undo();
  history.undo();
  history.previewConstruction(OTHER_SITE);
  const bytes = await history.exportArtifact();
  assert.equal(JSON.parse(bytes).version, VISUAL_EDIT_VERSION);
  const restored = new VisualEditHistory(buildings());
  const state = await restored.importArtifact(bytes);
  assert.equal(state.activeBranchId, fork);
  assert.deepEqual(state.proposedBuildings, [{ id: assetId, ...SITE }]);
  assert.equal(state.constructionPreview, null);
  assert.equal(await restored.exportArtifact(), bytes);
  restored.redo();
  assert.equal(restored.snapshot().committedHeights[assetId], 31);
  restored.redo();
  assert.equal(restored.snapshot().proposedBuildings.length, 2);
  restored.switchBranch("branch-1");
  assert.equal(restored.snapshot().committedHeights[assetId], undefined);
  assert.deepEqual(restored.snapshot().proposedBuildings, [{ id: assetId, ...SITE }]);
});

test("v2 rejects re-signed forged geometry, IDs and scientific claims in the redo tail", async () => {
  const history = new VisualEditHistory(buildings());
  history.previewConstruction(SITE);
  const { assetId } = history.commitPreview();
  history.previewConstruction(OTHER_SITE);
  history.commitPreview();
  setHeight(history, assetId, 35);
  history.reset();
  const portable = await history.exportArtifact();
  const unchanged = history.snapshot();
  for (const [mutate, reason] of [
    [(doc, command) => { doc.version = 1; }, /unsupported for this artifact version/],
    [(doc, command) => { command.schemaVersion = 1; }, /unsupported for this artifact version/],
    [(doc, command) => { command.assetId = "proposed-building-1-22"; }, /does not match its construction command/],
    [(doc, command) => { command.classification = "synthetic"; }, /classification is unsupported/],
    [(doc, command) => { command.modelImpact = "hydraulic"; }, /classification is unsupported/],
    [(doc, command) => { command.geometry.source = "survey"; }, /unsupported fields/],
    [(doc, command) => { command.geometry.rotationDeg = 390; }, /Building rotation/],
    [(doc, command) => { command.geometry.widthM = 8.123; }, /0.01 m increments/],
    [(doc, command) => { command.geometry.northM = 127; }, /study domain/],
    [(doc, command) => { doc.branches[0].commands[1].geometry = command.geometry; }, /overlaps proposed-building/],
    [(doc) => { doc.branches[0].commands[2].previousHeightM = 17; }, /prior height/],
  ]) {
    const doc = JSON.parse(portable);
    mutate(doc, doc.branches[0].commands[0]);
    await assert.rejects(history.importArtifact(await resign(doc)), reason);
    assert.deepEqual(history.snapshot(), unchanged);
  }
  await assert.rejects(history.importArtifact(portable.replace('"widthM": 8,', '"widthM": 1e999,')), /Building width/);
  await assert.rejects(history.importArtifact(portable.replace('"eastM": 0,', '"eastM": -0,')), /canonical precision and rotation/);
  assert.deepEqual(history.snapshot(), unchanged);
});

test("a re-signed proposed height command cannot target an unconstructed asset", async () => {
  const history = new VisualEditHistory(buildings());
  history.previewConstruction(SITE);
  const { assetId } = history.commitPreview();
  setHeight(history, assetId, 30);
  const crafted = JSON.parse(await history.exportArtifact());
  crafted.branches[0].commands.shift();
  crafted.branches[0].cursor = 1;
  await assert.rejects(new VisualEditHistory(buildings()).importArtifact(await resign(crafted)),
    /unsupported|unavailable proposal/);
});

test("a re-signed v2 history cannot omit an occupied footprint from a copied command's prefix", async () => {
  const history = new VisualEditHistory(buildings());
  history.previewConstruction(SITE);
  history.commitPreview();
  history.previewConstruction(OTHER_SITE);
  history.commitPreview();
  history.fork();
  history.previewConstruction({ ...SITE, eastM: -45, northM: 70 });
  history.commitPreview();
  const snapshot = history.snapshot();
  const artifact = JSON.parse(await history.exportArtifact());
  const child = artifact.branches[1];
  child.commands.shift();
  child.cursor -= 1;
  child.commands[1].geometry = SITE;
  await assert.rejects(history.importArtifact(await resign(artifact)), /conflicting replay prefixes/);
  assert.deepEqual(history.snapshot(), snapshot);
});

test("a v1 child cannot substitute an unknown inherited command when its fork head is retained", async () => {
  const history = new VisualEditHistory(buildings());
  const obsolete = setHeight(history, FIRST, 32);
  history.reset();
  setHeight(history, SECOND, 30);
  history.fork();
  const snapshot = history.snapshot();
  const artifact = JSON.parse(await history.exportArtifact());
  assert.equal(artifact.version, 1);
  artifact.branches[1].commands[0] = obsolete;
  await assert.rejects(history.importArtifact(await resign(artifact)), /inherited prefix/);
  assert.deepEqual(history.snapshot(), snapshot);
});

test("v2 branches can truncate inherited suffixes and survive replacement of a parent's old fork head", async () => {
  const history = new VisualEditHistory(buildings());
  history.previewConstruction(SITE);
  history.commitPreview();
  history.previewConstruction(OTHER_SITE);
  history.commitPreview();
  const child = history.fork();
  history.undo();
  history.previewConstruction({ ...SITE, eastM: -45, northM: 70 });
  history.commitPreview();
  const childBuildings = history.snapshot().proposedBuildings;
  const copy = new VisualEditHistory(buildings());
  assert.deepEqual(await copy.importArtifact(await history.exportArtifact()), history.snapshot());
  history.switchBranch("branch-1");
  history.undo();
  setHeight(history, FIRST, 24);
  history.switchBranch(child);
  assert.deepEqual(history.snapshot().proposedBuildings, childBuildings);
  assert.deepEqual(await copy.importArtifact(await history.exportArtifact()), history.snapshot());
});

test("a detached fork cannot omit an earlier construction still retained by its origin branch", async () => {
  const history = new VisualEditHistory(buildings());
  history.previewConstruction(SITE);
  history.commitPreview();
  history.previewConstruction(OTHER_SITE);
  history.commitPreview();
  const childId = history.fork();
  history.switchBranch("branch-1");
  history.undo();
  setHeight(history, FIRST, 24);
  history.switchBranch(childId);

  const valid = await history.exportArtifact();
  assert.deepEqual(await new VisualEditHistory(buildings()).importArtifact(valid), history.snapshot());
  const artifact = JSON.parse(valid);
  const child = artifact.branches[1];
  child.commands.shift();
  child.cursor -= 1;
  child.commands[0].geometry = SITE;
  await assert.rejects(history.importArtifact(await resign(artifact)), /retained origin prefix/);
  assert.equal(await history.exportArtifact(), valid);
});

test("a grandchild cannot claim a discarded origin its direct parent never inherited", async () => {
  const history = new VisualEditHistory(buildings());
  history.previewConstruction(SITE);
  history.commitPreview();
  history.fork("Old sibling");
  history.switchBranch("branch-1");
  history.reset();
  history.previewConstruction(OTHER_SITE);
  history.commitPreview();
  history.fork("Parent after replacement");
  history.fork("Grandchild");
  const valid = await history.exportArtifact();
  const artifact = JSON.parse(valid);
  const sibling = artifact.branches[1];
  const grandchild = artifact.branches[3];
  grandchild.forkedFrom.headCommandId = sibling.commands[0].id;
  grandchild.commands = sibling.commands;
  await assert.rejects(history.importArtifact(await resign(artifact)), /parent's inherited path/);
  assert.equal(await history.exportArtifact(), valid);
});

test("a detached command cannot acquire ancestry its origin branch never inherited", async () => {
  const history = new VisualEditHistory(buildings());
  history.previewConstruction(SITE);
  history.commitPreview();
  history.fork("Old sibling");
  history.switchBranch("branch-1");
  history.reset();
  history.previewConstruction(OTHER_SITE);
  history.commitPreview();
  const parentId = history.fork("Parent after replacement");
  setHeight(history, FIRST, 24);
  history.fork("Grandchild");
  history.switchBranch(parentId);
  history.undo();
  setHeight(history, FIRST, 25);

  const valid = await history.exportArtifact();
  const artifact = JSON.parse(valid);
  artifact.branches[3].commands[0] = artifact.branches[1].commands[0];
  await assert.rejects(history.importArtifact(await resign(artifact)), /origin fork path/);
  assert.equal(await history.exportArtifact(), valid);
});
