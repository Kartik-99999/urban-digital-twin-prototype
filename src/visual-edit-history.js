import { WGS84_LOCAL_FRAME_ID } from "./geodesy.js";
import { STUDY } from "./model.js";
import { canonicalJson } from "./scenario.js";
import { CONSTRUCTION_GEOMETRY_LIMITS, validateConstructionGeometry } from "./visual-construction-geometry.js";

export const VISUAL_EDIT_FORMAT = "urban-digital-twin-visual-edits";
const HEIGHT_EDIT_VERSION = 1;
export const VISUAL_EDIT_VERSION = 2;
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

function createReplayState() { return { heights: {}, proposals: new Map() }; }

function findAsset(state, baseline, id) {
  return state.proposals.get(id) ?? baseline.get(id);
}

function applyCommand(state, baseline, command) {
  const { assetId, proposedHeightM, type } = command;
  if (type === "construct-building") {
    state.proposals.set(assetId, Object.freeze({ id: assetId, ...command.geometry }));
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
  return validateConstructionGeometry(geometry, [...baseline.values(), ...state.proposals.values()]);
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
  const construction = command?.type === "construct-building";
  exactKeys(command, construction ? CONSTRUCTION_COMMAND_KEYS : HEIGHT_COMMAND_KEYS, "Visual edit command");
  assert(command.modelImpact === "visual-only", "Visual edit command or classification is unsupported.");
  if (construction) {
    assert(version === VISUAL_EDIT_VERSION && command.schemaVersion === VISUAL_EDIT_VERSION
      && command.classification === CONSTRUCTION_CLASSIFICATION.classification,
    "Construction command or classification is unsupported for this artifact version.");
    assert(command.assetId === proposedBuildingId(command.id) && !findAsset(state, baseline, command.assetId),
      "Proposed building ID does not match its construction command.");
    const geometry = validateGeometry(command.geometry, baseline, state);
    assert(GEOMETRY_KEYS.every((key) => Object.is(geometry[key], command.geometry[key])),
      "Proposed building geometry must use canonical precision and rotation.");
    return Object.freeze({ ...command, geometry });
  }

  assert(command.type === "set-building-height", "Visual edit command or classification is unsupported.");
  const isProposed = state.proposals.has(command.assetId);
  const classification = isProposed ? CONSTRUCTION_CLASSIFICATION : VISUAL_EDIT_CLASSIFICATION;
  assert(command.schemaVersion === (isProposed ? VISUAL_EDIT_VERSION : HEIGHT_EDIT_VERSION)
    && command.schemaVersion <= version && command.classification === classification.classification,
  "Visual edit command or classification is unsupported.");
  const asset = findAsset(state, baseline, command.assetId);
  assert(asset, "Visual edit command targets an unknown synthetic building or an unavailable proposal.");
  const previousHeightM = state.heights[command.assetId] ?? asset.heightM;
  assert(command.previousHeightM === previousHeightM
    && command.proposedHeightM === validatedHeight(command.proposedHeightM)
    && command.proposedHeightM !== previousHeightM,
  "Visual edit command does not match the prior height or supported precision.");
  return Object.freeze({ ...command });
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
  const branchById = new Map(replayedBranches.map((branch) => [branch.id, branch]));
  for (const branch of replayedBranches) {
    const fork = branch.forkedFrom;
    if (!fork?.headCommandId) continue;
    const parent = branchById.get(fork.branchId);
    const parentFork = knownCommands.get(parent.forkedFrom?.headCommandId);
    if (parentFork && parseCommandId(fork.headCommandId).originId !== parent.id) {
      assert(parentFork.path.includes(fork.headCommandId),
        "Visual edit branch fork head is outside its parent's inherited path.");
    }
    const head = knownCommands.get(fork.headCommandId);
    if (!head) continue;
    const ownCommandPrefix = commandId(branch.id, "");
    const inherited = branch.commands.filter(({ id }) => !id.startsWith(ownCommandPrefix));
    // Branch mutations can discard a suffix, so a retained fork head
    // witnesses the full path while the child may keep only its beginning.
    assert(inherited.every(({ id }, index) => id === head.path[index]),
      "Visual edit branch inherited prefix does not match its fork head.");
  }
  const retainedOriginCommands = new Map(replayedBranches.map(({ id, commands }) => [
    id, commands.map((command) => ({ id: command.id, ...parseCommandId(command.id) }))
      .filter((command) => command.originId === id),
  ]));
  for (const [id, { path }] of knownCommands) {
    const { originId, sequence } = parseCommandId(id);
    const origin = branchById.get(originId);
    const originFork = knownCommands.get(origin.forkedFrom?.headCommandId);
    if (originFork) {
      const ownCommandPrefix = commandId(originId, "");
      const firstOwnIndex = path.findIndex((command) => command.startsWith(ownCommandPrefix));
      const inheritedPath = path.slice(0, firstOwnIndex);
      assert(inheritedPath.every((command, index) => command === originFork.path[index]),
        "Visual edit command is outside its origin fork path.");
    }
    // Replacing an unapplied suffix permanently drops its old IDs from the
    // origin. Any earlier ID still there was applied before this command.
    assert(retainedOriginCommands.get(originId).every((retained) =>
      retained.sequence >= sequence || path.includes(retained.id)),
    "Visual edit command omits its retained origin prefix.");
  }
  return replayedBranches;
}

/** A deterministic history for detached, visual-only building proposals. */
export class VisualEditHistory {
  #baseline;
  #baselineById;
  #branches = [createBranch(1, "Option 1", null)];
  #activeBranchId = this.#branches[0].id;
  #preview = null;
  #constructionPreview = null;
  #revision = 0;

  constructor(buildings) {
    this.#baseline = detachBaseline(buildings);
    this.#baselineById = new Map(this.#baseline.map((asset) => [asset.id, asset]));
  }

  #activeBranch() {
    return this.#branches.find((branch) => branch.id === this.#activeBranchId);
  }

  #clearPreview() {
    if (!this.#preview && !this.#constructionPreview) return false;
    this.#preview = null;
    this.#constructionPreview = null;
    this.#revision += 1;
    return true;
  }

  snapshot() {
    const active = this.#activeBranch();
    const { commands, cursor } = active;
    const state = replay(this.#baselineById, commands, cursor);
    const committedHeights = Object.freeze(state.heights);
    const proposedHeights = { ...committedHeights };
    if (this.#preview) {
      const { assetId, heightM } = this.#preview;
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
      preview: this.#preview,
      proposedBuildings: Object.freeze([...state.proposals.values()]),
      constructionPreview: this.#constructionPreview,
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
    this.#constructionPreview = null;
    this.#preview = proposedHeightM === previousHeightM ? null
      : Object.freeze({ assetId, heightM: proposedHeightM, previousHeightM });
    this.#revision += 1;
    return this.#preview;
  }

  previewConstruction(geometry) {
    const { commands, cursor } = this.#activeBranch();
    const state = replay(this.#baselineById, commands, cursor);
    this.#constructionPreview = validateGeometry(geometry, this.#baselineById, state);
    this.#preview = null;
    this.#revision += 1;
    return this.#constructionPreview;
  }

  cancelPreview() { return this.#clearPreview(); }

  commitPreview() {
    if (!this.#preview && !this.#constructionPreview) return null;
    const branch = this.#activeBranch();
    assert(branch.cursor < VISUAL_EDIT_LIMITS.maxCommandsPerBranch
      && branch.nextCommandNumber <= MAXIMUM_SEQUENCE, "This branch has reached its edit history limit.");
    const id = commandId(branch.id, branch.nextCommandNumber);
    const command = this.#constructionPreview
      ? Object.freeze({
        id,
        schemaVersion: VISUAL_EDIT_VERSION,
        type: "construct-building",
        assetId: proposedBuildingId(id),
        geometry: this.#constructionPreview,
        ...CONSTRUCTION_CLASSIFICATION,
      }) : this.#createHeightCommand(id);
    branch.commands = [...branch.commands.slice(0, branch.cursor), command];
    branch.cursor += 1;
    branch.nextCommandNumber += 1;
    this.#clearPreview();
    return command;
  }

  #createHeightCommand(id) {
    const { assetId, heightM, previousHeightM } = this.#preview;
    const isProposed = !this.#baselineById.has(assetId);
    return Object.freeze({
      id,
      schemaVersion: isProposed ? VISUAL_EDIT_VERSION : HEIGHT_EDIT_VERSION,
      type: "set-building-height",
      assetId,
      previousHeightM,
      proposedHeightM: heightM,
      ...(isProposed ? CONSTRUCTION_CLASSIFICATION : VISUAL_EDIT_CLASSIFICATION),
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
    const payload = {
      format: VISUAL_EDIT_FORMAT,
      version: branches.some(({ commands }) => commands.some(({ schemaVersion }) => schemaVersion === VISUAL_EDIT_VERSION))
        ? VISUAL_EDIT_VERSION : HEIGHT_EDIT_VERSION,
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
    assert(artifact.format === VISUAL_EDIT_FORMAT && [HEIGHT_EDIT_VERSION, VISUAL_EDIT_VERSION].includes(artifact.version),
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
