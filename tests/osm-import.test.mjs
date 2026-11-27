import test from "node:test";
import assert from "node:assert/strict";
import { OSM_IMPORT_LIMITS, parseOsmHeightMeters, parseOsmXmlImport } from "../src/osm-import.js";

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
  assert.match(imported.metadata.processingNote, /multipolygon areas converted/);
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

test("OSM XML classifies tagged closed areas separately from linear ways", () => {
  const xmlWithAreaTags = `<osm version="0.6">
    <node id="1" lat="13" lon="80"/><node id="2" lat="13" lon="80.01"/><node id="3" lat="13.01" lon="80.01"/><node id="4" lat="13.01" lon="80"/>
    <way id="10"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="1"/><tag k="landuse" v="grass"/></way>
    <way id="11"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="1"/><tag k="natural" v="water"/></way>
    <way id="12"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="1"/><tag k="highway" v="pedestrian"/><tag k="area" v="yes"/></way>
    <way id="13"><nd ref="1"/><nd ref="2"/><tag k="waterway" v="river"/></way>
    <way id="14"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="1"/><tag k="natural" v="coastline"/></way>
    <way id="15"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="1"/><tag k="landuse" v="grass"/><tag k="area" v="no"/></way>
  </osm>`;
  const imported = parseOsmXmlImport(xmlWithAreaTags);
  assert.equal(imported.featureCount, 5);
  const features = new Map(imported.geojson.features.map((feature) => [feature.properties.osm_id, feature]));
  assert.equal(features.get("10").geometry.type, "Polygon");
  assert.equal(features.get("10").properties.feature_class, "area");
  assert.equal(features.get("11").geometry.type, "Polygon");
  assert.equal(features.get("12").geometry.type, "Polygon");
  assert.equal(features.get("13").geometry.type, "LineString");
  assert.equal(features.get("14").geometry.type, "LineString");
  assert.equal(features.has("15"), false);
});

test("OSM building multipolygons assemble unordered member ways, retain courtyard rings, and use relation height tags", () => {
  const multipolygon = `<osm version="0.6">
    <node id="1" lat="13" lon="80"/><node id="2" lat="13" lon="80.01"/><node id="3" lat="13.01" lon="80.01"/><node id="4" lat="13.01" lon="80"/>
    <node id="5" lat="13.002" lon="80.002"/><node id="6" lat="13.002" lon="80.004"/><node id="7" lat="13.004" lon="80.004"/><node id="8" lat="13.004" lon="80.002"/>
    <way id="10"><nd ref="1"/><nd ref="2"/><nd ref="3"/></way>
    <way id="11"><nd ref="3"/><nd ref="4"/><nd ref="1"/></way>
    <way id="12"><nd ref="5"/><nd ref="6"/><nd ref="7"/><nd ref="8"/><nd ref="5"/></way>
    <relation id="20">
      <member type="way" ref="11" role="outer"/><member type="way" ref="12" role="inner"/><member type="way" ref="10" role="outer"/>
      <tag k="type" v="multipolygon"/><tag k="building" v="yes"/><tag k="height" v="9"/>
    </relation>
  </osm>`;
  const imported = parseOsmXmlImport(multipolygon);
  assert.equal(imported.featureCount, 1);
  const feature = imported.geojson.features[0];
  assert.equal(feature.id, 'osm-relation-20');
  assert.equal(feature.properties.osm_type, 'relation');
  assert.equal(feature.properties.feature_class, 'building-footprint');
  assert.equal(feature.properties.visual_top_height_m, 9);
  assert.equal(feature.geometry.type, 'MultiPolygon');
  assert.equal(feature.geometry.coordinates.length, 1);
  assert.equal(feature.geometry.coordinates[0].length, 2);
  assert.deepEqual(feature.geometry.coordinates[0][0][0], feature.geometry.coordinates[0][0].at(-1));
  assert.deepEqual(feature.geometry.coordinates[0][1][0], feature.geometry.coordinates[0][1].at(-1));
  assert.ok(feature.geometry.coordinates[0][0].some(([longitude, latitude]) => longitude === 80 && latitude === 13));
  assert.ok(feature.geometry.coordinates[0][1].some(([longitude, latitude]) => longitude === 80.002 && latitude === 13.002));
  assert.ok(imported.metadata.geometryTypes.includes('MultiPolygon'));
  assert.equal(imported.conversionSummary.multipolygonRelationsRendered, 1);
  assert.equal(imported.conversionSummary.multipolygonRelationsSkipped, 0);
  assert.equal(imported.conversionSummary.heightTaggedBuildings, 1);
});

