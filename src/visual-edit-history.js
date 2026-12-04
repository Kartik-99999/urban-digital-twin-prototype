import { WGS84_LOCAL_FRAME_ID } from "./geodesy.js";
import { STUDY } from "./model.js";
import { canonicalJson } from "./scenario.js";

export const VISUAL_EDIT_FORMAT = "urban-digital-twin-visual-edits";
export const VISUAL_EDIT_VERSION = 1;
export const VISUAL_EDIT_LIMITS = Object.freeze({
  minimumHeightM: 4,
  maximumHeightM: 60,
  maxArtifactChars: 256 * 1024,
  maxBranches: 8,
  maxCommandsPerBranch: 40,
  maxBranchNameChars: 48,
});

const BRANCH_KEYS = ["id", "name", "forkedFrom", "commands", "cursor", "nextCommandNumber"];
const COMMAND_KEYS = [
  "id", "schemaVersion", "type", "assetId", "previousHeightM", "proposedHeightM", "classification", "modelImpact",
];
const MINIMUM_SEQUENCE = 1;
const MAXIMUM_SEQUENCE = Number.MAX_SAFE_INTEGER - 1;
const VISUAL_EDIT_CLASSIFICATION = Object.freeze({ classification: "synthetic", modelImpact: "visual-only" });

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

function createBranch(number, name, forkedFrom, commands = []) {
  return { id: branchId(number), name, forkedFrom, commands, cursor: commands.length, nextCommandNumber: 1 };
}

function validateName(name) {
  assert(typeof name === "string" && name.trim().length > 0 && name.trim().length <= VISUAL_EDIT_LIMITS.maxBranchNameChars
    && !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(name),
  "Enter a branch name from 1 to " + VISUAL_EDIT_LIMITS.maxBranchNameChars + " characters.");
  return name.trim();
}

function applyHeight(heights, baseline, assetId, heightM) {
  if (heightM === baseline.get(assetId).heightM) delete heights[assetId];
  else heights[assetId] = heightM;
}

function replay(baseline, commands, cursor) {
  const heights = {};
  for (let index = 0; index < cursor; index += 1) {
    const { assetId, proposedHeightM } = commands[index];
    applyHeight(heights, baseline, assetId, proposedHeightM);
  }
  return heights;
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
    const lineage = new Set([branch.id]);
    if (index === 0) {
      assert(branch.forkedFrom === null, "The first visual edit branch has no parent.");
    } else {
      exactKeys(branch.forkedFrom, ["branchId", "headCommandId"], "Branch origin");
      const parent = headers.get(branch.forkedFrom.branchId);
      assert(parent, "Visual edit branch must descend from an earlier branch.");
      for (const ancestor of parent.lineage) lineage.add(ancestor);
      if (branch.forkedFrom.headCommandId !== null) {
        const { originId, sequence } = parseCommandId(branch.forkedFrom.headCommandId);
        assert(parent.lineage.has(originId) && sequence < headers.get(originId).nextCommandNumber,
          "Visual edit branch origin command is invalid.");
      }
    }
    headers.set(branch.id, { lineage, nextCommandNumber: branch.nextCommandNumber });
  }
  return headers;
}

