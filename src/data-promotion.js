// Promotion readiness for imported geographic layers.
//
// Imported layers never enter calculations in this prototype. This module
// states, per layer, which documented conditions a layer would have to satisfy
// before an engineer could propose it as a calculation input, and which of
// them the session's evidence already meets. It never promotes a layer: the
// strongest outcome is "ready-for-independent-review", and the final check is
// always an out-of-band review that the browser cannot perform.
import { GEOGRAPHIC_REFERENCE_ONLY } from "./geospatial-import.js";

export const PROMOTION_ASSESSMENT_FORMAT = "urban-layer-promotion-assessment";
export const PROMOTION_ASSESSMENT_VERSION = 1;

// Categories whose use in a calculation would need vertical position, not just a 2D footprint.
const DEPTH_DEPENDENT_CATEGORIES = new Set(["drainage", "sewer", "water-supply", "electricity", "telecommunications", "terrain"]);
export const MODEL_INPUT_CANDIDATE = "model-input-candidate";
const UNRESOLVED_LICENSES = /^(unspecified|unknown|review required|license review required)$/i;

function criterion(id, label, met, evidence, remedy) {
  return Object.freeze({ id, label, status: met ? "met" : "unmet", evidence, remedy: met ? null : remedy });
}

/** Assess one reviewed or pending import record. Pure; never mutates or promotes. */
export function assessLayerPromotion(importRecord) {
  const metadata = importRecord?.metadata;
  if (!metadata) throw new TypeError("An import record with metadata is required.");
  const depthDependent = DEPTH_DEPENDENT_CATEGORIES.has(metadata.assetCategory);
  const criteria = [
    criterion("fingerprint", "Source bytes fingerprinted",
      typeof metadata.sourceContentSha256 === "string",
      metadata.sourceContentSha256 || "no SHA-256 recorded",
      "Import the original file so its SHA-256 can be recorded."),
    criterion("display-attestation", "Session display attested",
      metadata.userAttestedAuthorized === true,
      metadata.userAttestedAuthorized ? "user attested local display" : "not attested",
      "Confirm local display rights in the review step."),
    criterion("license-identified", "License identified",
      String(metadata.license ?? "").trim() !== "" && !UNRESOLVED_LICENSES.test(String(metadata.license).trim()),
      metadata.license || "none",
      "Record the dataset's actual license."),
    criterion("license-permits-modelling", "License review permits modelling and derived outputs",
      false,
      "Requires a recorded legal or custodian decision; a license name alone does not establish modelling, derivative or publication rights.",
      "Obtain and record written terms covering model use, derived geometry and publication."),
    criterion("crs", "Coordinate reference system declared and transformed",
      metadata.coordinateReferenceSystem === "OGC:CRS84" && Boolean(metadata.sourceCoordinateReferenceSystem),
      `${metadata.sourceCoordinateReferenceSystem || "unknown"} → ${metadata.coordinateReferenceSystem || "unknown"} (${metadata.coordinateTransformation || "unknown"})`,
      "Declare the source CRS so a documented transformation can be applied."),
    criterion("positional-accuracy", "Positional accuracy declared with a basis",
      Number.isFinite(metadata.positionalAccuracyM) && Boolean(metadata.positionalAccuracyBasis),
      Number.isFinite(metadata.positionalAccuracyM)
        ? `${metadata.positionalAccuracyM} m · basis: ${metadata.positionalAccuracyBasis || "not supplied"}`
        : "unknown",
      "Record the survey or publication accuracy and how it was established."),
    criterion("source-date", "Survey or publication date known",
      Boolean(metadata.sourceDate),
      metadata.sourceDate || "unknown",
      "Record when the source was surveyed or published."),
    // Only the datum is checked here; surveyed depths belong to the independent check.
    criterion("vertical-reference", depthDependent ? "Vertical datum declared (depths still need survey)" : "Vertical datum declared (needed for elevation use)",
      metadata.verticalReferenceSystem && metadata.verticalReferenceSystem !== "unknown",
      metadata.verticalReferenceSystem || "unknown",
      depthDependent
        ? "Depth-dependent assets need surveyed depths against a declared vertical datum."
        : "Declare a vertical datum before using heights or elevations."),
    // A file format (unclassified-import, openstreetmap-vector …) is not a declaration of intended use.
    criterion("intended-for-modelling", "Declared as a candidate model input",
      metadata.contentClass !== GEOGRAPHIC_REFERENCE_ONLY && metadata.intendedUse === MODEL_INPUT_CANDIDATE,
      metadata.contentClass === GEOGRAPHIC_REFERENCE_ONLY ? metadata.contentClass : (metadata.intendedUse || "no modelling-use declaration recorded"),
      metadata.contentClass === GEOGRAPHIC_REFERENCE_ONLY
        ? "This layer is declared geographic reference only; a modelling candidate needs its own reviewed source."
        : "Record that the data custodian supplied this layer as a candidate model input."),
    criterion("independent-check", "Independent geometry check against control points",
      false,
      "Not performable in the browser; requires surveyed check points and a named reviewer.",
      "Compare the geometry with independent control and record the residuals and reviewer."),
  ];
  const unmet = criteria.filter((item) => item.status === "unmet");
  const outOfBand = new Set(["license-permits-modelling", "independent-check"]);
  const status = metadata.contentClass === GEOGRAPHIC_REFERENCE_ONLY
    ? "reference-only"
    : unmet.every((item) => outOfBand.has(item.id))
      ? "ready-for-independent-review"
      : "blocked";
  return Object.freeze({
    format: PROMOTION_ASSESSMENT_FORMAT,
    version: PROMOTION_ASSESSMENT_VERSION,
    layerName: metadata.layerName,
    assetCategory: metadata.assetCategory,
    sourceContentSha256: metadata.sourceContentSha256 || null,
    status,
    promoted: false,
    metCount: criteria.length - unmet.length,
    criteriaCount: criteria.length,
    criteria: Object.freeze(criteria),
    note: "No imported layer enters a calculation in this prototype. Promotion requires the out-of-band license decision and independent geometry check recorded outside the browser.",
  });
}