test("OSM building multipolygons retain multiple outer rings and assign inner rings to one outer", () => {
  const multipolygon = `<osm version="0.6">
    <node id="1" lat="13" lon="80"/><node id="2" lat="13" lon="80.01"/><node id="3" lat="13.01" lon="80.01"/><node id="4" lat="13.01" lon="80"/>
    <node id="5" lat="13" lon="80.02"/><node id="6" lat="13" lon="80.03"/><node id="7" lat="13.01" lon="80.03"/><node id="8" lat="13.01" lon="80.02"/>
    <node id="9" lat="13.002" lon="80.002"/><node id="10" lat="13.002" lon="80.004"/><node id="11" lat="13.004" lon="80.004"/><node id="12" lat="13.004" lon="80.002"/>
    <way id="10"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="1"/></way>
    <way id="11"><nd ref="5"/><nd ref="6"/><nd ref="7"/><nd ref="8"/><nd ref="5"/></way>
    <way id="12"><nd ref="9"/><nd ref="10"/><nd ref="11"/><nd ref="12"/><nd ref="9"/></way>
    <relation id="20"><member type="way" ref="10" role="outer"/><member type="way" ref="11" role="outer"/><member type="way" ref="12" role="inner"/><tag k="type" v="multipolygon"/><tag k="building:part" v="yes"/></relation>
  </osm>`;
  const imported = parseOsmXmlImport(multipolygon);
  const feature = imported.geojson.features[0];
  assert.equal(feature.geometry.type, 'MultiPolygon');
  assert.equal(feature.geometry.coordinates.length, 2);
  assert.deepEqual(feature.geometry.coordinates.map((polygon) => polygon.length).sort(), [1, 2]);
});

test("OSM landuse multipolygon areas retain inner rings without claiming building heights", () => {
  const area = `<osm version="0.6">
    <node id="1" lat="13" lon="80"/><node id="2" lat="13" lon="80.01"/><node id="3" lat="13.01" lon="80.01"/><node id="4" lat="13.01" lon="80"/>
    <node id="5" lat="13.002" lon="80.002"/><node id="6" lat="13.002" lon="80.004"/><node id="7" lat="13.004" lon="80.004"/><node id="8" lat="13.004" lon="80.002"/>
    <way id="10"><nd ref="1"/><nd ref="2"/><nd ref="3"/></way><way id="11"><nd ref="3"/><nd ref="4"/><nd ref="1"/></way>
    <way id="12"><nd ref="5"/><nd ref="6"/><nd ref="7"/><nd ref="8"/><nd ref="5"/></way>
    <relation id="20"><member type="way" ref="11" role="outer"/><member type="way" ref="12" role="inner"/><member type="way" ref="10" role="outer"/><tag k="type" v="multipolygon"/><tag k="landuse" v="grass"/></relation>
  </osm>`;
  const imported = parseOsmXmlImport(area);
  const feature = imported.geojson.features[0];
  assert.equal(feature.geometry.type, "MultiPolygon");
  assert.equal(feature.geometry.coordinates[0].length, 2);
  assert.equal(feature.properties.feature_class, "area");
  assert.equal(feature.properties.visual_top_height_m, null);
  assert.equal(imported.conversionSummary.eligibleMultipolygonRelations, 1);
  assert.equal(imported.conversionSummary.multipolygonRelationsRendered, 1);
  assert.equal(imported.conversionSummary.heightTaggedBuildings, 0);
});

test("OSM building multipolygons disclose missing member ways and do not fabricate geometry", () => {
  const incomplete = `<osm version="0.6"><node id="1" lat="13" lon="80"><tag k="amenity" v="clinic"/></node><relation id="20"><member type="way" ref="404" role="outer"/><tag k="type" v="multipolygon"/><tag k="building" v="yes"/></relation></osm>`;
  const imported = parseOsmXmlImport(incomplete);
  assert.equal(imported.featureCount, 1);
  assert.equal(imported.conversionSummary.multipolygonRelationsRendered, 0);
  assert.equal(imported.conversionSummary.multipolygonRelationsSkipped, 1);
  assert.equal(imported.conversionSummary.multipolygonRelationSkipReasons['missing-member-way'], 1);
  assert.ok(imported.conversionSummary.warnings.some((warning) => /member way was absent/.test(warning)));
});

