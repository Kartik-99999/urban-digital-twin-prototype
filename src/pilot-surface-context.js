export const PILOT_SURFACE_URL = new URL("../data/chennai-surface/pantheon-glo30.json", import.meta.url);
const PILOT_SURFACE_SHA256 = "c1e69f5dbc2548376790a72bd7cee682a6ffe655b68f7e2989dd7b24beececeb";
const SOURCE_TILE_SHA256 = "93a01adb7be880f39fb500487d89e2b089bdac3772fdfff4e4ef055e04111e2d";
const CROP_FLOAT32_SHA256 = "b3d19182eedcec20621e86114cf4f89f2c1b83618f4d0fb599949dec86e0b5b8";
const PILOT_BOUNDS = [80.2638, 13.0738, 80.2662, 13.0762];
const CELL_STEP = 1 / 3600;

// Display clearance above the ellipsoid. Native heights stay in EGM2008.
const SCENE_CLEARANCE_M = 1.25;

export function validatePilotSurface(surface) {
  if (surface?.schemaVersion !== 1 || surface.visualOnly !== true
      || surface.horizontalCrs !== "EPSG:4326" || surface.verticalDatum !== "EGM2008" || surface.verticalUnits !== "m"
      || surface.registration !== "PixelIsPoint" || surface.columns !== 9 || surface.rows !== 9
      || Math.abs(surface.longitudeStepDegrees - CELL_STEP) > 1e-12
      || Math.abs(surface.latitudeStepDegrees + CELL_STEP) > 1e-12
      || !Number.isFinite(surface.longitudeStepDegrees) || !Number.isFinite(surface.latitudeStepDegrees)
      || surface.sourceSha256 !== SOURCE_TILE_SHA256 || surface.cropFloat32LittleEndianSha256 !== CROP_FLOAT32_SHA256) {
    throw new TypeError("Unexpected Chennai surface source, raster registration or vertical datum.");
  }
  const { firstLongitude, firstLatitude, columns, rows, longitudeStepDegrees, latitudeStepDegrees, heightsM } = surface;
  const [west, south, east, north] = PILOT_BOUNDS;
  if (!Number.isFinite(firstLongitude) || !Number.isFinite(firstLatitude)
      || firstLongitude < west || firstLatitude > north
      || firstLongitude + (columns - 1) * longitudeStepDegrees > east
      || firstLatitude + (rows - 1) * latitudeStepDegrees < south) {
    throw new RangeError("Surface sample coordinates fall outside the Chennai crop.");
  }
  if (!Array.isArray(heightsM) || heightsM.length !== rows * columns
      || heightsM.some((height) => height !== null && !Number.isFinite(height))) {
    throw new TypeError("Expected a row-major array of source heights or explicit no-data samples.");
  }
  const validHeights = heightsM.filter(Number.isFinite);
  if (validHeights.length === 0 || surface.referenceHeightM !== Math.min(...validHeights)) {
    throw new RangeError("The relative reference must equal the lowest valid source sample.");
  }
  if (![surface.attribution, surface.liabilityNotice, surface.product, surface.tileId, surface.licenseUrl]
    .every((field) => typeof field === "string" && field.trim())) {
    throw new TypeError("Missing surface data provenance.");
  }
  return Object.freeze({ ...surface, heightsM: Object.freeze([...heightsM]) });
}

export async function loadPilotSurface(fetchResource = fetch) {
  const response = await fetchResource(PILOT_SURFACE_URL);
  if (!response.ok) throw new Error(`Could not load the Chennai surface (HTTP ${response.status}).`);
  if (!globalThis.crypto?.subtle) throw new Error("Open the app over HTTPS or localhost to verify the surface data.");
  const bytes = await response.arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (hex !== PILOT_SURFACE_SHA256) throw new Error("Chennai surface fingerprint mismatch.");
  return validatePilotSurface(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
}

export function createSurfaceMesh(surface) {
  const { columns, rows, heightsM, referenceHeightM } = surface;
  const maximum = Math.max(...heightsM.filter(Number.isFinite));
  const samples = heightsM.map((heightM, index) => {
    const row = Math.floor(index / columns);
    const column = index % columns;
    const relativeHeightM = heightM === null ? null : heightM - referenceHeightM;
    return {
      row, column, heightM, relativeHeightM,
      lon: surface.firstLongitude + column * surface.longitudeStepDegrees,
      lat: surface.firstLatitude + row * surface.latitudeStepDegrees,
      displayHeightM: relativeHeightM === null ? null : relativeHeightM + SCENE_CLEARANCE_M,
      color: relativeHeightM === null ? null : reliefColor(relativeHeightM / (maximum - referenceHeightM || 1)),
    };
  });
  const triangles = [];
  for (let row = 0; row < rows - 1; row++) {
    for (let column = 0; column < columns - 1; column++) {
      const nw = row * columns + column;
      const ne = nw + 1;
      const sw = nw + columns;
      const se = sw + 1;
      if ([nw, ne, sw, se].some((index) => samples[index].heightM === null)) continue;
      triangles.push([nw, sw, ne], [ne, sw, se]);
    }
  }
  return { samples, triangles, maximum };
}

function reliefColor(t) {
  const low = [35, 92, 81];
  const middle = [107, 155, 127];
  const high = [234, 198, 134];
  const [start, end, mix] = t < 0.5 ? [low, middle, t * 2] : [middle, high, t * 2 - 1];
  return start.map((channel, i) => Math.round(channel + (end[i] - channel) * mix));
}
