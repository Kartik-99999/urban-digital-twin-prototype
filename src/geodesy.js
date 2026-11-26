const WGS84_SEMI_MAJOR_M = 6_378_137;
const WGS84_FLATTENING = 1 / 298.257223563;
const WGS84_ECCENTRICITY_SQUARED = WGS84_FLATTENING * (2 - WGS84_FLATTENING);
const WGS84_SEMI_MINOR_M = WGS84_SEMI_MAJOR_M * (1 - WGS84_FLATTENING);

export const WGS84_LOCAL_FRAME_ID = "LOCAL:WGS84-ENU";
export const WGS84_LOCAL_FRAME_TRANSFORM = "WGS 84 geodetic coordinates transformed through WGS 84 ellipsoid ECEF into a local East-North-Up tangent frame.";

function finite(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite number.`);
  }
  return value;
}

function validateGeographic(longitudeDeg, latitudeDeg, ellipsoidHeightM) {
  finite(longitudeDeg, "Longitude");
  finite(latitudeDeg, "Latitude");
  finite(ellipsoidHeightM, "Ellipsoid height");
  if (longitudeDeg < -180 || longitudeDeg > 180 || latitudeDeg < -90 || latitudeDeg > 90) {
    throw new RangeError("Longitude or latitude is outside WGS 84 bounds.");
  }
}

function geodeticToEcef(longitudeDeg, latitudeDeg, ellipsoidHeightM) {
  const longitude = longitudeDeg * Math.PI / 180;
  const latitude = latitudeDeg * Math.PI / 180;
  const sinLatitude = Math.sin(latitude);
  const cosLatitude = Math.cos(latitude);
  const primeVerticalRadius = WGS84_SEMI_MAJOR_M
    / Math.sqrt(1 - WGS84_ECCENTRICITY_SQUARED * sinLatitude ** 2);
  return [
    (primeVerticalRadius + ellipsoidHeightM) * cosLatitude * Math.cos(longitude),
    (primeVerticalRadius + ellipsoidHeightM) * cosLatitude * Math.sin(longitude),
    (primeVerticalRadius * (1 - WGS84_ECCENTRICITY_SQUARED) + ellipsoidHeightM) * sinLatitude,
  ];
}

function ecefToGeodetic(x, y, z) {
  const longitude = Math.atan2(y, x);
  const horizontalRadius = Math.hypot(x, y);
  let latitude = Math.atan2(z, horizontalRadius * (1 - WGS84_ECCENTRICITY_SQUARED));
  let ellipsoidHeightM = 0;

  for (let iteration = 0; iteration < 10; iteration += 1) {
    const sinLatitude = Math.sin(latitude);
    const cosLatitude = Math.cos(latitude);
    const primeVerticalRadius = WGS84_SEMI_MAJOR_M
      / Math.sqrt(1 - WGS84_ECCENTRICITY_SQUARED * sinLatitude ** 2);
    ellipsoidHeightM = Math.abs(cosLatitude) > 1e-10
      ? horizontalRadius / cosLatitude - primeVerticalRadius
      : z / sinLatitude - primeVerticalRadius * (1 - WGS84_ECCENTRICITY_SQUARED);
    const nextLatitude = Math.atan2(
      z,
      horizontalRadius * (1 - WGS84_ECCENTRICITY_SQUARED
        * primeVerticalRadius / (primeVerticalRadius + ellipsoidHeightM)),
    );
    if (Math.abs(nextLatitude - latitude) < 1e-14) {
      latitude = nextLatitude;
      break;
    }
    latitude = nextLatitude;
  }

  return Object.freeze({
    longitudeDeg: longitude * 180 / Math.PI,
    latitudeDeg: latitude * 180 / Math.PI,
    ellipsoidHeightM,
  });
}

/** Build a local WGS 84 ENU frame anchored to an ellipsoidal geographic position. */
export function createWgs84EnuFrame({ longitudeDeg, latitudeDeg, ellipsoidHeightM = 0 }) {
  validateGeographic(longitudeDeg, latitudeDeg, ellipsoidHeightM);
  const origin = geodeticToEcef(longitudeDeg, latitudeDeg, ellipsoidHeightM);
  const longitude = longitudeDeg * Math.PI / 180;
  const latitude = latitudeDeg * Math.PI / 180;
  const sinLongitude = Math.sin(longitude);
  const cosLongitude = Math.cos(longitude);
  const sinLatitude = Math.sin(latitude);
  const cosLatitude = Math.cos(latitude);
  const eastAxis = [-sinLongitude, cosLongitude, 0];
  const northAxis = [-sinLatitude * cosLongitude, -sinLatitude * sinLongitude, cosLatitude];
  const upAxis = [cosLatitude * cosLongitude, cosLatitude * sinLongitude, sinLatitude];

  function geographicToEnu(targetLongitudeDeg, targetLatitudeDeg, targetHeightM = 0) {
    validateGeographic(targetLongitudeDeg, targetLatitudeDeg, targetHeightM);
    const target = geodeticToEcef(targetLongitudeDeg, targetLatitudeDeg, targetHeightM);
    const delta = target.map((value, index) => value - origin[index]);
    const dot = (axis) => delta.reduce((sum, value, index) => sum + value * axis[index], 0);
    return Object.freeze({ eastM: dot(eastAxis), northM: dot(northAxis), upM: dot(upAxis) });
  }

  function enuToGeographic(eastM, northM, upM = 0) {
    finite(eastM, "East coordinate");
    finite(northM, "North coordinate");
    finite(upM, "Up coordinate");
    const local = [eastM, northM, upM];
    const axes = [eastAxis, northAxis, upAxis];
    const ecef = origin.map((value, index) => value
      + axes.reduce((sum, axis, axisIndex) => sum + axis[index] * local[axisIndex], 0));
    return ecefToGeodetic(...ecef);
  }

  // Find the ellipsoid intersection for a local east/north location. This keeps
  // map points on the WGS 84 surface while preserving their ENU horizontal values.
  function groundToGeographic(eastM, northM) {
    finite(eastM, "East coordinate");
    finite(northM, "North coordinate");
    if (Math.hypot(eastM, northM) > 1_000_000) {
      throw new RangeError("A local ENU frame is limited to positions within 1,000 km of its anchor.");
    }
    const atZeroUp = origin.map((value, index) => value
      + eastAxis[index] * eastM + northAxis[index] * northM);
    let upM = -(eastM ** 2 + northM ** 2) / (2 * WGS84_SEMI_MAJOR_M);

    for (let iteration = 0; iteration < 8; iteration += 1) {
      const point = atZeroUp.map((value, index) => value + upAxis[index] * upM);
      const surfaceResidual = point[0] ** 2 / WGS84_SEMI_MAJOR_M ** 2
        + point[1] ** 2 / WGS84_SEMI_MAJOR_M ** 2
        + point[2] ** 2 / WGS84_SEMI_MINOR_M ** 2 - 1;
      const derivative = 2 * (point[0] * upAxis[0] / WGS84_SEMI_MAJOR_M ** 2
        + point[1] * upAxis[1] / WGS84_SEMI_MAJOR_M ** 2
        + point[2] * upAxis[2] / WGS84_SEMI_MINOR_M ** 2);
      if (Math.abs(derivative) < 1e-15) throw new RangeError("Could not intersect this local ENU position with the WGS 84 ellipsoid.");
      const correction = surfaceResidual / derivative;
      upM -= correction;
      if (Math.abs(correction) < 1e-9) break;
    }

    const surfacePoint = atZeroUp.map((value, index) => value + upAxis[index] * upM);
    return ecefToGeodetic(...surfacePoint);
  }

  return Object.freeze({
    id: WGS84_LOCAL_FRAME_ID,
    anchorWgs84: Object.freeze({ longitudeDeg, latitudeDeg, ellipsoidHeightM }),
    geographicToEnu,
    enuToGeographic,
    groundToGeographic,
  });
}
