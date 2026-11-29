# Local geospatial layer import

**Status:** implemented for session-only GeoJSON, OpenStreetMap XML 0.6, and a bounded subset of OGC KML 2.2 vector display. No government or municipal dataset is bundled or implied.

## Current workflow

- Choose a local `.geojson`/`.json`, OSM XML `.osm`/`.xml`, or KML `.kml`/KML-rooted `.xml` file from the top-bar import control.
- Enter source, license/rights note, publication date, location label, asset category, optional declared positional accuracy and basis, extraction method, and attribution.
- **Validate & review** computes a SHA-256 over the original file bytes, checks geometry, applies only the explicitly supported coordinate conversion, computes geometry types and WGS 84 bounds, and displays a review summary. Nothing is displayed at this stage.
- The user must attest that local display is authorized and review the source details and geographic extent before adding the layer. The recorded status means `user-attested-for-session-display`; it never changes the asset verification status from `unverified-user-import` and never marks the metadata claims verified.
- Toggle visibility or remove a layer from the same dialog. Credits from visible imported layers appear in the map attribution strip; the full text is available on hover and in the import dialog. Layers are held in memory for the current page session only. The file is not uploaded, persisted, or added to the repository.
- The UI retains source document name, source fingerprint, computed bounds, CRS, category, source date, declared accuracy/basis, extraction method, user review time, and the user's display authorization attestation. These are provenance records, not proof of ownership, source authority, or engineering accuracy. The application does not verify licensing or grant redistribution rights.
- The scene layer loader also rejects imports that lack a valid SHA-256 and explicit user-review attestation. Imported layers remain excluded from excavation and rainfall calculations. For reviewed building polygon layers (`assetCategory === "buildings"` or OSM `feature_class === "building-footprint"`), `src/imported-building-obstacles.js` validates local ENU ring area, self-intersections, courtyard holes, elevation clearance (`min_height < 3.0 m`), pilot bounds, and vertex budgets to extract session-only 2D camera-clearance obstacles kept strictly separate from synthetic building geometry. Toggling visibility or removing a layer immediately adds or removes its navigation obstacles.

The Cesium path uses `GeoJsonDataSource.load(data, options)`. Ordinary imported geometry and OSM features without height tags clamp to the ground. OSM building ways and supported building multipolygon relations with explicit height tags load as polygon extrusions. The local canvas fallback draws those same tagged footprints as simple extruded masses. OSM water, vegetation, roads, rail, and generic context receive separate display colors from their tags; these colors do not indicate simulated or verified conditions.

## OGC KML 2.2

`src/kml-import.js` accepts XML with the KML 2.2 namespace and converts `Placemark` `Point`, `LineString`, `Polygon`, and recursively nested `MultiGeometry` members to GeoJSON. A `MultiGeometry` is split into separate features with the source Placemark ID, name, description text, geometry index, altitude-mode declaration, and `ExtendedData` values retained as properties. Polygon outer and inner rings are retained. KML coordinates are parsed in the OGC-defined longitude, latitude, optional altitude order and checked against WGS 84 bounds. The source specification defines whitespace-separated coordinate tuples with comma-separated ordinates.

The importer is a vector-context reader, not a full KML earth browser. It does not apply KML styles or time spans, render `GroundOverlay` images, load KMZ archives, decode `Model` or `gx:Track`, or fetch `NetworkLink` or any other remote resource. Skipped links/overlays/geometry produce conversion warnings. For KML `clampToGround` and `clampToSeaFloor`, the altitude ordinate is discarded because those modes ignore it. Relative/absolute altitude Z values are retained as source data with their declared mode, but this app clamps imported visual layers to its ground surface and does not interpret a vertical datum or display those values as engineering elevation. No KML value enters the simulation.

The XML reader rejects DTDs and custom entities, requires declared namespaces, and caps input at 20 million characters, 300,000 elements, depth 64, 10,000 Placemarks/features, and 250,000 positions. The shared browser file-size check limits the file to 20 MB. This XML parser is purpose-built for the described subset; it is not a validating implementation of the entire OGC schema.

## OpenStreetMap XML

