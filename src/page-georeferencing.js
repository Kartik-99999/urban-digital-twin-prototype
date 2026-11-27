export const PAGE_GEOREFERENCE_FORMAT = "urban-page-georeference-candidate";
export const PAGE_GEOREFERENCE_VERSION = 1;
export const PAGE_GEOREFERENCE_LIMITS = Object.freeze({ controlPoints: 256, pageDimensionPx: 100_000 });

const sourceHashPattern = /^sha256:[a-f0-9]{64}$/;
const supportedUnits = new Set(["m", "ft", "US survey ft"]);

function assertObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${label} must be an object.`);
}

function assertString(value, label, maxLength = 500) {
  if (typeof value !== "string" || !value.trim() || value.length > maxLength) {
    throw new TypeError(`${label} must be a non-empty string of at most ${maxLength} characters.`);
  }
}

function finite(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new TypeError(`${label} must be a finite number.`);
  return value;
}

function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function ensurePageAndReference(sourcePage, targetReference) {
  assertObject(sourcePage, "sourcePage");
  if (!Number.isInteger(sourcePage.pageNumber) || sourcePage.pageNumber < 1) {
    throw new RangeError("sourcePage.pageNumber must be a positive integer.");
  }
  if (!Number.isInteger(sourcePage.widthPx) || !Number.isInteger(sourcePage.heightPx) ||
      sourcePage.widthPx < 1 || sourcePage.heightPx < 1 ||
      sourcePage.widthPx > PAGE_GEOREFERENCE_LIMITS.pageDimensionPx ||
      sourcePage.heightPx > PAGE_GEOREFERENCE_LIMITS.pageDimensionPx) {
    throw new RangeError(`Page dimensions must be integers from 1 to ${PAGE_GEOREFERENCE_LIMITS.pageDimensionPx} pixels.`);
  }
  if (typeof sourcePage.sourcePdfSha256 !== "string" || !sourceHashPattern.test(sourcePage.sourcePdfSha256)) {
    throw new TypeError("sourcePage.sourcePdfSha256 must be the source PDF SHA-256 fingerprint.");
  }
  if (typeof sourcePage.pageRasterSha256 !== "string" || !sourceHashPattern.test(sourcePage.pageRasterSha256)) {
    throw new TypeError("sourcePage.pageRasterSha256 must fingerprint the exact raster used to select pixel controls.");
  }
  assertObject(sourcePage.rasterization, "sourcePage.rasterization");
  assertString(sourcePage.rasterization.engine, "sourcePage.rasterization.engine", 128);
  assertString(sourcePage.rasterization.engineVersion, "sourcePage.rasterization.engineVersion", 64);
  if (!new Set(["media-box", "crop-box", "trim-box", "bleed-box", "art-box"]).has(sourcePage.rasterization.pageBox)) {
    throw new TypeError("sourcePage.rasterization.pageBox must identify the rendered PDF page box.");
  }
  const dpi = finite(sourcePage.rasterization.dpi, "sourcePage.rasterization.dpi");
  if (dpi <= 0 || dpi > 2400) throw new RangeError("sourcePage.rasterization.dpi must be greater than 0 and at most 2400.");
  if (![0, 90, 180, 270].includes(sourcePage.rasterization.rotationDegrees)) {
    throw new RangeError("sourcePage.rasterization.rotationDegrees must be 0, 90, 180, or 270.");
  }
  assertObject(targetReference, "targetReference");
  if (targetReference.kind !== "projected") {
    throw new TypeError("A projected target CRS is required so affine residuals use linear coordinate units.");
  }
  assertString(targetReference.horizontalCrs, "targetReference.horizontalCrs", 256);
  if (!supportedUnits.has(targetReference.units)) {
    throw new TypeError("Target coordinate units must be m, ft, or US survey ft.");
  }
  if (!Array.isArray(targetReference.axisOrder) || targetReference.axisOrder.length !== 2 ||
      targetReference.axisOrder.some((axis) => typeof axis !== "string" || !axis.trim() || axis.length > 64)) {
    throw new TypeError("targetReference.axisOrder must explicitly name both coordinate axes in order.");
  }
  if (targetReference.axisOrder[0] === targetReference.axisOrder[1]) {
    throw new TypeError("Target coordinate axis names must be distinct.");
  }
}

function validateControlPoints(controlPoints, sourcePage) {
  if (!Array.isArray(controlPoints) || controlPoints.length < 3 ||
      controlPoints.length > PAGE_GEOREFERENCE_LIMITS.controlPoints) {
    throw new RangeError(`Provide between 3 and ${PAGE_GEOREFERENCE_LIMITS.controlPoints} control points.`);
  }
  const ids = new Set();
  return controlPoints.map((point, index) => {
    const label = `controlPoints[${index}]`;
    assertObject(point, label);
    assertString(point.id, `${label}.id`, 128);
    if (ids.has(point.id)) throw new TypeError(`Duplicate control point ID: ${point.id}.`);
    ids.add(point.id);
    assertString(point.reference, `${label}.reference`, 1000);
    assertObject(point.pixel, `${label}.pixel`);
    assertObject(point.coordinate, `${label}.coordinate`);
    const pixelX = finite(point.pixel.x, `${label}.pixel.x`);
    const pixelY = finite(point.pixel.y, `${label}.pixel.y`);
    const coordinateX = finite(point.coordinate.x, `${label}.coordinate.x`);
    const coordinateY = finite(point.coordinate.y, `${label}.coordinate.y`);
    if (pixelX < 0 || pixelX > sourcePage.widthPx || pixelY < 0 || pixelY > sourcePage.heightPx) {
      throw new RangeError(`${label} pixel coordinates must fall within the declared page bounds.`);
    }
    return {
      id: point.id,
      reference: point.reference,
      pixel: { x: pixelX, y: pixelY },
      coordinate: { x: coordinateX, y: coordinateY },
    };
  });
}

function normalizeAuthorizationAttestation(attestation) {
  if (attestation === undefined || attestation === null) {
    return {
      rasterMatchesPdfAttested: false,
      localGeoreferencingAuthorizedAttested: false,
      recordedAt: null,
    };
  }
  assertObject(attestation, "authorizationAttestation");
  if (attestation.rasterMatchesPdf !== true || attestation.localGeoreferencingAuthorized !== true) {
    throw new TypeError("Authorization attestation must confirm the raster/PDF page match and permission for local georeferencing.");
  }
  assertString(attestation.recordedAt, "authorizationAttestation.recordedAt", 64);
  if (!Number.isFinite(Date.parse(attestation.recordedAt))) {
    throw new TypeError("authorizationAttestation.recordedAt must be an ISO-compatible timestamp.");
  }
  return {
    rasterMatchesPdfAttested: true,
    localGeoreferencingAuthorizedAttested: true,
    recordedAt: attestation.recordedAt,
  };
}

function fitCoefficients(points) {
  const pixelXMean = mean(points.map((point) => point.pixel.x));
  const pixelYMean = mean(points.map((point) => point.pixel.y));
  const coordinateXMean = mean(points.map((point) => point.coordinate.x));
  const coordinateYMean = mean(points.map((point) => point.coordinate.y));
  const pixelXScale = Math.sqrt(mean(points.map((point) => (point.pixel.x - pixelXMean) ** 2)));
  const pixelYScale = Math.sqrt(mean(points.map((point) => (point.pixel.y - pixelYMean) ** 2)));
  if (pixelXScale === 0 || pixelYScale === 0) throw new RangeError("Control points must span both page pixel axes.");

  const normalized = points.map((point) => ({
    x: (point.pixel.x - pixelXMean) / pixelXScale,
    y: (point.pixel.y - pixelYMean) / pixelYScale,
    dx: point.coordinate.x - coordinateXMean,
    dy: point.coordinate.y - coordinateYMean,
  }));
  const xx = normalized.reduce((sum, point) => sum + point.x * point.x, 0);
  const yy = normalized.reduce((sum, point) => sum + point.y * point.y, 0);
  const xy = normalized.reduce((sum, point) => sum + point.x * point.y, 0);
  const rankRatio = xx > 0 && yy > 0 ? Math.max(0, (xx * yy - xy * xy) / (xx * yy)) : 0;
  if (!Number.isFinite(rankRatio) || rankRatio < 1e-10) {
    throw new RangeError("Control points are collinear or too close to collinear for an affine fit.");
  }
  const determinant = xx * yy - xy * xy;
  const xDx = normalized.reduce((sum, point) => sum + point.x * point.dx, 0);
  const yDx = normalized.reduce((sum, point) => sum + point.y * point.dx, 0);
  const xDy = normalized.reduce((sum, point) => sum + point.x * point.dy, 0);
  const yDy = normalized.reduce((sum, point) => sum + point.y * point.dy, 0);

  const a = (xDx * yy - yDx * xy) / determinant / pixelXScale;
  const b = (yDx * xx - xDx * xy) / determinant / pixelYScale;
  const d = (xDy * yy - yDy * xy) / determinant / pixelXScale;
  const e = (yDy * xx - xDy * xy) / determinant / pixelYScale;
  const c = coordinateXMean - a * pixelXMean - b * pixelYMean;
  const f = coordinateYMean - d * pixelXMean - e * pixelYMean;
  const transform = [c, a, b, f, d, e];
  if (transform.some((value) => !Number.isFinite(value))) throw new RangeError("Fitted affine coefficients are not finite.");

  const linearDeterminant = a * e - b * d;
  const xAxisScale = Math.hypot(a, d);
  const yAxisScale = Math.hypot(b, e);
  const nonSingularRatio = xAxisScale > 0 && yAxisScale > 0
    ? Math.abs(linearDeterminant) / (xAxisScale * yAxisScale)
    : 0;
  if (!Number.isFinite(nonSingularRatio) || nonSingularRatio < 1e-10) {
    throw new RangeError("Fitted transform collapses the page to a line and cannot be inverted.");
  }
  return {
    transform,
    rankRatio,
    linearDeterminant,
  };
}

export function applyPageGeotransform(geotransform, pixel) {
  if (!Array.isArray(geotransform) || geotransform.length !== 6) {
    throw new TypeError("A six-coefficient affine geotransform is required.");
  }
  assertObject(pixel, "pixel");
  const [originX, pixelX, lineX, originY, pixelY, lineY] = geotransform.map((value, index) => finite(value, `geotransform[${index}]`));
  const x = finite(pixel.x, "pixel.x");
  const y = finite(pixel.y, "pixel.y");
  return { x: originX + x * pixelX + y * lineX, y: originY + x * pixelY + y * lineY };
}

export function invertPageGeotransform(geotransform, coordinate) {
  if (!Array.isArray(geotransform) || geotransform.length !== 6) {
    throw new TypeError("A six-coefficient affine geotransform is required.");
  }
  assertObject(coordinate, "coordinate");
  const [originX, pixelX, lineX, originY, pixelY, lineY] = geotransform.map((value, index) => finite(value, `geotransform[${index}]`));
  const x = finite(coordinate.x, "coordinate.x") - originX;
  const y = finite(coordinate.y, "coordinate.y") - originY;
  const determinant = pixelX * lineY - lineX * pixelY;
  if (!Number.isFinite(determinant) || determinant === 0) throw new RangeError("Affine geotransform is singular and cannot be inverted.");
  return {
    x: (x * lineY - lineX * y) / determinant,
    y: (pixelX * y - x * pixelY) / determinant,
  };
}

export function fitPageAffineGeoreference({
  sourcePage,
  targetReference,
  controlPoints,
  authorizationAttestation = null,
  createdAt = new Date().toISOString(),
}) {
  ensurePageAndReference(sourcePage, targetReference);
  assertString(createdAt, "createdAt", 64);
  if (!Number.isFinite(Date.parse(createdAt))) throw new TypeError("createdAt must be an ISO-compatible timestamp.");
  const attestation = normalizeAuthorizationAttestation(authorizationAttestation);
  const points = validateControlPoints(controlPoints, sourcePage);
  const fit = fitCoefficients(points);
  const residuals = points.map((point) => {
    const estimate = applyPageGeotransform(fit.transform, point.pixel);
    const residualX = point.coordinate.x - estimate.x;
    const residualY = point.coordinate.y - estimate.y;
    return {
      id: point.id,
      residualX,
      residualY,
      residualDistance: Math.hypot(residualX, residualY),
    };
  });
  if (residuals.some((residual) =>
    !Number.isFinite(residual.residualX) || !Number.isFinite(residual.residualY) || !Number.isFinite(residual.residualDistance))) {
    throw new RangeError("Control residuals exceed the finite numeric range.");
  }
  const squaredResidualTotal = residuals.reduce((sum, residual) => sum + residual.residualDistance ** 2, 0);
  if (!Number.isFinite(squaredResidualTotal)) throw new RangeError("Control residual diagnostics exceed the finite numeric range.");
  const rmsResidual = Math.sqrt(squaredResidualTotal / residuals.length);
  const maxResidual = Math.max(...residuals.map((residual) => residual.residualDistance));
  const degreesOfFreedom = points.length * 2 - 6;

  return {
    format: PAGE_GEOREFERENCE_FORMAT,
    version: PAGE_GEOREFERENCE_VERSION,
    status: "candidate-needs-human-review",
    sourcePage: {
      pageNumber: sourcePage.pageNumber,
      widthPx: sourcePage.widthPx,
      heightPx: sourcePage.heightPx,
      pixelOrigin: "top-left; x right, y down; page edges span [0,width] × [0,height]",
      sourcePdfSha256: sourcePage.sourcePdfSha256,
      pageRasterSha256: sourcePage.pageRasterSha256,
      rasterization: {
        engine: sourcePage.rasterization.engine,
        engineVersion: sourcePage.rasterization.engineVersion,
        pageBox: sourcePage.rasterization.pageBox,
        dpi: sourcePage.rasterization.dpi,
        rotationDegrees: sourcePage.rasterization.rotationDegrees,
        metadataClaimsVerified: false,
      },
    },
    targetReference: {
      kind: "projected",
      horizontalCrs: targetReference.horizontalCrs,
      units: targetReference.units,
      axisOrder: [...targetReference.axisOrder],
      metadataClaimsVerified: false,
    },
    method: {
      type: "2d-affine-least-squares",
      weighting: "equal-weight control points",
      outlierRejection: "none",
      geotransformOrder: ["originX", "pixelX", "lineX", "originY", "pixelY", "lineY"],
    },
    geotransform: fit.transform,
    controlPoints: points.map((point, index) => ({ ...point, residual: residuals[index] })),
    diagnostics: {
      controlPointCount: points.length,
      degreesOfFreedom,
      rmsControlResidual: rmsResidual,
      maximumControlResidual: maxResidual,
      units: targetReference.units,
      sourceDesignRankRatio: fit.rankRatio,
      linearDeterminant: fit.linearDeterminant,
      residualMeaning: degreesOfFreedom === 0
        ? "Three-point exact fit has zero residual degrees of freedom; residuals cannot assess independent fit quality."
        : "Residuals describe control-point fit only; they are not independent positional-accuracy or survey-accuracy estimates.",
      independentCheckPoints: 0,
    },
    createdAt,
    provenance: {
      controlPointClaimsVerified: false,
      sourceRightsVerified: false,
      sourcePageRasterMatchesPdfAttested: attestation.rasterMatchesPdfAttested,
      localGeoreferencingAuthorizedAttested: attestation.localGeoreferencingAuthorizedAttested,
      authorizationAttestedAt: attestation.recordedAt,
      verticalDatum: null,
      assetPromotionAllowed: false,
    },
  };
}
