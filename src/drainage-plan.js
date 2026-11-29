// Pure scenario-branch drainage planning shared by the interface and the
// external solver case exporter, so both describe identical synthetic inlets.
import {
  SYNTHETIC_DRAIN_BLOCKAGE_GROUPS,
  TRIAL_DRAIN_POINTS,
  applyDrainageInterventions,
} from "./model.js";

export const TRIAL_DRAIN_CAPACITY_M3S = 0.008;

export function trialPresetInlets() {
  return TRIAL_DRAIN_POINTS.map((point, index) => ({
    id: "trial-synthetic-" + (index + 1),
    x: point[0],
    y: point[1],
    capacityM3s: TRIAL_DRAIN_CAPACITY_M3S,
  }));
}

/**
 * Describe one branch of virtual drainage changes, or return null when the
 * selection would leave the synthetic baseline unchanged.
 */
export function buildDrainagePlan({
  baseDrains,
  trialDrains = false,
  customVirtualDrains = [],
  blockGroupKey = "none",
  blockageFraction = 1,
}) {
  const addedInlets = (trialDrains ? trialPresetInlets() : []).concat(customVirtualDrains);
  const blockGroup = SYNTHETIC_DRAIN_BLOCKAGE_GROUPS[blockGroupKey] || SYNTHETIC_DRAIN_BLOCKAGE_GROUPS.none;
  const rawFraction = Number(blockageFraction);
  const fraction = Number.isFinite(rawFraction) && rawFraction > 0 && rawFraction <= 1 ? rawFraction : 1;
  const blockedInletIds = blockGroup.inletIds;
  if (addedInlets.length === 0 && blockedInletIds.length === 0) return null;

  const changes = [];
  if (addedInlets.length > 0) {
    changes.push({ type: "add_virtual_drains", count: addedInlets.length, provenance_status: "synthetic" });
  }
  if (blockedInletIds.length > 0) {
    changes.push({
      type: "block_synthetic_inlets",
      count: blockedInletIds.length,
      blockage_fraction: fraction,
      provenance_status: "synthetic",
    });
  }
  const isPresetTwo = trialDrains && customVirtualDrains.length === 0 && blockedInletIds.length === 0;
  let scenarioName = "Two virtual drains";
  if (!isPresetTwo) {
    const parts = [];
    if (addedInlets.length > 0) parts.push(`+${addedInlets.length} virtual inlet${addedInlets.length === 1 ? "" : "s"}`);
    if (blockedInletIds.length > 0) parts.push(`${Math.round(fraction * 100)}% blocked ×${blockedInletIds.length}`);
    scenarioName = parts.join(" · ");
  }
  return {
    scenarioName,
    changes,
    drains: applyDrainageInterventions(baseDrains, { addedInlets, blockedInletIds, blockageFraction: fraction }),
  };
}
