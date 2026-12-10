// Offline experiment only. Production solver case and result formats are separate.
import { createHash } from "node:crypto";
import { WGS84_LOCAL_FRAME_ID } from "../../src/geodesy.js";
import { createBuildingFootprints } from "../../src/map-scene.js";
import { STUDY } from "../../src/model.js";
import { canonicalJson } from "../../src/scenario.js";
import { VisualEditHistory } from "../../src/visual-edit-history.js";

export const ANUGA_OBSTRUCTION_ASSET_ID = "synthetic-building-14";
const FORMAT = "urban-anuga-obstruction-experiment";
const VERSION = 1;
const METHOD = "anuga-reflective-footprint-holes-v1";
const DOMAIN_BOUNDS_M = Object.freeze([-21, -54, 19, 18]);
const RAIN_STRIP_START_NORTH_M = 8;
const MINIMUM_WALL_CLEARANCE_M = 1;

function fingerprint(value) {
  return "sha256:" + createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function freezeTree(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const item of Object.values(value)) freezeTree(item);
  return Object.freeze(value);
}

function requireEligibleAsset(assetId) {
  if (assetId !== ANUGA_OBSTRUCTION_ASSET_ID) {
    throw new RangeError(`The eligible original for experiment v1 is ${ANUGA_OBSTRUCTION_ASSET_ID}.`);
  }
}

function buildingBoundsM({ x, y, widthM, lengthM }) {
  return [x - widthM / 2, y - lengthM / 2, x + widthM / 2, y + lengthM / 2];
}

function ringM([west, south, east, north]) {
  return [[west, south], [east, south], [east, north], [west, north]];
}

function areaM2([west, south, east, north]) {
  return (east - west) * (north - south);
}

function fixtureBounds(baseline, assetId) {
  const original = baseline.find(({ id }) => id === assetId);
  if (!original) throw new Error("The experiment's original is missing from the pilot baseline.");
  const [west, south, east, north] = DOMAIN_BOUNDS_M;
  const bounds = buildingBoundsM(original);
  const [left, bottom, right, top] = bounds;
  // V1 uses the exact axis-aligned dimensions of one validated synthetic original.
  if (!(left < right && bottom < top
      && left - west >= MINIMUM_WALL_CLEARANCE_M && east - right >= MINIMUM_WALL_CLEARANCE_M
      && bottom - south >= MINIMUM_WALL_CLEARANCE_M && RAIN_STRIP_START_NORTH_M - top >= MINIMUM_WALL_CLEARANCE_M
      && bounds.every((value) => Number.isSafeInteger(value * 1000)))) {
    throw new Error("The original footprint does not satisfy the experiment's clearance or coordinate precision.");
  }
  const otherInDomain = baseline.some((asset) => {
    if (asset.id === assetId) return false;
    const [left, bottom, right, top] = buildingBoundsM(asset);
    return left <= east && right >= west && bottom <= north && top >= south;
  });
  if (otherInDomain) throw new Error("The experiment domain intersects another original building.");
  return bounds;
}

function commonInputs(footprintM) {
  const [west, south, east, north] = DOMAIN_BOUNDS_M;
  const rainStart = RAIN_STRIP_START_NORTH_M;
  return {
    adapterVersion: VERSION,
    transformationMethod: METHOD,
    horizontalFrame: {
      id: WGS84_LOCAL_FRAME_ID,
      axes: ["east", "north"],
      units: "m",
      anchorWgs84: { longitudeDeg: STUDY.centerLon, latitudeDeg: STUDY.centerLat, ellipsoidHeightM: 0 },
    },
    verticalDatum: "unknown-relative-synthetic",
    // Include the rain-line endpoints in the perimeter to avoid unsplit boundary segments.
    outerBoundaryRingM: [[west, south], [east, south], [east, rainStart], [east, north], [west, north], [west, rainStart]],
    outerBoundaryCondition: "reflective",
    commonSupportExclusionsM: [footprintM],
    bed: { type: "plane", referencePointM: [west, south], referenceElevationM: 0, eastSlope: 0, northSlope: 0.005 },
    manningN: 0.03,
    initial: { depthM: 0, eastMomentumM2s: 0, northMomentumM2s: 0 },
    rainfall: {
      intensityMmHr: 60,
      durationSeconds: 1800,
      supportRingM: ringM([west, rainStart, east, north]),
    },
    infiltrationMmHr: 0,
    drainageInlets: [],
    roofRunoff: "none-rainfall-outside-footprint",
    numerics: {
      solver: "ANUGA",
      solverVersion: "4.2.0",
      flowAlgorithm: "DE0",
      parallelProcesses: 1,
      maximumTriangleAreasM2: [4, 1, 0.25],
      minimumTriangleAngleDeg: 28,
      constrainCommonSupportExclusions: true,
      finalTimeSeconds: 1800,
      outputIntervalSeconds: 60,
    },
  };
}

