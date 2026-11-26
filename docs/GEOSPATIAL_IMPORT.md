# Local geospatial layer import

**Status:** implemented for session-only GeoJSON and OpenStreetMap XML vector display. No government or municipal dataset is bundled or implied.

## Current workflow

- Choose a local `.geojson`/`.json` or OSM XML `.osm`/`.xml` file from the top-bar import control.
- Enter source, license/rights note, publication date, location label, asset category, optional declared positional accuracy and basis, extraction method, and attribution.
- **Validate & review** computes a SHA-256 over the original file bytes, checks geometry and geographic coordinates, computes geometry types and WGS 84 bounds, and displays a review summary. Nothing is displayed at this stage.
- The user must attest that local display is authorized and review the source details and geographic extent before adding the layer. The recorded status means `user-attested-for-session-display`; it never changes the asset verification status from `unverified-user-import` and never marks the metadata claims verified.
- Toggle visibility or remove a layer from the same dialog. Credits from visible imported layers appear in the map attribution strip; the full text is available on hover and in the import dialog. Layers are held in memory for the current page session only. The file is not uploaded, persisted, or added to the repository.
- The UI retains source document name, source fingerprint, computed bounds, CRS, category, source date, declared accuracy/basis, extraction method, user review time, and the user's display authorization attestation. These are provenance records, not proof of ownership, source authority, or engineering accuracy. The application does not verify licensing or grant redistribution rights.
- The scene layer loader also rejects imports that lack a valid SHA-256 and explicit user-review attestation. Imported layers remain visual-only and cannot enter excavation or rainfall calculations.

The Cesium path uses `GeoJsonDataSource.load(data, options)`. Ordinary imported geometry and OSM footprints without height tags clamp to the ground. Closed OSM building ways with supported explicit height tags load separately as polygon extrusions. The local canvas fallback draws those same tagged footprints as simple extruded masses.

## OpenStreetMap XML

The importer accepts bounded OpenStreetMap XML API version 0.6. It reads WGS84 nodes and way references, preserves OSM object type, ID, and tags, emits tagged nodes as points, `highway=*` ways as lines, and closed `building=*`/`building:part=*` ways as footprint polygons. An extract's `<meta osm_base>` date is retained when present. It does not reconstruct multipolygon relations or parse OSM PBF. A closed building way can be extruded for display only when it has a parseable explicit `height=*` tag; `min_height=*` sets the raised base when present. Numeric values without units or with `m`, `meter(s)`, or `metre(s)`, and numeric feet/inches notation such as 7 feet 4 inches in OSM quote notation, are converted to meters. Values over 1,000 m, malformed values, and incomplete vertical ranges are not rendered as 3D; they produce a conversion warning. Buildings without a valid height remain flat footprints. Floor counts are never converted to estimated height. Ways with missing node references or unclosed building rings are skipped with visible conversion warnings.

The UI defaults OSM metadata to “OpenStreetMap,” “Open Database License 1.0 (ODbL),” and “© OpenStreetMap contributors,” but still records it as unverified because the app cannot authenticate the local file's origin. Public use of OSM data requires readable attribution and an indication of ODbL availability. The existing visible OSM copyright link supports that attribution; review OSM's [official attribution and copyright requirements](https://www.openstreetmap.org/copyright/attribution-guide) before publishing derived datasets. This local importer does not download from OSM servers or change the OSM tile service's usage policy.

## Accepted data

- GeoJSON `Feature` or non-empty `FeatureCollection`.
- `Point`, `MultiPoint`, `LineString`, `MultiLineString`, `Polygon`, and `MultiPolygon`.
- WGS84 longitude/latitude in RFC 7946 axis order, either with no legacy `crs` property or with an explicit OGC CRS84 name.
- Two-dimensional or three-dimensional positions, with finite longitude/latitude inside geographic bounds.

Explicit `EPSG:4326` legacy `crs` members are rejected because axis-order behavior in older GeoJSON conventions can vary. Reproject into RFC 7946 longitude/latitude or OGC:CRS84 before import. `GeometryCollection`, TopoJSON, projected coordinate systems, raster formats, CAD, shapefiles, and reprojection are not supported by this workflow.

The parser limits text to 20 million characters, features to 10,000, and positions to 250,000. The browser rejects files larger than 20 MB before reading them. Declared positional accuracy is optional, capped at 1,000,000 m, and remains a user-supplied value; blank means unknown. These are resource guards, not guarantees that a file is safe or authoritative.

## Safety and accuracy boundaries

- Imported positions are rendered geographically, but the app does not infer engineering meaning, depth, vertical datum, accuracy, validity period, or asset owner. WGS 84 bounds are calculated from the imported coordinates; they are not proof that the features belong to the labeled ward or neighborhood.
- The user-attestation gate is a local workflow safeguard, not an access-control boundary or rights check. It does not establish that the uploader is authorized or that the metadata is true.
- OSM height tags are used only for unverified visual building geometry. Their source, survey method, accuracy, terrain baseline, and currentness are not established by this importer; the resulting extrusion is never used by excavation or rainfall calculations.
- Other imported Z values are passed through the source object; the present display clamps those features to the ground and does not interpret Z as underground depth.
- Imported layers are not used by excavation or rainfall calculations.
- Do not import restricted or sensitive underground infrastructure into a shared or recorded demo. The app's session-only behavior is not a security boundary against local browser inspection or screen capture.
- Obtain and review licensing and publication permissions before redistributing any data or screenshots containing it.

## Verification

`tests/geospatial-import.test.mjs` covers accepted GeoJSON geometry, computed bounds, source fingerprint validation, metadata validation, pending-review state, authorization attestation, invalid CRS/coordinates/rings, date validation, and text-size limits. `tests/osm-import.test.mjs` covers OSM node/way conversion, retained IDs/tags, ODbL defaults, processing provenance, height/min-height parsing and warnings, relation and incomplete-way warnings, malformed XML, external entity rejection, WGS84 bounds, and unsupported versions. Actual Cesium review/add interactions, extrusion, and fallback appearance still require browser verification; parser tests run offline.

## References

- [CesiumJS GeoJsonDataSource reference](https://cesium.com/learn/cesiumjs/ref-doc/GeoJsonDataSource.html)
- [CesiumJS PolygonGraphics reference](https://cesium.com/learn/cesiumjs/ref-doc/PolygonGraphics.html)
- [RFC 7946: The GeoJSON Format](https://www.rfc-editor.org/rfc/rfc7946)
- [OpenStreetMap XML format notes](https://wiki.openstreetmap.org/wiki/Osm_format)
- [OpenStreetMap height key](https://wiki.openstreetmap.org/wiki/Key:height) and [Simple 3D Buildings](https://wiki.openstreetmap.org/wiki/Simple_3D_buildings)
- [OpenStreetMap copyright and attribution guide](https://www.openstreetmap.org/copyright/attribution-guide)
