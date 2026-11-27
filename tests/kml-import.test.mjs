import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseKmlImport, KML_IMPORT_LIMITS } from '../src/kml-import.js';
import { attestGeoJsonImportForSession, assertReviewedGeoJsonImport } from '../src/geospatial-import.js';

const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
  <Document><name>Royapuram synthetic import test</name><Style id="road-style"><LineStyle><color>ff0000ff</color></LineStyle></Style>
    <Folder><name>roads and assets</name>
      <Placemark id="road-1">
        <name>Road &amp; drain</name>
        <description><![CDATA[<b>Source note</b>]]></description>
        <TimeSpan><begin>2025-01-01</begin><end>2025-12-31</end></TimeSpan>
        <ExtendedData><Data name="asset"><value>stormwater &amp; outfall</value></Data><SchemaData><SimpleData name="source_id">R-17</SimpleData></SchemaData></ExtendedData>
        <LineString><altitudeMode>clampToGround</altitudeMode><coordinates>80.2600,13.0700,0 80.2610,13.0710,8</coordinates></LineString>
      </Placemark>
      <Placemark id="parcel-2">
        <name>Survey parcel</name><Polygon><altitudeMode>absolute</altitudeMode>
          <outerBoundaryIs><LinearRing><coordinates>80.26,13.07,4 80.27,13.07,4 80.27,13.08,4 80.26,13.07,4</coordinates></LinearRing></outerBoundaryIs>
          <innerBoundaryIs><LinearRing><coordinates>80.262,13.072,4 80.263,13.072,4 80.263,13.073,4 80.262,13.072,4</coordinates></LinearRing></innerBoundaryIs>
        </Polygon>
      </Placemark>
      <Placemark id="point-3"><Point><coordinates>80.265,13.075,18</coordinates></Point></Placemark>
      <Placemark id="multi-4"><MultiGeometry>
        <Point><coordinates>80.266,13.076</coordinates></Point>
        <LineString><coordinates>80.266,13.076 80.267,13.077</coordinates></LineString>
      </MultiGeometry></Placemark>
      <Placemark id="unsupported-5"><gx:Track><when>2026-01-01T00:00:00Z</when></gx:Track></Placemark>
    </Folder>
    <NetworkLink><name>Remote layer</name><Link><href>https://example.invalid/remote.kml</href></Link></NetworkLink>
    <GroundOverlay><name>Not loaded</name></GroundOverlay>
  </Document>
