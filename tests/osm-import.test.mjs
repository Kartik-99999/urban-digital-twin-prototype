import test from "node:test";
import assert from "node:assert/strict";
import { parseOsmHeightMeters, parseOsmXmlImport } from "../src/osm-import.js";

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<osm version="0.6" generator="test">
  <meta osm_base="2026-01-02T03:04:05Z"/>
  <node id="1" lat="13.0700" lon="80.2600"/>
  <node id="2" lat="13.0700" lon="80.2610"/>
  <node id="3" lat="13.0710" lon="80.2610"/>
  <node id="4" lat="13.0705" lon="80.2605"><tag k="amenity" v="clinic"/><tag k="name" v="A &amp; B"/></node>
  <way id="10"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="1"/><tag k="building" v="yes"/><tag k="height" v="12"/><tag k="min_height" v="2"/></way>
  <way id="11"><nd ref="1"/><nd ref="2"/><tag k="highway" v="residential"/></way>
  <relation id="20"><member type="way" ref="10" role="outer"/><tag k="type" v="multipolygon"/></relation>
</osm>`;

test("OSM XML converts tagged nodes, closed building ways, and roads with ODbL provenance", () => {
  const imported = parseOsmXmlImport(xml, {}, "royapuram.osm");
  assert.equal(imported.featureCount, 3);
  assert.equal(imported.metadata.sourceName, "OpenStreetMap");
  assert.equal(imported.metadata.license, "Open Database License 1.0 (ODbL)");
  assert.equal(imported.metadata.attribution, "© OpenStreetMap contributors");
  assert.equal(imported.metadata.sourceDate, "2026-01-02");
  assert.equal(imported.metadata.verificationStatus, "unverified-user-import");
  assert.equal(imported.metadata.extractionMethod, "osm-extract");
  assert.equal(imported.metadata.processingMethod, "osm-xml-0.6-parser");
  assert.match(imported.metadata.processingNote, /relation geometry not reconstructed/);
  assert.deepEqual(imported.metadata.geometryTypes, ["LineString", "Point", "Polygon"]);

  const features = imported.geojson.features;
  const building = features.find((feature) => feature.properties.osm_id === "10");
  const road = features.find((feature) => feature.properties.osm_id === "11");
  const clinic = features.find((feature) => feature.properties.osm_id === "4");
  assert.equal(building.geometry.type, "Polygon");
  assert.equal(building.properties.tags.height, "12");
  assert.equal(building.properties.visual_base_height_m, 2);
  assert.equal(building.properties.visual_top_height_m, 12);
  assert.equal(building.properties.visual_height_source, "OSM height/min_height tags; unverified visual geometry");
  assert.equal(imported.conversionSummary.heightTaggedBuildings, 1);
  assert.equal(imported.conversionSummary.buildingFootprintsWithoutHeight, 0);
  assert.equal(road.geometry.type, "LineString");
  assert.equal(clinic.geometry.type, "Point");
  assert.equal(clinic.properties.tags.name, "A & B");
  assert.equal(imported.conversionSummary.ignoredRelations, 1);
});

test("OSM XML makes incomplete ways and relation limitations visible", () => {
  const incomplete = `<osm version="0.6"><node id="1" lat="13" lon="80"/><node id="5" lat="13.1" lon="80.1"><tag k="amenity" v="clinic"/></node><way id="2"><nd ref="1"/><nd ref="99"/><tag k="highway" v="service"/></way><way id="3"><nd ref="1"/><nd ref="1"/><tag k="building" v="yes"/></way><relation id="4"/></osm>`;
  const imported = parseOsmXmlImport(incomplete);
  assert.equal(imported.conversionSummary.waysSkippedForMissingNodeReferences, 1);
  assert.equal(imported.conversionSummary.unclosedBuildingsSkipped, 1);
  assert.equal(imported.conversionSummary.warnings.length, 3);
});

test("OSM XML rejects unsupported versions, external entities, malformed nesting, and invalid coordinates", () => {
  assert.throws(() => parseOsmXmlImport("<osm version=\"0.5\"></osm>"), /version 0.6/);
  assert.throws(() => parseOsmXmlImport("<!DOCTYPE osm [<!ENTITY x SYSTEM 'file:///etc/passwd'>]><osm version=\"0.6\"></osm>"), /declarations and custom entities/);
  assert.throws(() => parseOsmXmlImport("<osm version=\"0.6\"><node id=\"1\" lat=\"13\" lon=\"80\"></osm>"), /mismatched closing/);
  assert.throws(() => parseOsmXmlImport("<osm version=\"0.6\"><node id=\"1\" lat=\"130\" lon=\"80\"/></osm>"), /WGS84 bounds/);
});

test("OSM XML uses bounded input size and rejects extracts without renderable features", () => {
  assert.throws(() => parseOsmXmlImport("x".repeat(20_000_001)), /character import limit/);
  assert.throws(() => parseOsmXmlImport("<osm version=\"0.6\"><node id=\"1\" lat=\"13\" lon=\"80\"/></osm>"), /no tagged nodes/);
});

test("OSM tags with special object property names remain data and do not mutate prototypes", () => {
  const specialTags = `<osm version="0.6"><node id="1" lat="13" lon="80"><tag k="__proto__" v="kept"/><tag k="constructor" v="also kept"/></node></osm>`;
  const imported = parseOsmXmlImport(specialTags);
  const tags = imported.geojson.features[0].properties.tags;
  assert.equal(Object.hasOwn(tags, "__proto__"), true);
  assert.equal(tags.__proto__, "kept");
  assert.equal(Object.getPrototypeOf(tags), Object.prototype);
});

test("OSM height tags support explicit metres and feet/inches without inventing missing heights", () => {
  const xmlWithHeights = `<osm version="0.6">
    <node id="1" lat="13" lon="80"/><node id="2" lat="13" lon="80.001"/><node id="3" lat="13.001" lon="80.001"/>
    <way id="1"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="1"/><tag k="building" v="yes"/><tag k="height" v="7'4&quot;"/></way>
    <way id="2"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="1"/><tag k="building" v="yes"/><tag k="height" v="3 - 5"/></way>
    <way id="3"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="1"/><tag k="building" v="yes"/></way>
  </osm>`;
  const imported = parseOsmXmlImport(xmlWithHeights);
  const [measured, invalid, unknown] = imported.geojson.features;
  assert.equal(measured.properties.visual_top_height_m, 2.2352);
  assert.equal(measured.properties.visual_base_height_m, 0);
  assert.equal(invalid.properties.visual_top_height_m, null);
  assert.equal(unknown.properties.visual_top_height_m, null);
  assert.equal(imported.conversionSummary.heightTaggedBuildings, 1);
  assert.equal(imported.conversionSummary.unsupportedHeightTags, 1);
  assert.equal(imported.conversionSummary.buildingFootprintsWithoutHeight, 1);
  assert.match(imported.conversionSummary.warnings[0], /height tag/);
  assert.equal(parseOsmHeightMeters(`7' 4\"`), 2.2352);
  assert.equal(parseOsmHeightMeters("1001"), null);
  assert.equal(parseOsmHeightMeters(`5' 12\"`), null);
});