function experimentCase(common, reflectiveHolesM, expectedActiveAreaM2) {
  const inputs = { ...common, reflectiveHolesM };
  return { physicsFingerprint: fingerprint(inputs), inputs, expectedActiveAreaM2 };
}

/** Generate a normal v3 workspace for the deterministic experiment fixture. */
export async function createObstructionExperimentWorkspace(assetId) {
  requireEligibleAsset(assetId);
  const history = new VisualEditHistory(createBuildingFootprints());
  history.previewDemolition(assetId);
  history.commitPreview();
  return history.exportArtifact();
}

/** Turn a fully validated applied proposal into a bounded experimental case pair. */
export async function prepareObstructionExperiment(workspaceText, assetId) {
  requireEligibleAsset(assetId);
  const history = new VisualEditHistory(createBuildingFootprints());
  const replay = await history.importArtifact(workspaceText);
  const appliedCommands = replay.commands.slice(0, replay.cursor);
  const demolition = appliedCommands[0];
  if (appliedCommands.length > 1 || (demolition && (demolition.type !== "demolish-building" || demolition.assetId !== assetId))) {
    throw new RangeError("Only an unchanged original or one applied demolition of the selected original is supported.");
  }

  const { baselineFingerprint, fingerprint: workspaceFingerprint } = JSON.parse(workspaceText);
  const { activeBranchId } = replay;
  const { forkedFrom } = replay.branches.find(({ id }) => id === activeBranchId);
  const appliedProposalFingerprint = fingerprint({ baselineFingerprint, activeBranchId, forkedFrom, appliedCommands });
  const bounds = fixtureBounds(replay.baseline, assetId);
  const footprintM = ringM(bounds);
  const common = commonInputs(footprintM);
  const domainAreaM2 = areaM2(DOMAIN_BOUNDS_M);
  const original = experimentCase(common, [footprintM], domainAreaM2 - areaM2(bounds));
  const proposal = demolition ? experimentCase(common, [], domainAreaM2) : original;
  const [west, , east, north] = DOMAIN_BOUNDS_M;
  const expectedRainAreaM2 = (east - west) * (north - RAIN_STRIP_START_NORTH_M);
  const { intensityMmHr, durationSeconds } = common.rainfall;

  return freezeTree({
    format: FORMAT,
    version: VERSION,
    sourceClassification: "synthetic-experiment",
    lineage: {
      baselineFingerprint,
      workspaceFingerprint,
      appliedProposalFingerprint,
      activeBranchId,
      forkedFrom,
      appliedHeadCommandId: demolition?.id ?? null,
      appliedCommandCount: appliedCommands.length,
    },
    intervention: {
      type: demolition ? "demolish-building" : "unchanged-original",
      assetId,
      originalFootprintM: footprintM,
      modifiedFootprintM: demolition ? null : footprintM,
    },
    verification: {
      expectedRainAreaM2,
      expectedRainVolumeM3: expectedRainAreaM2 * intensityMmHr * durationSeconds / 3_600_000,
      minimumRawDepthM: -1e-9,
      volumeToleranceM3: 1e-3,
      minimumProbeClearanceM: 1,
      inundationThresholdM: 0.01,
      lakeAtRest: { initialDepthM: 0.1, durationSeconds: 120, stageToleranceM: 1e-8, speedToleranceMps: 1e-6 },
      exteriorProbes: [
        { id: "upstream-face", pointM: [-1, -13] },
        { id: "downstream-face", pointM: [-1, -37] },
        { id: "east-flank", pointM: [12, -25] },
        { id: "downstream-end", pointM: [-1, -49] },
      ],
    },
    cases: { original, proposal },
  });
}
