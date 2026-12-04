import assert from "node:assert/strict";
import { test } from "node:test";
import { buildBuildingProvenanceIndex } from "../src/geo-building-provenance.js";

const digest = "f".repeat(64);
const footprint = {
  id: "way/10",
  properties: { osm_way: 10, osm_version: 3, name: "Example building", building_levels_tag: 2 },
};
const heightSource = {
  provider: "OpenStreetMap contributors",
  dataset: "OSM API 0.6",
  featureId: "way/10",
  sourceDate: "2026-11-30",
  license: "ODbL 1.0",
  crs: "OGC:CRS84",
  extractionMethod: "explicit height tag",
  measurementMethod: null,
  interpretation: "above-ground-top",
  heightUnits: "m",
};
const sidecar = record => ({ schemaVersion: 1, footprintSha256: digest, records: { "way/10": record } });
const build = (record) => buildBuildingProvenanceIndex([footprint], sidecar(record), digest);

test("building provenance relates a supported metric height to the pinned footprint and individual source", () => {
  const byId = build({ status: "confident", heightM: 8.5, levels: 2, heightSource, matchMethod: "same OSM way and geometry" });
  const result = byId.get("way/10");
  assert.equal(result.heightM, 8.5);
  assert.equal(result.baseHeightM, 0);
  assert.equal(result.footprintSource.version, 3);
  assert.equal(result.heightSource.measurementMethod, null);
  assert.equal(build({
    status: "confident", heightM: 8.5, levels: 2, heightSource: { ...heightSource, sourceDate: null }, matchMethod: "overlap",
  }).get("way/10").heightSource.sourceDate, null);
  assert.ok(Object.isFrozen(result.heightSource));
});

test("floor-only, ambiguous and conflicting records remain flat and cannot carry an extrusion", () => {
  for (const status of ["unmatched", "ambiguous", "conflicting"]) {
    const record = { status, heightM: null, levels: 2, heightSource: null, matchMethod: null };
    assert.equal(build(record).get("way/10").heightM, null);
    assert.throws(() => build({ ...record, heightM: 8.5, heightSource }), /confident/i);
  }
});

test("invalid heights and provenance cannot reach the browser renderer", () => {
  const record = { status: "confident", heightM: 8.5, levels: null, heightSource, matchMethod: "exact" };
  for (const heightM of [-1, 0, Infinity, "8.5"]) assert.throws(() => build({ ...record, heightM }), /height/i);
  assert.equal(build({ ...record, baseHeightM: 1.2 }).get("way/10").baseHeightM, 1.2);
  assert.throws(() => build({ ...record, baseHeightM: 8.5 }), /base height/i);
  assert.throws(() => build({ ...record, heightSource: { ...heightSource, featureId: "" } }), /featureId/);
  assert.throws(() => build({ ...record, heightSource: { ...heightSource, heightUncertaintyM: -1 } }), /uncertainty/);
  assert.throws(() => buildBuildingProvenanceIndex([footprint], sidecar(record), "b".repeat(64)), /fingerprint/);
  assert.throws(() => buildBuildingProvenanceIndex([footprint], { ...sidecar(record), records: {} }, digest), /coverage/);
  assert.throws(() => buildBuildingProvenanceIndex([footprint, footprint], sidecar(record), digest), /duplicate/i);
});
