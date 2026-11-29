import { GEOGRAPHIC_REFERENCE_ONLY, parseGeoJsonImport } from "./geospatial-import.js";

// Bundled OpenStreetMap snapshots of the pilot window, each pinned to the SHA-256
// recorded in its version lock (data/chennai-*/osm-versions.json).
export const PILOT_LAYERS = Object.freeze({
  streets: Object.freeze({
    url: new URL("../data/chennai-streets/pantheon-roads.geojson", import.meta.url),
    fileName: "pantheon-roads.geojson",
    sha256: "84b450aa6d0a104a727c1853b6fc2b06fcec2cae5ff695a49af7926da8ec2afe",
    noun: "street extract",
    metadata: Object.freeze({
      layerName: "Pantheon Road · Chennai streets",
      assetCategory: "roads",
      processingNote: "Snapshot acquired 28 November 2026. Road centerlines clipped to the pilot window. Survey date and positional accuracy unknown. Geographic reference only.",
    }),
  }),
  buildings: Object.freeze({
    url: new URL("../data/chennai-buildings/pantheon-buildings.geojson", import.meta.url),
    fileName: "pantheon-buildings.geojson",
    sha256: "fcf8680966b3b836f054b35637b80ae8877c3d0028ffc2d19a0026fc0a431fd1",
    noun: "building footprints",
    metadata: Object.freeze({
      layerName: "Pantheon Road · Chennai building footprints",
      assetCategory: "buildings",
      processingNote: "Snapshot acquired 29 November 2026. 51 whole OSM footprints (not clipped at the window edge). No height tags present; heights are not estimated. Survey date and positional accuracy unknown. Geographic reference only.",
    }),
  }),
});

/** Read a pinned local asset into the same pending-review workflow as a file import. */
async function loadPinnedPilotLayer(layer, fetchResource) {
  const response = await fetchResource(layer.url);
  if (!response.ok) throw new Error(`Could not read the bundled Chennai ${layer.noun} (HTTP ${response.status}).`);
  if (!globalThis.crypto?.subtle) throw new Error(`Open the app over HTTPS or localhost to verify the ${layer.noun}.`);
  const bytes = await response.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (hex !== layer.sha256) throw new Error(`The bundled Chennai ${layer.noun} file differs from its pinned SHA-256 fingerprint.`);

  return parseGeoJsonImport(new TextDecoder("utf-8", { fatal: true }).decode(bytes), {
    ...layer.metadata,
    sourceName: "OpenStreetMap contributors",
    license: "Open Database License 1.0 (ODbL)",
    attribution: "© OpenStreetMap contributors",
    sourceLocation: "Pantheon Road and Langs Garden Road, Chennai, India",
    extractionMethod: "osm-extract",
    contentClass: GEOGRAPHIC_REFERENCE_ONLY,
    sourceContentSha256: `sha256:${hex}`,
  }, layer.fileName);
}

export function loadPilotStreetLayer(fetchResource = fetch) {
  return loadPinnedPilotLayer(PILOT_LAYERS.streets, fetchResource);
}

export function loadPilotBuildingLayer(fetchResource = fetch) {
  return loadPinnedPilotLayer(PILOT_LAYERS.buildings, fetchResource);
}