test("OSM relation counts distinguish ignored relations from skipped area multipolygons", () => {
  const xmlWithRelationTypes = `<osm version="0.6">
    <node id="1" lat="13" lon="80"><tag k="amenity" v="clinic"/></node>
    <relation id="10"><tag k="type" v="route"/></relation>
    <relation id="11"><tag k="type" v="multipolygon"/><tag k="boundary" v="administrative"/></relation>
    <relation id="12"><member type="way" ref="404" role="outer"/><tag k="type" v="multipolygon"/><tag k="building" v="yes"/></relation>
  </osm>`;
  const imported = parseOsmXmlImport(xmlWithRelationTypes);
  assert.equal(imported.conversionSummary.inputRelations, 3);
  assert.equal(imported.conversionSummary.visibleRelations, 3);
  assert.equal(imported.conversionSummary.ignoredRelations, 3);
  assert.equal(imported.conversionSummary.eligibleMultipolygonRelations, 1);
  assert.equal(imported.conversionSummary.multipolygonRelationsRendered, 0);
  assert.equal(imported.conversionSummary.multipolygonRelationsSkipped, 1);
  assert.deepEqual(imported.conversionSummary.multipolygonRelationSkipReasons, { "missing-member-way": 1 });
});

test("OSM multipolygon assembly rejects branched outer way endpoints", () => {
  const branched = `<osm version="0.6">
    <node id="1" lat="13" lon="80"/><node id="2" lat="13" lon="80.01"/><node id="3" lat="13.01" lon="80.01"/><node id="4" lat="13.01" lon="80"/>
    <node id="9" lat="13.02" lon="80.02"><tag k="amenity" v="clinic"/></node>
    <way id="10"><nd ref="1"/><nd ref="2"/></way><way id="11"><nd ref="2"/><nd ref="3"/></way><way id="12"><nd ref="2"/><nd ref="4"/></way>
    <relation id="20"><member type="way" ref="10" role="outer"/><member type="way" ref="11" role="outer"/><member type="way" ref="12" role="outer"/><tag k="type" v="multipolygon"/><tag k="building" v="yes"/></relation>
  </osm>`;
  const imported = parseOsmXmlImport(branched);
  assert.equal(imported.conversionSummary.multipolygonRelationsRendered, 0);
  assert.equal(imported.conversionSummary.multipolygonRelationSkipReasons["invalid-ring"], 1);
});

test("OSM multipolygon hole assignment rejects a ring crossing a concave outer boundary", () => {
  const points = [
    [1, 13, 80], [2, 13, 84], [3, 17, 84], [4, 17, 83], [5, 14, 83],
    [6, 14, 81], [7, 17, 81], [8, 17, 80],
    [9, 15, 80.5], [10, 15, 83.5], [11, 16, 83.5], [12, 16, 80.5],
    [13, 18, 85],
  ];
  const nodes = points.map(([id, lat, lon]) => `<node id="${id}" lat="${lat}" lon="${lon}"${id === 13 ? '><tag k="amenity" v="clinic"/></node>' : "/>"}`).join("");
  const xmlWithCrossingHole = `<osm version="0.6">${nodes}
    <way id="10"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="5"/><nd ref="6"/><nd ref="7"/><nd ref="8"/><nd ref="1"/></way>
    <way id="11"><nd ref="9"/><nd ref="10"/><nd ref="11"/><nd ref="12"/><nd ref="9"/></way>
    <relation id="20"><member type="way" ref="10" role="outer"/><member type="way" ref="11" role="inner"/><tag k="type" v="multipolygon"/><tag k="building" v="yes"/></relation>
  </osm>`;
  const imported = parseOsmXmlImport(xmlWithCrossingHole);
  assert.equal(imported.conversionSummary.multipolygonRelationsRendered, 0);
  assert.equal(imported.conversionSummary.multipolygonRelationSkipReasons["unassigned-inner-ring"], 1);
});