</kml>`;

function parse(source = kml, metadata = {}) {
  const sourceContentSha256 = `sha256:${createHash('sha256').update(source).digest('hex')}`;
  return parseKmlImport(source, { sourceContentSha256, ...metadata }, 'synthetic.kml');
}

test('KML 2.2 import converts supported geometries to visual GeoJSON with source provenance', () => {
  const imported = parse();
  assert.equal(imported.metadata.dataFormat, 'KML 2.2');
  assert.equal(imported.metadata.processingMethod, 'kml-2.2-parser');
  assert.equal(imported.metadata.layerName, 'Royapuram synthetic import test');
  assert.equal(imported.metadata.coordinateReferenceSystem, 'OGC:CRS84');
  assert.equal(imported.metadata.verificationStatus, 'unverified-user-import');
  assert.equal(imported.metadata.metadataClaimsVerified, false);
  assert.deepEqual(imported.metadata.spatialExtentWgs84, [80.26, 13.07, 80.27, 13.08]);
  assert.deepEqual(imported.metadata.geometryTypes, ['LineString', 'Point', 'Polygon']);
  assert.equal(imported.featureCount, 5);
  assert.equal(imported.coordinateCount, 14);

  const [road, parcel, point, multiPoint, multiLine] = imported.geojson.features;
  assert.equal(road.id, 'kml-feature-1-1');
  assert.equal(road.properties.kml_name, 'Road & drain');
  assert.equal(road.properties.kml_description_text, '<b>Source note</b>');
  assert.equal(road.properties.kml_extended_data.asset, 'stormwater & outfall');
  assert.equal(road.properties.kml_extended_data.source_id, 'R-17');
  assert.equal(road.properties.kml_altitude_mode, 'clampToGround');
  assert.deepEqual(road.geometry.coordinates, [[80.26, 13.07], [80.261, 13.071]]);
  assert.equal(parcel.geometry.coordinates.length, 2);
  assert.deepEqual(parcel.geometry.coordinates[0][0], [80.26, 13.07, 4]);
  assert.equal(point.properties.kml_altitude_mode, 'clampToGround');
  assert.deepEqual(point.geometry.coordinates, [80.265, 13.075]);
  assert.deepEqual(multiPoint.geometry.coordinates, [80.266, 13.076]);
  assert.equal(multiLine.geometry.type, 'LineString');
  assert.equal(imported.conversionSummary.renderedFeatures, 5);
  assert.equal(imported.conversionSummary.unsupportedGeometryItems, 1);
  assert.equal(imported.conversionSummary.networkLinksNotFetched, 1);
  assert.equal(imported.conversionSummary.groundOverlaysSkipped, 1);
  assert.equal(imported.conversionSummary.styleDefinitionsNotApplied, 1);
  assert.equal(imported.conversionSummary.timeFeaturesIgnored, 1);
  assert.ok(imported.conversionSummary.warnings.some((warning) => /never access remote/.test(warning)));
  assert.ok(imported.conversionSummary.warnings.some((warning) => /were not imported into the scenario timeline/.test(warning)));
});

test('KML parser accepts prefixed KML namespaces and preserves non-clamped altitude as unverified Z', () => {
  const prefixed = `<k:kml xmlns:k="http://www.opengis.net/kml/2.2"><k:Placemark><k:Point><k:altitudeMode>absolute</k:altitudeMode><k:coordinates>80,13,12</k:coordinates></k:Point></k:Placemark></k:kml>`;
  const imported = parse(prefixed);
  assert.equal(imported.featureCount, 1);
  assert.deepEqual(imported.geojson.features[0].geometry.coordinates, [80, 13, 12]);
  assert.equal(imported.geojson.features[0].properties.kml_altitude_mode, 'absolute');
  assert.match(imported.geojson.features[0].properties.kml_altitude_note, /not vertically transformed/);
});

test('KML import preserves user authorization gate and remains visual-only', () => {
  const imported = parse();
  const reviewed = attestGeoJsonImportForSession(imported, {
    authorized: true,
    reviewedAt: '2026-11-27T14:00:00.000Z',
  });
  assert.equal(assertReviewedGeoJsonImport(reviewed), reviewed);
  assert.equal(reviewed.metadata.userAttestedAuthorized, true);
  assert.equal(reviewed.metadata.verificationStatus, 'unverified-user-import');
  assert.equal(reviewed.metadata.metadataClaimsVerified, false);
});

test('KML importer rejects wrong namespaces, custom entities, malformed XML, and invalid coordinates', () => {
  assert.throws(() => parseKmlImport('<kml><Placemark/></kml>'), /OGC KML 2.2 root/);
  assert.throws(() => parseKmlImport('<!DOCTYPE kml [<!ENTITY x SYSTEM "file:///etc/passwd">]><kml xmlns="http://www.opengis.net/kml/2.2"/>'), /declarations and custom entities/);
  assert.throws(() => parseKmlImport('<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark></kml>'), /mismatched closing/);
  assert.throws(() => parseKmlImport('<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><Point><coordinates>181,13</coordinates></Point></Placemark></kml>'), /outside WGS84/);
  assert.throws(() => parseKmlImport('<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><Point><coordinates>80,,3</coordinates></Point></Placemark></kml>'), /longitude,latitude/);
  assert.throws(() => parseKmlImport('<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><Point><coordinates>80,13 81,14</coordinates></Point></Placemark></kml>'), /exactly one coordinate/);
  assert.throws(() => parseKmlImport('<kml xmlns="http://www.opengis.net/kml/2.2" bad:attr="1"/>'), /undeclared namespace prefix bad/);
});

test('KML parser enforces character, depth, and supported-geometry constraints', () => {
  assert.equal(KML_IMPORT_LIMITS.maxPositions, 250_000);
  assert.throws(() => parseKmlImport('x'.repeat(KML_IMPORT_LIMITS.maxCharacters + 1)), /character import limit/);
  const tooDeep = '<kml xmlns="http://www.opengis.net/kml/2.2">' + '<Folder>'.repeat(KML_IMPORT_LIMITS.maxDepth) + '</Folder>'.repeat(KML_IMPORT_LIMITS.maxDepth) + '</kml>';
  assert.throws(() => parseKmlImport(tooDeep), /nesting limit/);
  assert.throws(() => parseKmlImport('<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><Model/></Placemark></kml>'), /contains no supported/);
});

test('KML ExtendedData rejects duplicate keys while XML entities and CDATA remain inert text', () => {
  const duplicate = `<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><ExtendedData><Data name="x"><value>1</value></Data><Data name="x"><value>2</value></Data></ExtendedData><Point><coordinates>80,13</coordinates></Point></Placemark></kml>`;
  assert.throws(() => parseKmlImport(duplicate), /unique per Placemark/);
  const entities = `<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><name>A &amp; B</name><description><![CDATA[<script>alert(1)</script>]]></description><Point><coordinates>80,13</coordinates></Point></Placemark></kml>`;
  const feature = parse(entities).geojson.features[0];
  assert.equal(feature.properties.kml_name, 'A & B');
  assert.equal(feature.properties.kml_description_text, '<script>alert(1)</script>');
  assert.equal(Object.hasOwn(feature.properties, 'description'), false);
});
