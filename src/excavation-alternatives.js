// Side-by-side comparison of screened excavation alternatives. Each entry keeps
// the counts the screening produced, unchanged and separated by evidence class.
// No composite score or "safest option" is derived: a cut with fewer recorded
// intersections is not shown to be safe, because unmapped assets stay unknown.

export const MAX_EXCAVATION_ALTERNATIVES = 4;

const STATUS_LABELS = Object.freeze({
  "potential-conflict": "Recorded intersection",
  "horizontal-overlap-depth-unknown": "Overlap · depth unknown",
  nearby: "Nearby only",
  "no-recorded-conflict": "None recorded",
});

/** Freeze the comparable facts of one screened cut. */
export function summarizeExcavationAlternative(dimensions, screening, { label, producerLabel = null } = {}) {
  if (!dimensions || !screening?.syntheticUtilities) throw new TypeError("A screened excavation is required.");
  const imported = screening.importedLayerOverlaps || [];
  const water = screening.surfaceWaterExposure;
  return Object.freeze({
    label: String(label || "Alternative"),
    centerLocalM: Object.freeze({ eastM: dimensions.x, northM: dimensions.y }),
    lengthM: dimensions.lengthM,
    widthM: dimensions.widthM,
    depthM: dimensions.depthM,
    angleDeg: dimensions.angleDeg,
    volumeM3: dimensions.lengthM * dimensions.widthM * dimensions.depthM,
    status: screening.overallStatus,
    statusLabel: STATUS_LABELS[screening.overallStatus] || screening.overallStatus,
    syntheticUtilitiesIntersected: Object.freeze(screening.syntheticUtilities.direct.map((asset) => asset.name)),
    syntheticUtilitiesNearby: screening.syntheticUtilities.nearby.length,
    syntheticBuildingsWithinSetback: screening.syntheticBuildingProximity.direct.length
      + screening.syntheticBuildingProximity.nearby.length,
    roadCorridorsCut: screening.roadCorridorOverlaps.length,
    importedOverlapsDepthUnknown: imported.length,
    modeledPondingPeakM: water?.dewateringAdvisory ? water.peakWaterDepthM : null,
    pondingProducer: water?.dewateringAdvisory ? producerLabel : null,
    unmappedInfrastructure: "unknown",
  });
}

/** Return a new list with the alternative appended, keeping at most the four most recent. */
export function addExcavationAlternative(list, alternative) {
  const next = [...list, alternative];
  return Object.freeze(next.slice(Math.max(0, next.length - MAX_EXCAVATION_ALTERNATIVES)));
}
