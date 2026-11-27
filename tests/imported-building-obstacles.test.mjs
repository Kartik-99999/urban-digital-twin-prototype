import test from "node:test";
import assert from "node:assert/strict";
import { STUDY } from "../src/model.js";
import { createWgs84EnuFrame } from "../src/geodesy.js";
import { attestGeoJsonImportForSession, parseGeoJsonImport } from "../src/geospatial-import.js";
import { parseOsmXmlImport } from "../src/osm-import.js";
import { extractReviewedBuildingObstacles } from "../src/imported-building-obstacles.js";
import { stepStreetPose } from "../src/street-navigation.js";

const SHA = "sha256:" + "a".repeat(64);
const REVIEWED_AT = "2026-11-27T09:00:00.000Z";
const studyFrame = createWgs84EnuFrame({ longitudeDeg: STUDY.centerLon, latitudeDeg: STUDY.centerLat });

function ringDegreesFromLocal(localPoints) {
  const closed = [...localPoints, localPoints[0]];
  return closed.map(([eastM, northM]) => {
    const geo = studyFrame.groundToGeographic(eastM, northM);
    return [geo.longitudeDeg, geo.latitudeDeg];
  });
}

test("unreviewed imports cannot supply street-navigation building obstacles", () => {
  const geojson = {
    type: "FeatureCollection",
    features: [{
      type: "Feature",
      properties: { name: "Test building" },
      geometry: { type: "Polygon", coordinates: [ringDegreesFromLocal([[10, 10], [20, 10], [20, 20], [10, 20]])] },
    }],
  };
  const parsed = parseGeoJsonImport(JSON.stringify(geojson), {
    layerName: "Buildings",
    sourceName: "Local check",
    assetCategory: "buildings",
    sourceContentSha256: SHA,
  });
  assert.throws(() => extractReviewedBuildingObstacles(parsed), /attest local display authorization/);
});

test("reviewed GeoJSON buildings extract local ENU obstacles and reject non-buildings or bad geometry", () => {
  const validBuilding = ringDegreesFromLocal([[10, 10], [22, 10], [22, 22], [10, 22]]);
  const bowtie = ringDegreesFromLocal([[30, 10], [40, 20], [40, 10], [30, 20]]);
  const collapsed = ringDegreesFromLocal([[50, 10], [50.1, 10], [50.2, 10]]);
  const distant = ringDegreesFromLocal([[500, 500], [520, 500], [520, 520], [500, 520]]);
  const geojson = {
    type: "FeatureCollection",
    features: [
      { type: "Feature", properties: { name: "Valid block" }, geometry: { type: "Polygon", coordinates: [validBuilding] } },
      { type: "Feature", properties: { name: "Self-intersecting" }, geometry: { type: "Polygon", coordinates: [bowtie] } },
      { type: "Feature", properties: { name: "Collapsed" }, geometry: { type: "Polygon", coordinates: [collapsed] } },
      { type: "Feature", properties: { name: "Far away" }, geometry: { type: "Polygon", coordinates: [distant] } },
      { type: "Feature", properties: { feature_class: "road" }, geometry: { type: "Polygon", coordinates: [validBuilding] } },
    ],
  };
  const parsed = parseGeoJsonImport(JSON.stringify(geojson), {
    layerName: "Neighborhood blocks",
    sourceName: "User trace",
    assetCategory: "buildings",
    sourceContentSha256: SHA,
  });
  const reviewed = attestGeoJsonImportForSession(parsed, { authorized: true, reviewedAt: REVIEWED_AT });
  const extracted = extractReviewedBuildingObstacles(reviewed);

  assert.equal(extracted.summary.importedPolygons, 1);
  assert.equal(extracted.summary.skippedInvalidGeometry, 2);
  assert.equal(extracted.summary.skippedOutOfBounds, 1);
  assert.equal(extracted.summary.skippedNonBuildingFeatures, 1);
  assert.equal(extracted.obstacles[0].kind, "polygon");
  assert.equal(extracted.obstacles[0].provenance.sourceClass, "unverified-user-import");
  assert.equal(extracted.obstacles[0].provenance.sourceContentSha256, SHA);
  assert.ok(Object.isFrozen(extracted));
  assert.ok(Object.isFrozen(extracted.obstacles[0]));

  // Walk east into the extracted imported polygon from x = 9.5 (0.5 m outside west face at x = 10; clearance is 9.55).
  const approachPose = {
    ...studyFrame.groundToGeographic(9.5, 16),
    headingRad: Math.PI / 2,
    pitchRad: -0.08,
    velocityEastMps: 1.6,
  };
  const blocked = stepStreetPose(approachPose, { forward: true }, 0.05, extracted.obstacles);
  const blockedLocal = studyFrame.geographicToEnu(blocked.longitudeDeg, blocked.latitudeDeg);
  assert.ok(blockedLocal.eastM <= 9.55 + 1e-7);
  assert.equal(blocked.velocityEastMps, 0);
});

