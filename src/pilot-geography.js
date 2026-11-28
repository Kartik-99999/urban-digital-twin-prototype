import { GEOGRAPHIC_REFERENCE_ONLY, parseGeoJsonImport } from "./geospatial-import.js";

const layerUrl = new URL("../data/chennai-streets/pantheon-roads.geojson", import.meta.url);
const expectedHash = "84b450aa6d0a104a727c1853b6fc2b06fcec2cae5ff695a49af7926da8ec2afe";

/** Read a pinned local asset into the same pending-review workflow as a file import. */
export async function loadPilotStreetLayer(fetchResource = fetch) {
  const response = await fetchResource(layerUrl);
  if (!response.ok) throw new Error(`Could not read the bundled Chennai streets (HTTP ${response.status}).`);
  if (!globalThis.crypto?.subtle) throw new Error("Open the app over HTTPS or localhost to verify the street extract.");
  const bytes = await response.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (hex !== expectedHash) throw new Error("The bundled Chennai street file differs from its pinned SHA-256 fingerprint.");

  return parseGeoJsonImport(new TextDecoder("utf-8", { fatal: true }).decode(bytes), {
    layerName: "Pantheon Road · Chennai streets",
    sourceName: "OpenStreetMap contributors",
    license: "Open Database License 1.0 (ODbL)",
    attribution: "© OpenStreetMap contributors",
    sourceLocation: "Pantheon Road and Langs Garden Road, Chennai, India",
    assetCategory: "roads",
    extractionMethod: "osm-extract",
    contentClass: GEOGRAPHIC_REFERENCE_ONLY,
    sourceContentSha256: `sha256:${hex}`,
    processingNote: "Snapshot acquired 28 November 2026. Road centerlines clipped to the pilot window. Survey date and positional accuracy unknown. Geographic reference only.",
  }, "pantheon-roads.geojson");
}
