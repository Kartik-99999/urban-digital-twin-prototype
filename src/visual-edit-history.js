import { WGS84_LOCAL_FRAME_ID } from "./geodesy.js";
import { STUDY } from "./model.js";
import { canonicalJson } from "./scenario.js";
import { CONSTRUCTION_GEOMETRY_LIMITS, validateConstructionGeometry } from "./visual-construction-geometry.js";

export const VISUAL_EDIT_FORMAT = "urban-digital-twin-visual-edits";
const HEIGHT_EDIT_VERSION = 1;
const CONSTRUCTION_EDIT_VERSION = 2;
export const VISUAL_EDIT_VERSION = 3;
export const VISUAL_EDIT_LIMITS = Object.freeze({
  minimumHeightM: CONSTRUCTION_GEOMETRY_LIMITS.minimumHeightM,
  maximumHeightM: CONSTRUCTION_GEOMETRY_LIMITS.maximumHeightM,
  maxArtifactChars: 256 * 1024,
  maxBranches: 8,
  maxCommandsPerBranch: 40,
  maxBranchNameChars: 48,
});

const BRANCH_KEYS = ["id", "name", "forkedFrom", "commands", "cursor", "nextCommandNumber"];
const HEIGHT_COMMAND_KEYS = [
  "id", "schemaVersion", "type", "assetId", "previousHeightM", "proposedHeightM", "classification", "modelImpact",
];
const CONSTRUCTION_COMMAND_KEYS = ["id", "schemaVersion", "type", "assetId", "geometry", "classification", "modelImpact"];
const DEMOLITION_COMMAND_KEYS = ["id", "schemaVersion", "type", "assetId", "previousGeometry", "classification", "modelImpact"];
const GEOMETRY_KEYS = ["eastM", "northM", "widthM", "lengthM", "rotationDeg", "heightM"];
const MINIMUM_SEQUENCE = 1;
const MAXIMUM_SEQUENCE = Number.MAX_SAFE_INTEGER - 1;
const VISUAL_EDIT_CLASSIFICATION = Object.freeze({ classification: "synthetic", modelImpact: "visual-only" });
const CONSTRUCTION_CLASSIFICATION = Object.freeze({ classification: "proposed", modelImpact: "visual-only" });

function assert(condition, message) {
  if (!condition) throw new TypeError(message);
}

function exactKeys(value, keys, label) {
  assert(value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === keys.length
    && keys.every((key) => Object.hasOwn(value, key)), label + " has missing or unsupported fields.");
}