function validateBranchReplay(branches, baseline) {
  const headers = validateBranchHeaders(branches);
  const knownCommands = new Map();
  for (const branch of branches) {
    const { lineage } = headers.get(branch.id);
    const forkHead = branch.forkedFrom?.headCommandId ? parseCommandId(branch.forkedFrom.headCommandId) : null;
    const heights = {};
    let lastOriginNumber = 0;
    let lastSequence = 0;
    for (const command of branch.commands) {
      exactKeys(command, COMMAND_KEYS, "Visual edit command");
      assert(command.schemaVersion === VISUAL_EDIT_VERSION && command.type === "set-building-height"
        && command.classification === VISUAL_EDIT_CLASSIFICATION.classification
        && command.modelImpact === VISUAL_EDIT_CLASSIFICATION.modelImpact, "Visual edit command or classification is unsupported.");
      const { originId, sequence } = parseCommandId(command.id);
      const originNumber = branchNumber(originId);
      const inheritedWithinFork = forkHead && (originNumber < branchNumber(forkHead.originId)
        || (originId === forkHead.originId && sequence <= forkHead.sequence));
      assert(lineage.has(originId) && sequence < headers.get(originId).nextCommandNumber
        && (originNumber > lastOriginNumber || (originNumber === lastOriginNumber && sequence > lastSequence))
        && (originId === branch.id || inheritedWithinFork), "Visual edit command ID does not belong in this branch.");
      lastOriginNumber = originNumber;
      lastSequence = sequence;
      const asset = baseline.get(command.assetId);
      assert(asset, "Visual edit command targets an unknown synthetic building.");
      const previousHeightM = heights[command.assetId] ?? asset.heightM;
      assert(command.previousHeightM === previousHeightM
        && command.proposedHeightM === validatedHeight(command.proposedHeightM)
        && command.proposedHeightM !== previousHeightM,
      "Visual edit command does not match the prior height or supported precision.");
      const serialized = canonicalJson(command);
      assert(!knownCommands.has(command.id) || knownCommands.get(command.id) === serialized,
        "A visual edit command ID refers to conflicting changes.");
      knownCommands.set(command.id, serialized);
      applyHeight(heights, baseline, command.assetId, command.proposedHeightM);
    }
  }
  return branches.map((branch) => ({
    ...branch,
    forkedFrom: branch.forkedFrom ? Object.freeze({ ...branch.forkedFrom }) : null,
    commands: branch.commands.map((command) => Object.freeze({ ...command })),
  }));
}

/** A deterministic history for height-only proposals on detached synthetic assets. */
export class VisualEditHistory {
  #baseline;
  #baselineById;
  #branches = [createBranch(1, "Option 1", null)];
  #activeBranchId = this.#branches[0].id;
  #preview = null;
  #revision = 0;

  constructor(buildings) {
    this.#baseline = detachBaseline(buildings);
    this.#baselineById = new Map(this.#baseline.map((asset) => [asset.id, asset]));
  }

  #activeBranch() {
    return this.#branches.find((branch) => branch.id === this.#activeBranchId);
  }

  #clearPreview() {
    if (!this.#preview) return false;
    this.#preview = null;
    this.#revision += 1;
    return true;
  }

  snapshot() {
    const active = this.#activeBranch();
    const { commands, cursor } = active;
    const committedHeights = Object.freeze(replay(this.#baselineById, commands, cursor));
    const proposedHeights = { ...committedHeights };
    if (this.#preview) {
      applyHeight(proposedHeights, this.#baselineById, this.#preview.assetId, this.#preview.heightM);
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
      canUndo: cursor > 0,
      canRedo: cursor < commands.length,
    });
  }

  previewHeight(assetId, heightM) {
    const asset = this.#baselineById.get(assetId);
    assert(asset, "Select an eligible synthetic building.");
    const proposedHeightM = validatedHeight(heightM);
    const { commands, cursor } = this.#activeBranch();
    const previousHeightM = replay(this.#baselineById, commands, cursor)[assetId] ?? asset.heightM;
    this.#preview = proposedHeightM === previousHeightM ? null
      : Object.freeze({ assetId, heightM: proposedHeightM, previousHeightM });
    this.#revision += 1;
    return this.#preview;
  }

  cancelPreview() { return this.#clearPreview(); }

  commitPreview() {
    if (!this.#preview) return null;
    const branch = this.#activeBranch();
    assert(branch.cursor < VISUAL_EDIT_LIMITS.maxCommandsPerBranch
      && branch.nextCommandNumber <= MAXIMUM_SEQUENCE, "This branch has reached its edit history limit.");
    const { assetId, heightM, previousHeightM } = this.#preview;
    const command = Object.freeze({
      id: commandId(branch.id, branch.nextCommandNumber),
      schemaVersion: VISUAL_EDIT_VERSION,
      type: "set-building-height",
      assetId,
      previousHeightM,
      proposedHeightM: heightM,
      ...VISUAL_EDIT_CLASSIFICATION,
    });
    branch.commands = [...branch.commands.slice(0, branch.cursor), command];
    branch.cursor += 1;
    branch.nextCommandNumber += 1;
    this.#clearPreview();
    return command;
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
      version: VISUAL_EDIT_VERSION,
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
    assert(artifact.format === VISUAL_EDIT_FORMAT && artifact.version === VISUAL_EDIT_VERSION,
      "Visual-edit file format or version is unsupported.");
    const branches = validateBranchReplay(artifact.branches, this.#baselineById);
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
