# Local geospatial layer import

**Status:** implemented for session-only GeoJSON and OpenStreetMap XML vector display. No government or municipal dataset is bundled or implied.

## Current workflow

- Choose a local `.geojson`/`.json` or OSM XML `.osm`/`.xml` file from the top-bar import control.
- Enter layer name, source, license/rights note, source date, and attribution.
- The browser validates the geometry and geographic coordinate ranges, then displays the layer in Cesium or the local canvas fallback.
- Toggle visibility or remove a layer from the same dialog. Credits from visible imported layers appear in the map attribution strip; the full text is available on hover and in the import dialog. Layers are held in memory for the current page session only. The file is not uploaded, persisted, or added to the repository.
- The UI marks imported content **UNVERIFIED**. Source, license, date, and attribution values are user-entered claims; the application does not verify ownership or grant redistribution rights.

The Cesium path uses its documented `GeoJsonDataSource.load(data, options)` API, styling point, line, and polygon features while clamping them to the ground. The fallback draws the same supported geometries in the local illustrative scene.

## OpenStreetMap XML

The importer accepts bounded OpenStreetMap XML API version 0.6. It reads WGS84 nodes and way references, preserves OSM object type, ID, and tags, emits tagged nodes as points, `highway=*` ways as lines, and closed `building=*`/`building:part=*` ways as footprint polygons. An extract's `<meta osm_base>` date is retained when present. It does not reconstruct multipolygon relations, parse OSM PBF, or extrude building heights; height tags are retained as source attributes only. Ways with missing node references or unclosed building rings are skipped with visible conversion warnings.

The UI defaults OSM metadata to “OpenStreetMap,” “Open Database License 1.0 (ODbL),” and “© OpenStreetMap contributors,” but still records it as unverified because the app cannot authenticate the local file's origin. Public use of OSM data requires readable attribution and an indication of ODbL availability. The existing visible OSM copyright link supports that attribution; review OSM's [official attribution and copyright requirements](https://www.openstreetmap.org/copyright/attribution-guide) before publishing derived datasets. This local importer does not download from OSM servers or change the OSM tile service's usage policy.

## Accepted data

- GeoJSON `Feature` or non-empty `FeatureCollection`.
- `Point`, `MultiPoint`, `LineString`, `MultiLineString`, `Polygon`, and `MultiPolygon`.
- WGS84 longitude/latitude in RFC 7946 axis order, either with no legacy `crs` property or with an explicit OGC CRS84 name.
- Two-dimensional or three-dimensional positions, with finite longitude/latitude inside geographic bounds.

Explicit `EPSG:4326` legacy `crs` members are rejected because axis-order behavior in older GeoJSON conventions can vary. Reproject into RFC 7946 longitude/latitude or OGC:CRS84 before import. `GeometryCollection`, TopoJSON, projected coordinate systems, raster formats, CAD, shapefiles, and reprojection are not supported by this workflow.

The parser limits text to 20 million characters, features to 10,000, and positions to 250,000. The browser rejects files larger than 20 MB before reading them. These are resource guards, not guarantees that a file is safe or authoritative.

## Safety and accuracy boundaries

- Imported positions are rendered geographically, but the app does not infer engineering meaning, dimensions, depth, vertical datum, accuracy, validity period, or asset owner.
- Z values are passed through the source object; the present display clamps features to the ground and does not interpret Z as underground depth.
- Imported layers are not used by excavation or rainfall calculations.
- Do not import restricted or sensitive underground infrastructure into a shared or recorded demo. The app's session-only behavior is not a security boundary against local browser inspection or screen capture.
- Obtain and review licensing and publication permissions before redistributing any data or screenshots containing it.

## Verification

`tests/geospatial-import.test.mjs` covers accepted GeoJSON geometry and provenance labeling, invalid CRS/coordinates/rings, date validation, and text-size limits. `tests/osm-import.test.mjs` covers OSM node/way conversion, retained IDs/tags, ODbL defaults, relation and incomplete-way warnings, malformed XML, external entity rejection, WGS84 bounds, and unsupported versions. UI/WebGL rendering still depends on the Cesium CDN being reachable; parser tests run offline.

## References

- [CesiumJS GeoJsonDataSource reference](https://cesium.com/learn/cesiumjs/ref-doc/GeoJsonDataSource.html)
- [RFC 7946: The GeoJSON Format](https://www.rfc-editor.org/rfc/rfc7946)
- [OpenStreetMap XML format notes](https://wiki.openstreetmap.org/wiki/Osm_format)
- [OpenStreetMap copyright and attribution guide](https://www.openstreetmap.org/copyright/attribution-guide)
