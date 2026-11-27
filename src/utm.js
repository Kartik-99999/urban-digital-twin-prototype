const WGS84_SEMI_MAJOR_AXIS_M = 6_378_137;
const WGS84_INVERSE_FLATTENING = 298.257223563;
const WGS84_FLATTENING = 1 / WGS84_INVERSE_FLATTENING;
const WGS84_ECCENTRICITY_SQUARED = WGS84_FLATTENING * (2 - WGS84_FLATTENING);
const WGS84_SECOND_ECCENTRICITY_SQUARED = WGS84_ECCENTRICITY_SQUARED / (1 - WGS84_ECCENTRICITY_SQUARED);
const UTM_SCALE_FACTOR = 0.9996;
const RADIANS_PER_DEGREE = Math.PI / 180;

/**
 * Convert northern-hemisphere WGS 84 UTM easting/northing to longitude/latitude.
 * This bounded inverse series is for visual GIS placement, not survey correction.
 */
export function inverseWgs84Utm(eastingM, northingM, zone) {
  if (!Number.isInteger(zone) || zone < 1 || zone > 60) {
    throw new RangeError("UTM zone must be an integer from 1 through 60.");
  }
  if (!Number.isFinite(eastingM) || !Number.isFinite(northingM)) {
    throw new TypeError("UTM easting and northing must be finite numbers.");
  }
  if (eastingM < 100_000 || eastingM > 900_000 || northingM < 0 || northingM > 9_400_000) {
    throw new RangeError("UTM coordinates are outside the supported northern-hemisphere bounds.");
  }

  const eccentricitySquared = WGS84_ECCENTRICITY_SQUARED;
  const eccentricityPrimeSquared = WGS84_SECOND_ECCENTRICITY_SQUARED;
  const e1 = (1 - Math.sqrt(1 - eccentricitySquared)) / (1 + Math.sqrt(1 - eccentricitySquared));
  const mu = (northingM / UTM_SCALE_FACTOR) / (WGS84_SEMI_MAJOR_AXIS_M * (
    1 - eccentricitySquared / 4 - 3 * eccentricitySquared ** 2 / 64 - 5 * eccentricitySquared ** 3 / 256
  ));
  const phi1 = mu
    + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu)
    + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
    + (151 * e1 ** 3 / 96) * Math.sin(6 * mu)
    + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const sinPhi1 = Math.sin(phi1);
  const cosPhi1 = Math.cos(phi1);
  const tanPhi1 = Math.tan(phi1);
  const n1 = WGS84_SEMI_MAJOR_AXIS_M / Math.sqrt(1 - eccentricitySquared * sinPhi1 ** 2);
  const t1 = tanPhi1 ** 2;
  const c1 = eccentricityPrimeSquared * cosPhi1 ** 2;
  const r1 = WGS84_SEMI_MAJOR_AXIS_M * (1 - eccentricitySquared)
    / (1 - eccentricitySquared * sinPhi1 ** 2) ** 1.5;
  const d = (eastingM - 500_000) / (n1 * UTM_SCALE_FACTOR);
  const d2 = d ** 2;
  const d3 = d ** 3;
  const d4 = d ** 4;
  const d5 = d ** 5;
  const d6 = d ** 6;
  const latitudeRadians = phi1 - (n1 * tanPhi1 / r1) * (
    d2 / 2
    - (5 + 3 * t1 + 10 * c1 - 4 * c1 ** 2 - 9 * eccentricityPrimeSquared) * d4 / 24
    + (61 + 90 * t1 + 298 * c1 + 45 * t1 ** 2 - 252 * eccentricityPrimeSquared - 3 * c1 ** 2) * d6 / 720
  );
  const centralMeridianRadians = (zone * 6 - 183) * RADIANS_PER_DEGREE;
  const longitudeRadians = centralMeridianRadians + (
    d - (1 + 2 * t1 + c1) * d3 / 6
    + (5 - 2 * c1 + 28 * t1 - 3 * c1 ** 2 + 8 * eccentricityPrimeSquared + 24 * t1 ** 2) * d5 / 120
  ) / cosPhi1;
  const longitude = longitudeRadians / RADIANS_PER_DEGREE;
  const latitude = latitudeRadians / RADIANS_PER_DEGREE;
  const west = zone * 6 - 186;
  const east = zone * 6 - 180;
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)
      || latitude < -1e-10 || latitude > 84 + 1e-10
      || longitude < west - 1e-7 || longitude > east + 1e-7) {
    throw new RangeError(`UTM coordinates are outside the northern area of zone ${zone}.`);
  }
  return [longitude, latitude];
}