The importer accepts bounded OpenStreetMap XML API version 0.6. It reads WGS84 nodes and way references, preserves OSM object type, ID, and tags, and emits tagged nodes, supported linear ways, closed area ways, and a subset of multipolygon areas. Supported implicit area keys are `building`, `building:part`, `landuse`, `leisure`, `natural`, and `amenity`; `waterway=riverbank` is also treated as an area. `area=yes` explicitly marks a closed way as an area, while `area=no` overrides these area defaults. `natural=coastline`, `cliff`, `ridge`, `arete`, and `tree_row` retain line semantics unless `area=yes` is present. Linear ways include `highway`, `railway`, `barrier`, supported linear `natural=*`, and `waterway=*` except `riverbank`. This is an explicit subset of OSM tagging conventions, whose area interpretation varies by tag and editor. See the [OSM area guidance](https://wiki.openstreetmap.org/wiki/Area), [area key](https://wiki.openstreetmap.org/wiki/Key:area), [multipolygon relation](https://wiki.openstreetmap.org/wiki/Multipolygon_relation), and [ring reconstruction algorithm](https://wiki.openstreetmap.org/wiki/Relation:multipolygon/Algorithm).

Multipolygon relation members must be complete ways with `outer` or `inner` roles; fragmented rings may be unordered or reversed and are joined by endpoint node ID. Inner rings must fit within exactly one outer ring without crossing its boundary. Unsupported member types/roles, incomplete rings, antimeridian-spanning rings, ambiguous holes, and relations exceeding the topology-work budget are skipped and reported. Relation member ways are not independently rendered as area features, avoiding partial duplicate polygons. Other relation types and area-tag combinations outside the supported subset are not imported. The implementation is a bounded display subset, not a full OSM topology validator, and does not parse OSM PBF. Building way/relation `height=*` and optional `min_height=*` tags can supply display-only extrusion dimensions. Numeric values without units or with `m`, `meter(s)`, or `metre(s)`, and numeric feet/inches notation such as 7 feet 4 inches in OSM quote notation, are converted to meters. Values over 1,000 m, malformed values, and incomplete vertical ranges are not rendered as 3D; they produce a conversion warning. Buildings without a valid height remain flat footprints. Floor counts are never converted to estimated height. Missing node references, unclosed building rings, and unsupported open area ways are reported. This subset is bounded by 10,000 relations, 50,000 relation members, and 1,000,000 topology comparisons per imported extract.

The UI defaults OSM metadata to “OpenStreetMap,” “Open Database License 1.0 (ODbL),” and “© OpenStreetMap contributors,” but still records it as unverified because the app cannot authenticate the local file's origin. Public use of OSM data requires readable attribution and an indication of ODbL availability. The existing visible OSM copyright link supports that attribution; review OSM's [official attribution and copyright requirements](https://www.openstreetmap.org/copyright/attribution-guide) before publishing derived datasets. This local importer does not download from OSM servers or change the OSM tile service's usage policy.

## Accepted GeoJSON data

- GeoJSON `Feature` or non-empty `FeatureCollection`.
- `Point`, `MultiPoint`, `LineString`, `MultiLineString`, `Polygon`, and `MultiPolygon`.
- WGS84 longitude/latitude in RFC 7946 axis order, either with no legacy `crs` property or with an explicit OGC CRS84 name.
- Legacy GeoJSON with an explicit `EPSG:32644` CRS name (or the supported OGC URN/URL forms) is converted from easting/northing metres to OGC:CRS84 using the WGS 84 UTM zone 44N inverse. This is the only supported projected CRS.
- Two-dimensional or three-dimensional positions, with finite longitude/latitude inside geographic bounds.

Explicit `EPSG:4326` legacy `crs` members are rejected because axis-order behavior in older GeoJSON conventions can vary. The importer records source CRS, scene CRS, coordinate operation, and an unknown vertical reference. EPSG:32644 input must be 2D; its source `bbox` members are removed and the WGS 84 extent is recomputed from transformed features. Unsupported CRSs, coordinates outside the supported UTM zone, and undeclared Z values are rejected. The inverse series is bounded to the northern UTM area of zone 44 and is intended for visual layer placement, not survey correction or engineering measurement. `GeometryCollection`, TopoJSON, other projected coordinate systems, raster formats, CAD, and shapefiles are not supported by this workflow.

The parser limits text to 20 million characters, features to 10,000, and positions to 250,000. The browser rejects files larger than 20 MB before reading them. Declared positional accuracy is optional, capped at 1,000,000 m, and remains a user-supplied value; blank means unknown. These are resource guards, not guarantees that a file is safe or authoritative.

## Safety and accuracy boundaries

- Imported positions are rendered geographically, but the app does not infer engineering meaning, depth, vertical datum, accuracy, validity period, or asset owner. WGS 84 bounds are calculated from the imported coordinates; they are not proof that the features belong to the labeled ward or neighborhood.
- The user-attestation gate is a local workflow safeguard, not an access-control boundary or rights check. It does not establish that the uploader is authorized or that the metadata is true.
- OSM height tags are used only for unverified visual building geometry. Their source, survey method, accuracy, terrain baseline, and currentness are not established by this importer; the resulting extrusion is never used by excavation or rainfall calculations.
- For CRS84 GeoJSON and supported KML, source Z values are retained as unverified data; the present display clamps those features to the ground and does not interpret Z as underground depth. EPSG:32644 positions with Z are rejected because that horizontal CRS declaration does not establish a vertical CRS.
- Imported layers are not used by excavation or rainfall calculations.
- Do not import restricted or sensitive underground infrastructure into a shared or recorded demo. The app's session-only behavior is not a security boundary against local browser inspection or screen capture.
- Obtain and review licensing and publication permissions before redistributing any data or screenshots containing it.

## Verification

`tests/geospatial-import.test.mjs` covers accepted GeoJSON geometry, WGS84 bounds, the EPSG:32644 visual transform, CRS/operation provenance, source fingerprint validation, metadata validation, pending-review state, authorization attestation, invalid CRS/coordinates/rings, date validation, and text-size limits. `tests/utm.test.mjs` checks the inverse UTM calculation against a published QGIS EPSG:32633 example and tests zone/domain rejection. `tests/osm-area.test.mjs` and `tests/osm-visual-style.test.mjs` cover the documented OSM tag subset and semantic display classes. `tests/osm-import.test.mjs` covers OSM node/way and area conversion, retained IDs/tags, ODbL defaults, processing provenance, height/min-height parsing and warnings, fragmented building/landuse multipolygons, hole assignment, resource bounds, incomplete geometry, malformed XML, external entity rejection, WGS84 bounds, and unsupported versions. `tests/kml-import.test.mjs` covers namespace handling, supported geometries, ring closure/holes, MultiGeometry splitting, coordinate order, altitude-mode preservation, ExtendedData, resource bounds, malformed XML, and non-fetch behavior. Actual layer-add/rendering and visual quality still require browser verification; parser tests run offline.

## References

- [CesiumJS GeoJsonDataSource reference](https://cesium.com/learn/cesiumjs/ref-doc/GeoJsonDataSource.html)
- [CesiumJS PolygonGraphics reference](https://cesium.com/learn/cesiumjs/ref-doc/PolygonGraphics.html)
- [RFC 7946: The GeoJSON Format](https://www.rfc-editor.org/rfc/rfc7946)
- [PROJ UTM projection documentation](https://proj.org/en/stable/operations/projections/utm.html) and [WGS 84 ellipsoid parameters](https://proj.org/en/stable/usage/ellipsoids.html)
- [NGA WGS 84 defining parameters](https://earth-info.nga.mil/?action=wgs84&dir=wgs84)
- [QGIS coordinate transformation example](https://docs.qgis.org/3.10/en/docs/pyqgis_developer_cookbook/crs.html) — published EPSG:4326 to EPSG:32633 test coordinates used to verify the inverse calculation.
- [OGC KML 2.2 Standard](https://docs.ogc.org/is/07-147r2/07-147r2.pdf) and [OGC KML standards page](https://www.ogc.org/standards/kml/)
- [OGC KML 2.3 Standard](https://docs.ogc.org/is/12-007r2/12-007r2.html) — coordinate and altitude semantics also document the KML model and `clampToGround` behavior.
- [OpenStreetMap XML format notes](https://wiki.openstreetmap.org/wiki/Osm_format)
- [OpenStreetMap height key](https://wiki.openstreetmap.org/wiki/Key:height) and [Simple 3D Buildings](https://wiki.openstreetmap.org/wiki/Simple_3D_buildings)
- [OpenStreetMap copyright and attribution guide](https://www.openstreetmap.org/copyright/attribution-guide)

## Bundled Chennai pilot streets

Choose **Review Chennai pilot streets** in the geographic import dialog to inspect a version-pinned OSM road layer at the established model anchor. The local asset loads offline once the app files are available, and SHA-256 is checked before showing the source, extent, extraction and rights summary. Use the existing attestation to add the layer for this session. Visible imported layer credits accompany the map. Look up Pantheon Road in spatial search after adding the layer, or hide and remove the layer in the geographic import dialog.

The GeoJSON foreign member `contentClass: geographic-reference-only` marks this collection for display and search, including when the distributed file is selected manually. A reference-only layer contributes no imported road corridors to synthetic consequence reports and no imported overlaps to excavation screening. The established synthetic model geometry and scenario fingerprints are independent of this selection. The source response date is an acquisition date. The contributor survey date, accuracy and completeness remain unknown. [Data notice, object-version replay and refresh procedure](../data/chennai-streets/NOTICE.md)

## Promotion readiness (implemented, never automatic)

Every reviewed layer shows a readiness assessment (`src/data-promotion.js`): source fingerprint, session attestation, identified license, a license decision covering modelling and derived outputs, declared CRS and transformation, positional accuracy with its basis, survey or publication date, vertical datum (with depths for buried assets), declared modelling intent and an independent geometry check against control points. The strongest browser status is "ready for independent review"; the license decision and geometry check must be recorded outside the browser, and no imported layer enters a calculation in this prototype. Layers declared geographic reference only, including the bundled OSM streets and footprints, report "reference only".