test("OSM XML courtyard building multipolygons keep inner holes open while non-building ways stay clear", () => {
  const outer = [[-10, -10], [10, -10], [10, 10], [-10, 10]];
  const hole = [[-4, -4], [4, -4], [4, 4], [-4, 4]];
  const road = [[-30, -20], [30, -20]];
  const skybridge = [[20, -5], [30, -5], [30, 5], [20, 5]];

  const nodes = [];
  let nextNodeId = 1;
  const makeWayNodes = (ring, close = true) => {
    const ids = [];
    for (const [east, north] of ring) {
      const geo = studyFrame.groundToGeographic(east, north);
      const id = nextNodeId++;
      nodes.push(`<node id="${id}" lat="${geo.latitudeDeg}" lon="${geo.longitudeDeg}"/>`);
      ids.push(id);
    }
    if (close) ids.push(ids[0]);
    return ids;
  };

  const outerIds = makeWayNodes(outer, true);
  const holeIds = makeWayNodes(hole, true);
  const roadIds = makeWayNodes(road, false);
  const skybridgeIds = makeWayNodes(skybridge, true);

  const osmXml = `<?xml version="1.0" encoding="UTF-8"?>
<osm version="0.6">
  ${nodes.join("\n  ")}
  <way id="101">${outerIds.map((id) => `<nd ref="${id}"/>`).join("")}</way>
  <way id="102">${holeIds.map((id) => `<nd ref="${id}"/>`).join("")}</way>
  <way id="103">${roadIds.map((id) => `<nd ref="${id}"/>`).join("")}<tag k="highway" v="residential"/></way>
  <way id="104">${skybridgeIds.map((id) => `<nd ref="${id}"/>`).join("")}<tag k="building" v="bridge"/><tag k="min_height" v="4.5"/><tag k="height" v="8"/></way>
  <relation id="201">
    <member type="way" ref="101" role="outer"/>
    <member type="way" ref="102" role="inner"/>
    <tag k="type" v="multipolygon"/>
    <tag k="building" v="yes"/>
    <tag k="height" v="12"/>
  </relation>
</osm>`;

  const parsed = parseOsmXmlImport(osmXml, { sourceContentSha256: SHA }, "courtyard.osm");
  const reviewed = attestGeoJsonImportForSession(parsed, { authorized: true, reviewedAt: REVIEWED_AT });
  const extracted = extractReviewedBuildingObstacles(reviewed);

  assert.equal(extracted.summary.importedPolygons, 1);
  assert.equal(extracted.summary.skippedNonBuildingFeatures, 1);
  assert.equal(extracted.summary.skippedElevatedStructures, 1);
  assert.equal(extracted.obstacles[0].rings.length, 2);

  // Inside the courtyard hole (0, 0), camera moves freely.
  const courtyardPose = { ...studyFrame.groundToGeographic(0, 0), headingRad: 0, pitchRad: -0.08 };
  const movedInCourtyard = stepStreetPose(courtyardPose, { forward: true }, 0.05, extracted.obstacles);
  const courtyardLocal = studyFrame.geographicToEnu(movedInCourtyard.longitudeDeg, movedInCourtyard.latitudeDeg);
  assert.ok(courtyardLocal.northM > 0.005);

  // Walking north from inside courtyard toward inner courtyard wall at north = 4 stops at 3.55 m.
  const nearCourtyardWall = { ...studyFrame.groundToGeographic(0, 3.5), headingRad: 0, pitchRad: -0.08, velocityNorthMps: 1.6 };
  const blockedInner = stepStreetPose(nearCourtyardWall, { forward: true }, 0.05, extracted.obstacles);
  const blockedInnerLocal = studyFrame.geographicToEnu(blockedInner.longitudeDeg, blockedInner.latitudeDeg);
  assert.ok(blockedInnerLocal.northM <= 3.55 + 1e-7);
  assert.equal(blockedInner.velocityNorthMps, 0);
});

