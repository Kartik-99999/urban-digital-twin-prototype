import test from "node:test";
import assert from "node:assert/strict";
import { parseGeoJsonImport } from "../src/geospatial-import.js";

const collection = (features) => JSON.stringify({ type: "FeatureCollection", features });
const lineFeature = {
  type: "Feature",
  properties: { asset: "illustration" },
  geometry: { type: "LineString", coordinates: [[80.26, 13.07], [80.27, 13.08]] },
};

test("GeoJSON import preserves geometry while clearly marking provenance as unverified", () => {
  const parsed = parseGeoJsonImport(collection([lineFeature]), {
    sourceName: "Authorized test file",
    license: "Review required",
    sourceDate: "2025-02-28",
  }, "pipes.geojson");
  assert.equal(parsed.featureCount, 1);
  assert.equal(parsed.coordinateCount, 2);
  assert.equal(parsed.geojson.features[0].geometry.type, "LineString");
  assert.equal(parsed.metadata.verificationStatus, "unverified-user-import");
  assert.equal(parsed.metadata.metadataClaimsVerified, false);
  assert.equal(parsed.metadata.coordinateReferenceSystem, "OGC:CRS84");
});

test("GeoJSON import accepts supported geometries and no-CRS RFC 7946 coordinates", () => {
  const features = [
    { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [80.2, 13.1] } },
    { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[80.2, 13.1], [80.3, 13.1], [80.3, 13.2], [80.2, 13.1]]] } },
  ];
  const parsed = parseGeoJsonImport(collection(features));
  assert.equal(parsed.featureCount, 2);
});

test("GeoJSON import rejects unsupported CRS, out-of-range coordinates, and open polygon rings", () => {
  const unsupported = JSON.stringify({
    type: "FeatureCollection",
    crs: { type: "name", properties: { name: "EPSG:4326" } },
    features: [lineFeature],
  });
  assert.throws(() => parseGeoJsonImport(unsupported), /Only WGS84 longitude\/latitude/);
  assert.throws(() => parseGeoJsonImport(collection([{
    ...lineFeature,
    geometry: { type: "Point", coordinates: [280, 13] },
  }])), /outside WGS84/);
  assert.throws(() => parseGeoJsonImport(collection([{
    ...lineFeature,
    geometry: { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1]]] },
  }])), /must be closed/);
});

test("GeoJSON import rejects malformed dates and oversize inputs", () => {
  assert.throws(() => parseGeoJsonImport(collection([lineFeature]), { sourceDate: "2025-02-30" }), /real calendar date/);
  assert.throws(() => parseGeoJsonImport(" ".repeat(20_000_001)), /character import limit/);
});