function boundedInteger(value, minimum, maximum) {
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

export function visualBuildingId(index) {
  assert(Number.isSafeInteger(index) && index >= 0, "Synthetic building index is invalid.");
  return "synthetic-building-" + index;
}

function validatedHeight(heightM) {
  assert(Number.isFinite(heightM) && heightM >= VISUAL_EDIT_LIMITS.minimumHeightM
    && heightM <= VISUAL_EDIT_LIMITS.maximumHeightM,
  "Enter a proposed height from " + VISUAL_EDIT_LIMITS.minimumHeightM + " to " + VISUAL_EDIT_LIMITS.maximumHeightM + " m.");
  return Math.round(heightM * 100) / 100;
}

function detachBaseline(buildings) {
  assert(Array.isArray(buildings) && buildings.length > 0 && buildings.length <= STUDY.cols * STUDY.rows,
    "The editor requires a bounded synthetic building baseline.");
  const halfExtentM = STUDY.extentM / 2;
  return Object.freeze(Array.from(buildings, (building, index) => {
    const { x, y, widthM, lengthM, heightM } = building ?? {};
    const id = visualBuildingId(index);
    assert([x, y, widthM, lengthM].every(Number.isFinite) && widthM > 0 && lengthM > 0
      && Math.abs(x) + widthM / 2 <= halfExtentM && Math.abs(y) + lengthM / 2 <= halfExtentM,
    "Invalid or out-of-bounds synthetic footprint for " + id + ".");
    assert(validatedHeight(heightM) === heightM, "Invalid baseline height precision for " + id + ".");
    return Object.freeze({ id, x, y, widthM, lengthM, heightM });
  }));
}

function branchId(number) { return "branch-" + number; }
function branchNumber(id) { return Number(id.slice("branch-".length)); }
function commandId(branch, sequence) { return "edit-" + branchNumber(branch) + "-" + sequence; }
function proposedBuildingId(id) { return "proposed-building-" + id.slice("edit-".length); }

function createBranch(number, name, forkedFrom, commands = []) {
  return { id: branchId(number), name, forkedFrom, commands, cursor: commands.length, nextCommandNumber: 1 };
}

function validateName(name) {
  assert(typeof name === "string" && name.trim().length > 0 && name.trim().length <= VISUAL_EDIT_LIMITS.maxBranchNameChars
    && !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(name),
  "Enter a branch name from 1 to " + VISUAL_EDIT_LIMITS.maxBranchNameChars + " characters.");
  return name.trim();
}

function applyHeight(heights, asset, heightM) {
  if (heightM === asset.heightM) delete heights[asset.id];
  else heights[asset.id] = heightM;
}

function createReplayState() { return { heights: {}, proposals: new Map(), removedBuildingIds: new Set() }; }

function findAsset(state, baseline, id) {
  if (state.removedBuildingIds.has(id)) return undefined;
  return state.proposals.get(id) ?? baseline.get(id);
}

function buildingGeometry(state, asset) {
  return Object.freeze({
    // JSON serializes either sign of zero as zero.
    eastM: (asset.eastM ?? asset.x) + 0,
    northM: (asset.northM ?? asset.y) + 0,
    widthM: asset.widthM,
    lengthM: asset.lengthM,
    rotationDeg: asset.rotationDeg ?? 0,
    heightM: state.heights[asset.id] ?? asset.heightM,
  });
}

function applyCommand(state, baseline, command) {
  const { assetId, proposedHeightM, type } = command;
  if (type === "construct-building") {
    state.proposals.set(assetId, Object.freeze({ id: assetId, ...command.geometry }));
  } else if (type === "demolish-building") {
    state.removedBuildingIds.add(assetId);
    state.proposals.delete(assetId);
    delete state.heights[assetId];
  } else {
    applyHeight(state.heights, findAsset(state, baseline, assetId), proposedHeightM);
  }
}

function replay(baseline, commands, cursor) {
  const state = createReplayState();
  for (let index = 0; index < cursor; index += 1) {
    applyCommand(state, baseline, commands[index]);
  }
  return state;
}

function validateGeometry(geometry, baseline, state) {
  exactKeys(geometry, GEOMETRY_KEYS, "Proposed building geometry");
  const activeBaseline = [...baseline.values()].filter(({ id }) => !state.removedBuildingIds.has(id));
  return validateConstructionGeometry(geometry, [...activeBaseline, ...state.proposals.values()]);
}

async function fingerprint(value) {
  assert(globalThis.crypto?.subtle, "Run from HTTPS or localhost to verify visual-edit files.");
  const bytes = new TextEncoder().encode(canonicalJson(value));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return "sha256:" + Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function parseCommandId(id) {
  const match = typeof id === "string" && /^edit-([1-9]\d*)-([1-9]\d*)$/.exec(id);
  assert(match, "Visual edit command ID is invalid.");
  const sequence = Number(match[2]);
  assert(boundedInteger(sequence, MINIMUM_SEQUENCE, MAXIMUM_SEQUENCE), "Visual edit command sequence is invalid.");
  return { originId: "branch-" + match[1], sequence };
}

function validateBranchHeaders(branches) {
  assert(Array.isArray(branches) && branches.length > 0 && branches.length <= VISUAL_EDIT_LIMITS.maxBranches,
    "Visual-edit file has an invalid number of branches.");
  const headers = new Map();
  for (const [index, branch] of branches.entries()) {
    exactKeys(branch, BRANCH_KEYS, "Branch");
    assert(branch.id === branchId(index + 1) && branch.name === validateName(branch.name), "Visual edit branch ID or name is invalid.");
    assert(Array.isArray(branch.commands) && branch.commands.length <= VISUAL_EDIT_LIMITS.maxCommandsPerBranch
      && boundedInteger(branch.cursor, 0, branch.commands.length)
      && boundedInteger(branch.nextCommandNumber, MINIMUM_SEQUENCE, MAXIMUM_SEQUENCE + 1),
    "Visual edit branch has an invalid history length, cursor or command sequence.");
    const sequenceLimits = new Map([[branch.id, branch.nextCommandNumber - 1]]);
    if (index === 0) {
      assert(branch.forkedFrom === null, "The first visual edit branch has no parent.");
    } else {
      exactKeys(branch.forkedFrom, ["branchId", "headCommandId"], "Branch origin");
      const parent = headers.get(branch.forkedFrom.branchId);
      assert(parent, "Visual edit branch must descend from an earlier branch.");
      if (branch.forkedFrom.headCommandId !== null) {
        const { originId, sequence } = parseCommandId(branch.forkedFrom.headCommandId);
        assert(sequence <= (parent.get(originId) ?? 0),
          "Visual edit branch origin command is invalid.");
        // A fork inherits only commands the direct parent could have seen
        // through the selected head, even after an older branch adds edits.
        for (const [ancestor, limit] of parent) {
          if (branchNumber(ancestor) < branchNumber(originId)) sequenceLimits.set(ancestor, limit);
        }
        sequenceLimits.set(originId, sequence);
      }
    }
    headers.set(branch.id, sequenceLimits);
  }
  return headers;
}

function validateCommand(command, baseline, state, version) {
  if (command?.type === "construct-building") {
    exactKeys(command, CONSTRUCTION_COMMAND_KEYS, "Visual edit command");
    assert(version >= CONSTRUCTION_EDIT_VERSION && command.schemaVersion === CONSTRUCTION_EDIT_VERSION
      && command.classification === CONSTRUCTION_CLASSIFICATION.classification && command.modelImpact === "visual-only",
      "Construction command or classification is unsupported for this artifact version.");
    assert(command.assetId === proposedBuildingId(command.id) && !findAsset(state, baseline, command.assetId)
      && !state.removedBuildingIds.has(command.assetId),
      "Proposed building ID does not match its construction command.");
    const geometry = validateGeometry(command.geometry, baseline, state);
    assert(GEOMETRY_KEYS.every((key) => Object.is(geometry[key], command.geometry[key])),
      "Proposed building geometry must use canonical precision and rotation.");
    return Object.freeze({ ...command, geometry });
  }

  const demolition = command?.type === "demolish-building";
  exactKeys(command, demolition ? DEMOLITION_COMMAND_KEYS : HEIGHT_COMMAND_KEYS, "Visual edit command");
  assert(command.type === "set-building-height" || demolition, "Visual edit command or classification is unsupported.");
  const asset = findAsset(state, baseline, command.assetId);
  assert(asset, "Visual edit command targets an unknown synthetic building or an unavailable proposal.");
  const isProposed = state.proposals.has(command.assetId);
  const classification = isProposed ? CONSTRUCTION_CLASSIFICATION : VISUAL_EDIT_CLASSIFICATION;
  assert(command.classification === classification.classification && command.modelImpact === "visual-only",
    "Visual edit command or classification is unsupported.");
  if (demolition) {
    assert(version === VISUAL_EDIT_VERSION && command.schemaVersion === VISUAL_EDIT_VERSION,
      "Demolition command schema is unsupported for this artifact version.");
    exactKeys(command.previousGeometry, GEOMETRY_KEYS, "Demolition target geometry");
    const previousGeometry = buildingGeometry(state, asset);
    assert(GEOMETRY_KEYS.every((key) => Object.is(previousGeometry[key], command.previousGeometry[key])),
      "Demolition command does not match the prior geometry.");
    return Object.freeze({ ...command, previousGeometry });
  }

  assert(command.schemaVersion === (isProposed ? CONSTRUCTION_EDIT_VERSION : HEIGHT_EDIT_VERSION)
    && command.schemaVersion <= version, "Visual edit command or classification is unsupported.");
  const previousHeightM = state.heights[command.assetId] ?? asset.heightM;
  assert(command.previousHeightM === previousHeightM
    && command.proposedHeightM === validatedHeight(command.proposedHeightM)
    && command.proposedHeightM !== previousHeightM,
  "Visual edit command does not match the prior height or supported precision.");
  return Object.freeze({ ...command });
}

function inheritedPrefix(path, branchId) {
  const localPrefix = commandId(branchId, "");
  const firstLocal = path.findIndex((id) => id.startsWith(localPrefix));
  return firstLocal < 0 ? path : path.slice(0, firstLocal);
}

function isPrefix(prefix, path) {
  return prefix.every((id, index) => id === path[index]);
}

function atOrBefore(id, lastId) {
  const first = parseCommandId(id);
  const last = parseCommandId(lastId);
  return first.originId === last.originId ? first.sequence <= last.sequence
    : branchNumber(first.originId) < branchNumber(last.originId);
}

function validateBranchReplay(branches, baseline, version) {
  const headers = validateBranchHeaders(branches);
  const knownCommands = new Map();
  const replayedBranches = branches.map((branch) => {
    const sequenceLimits = headers.get(branch.id);
    const state = createReplayState();
    const path = [];
    let lastOriginNumber = 0;
    let lastSequence = 0;
    const commands = branch.commands.map((candidate) => {
      const { originId, sequence } = parseCommandId(candidate?.id);
      const originNumber = branchNumber(originId);
      assert(sequence <= (sequenceLimits.get(originId) ?? 0)
        && (originNumber > lastOriginNumber || (originNumber === lastOriginNumber && sequence > lastSequence)),
      "Visual edit command ID does not belong in this branch.");
      lastOriginNumber = originNumber;
      lastSequence = sequence;
      const command = validateCommand(candidate, baseline, state, version);
      const serialized = canonicalJson(command);
      const witness = knownCommands.get(command.id);
      path.push(command.id);
      assert(!witness || witness.serialized === serialized,
        "A visual edit command ID refers to conflicting changes.");
      assert(!witness || (path.length === witness.path.length && path.every((id, index) => id === witness.path[index])),
        "A copied visual edit command has conflicting replay prefixes.");
      if (!witness) knownCommands.set(command.id, { serialized, path: [...path] });
      applyCommand(state, baseline, command);
      return command;
    });
    return {
      ...branch,
      forkedFrom: branch.forkedFrom ? Object.freeze({ ...branch.forkedFrom }) : null,
      commands,
    };
  });
  const inheritedPaths = new Map();
  for (const branch of replayedBranches) {
    const forkHead = branch.forkedFrom?.headCommandId;
    const head = knownCommands.get(forkHead);
    const retained = inheritedPrefix(branch.commands.map(({ id }) => id), branch.id);
    assert(!head || isPrefix(retained, head.path),
      "Visual edit branch inherited prefix does not match its fork head.");
    inheritedPaths.set(branch.id, { path: head?.path ?? retained, complete: Boolean(head) || !forkHead });
  }

  function extendInheritedPath(branchId, evidence, error) {
    const witness = inheritedPaths.get(branchId);
    if (evidence.length > witness.path.length) {
      assert(!witness.complete && isPrefix(witness.path, evidence), error);
      witness.path = evidence;
    } else {
      assert(isPrefix(evidence, witness.path), error);
    }
  }

  const retainedOriginCommands = new Map(replayedBranches.map(({ id, commands }) => [
    id, commands.map((command) => ({ id: command.id, ...parseCommandId(command.id) }))
      .filter((command) => command.originId === id),
  ]));
  for (const [id, { path }] of knownCommands) {
    const { originId, sequence } = parseCommandId(id);
    extendInheritedPath(originId, inheritedPrefix(path, originId),
      "Visual edit command is outside its origin fork path.");
    // Replacing an unapplied suffix permanently drops its old IDs from the
    // origin. Any earlier ID still there was applied before this command.
    assert(retainedOriginCommands.get(originId).every((retained) =>
      retained.sequence >= sequence || path.includes(retained.id)),
    "Visual edit command omits its retained origin prefix.");
  }

  // A branch starts with a prefix of its parent's history. The part of that
  // prefix before any parent-authored command also witnesses the parent's own
  // inherited commands. Read youngest to oldest to carry that evidence up.
  for (const branch of [...replayedBranches].reverse()) {
    const fork = branch.forkedFrom;
    if (!fork?.headCommandId) continue;
    const evidence = inheritedPrefix(inheritedPaths.get(branch.id).path, fork.branchId);
    extendInheritedPath(fork.branchId, evidence,
      "Visual edit branch fork head is outside its parent's inherited path.");
  }

  const parentPathsAtEarlierForks = new Map();
  for (const branch of replayedBranches) {
    // Undo and reset keep the whole redo suffix. Only appending a new local
    // command can truncate it, which always leaves that command at the end.
    const lastSequence = branch.nextCommandNumber - 1;
    const expectedHead = lastSequence > 0 ? commandId(branch.id, lastSequence) : branch.forkedFrom?.headCommandId ?? null;
    assert((branch.commands.at(-1)?.id ?? null) === expectedHead,
      "Visual edit branch retained history does not match its edit sequence or fork head.");

    const fork = branch.forkedFrom;
    if (!fork?.headCommandId) continue;
    const parent = inheritedPaths.get(fork.branchId);
    const inheritedHead = parseCommandId(fork.headCommandId).originId !== fork.branchId;
    if (inheritedHead && (parent.complete || (parent.path.length && atOrBefore(fork.headCommandId, parent.path.at(-1))))) {
      assert(parent.path.includes(fork.headCommandId),
        "Visual edit branch fork head is outside its parent's inherited path.");
    }

    // Forks are recorded in creation order. An earlier child may witness a
    // parent-authored edit that had already replaced an older suffix. Later
    // children cannot fork through the discarded IDs, even if those IDs
    // appear again in a claimed history.
    const evidence = inheritedPaths.get(branch.id).path;
    const previous = parentPathsAtEarlierForks.get(fork.branchId);
    if (previous) {
      assert([...evidence, fork.headCommandId].every((id) => !atOrBefore(id, previous.at(-1)) || previous.includes(id)),
        "Visual edit branch inherits a command discarded before a previous fork.");
    }
    const latest = evidence.at(-1);
    if (latest && parseCommandId(latest).originId === fork.branchId && (!previous || !atOrBefore(latest, previous.at(-1)))) {
      parentPathsAtEarlierForks.set(fork.branchId, evidence);
    }
  }
  return replayedBranches;
}

/** A deterministic history for detached, visual-only building proposals. */
export class VisualEditHistory {
  #baseline;
  #baselineById;
  #branches = [createBranch(1, "Option 1", null)];
  #activeBranchId = this.#branches[0].id;
  #draft = null;
  #revision = 0;

  constructor(buildings) {
    this.#baseline = detachBaseline(buildings);
    this.#baselineById = new Map(this.#baseline.map((asset) => [asset.id, asset]));
  }

  #activeBranch() {
    return this.#branches.find((branch) => branch.id === this.#activeBranchId);
  }

  #clearPreview() {
    if (!this.#draft) return false;
    this.#draft = null;
    this.#revision += 1;
    return true;
  }

  snapshot() {
    const active = this.#activeBranch();
    const { commands, cursor } = active;
    const state = replay(this.#baselineById, commands, cursor);
    const committedHeights = Object.freeze(state.heights);
    const proposedHeights = { ...committedHeights };
    const preview = this.#draft?.type === "set-building-height" ? this.#draft.value : null;
    if (preview) {
      const { assetId, heightM } = preview;
      applyHeight(proposedHeights, findAsset(state, this.#baselineById, assetId), heightM);
    }
    return Object.freeze({
      baseline: this.#baseline,
      activeBranchId: this.#activeBranchId,
      activeBranchName: active.name,
      branches: Object.freeze(this.#branches.map(({ id, name, forkedFrom, commands, cursor }) =>
        Object.freeze({ id, name, forkedFrom, cursor, commandCount: commands.length }))),
      commands: Object.freeze([...commands]),
      cursor,
      committedHeights,
      proposedHeights: Object.freeze(proposedHeights),
      preview,
      proposedBuildings: Object.freeze([...state.proposals.values()]),
      constructionPreview: this.#draft?.type === "construct-building" ? this.#draft.value : null,
      removedBuildingIds: Object.freeze([...state.removedBuildingIds]),
      demolitionPreview: this.#draft?.type === "demolish-building" ? this.#draft.value : null,
      canUndo: cursor > 0,
      canRedo: cursor < commands.length,
    });
  }

  previewHeight(assetId, heightM) {
    const { commands, cursor } = this.#activeBranch();
    const state = replay(this.#baselineById, commands, cursor);
    const asset = findAsset(state, this.#baselineById, assetId);
    assert(asset, "Select an eligible synthetic building or a committed proposal.");
    const proposedHeightM = validatedHeight(heightM);
    const previousHeightM = state.heights[assetId] ?? asset.heightM;
    const value = proposedHeightM === previousHeightM ? null
      : Object.freeze({ assetId, heightM: proposedHeightM, previousHeightM });
    this.#draft = value ? { type: "set-building-height", value } : null;
    this.#revision += 1;
    return value;
  }

  previewConstruction(geometry) {
    const { commands, cursor } = this.#activeBranch();
    const state = replay(this.#baselineById, commands, cursor);
    const value = validateGeometry(geometry, this.#baselineById, state);
    this.#draft = { type: "construct-building", value };
    this.#revision += 1;
    return value;
  }

  previewDemolition(assetId) {
    const { commands, cursor } = this.#activeBranch();
    const state = replay(this.#baselineById, commands, cursor);
    const asset = findAsset(state, this.#baselineById, assetId);
    assert(asset, "Select an eligible synthetic building or a committed proposal.");
    const value = Object.freeze({ assetId, previousGeometry: buildingGeometry(state, asset) });
    this.#draft = { type: "demolish-building", value };
    this.#revision += 1;
    return value;
  }

  cancelPreview() { return this.#clearPreview(); }

  commitPreview() {
    if (!this.#draft) return null;
    const branch = this.#activeBranch();
    assert(branch.cursor < VISUAL_EDIT_LIMITS.maxCommandsPerBranch
      && branch.nextCommandNumber <= MAXIMUM_SEQUENCE, "This branch has reached its edit history limit.");
    const id = commandId(branch.id, branch.nextCommandNumber);
    const command = this.#createCommand(id);
    branch.commands = [...branch.commands.slice(0, branch.cursor), command];
    branch.cursor += 1;
    branch.nextCommandNumber += 1;
    this.#clearPreview();
    return command;
  }

  #createCommand(id) {
    const { type, value } = this.#draft;
    if (type === "construct-building") {
      return Object.freeze({
        id,
        schemaVersion: CONSTRUCTION_EDIT_VERSION,
        type,
        assetId: proposedBuildingId(id),
        geometry: value,
        ...CONSTRUCTION_CLASSIFICATION,
      });
    }

    const { assetId, heightM, previousHeightM, previousGeometry } = value;
    const isProposed = !this.#baselineById.has(assetId);
    const classification = isProposed ? CONSTRUCTION_CLASSIFICATION : VISUAL_EDIT_CLASSIFICATION;
    if (type === "demolish-building") {
      return Object.freeze({ id, schemaVersion: VISUAL_EDIT_VERSION, type, assetId, previousGeometry, ...classification });
    }
    return Object.freeze({
      id,
      schemaVersion: isProposed ? CONSTRUCTION_EDIT_VERSION : HEIGHT_EDIT_VERSION,
      type,
      assetId,
      previousHeightM,
      proposedHeightM: heightM,
      ...classification,
    });
  }

  undo() {
    const branch = this.#activeBranch();
    this.#clearPreview();
    if (branch.cursor === 0) return false;
    branch.cursor -= 1;
    this.#revision += 1;
    return true;
  }

  redo() {
    const branch = this.#activeBranch();
    this.#clearPreview();
    if (branch.cursor === branch.commands.length) return false;
    branch.cursor += 1;
    this.#revision += 1;
    return true;
  }

  reset() {
    const branch = this.#activeBranch();
    const cancelled = this.#clearPreview();
    if (branch.cursor === 0) return cancelled;
    branch.cursor = 0;
    this.#revision += 1;
    return true;
  }

  fork(name = "Option " + (this.#branches.length + 1)) {
    const number = this.#branches.length + 1;
    assert(number <= VISUAL_EDIT_LIMITS.maxBranches, "This editor has reached its branch limit.");
    const parent = this.#activeBranch();
    const prefix = parent.commands.slice(0, parent.cursor);
    const branch = createBranch(number, validateName(name), Object.freeze({
      branchId: parent.id,
      headCommandId: prefix.at(-1)?.id ?? null,
    }), prefix);
    this.#branches.push(branch);
    this.#activeBranchId = branch.id;
    this.#clearPreview();
    this.#revision += 1;
    return branch.id;
  }

  switchBranch(id) {
    assert(this.#branches.some((branch) => branch.id === id), "Visual edit branch was not found.");
    this.#activeBranchId = id;
    this.#clearPreview();
    this.#revision += 1;
    return this.snapshot();
  }

  async #baselineFingerprint() {
    return fingerprint({
      dataset: "chennai-synthetic-building-baseline-v1",
      horizontalFrame: WGS84_LOCAL_FRAME_ID,
      anchor: [STUDY.centerLon, STUDY.centerLat, 0],
      extentM: STUDY.extentM,
      assets: this.#baseline,
    });
  }

  async exportArtifact() {
    // Capture the workspace synchronously before the digest yields to the UI.
    const activeBranchId = this.#activeBranchId;
    const branches = this.#branches.map((branch) => ({ ...branch }));
    const schemaVersions = branches.flatMap(({ commands }) => commands.map(({ schemaVersion }) => schemaVersion));
    const payload = {
      format: VISUAL_EDIT_FORMAT,
      version: Math.max(HEIGHT_EDIT_VERSION, ...schemaVersions),
      baselineFingerprint: await this.#baselineFingerprint(),
      activeBranchId,
      branches,
    };
    const text = JSON.stringify({ ...payload, fingerprint: await fingerprint(payload) }, null, 2) + "\n";
    assert(text.length <= VISUAL_EDIT_LIMITS.maxArtifactChars, "Visual-edit file exceeds the export size limit.");
    return text;
  }

  async importArtifact(text) {
    const revision = this.#revision;
    assert(typeof text === "string" && text.length <= VISUAL_EDIT_LIMITS.maxArtifactChars,
      "Visual-edit file is missing or exceeds the import size limit.");
    let artifact;
    try {
      artifact = JSON.parse(text);
    } catch {
      throw new TypeError("Visual-edit file is not valid JSON.");
    }
    exactKeys(artifact, ["format", "version", "baselineFingerprint", "activeBranchId", "branches", "fingerprint"],
      "Visual-edit file");
    assert(artifact.format === VISUAL_EDIT_FORMAT
      && [HEIGHT_EDIT_VERSION, CONSTRUCTION_EDIT_VERSION, VISUAL_EDIT_VERSION].includes(artifact.version),
      "Visual-edit file format or version is unsupported.");
    const branches = validateBranchReplay(artifact.branches, this.#baselineById, artifact.version);
    assert(branches.some((branch) => branch.id === artifact.activeBranchId), "Visual-edit file active branch is invalid.");
    const { fingerprint: expectedFingerprint, ...payload } = artifact;
    assert(await fingerprint(payload) === expectedFingerprint, "Visual-edit file integrity check failed.");
    assert(await this.#baselineFingerprint() === artifact.baselineFingerprint,
      "Visual-edit file was created for a different synthetic building baseline.");
    assert(this.#revision === revision, "Visual edit state changed during import. Retry when ready.");
    this.#branches = branches;
    this.#activeBranchId = artifact.activeBranchId;
    this.#clearPreview();
    this.#revision += 1;
    return this.snapshot();
  }
}
