const VERSION = "urban-inlet-exchange/1";

function record(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object.`);
  }
  return value;
}

function finite(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite number.`);
  }
  return value;
}

function nonNegative(value, label) {
  const number = finite(value, label);
  if (number < 0) throw new RangeError(`${label} must be non-negative.`);
  return number;
}

/**
 * Estimate signed exchange at one idealized surface inlet/manhole.
 * Positive discharge is surface-to-network; negative discharge is surcharge.
 * Coefficients, geometry, heads, and gravity must be supplied by the caller.
 * This is an exchange relation, not a surface or network hydraulic solver.
 * Equation basis: Leandro & Martins (2016), DOI 10.2166/wst.2016.171.
 */
export function calculateInletExchange(input) {
  const values = record(input, "input");
  const sewerHeadM = finite(values.sewerHeadM, "sewerHeadM");
  const surfaceDepthM = nonNegative(values.surfaceDepthM, "surfaceDepthM");
  const inletBedM = finite(values.inletBedM, "inletBedM");
  const weirLengthM = nonNegative(values.weirLengthM, "weirLengthM");
  const openingAreaM2 = nonNegative(values.openingAreaM2, "openingAreaM2");
  const weirCoefficient = nonNegative(values.weirCoefficient, "weirCoefficient");
  const orificeCoefficient = nonNegative(values.orificeCoefficient, "orificeCoefficient");
  const headDeadbandM = nonNegative(values.headDeadbandM, "headDeadbandM");
  const gravityMPerS2 = finite(values.gravityMPerS2, "gravityMPerS2");
  if (gravityMPerS2 <= 0) throw new RangeError("gravityMPerS2 must be positive.");

  const surfaceHeadM = inletBedM + surfaceDepthM;
  if (!Number.isFinite(surfaceHeadM)) throw new RangeError("Surface head overflowed.");

  let regime = "head-deadband";
  let drivingHeadM = 0;
  let dischargeM3PerS = 0;
  if (sewerHeadM < inletBedM) {
    if (surfaceDepthM > headDeadbandM && weirLengthM > 0) {
      regime = "surface-to-network-weir";
      drivingHeadM = surfaceDepthM;
      dischargeM3PerS = weirCoefficient * weirLengthM * surfaceDepthM
        * Math.sqrt(2 * gravityMPerS2 * surfaceDepthM);
    } else {
      regime = surfaceDepthM <= headDeadbandM ? "dry-or-head-deadband" : "zero-width-weir";
    }
  } else if (sewerHeadM < surfaceHeadM - headDeadbandM) {
    regime = "surface-to-network-orifice";
    drivingHeadM = surfaceHeadM - sewerHeadM;
    dischargeM3PerS = orificeCoefficient * openingAreaM2
      * Math.sqrt(2 * gravityMPerS2 * drivingHeadM);
  } else if (sewerHeadM > surfaceHeadM + headDeadbandM) {
    regime = "network-to-surface-surcharge";
    drivingHeadM = sewerHeadM - surfaceHeadM;
    dischargeM3PerS = -orificeCoefficient * openingAreaM2
      * Math.sqrt(2 * gravityMPerS2 * drivingHeadM);
  }

  if (!Number.isFinite(dischargeM3PerS)) throw new RangeError("Exchange discharge overflowed.");
  return Object.freeze({
    version: VERSION,
    method: "bidirectional-weir-orifice",
    regime,
    surfaceHeadM,
    drivingHeadM,
    dischargeM3PerS,
    signConvention: "positive surface-to-network; negative network-to-surface",
    scope: "Instantaneous idealized inlet exchange only; coefficients are caller-supplied and require calibration. No surface or pipe hydraulics are solved.",
  });
}

/**
 * Prevent an exchange step from withdrawing more water than the surface cell
 * contains. Reverse surcharge is left to the network solver's available state.
 */
export function limitSurfaceCapture(dischargeM3PerS, availableSurfaceVolumeM3, stepSeconds) {
  const discharge = finite(dischargeM3PerS, "dischargeM3PerS");
  const available = nonNegative(availableSurfaceVolumeM3, "availableSurfaceVolumeM3");
  const duration = finite(stepSeconds, "stepSeconds");
  if (duration <= 0) throw new RangeError("stepSeconds must be positive.");

  const requestedVolumeM3 = discharge * duration;
  const maximumCaptureM3PerS = available / duration;
  if (!Number.isFinite(requestedVolumeM3) || !Number.isFinite(maximumCaptureM3PerS)) {
    throw new RangeError("Exchange step overflowed; reduce the values or split the timestep.");
  }
  const appliedDischargeM3PerS = discharge > 0
    ? Math.min(discharge, maximumCaptureM3PerS)
    : discharge;
  const appliedVolumeM3 = appliedDischargeM3PerS * duration;
  if (!Number.isFinite(appliedVolumeM3)) throw new RangeError("Applied exchange volume overflowed.");

  return Object.freeze({
    requestedDischargeM3PerS: discharge,
    appliedDischargeM3PerS,
    requestedVolumeM3,
    appliedVolumeM3,
    surfaceToNetworkVolumeM3: Math.max(0, appliedVolumeM3),
    networkToSurfaceVolumeM3: Math.max(0, -appliedVolumeM3),
    limitedBySurfaceAvailability: discharge > 0 && appliedDischargeM3PerS < discharge,
    scope: "Surface availability cap only; a network solver must determine accepted capture and available surcharge volume.",
  });
}
