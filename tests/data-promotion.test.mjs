import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { webcrypto } from "node:crypto";
import { assessLayerPromotion } from "../src/data-promotion.js";
import { attestGeoJsonImportForSession, parseGeoJsonImport } from "../src/geospatial-import.js";
import { loadPilotBuildingLayer } from "../src/pilot-geography.js";

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const readBundled = async (url) => new Response(await readFile(url));
const drainText = JSON.stringify({ type: "FeatureCollection", features: [{ type: "Feature", properties: { name: "Fixture drain" },
  geometry: { type: "LineString", coordinates: [[80.265, 13.075], [80.2651, 13.0751]] } }] });

test("bundled OSM footprints are reference-only and never promotable", async () => {
  const reviewed = attestGeoJsonImportForSession(await loadPilotBuildingLayer(readBundled), { authorized: true });
  const assessment = assessLayerPromotion(reviewed);
  assert.equal(assessment.status, "reference-only");
  assert.equal(assessment.promoted, false);
  const byId = Object.fromEntries(assessment.criteria.map((item) => [item.id, item.status]));
  assert.equal(byId.fingerprint, "met");
  assert.equal(byId["display-attestation"], "met");
  assert.equal(byId["positional-accuracy"], "unmet");
  assert.equal(byId["source-date"], "unmet");
  assert.equal(byId["intended-for-modelling"], "unmet");
});

test("even a fully documented candidate stops at independent review", () => {
  const record = parseGeoJsonImport(drainText, {
    layerName: "Fixture drains", sourceName: "Synthetic fixture", license: "CC-BY-4.0", sourceDate: "2026-01-15",
    assetCategory: "drainage", positionalAccuracyM: 0.5, positionalAccuracyBasis: "fixture declaration",
    sourceContentSha256: "sha256:" + "1".repeat(64),
  }, "fixture.geojson");
  const reviewed = attestGeoJsonImportForSession(record, { authorized: true });
  const assessment = assessLayerPromotion(reviewed);
  // Vertical datum is never declared by the importer, so depth-dependent drainage stays blocked.
  assert.equal(assessment.status, "blocked");
  assert.ok(assessment.criteria.some((item) => item.id === "vertical-reference" && item.status === "unmet" && /depths/.test(item.remedy)));
  // A datum alone does not make a layer a modelling candidate: nobody declared that intent.
  const datumOnly = assessLayerPromotion({ ...reviewed, metadata: { ...reviewed.metadata, verticalReferenceSystem: "EPSG:5773" } });
  assert.equal(datumOnly.status, "blocked");
  assert.ok(datumOnly.criteria.some((item) => item.id === "intended-for-modelling" && item.status === "unmet"));
  // No criterion may claim depths were declared when only a datum was checked.
  assert.ok(datumOnly.criteria.every((item) => !/depths declared/i.test(item.label)));
  const withDatum = assessLayerPromotion({
    ...reviewed,
    metadata: { ...reviewed.metadata, verticalReferenceSystem: "EPSG:5773", intendedUse: "model-input-candidate" },
  });
  assert.equal(withDatum.status, "ready-for-independent-review");
  assert.equal(withDatum.promoted, false);
  const outstanding = withDatum.criteria.filter((item) => item.status === "unmet").map((item) => item.id).sort();
  assert.deepEqual(outstanding, ["independent-check", "license-permits-modelling"]);
});

test("undocumented imports are blocked with a remedy for every unmet criterion", () => {
  const assessment = assessLayerPromotion(parseGeoJsonImport(drainText, { assetCategory: "unclassified" }, "x.geojson"));
  assert.equal(assessment.status, "blocked");
  for (const item of assessment.criteria) {
    if (item.status === "unmet") assert.ok(item.remedy, `${item.id} needs a remedy`);
  }
  assert.throws(() => assessLayerPromotion(null), TypeError);
  const licenseOf = (license) => assessLayerPromotion({ metadata: { layerName: "x", license } })
    .criteria.find((item) => item.id === "license-identified").status;
  for (const missing of [undefined, null, "", "   ", "Unspecified", "license review required"]) {
    assert.equal(licenseOf(missing), "unmet", `license ${JSON.stringify(missing)} must not count as identified`);
  }
  assert.equal(licenseOf("ODbL-1.0"), "met");
});