test("OSM multipolygon topology work stops at its shared comparison budget", () => {
  const vertices = 1_000;
  const nodes = [];
  const outerRefs = [];
  const innerRefs = [];
  for (let index = 0; index < vertices; index += 1) {
    const angle = (index / vertices) * Math.PI * 2;
    const outerId = index + 1;
    const innerId = index + vertices + 1;
    nodes.push(`<node id="${outerId}" lat="${13 + Math.sin(angle) * 0.01}" lon="${80 + Math.cos(angle) * 0.01}"/>`);
    nodes.push(`<node id="${innerId}" lat="${13 + Math.sin(angle) * 0.005}" lon="${80 + Math.cos(angle) * 0.005}"/>`);
    outerRefs.push(outerId);
    innerRefs.push(innerId);
  }
  outerRefs.push(outerRefs[0]);
  innerRefs.push(innerRefs[0]);
  nodes.push('<node id="3000" lat="13.02" lon="80.02"><tag k="amenity" v="clinic"/></node>');
  const way = (id, refs) => `<way id="${id}">${refs.map((ref) => `<nd ref="${ref}"/>`).join("")}</way>`;
  const xmlWithLargeRings = `<osm version="0.6">${nodes.join("")}${way(10, outerRefs)}${way(11, innerRefs)}
    <relation id="20"><member type="way" ref="10" role="outer"/><member type="way" ref="11" role="inner"/><tag k="type" v="multipolygon"/><tag k="building" v="yes"/></relation></osm>`;
  const imported = parseOsmXmlImport(xmlWithLargeRings);
  assert.equal(imported.conversionSummary.multipolygonRelationsRendered, 0);
  assert.equal(imported.conversionSummary.multipolygonRelationSkipReasons["topology-check-limit"], 1);
  assert.equal(imported.conversionSummary.relationTopologyChecks, OSM_IMPORT_LIMITS.maxRelationTopologyChecks);
  assert.ok(imported.conversionSummary.warnings.some((warning) => /bounded topology-check limit/.test(warning)));
});

test("OSM multipolygon endpoint assembly handles long way fragments without argument spreading", () => {
  const vertexCount = 70_000;
  const nodes = [];
  const firstFragment = [];
  const secondFragment = [];
  for (let index = 0; index < vertexCount; index += 1) {
    const angle = (index / vertexCount) * Math.PI * 2;
    const id = index + 1;
    nodes.push(`<node id="${id}" lat="${13 + Math.sin(angle) * 0.01}" lon="${80 + Math.cos(angle) * 0.01}"/>`);
    if (index < vertexCount / 2) firstFragment.push(id);
    else secondFragment.push(id);
  }
  secondFragment.unshift(vertexCount / 2);
  secondFragment.push(1);
  const way = (id, refs) => `<way id="${id}">${refs.map((ref) => `<nd ref="${ref}"/>`).join("")}</way>`;
  const xmlWithLongFragment = `<osm version="0.6">${nodes.join("")}${way(10, firstFragment)}${way(11, secondFragment)}
    <relation id="20"><member type="way" ref="11" role="outer"/><member type="way" ref="10" role="outer"/><tag k="type" v="multipolygon"/><tag k="building" v="yes"/></relation></osm>`;
  const imported = parseOsmXmlImport(xmlWithLongFragment);
  assert.equal(imported.conversionSummary.multipolygonRelationsRendered, 1);
  assert.equal(imported.geojson.features[0].geometry.coordinates[0][0].length, vertexCount + 1);
});

test("OSM XML enforces relation and relation-member count limits", () => {
  const relations = Array.from({ length: OSM_IMPORT_LIMITS.maxRelations + 1 }, (_, index) => `<relation id="${index + 1}"/>`).join("");
  assert.throws(() => parseOsmXmlImport(`<osm version="0.6">${relations}</osm>`), /relation limit/);
  const members = `<member type="way" ref="1" role="outer"/>`.repeat(OSM_IMPORT_LIMITS.maxRelationMembers + 1);
  assert.throws(() => parseOsmXmlImport(`<osm version="0.6"><relation id="1">${members}</relation></osm>`), /relation-member limit/);
});

test("OSM XML makes incomplete ways and relation limitations visible", () => {
  const incomplete = `<osm version="0.6"><node id="1" lat="13" lon="80"/><node id="5" lat="13.1" lon="80.1"><tag k="amenity" v="clinic"/></node><way id="2"><nd ref="1"/><nd ref="99"/><tag k="highway" v="service"/></way><way id="3"><nd ref="1"/><nd ref="1"/><tag k="building" v="yes"/></way><way id="6"><nd ref="1"/><tag k="waterway" v="stream"/></way><relation id="4"/></osm>`;
  const imported = parseOsmXmlImport(incomplete);
  assert.equal(imported.conversionSummary.waysSkippedForMissingNodeReferences, 1);
  assert.equal(imported.conversionSummary.unclosedBuildingsSkipped, 1);
  assert.equal(imported.conversionSummary.shortWaysSkipped, 1);
  assert.equal(imported.conversionSummary.warnings.length, 4);
  assert.ok(imported.conversionSummary.warnings.some((warning) => /supported linear ways/.test(warning)));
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