test("MapScene separates synthetic and imported obstacles and tracks layer visibility/removal", async () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevResizeObserver = globalThis.ResizeObserver;
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
    devicePixelRatio: 1,
    matchMedia: () => ({ matches: false }),
  };
  globalThis.document = {
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };

  try {
    const { MapScene } = await import("../src/map-scene.js");
    const noopContext = new Proxy({}, { get: () => () => {} });
    const fakeCanvas = {
      hidden: true,
      clientWidth: 0,
      clientHeight: 0,
      getContext: () => noopContext,
      addEventListener() {},
    };
    const fakeContainer = { clientWidth: 0, clientHeight: 0, style: {} };
    const fakeBanner = { hidden: true, textContent: "" };
    const scene = new MapScene({
      container: fakeContainer,
      canvas: fakeCanvas,
      errorBanner: fakeBanner,
      grid: [],
      onPick: () => {},
    });

    const syntheticCount = scene.buildings.length;
    assert.ok(syntheticCount > 0);
    assert.equal(scene.getStreetObstacleSummary().importedBuildingCount, 0);

    const footprint = ringDegreesFromLocal([[10, 10], [20, 10], [20, 20], [10, 20]]);
    const parsed = parseGeoJsonImport(JSON.stringify({
      type: "FeatureCollection",
      features: [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [footprint] } }],
    }), {
      layerName: "Imported buildings",
      sourceName: "Test source",
      assetCategory: "buildings",
      sourceContentSha256: SHA,
    });
    const reviewed = attestGeoJsonImportForSession(parsed, { authorized: true, reviewedAt: REVIEWED_AT });
    const added = await scene.addGeoJsonLayer(reviewed);

    assert.equal(added.obstacleSummary.importedPolygons, 1);
    assert.equal(scene.buildings.length, syntheticCount);
    assert.equal(scene.getStreetNavigationObstacles().synthetic.length, syntheticCount);
    assert.equal(scene.getStreetNavigationObstacles().imported.length, 1);
    assert.equal(scene.getStreetNavigationObstacles().all.length, syntheticCount + 1);

    scene.setImportedLayerVisible(added.id, false);
    assert.equal(scene.getStreetNavigationObstacles().imported.length, 0);
    assert.equal(scene.getStreetNavigationObstacles().all.length, syntheticCount);

    scene.setImportedLayerVisible(added.id, true);
    assert.equal(scene.getStreetNavigationObstacles().imported.length, 1);

    scene.removeImportedLayer(added.id);
    assert.equal(scene.getStreetNavigationObstacles().imported.length, 0);
    assert.equal(scene.buildings.length, syntheticCount);
    scene.destroy();
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.ResizeObserver = prevResizeObserver;
  }
});

test("projected EPSG:32644 GeoJSON building imports convert cleanly to local ENU obstacles", () => {
  // Approximate Royapuram UTM Zone 44N coordinates (~420300 E, ~1445600 N) transformed via inverseWgs84Utm.
  const projectedBuilding = {
    type: "FeatureCollection",
    crs: { type: "name", properties: { name: "EPSG:32644" } },
    features: [{
      type: "Feature",
      properties: { name: "Projected block" },
      geometry: {
        type: "Polygon",
        coordinates: [[[420300, 1445600], [420315, 1445600], [420315, 1445615], [420300, 1445615], [420300, 1445600]]],
      },
    }],
  };
  const parsed = parseGeoJsonImport(JSON.stringify(projectedBuilding), {
    layerName: "UTM buildings",
    sourceName: "Legacy survey",
    assetCategory: "buildings",
    sourceContentSha256: SHA,
  });
  const reviewed = attestGeoJsonImportForSession(parsed, { authorized: true, reviewedAt: REVIEWED_AT });
  const extracted = extractReviewedBuildingObstacles(reviewed);
  assert.equal(extracted.summary.importedPolygons, 1);
  assert.equal(extracted.obstacles[0].provenance.sourceClass, "unverified-user-import");
});
