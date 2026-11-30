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

/** "Option A" … "Option Z", "Option AA" …, from a count that only ever increases. */
export function alternativeLabel(sequence) {
  if (!Number.isInteger(sequence) || sequence < 1) throw new RangeError("Alternative labels count from 1.");
  let letters = "";
  for (let n = sequence; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  return "Option " + letters;
}

/** Elapsed model time as T+HH:MM. */
export function formatModelTime(timeSeconds) {
  if (!Number.isFinite(timeSeconds) || timeSeconds < 0) return "time unknown";
  const minutes = Math.round(timeSeconds / 60);
  return `T+${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/**
 * Freeze the comparable facts of one screened cut. Ponding is the depth at the
 * timeline frame the cut was screened against, so each alternative names that
 * run, its producer and the frame time: cuts screened against different runs or
 * times are not directly comparable.
 */
export function summarizeExcavationAlternative(dimensions, screening, { label, producerLabel = null, timeSeconds = null } = {}) {
  if (!dimensions || !screening?.syntheticUtilities) throw new TypeError("A screened excavation is required.");
  const imported = screening.importedLayerOverlaps || [];
  const water = screening.surfaceWaterExposure;
  const pondingState = !water?.available ? "no-run" : (water.dewateringAdvisory ? "advisory" : "below-advisory");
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
    pondingState,
    modeledPondingM: pondingState === "advisory" ? water.peakWaterDepthM : null,
    waterSource: water?.available
      ? Object.freeze({
        producerLabel: producerLabel || "producer unknown",
        runLabel: String(water.runId).slice(-8).toUpperCase(),
        timeLabel: formatModelTime(timeSeconds),
      })
      : null,
    unmappedInfrastructure: "unknown",
  });
}

/** Return a new list with the alternative appended, keeping at most the four most recent. */
export function addExcavationAlternative(list, alternative) {
  const next = [...list, alternative];
  return Object.freeze(next.slice(Math.max(0, next.length - MAX_EXCAVATION_ALTERNATIVES)));
}
