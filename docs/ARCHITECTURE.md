# Prototype architecture and boundaries

## Current vertical slice

The browser hosts the interface and the prototype calculation. The renderer receives model output and displays it; the map imagery is context only.

```text
User intervention
       │
       ▼
UI state and scenario branch ───────► immutable input manifest
       │
       ├── excavation geometry check ─► synthetic asset intersections
       │                          └──► dimensioned display-only cutaway geometry
       │
       └── rainfall parameters ───────► SHA-256 run ID
                                             │
                                             ▼
                                      coarse grid runoff
                                             │
                                             ▼
                                    raw model outputs
                                             │
                                             ▼
                                versioned render result ─► JSON summary
                                             │
                              ┌──────────────┴─────────────┐
                              ▼                            ▼
                     Cesium raster overlay      browser IndexedDB history
```

`model.js` is independent of the DOM and Cesium. It can be imported in Node for deterministic checks. Excavation screening uses the shared oriented rectangle in `excavation-geometry.js`; the same footprint feeds a display-only cutaway envelope. The Cesium path clips the globe within the requested footprint and displays side walls and a floor when clipping polygons are supported; the canvas fallback draws a schematic section. Neither path modifies terrain data or simulates soil response. The event total is apportioned across six equal time intervals using one of four explicit temporal profiles; rainfall remains spatially uniform. `scenario.js` canonicalizes inputs and hashes the model version, rainfall profile and weights, grid description, and drain inputs; it excludes the wall-clock run time from the fingerprint. A virtual-drain branch records its baseline run ID as its parent. The run ID is a content identifier, not a signature or proof that an output is scientifically valid. `scenario-store.js` saves full synthetic result sets in browser IndexedDB, keyed by baseline run ID. `scenario-bundle.js` exports those sets to a versioned JSON file and imports only bundles whose input fingerprints match and whose outputs exactly replay under the current model version. That replay is a consistency check, not a digital signature or independent scientific validation. Browser storage is device-local persistence, not a backup or shared project store. `simulation-result.js` converts synthetic outputs into a versioned render contract with explicit grid, time, coordinate, and quality metadata; this does not constitute an external solver adapter. `map-scene.js` validates and consumes the render contract, and owns the Cesium viewer, georeferenced raster overlays, local canvas fallback, session-only imported vector layers, OSM height-tagged visual extrusions, excavation cutaways, and a bounded first-person camera mode. Its view-only solar lighting control animates the Cesium clock between fixed 16:00/20:30 Asia/Kolkata presets and enables sun-driven globe/atmosphere lighting; `environment-cycle.js` supplies timezone-safe targets and easing. This state is not recorded in scenario manifests or passed to scientific calculations; the fallback night tint is decorative. Geographic display and street movement use a shared WGS 84 ellipsoid ECEF-to-local ENU frame; the approximate pilot anchor, synthetic elevations, and vertical datum remain unsurveyed. Street navigation has no terrain sampling or collision handling and has not been verified in a browser. `geospatial-import.js` validates geographic GeoJSON, computes WGS 84 bounds, and carries source/accuracy metadata and a source-file hash when supplied; `osm-import.js` converts bounded OSM XML 0.6 nodes, supported linear and closed-area ways, and a limited set of complete multipolygon areas with outer/inner way rings into tagged GeoJSON features; `osm-area.js` applies the documented area/line tag subset and `osm-visual-style.js` assigns presentation-only colors; `kml-import.js` maps a bounded KML 2.2 subset into visual-only GeoJSON without fetching remote links. The import UI requires a human review and user attestation before adding a session-only visual layer. This is not independent source verification: imported geometry remains disconnected from synthetic calculators. Explicit parseable OSM `height`/`min_height` tags supply display-only extrusion dimensions; untagged heights are not estimated. KML imports preserve ExtendedData and declared altitude modes, but KML styles are not applied and imported Z values are not vertically transformed. `app.js` coordinates the UI but does not calculate hydrology itself.

The separate `scripts/ingest-authorized-pdf.swift` command accepts a user-authorized local PDF and emits a versioned source-document candidate record. PDFKit text-layer extraction has been exercised against a generated two-page fixture. The Vision OCR fallback is implemented with per-page text blocks, normalized bounding boxes, and explicitly uncalibrated recognition scores; this sandbox cannot execute it because Vision's model-cache access is denied. The browser's local review dialog accepts that candidate JSON plus its original PDF, verifies the source fingerprint, and exports a separate page-review sidecar. It does not infer assets or coordinates, mutate either source file, or connect reviewed text to the spatial importer or simulations. UI interactions have not been verified in a running browser. Records and sidecars contain document text or corrections, so their handling inherits the source document's access restrictions.

`page-georeferencing.js` fits a six-coefficient affine transform from explicit page-pixel and projected-coordinate control points. `page-georeferencing-ui.js` is attached to the fingerprint-matched PDF review session: it hashes and previews a separately rendered local page raster, maps clicks to original-image pixels, collects named control points, and exports a pending-review candidate after a user attestation. Rasterization settings, page correspondence, CRS/units/axes, source rights, and coordinates remain user claims. The UI does not render PDF pages, verify control sources, reproject, write a georeferenced raster, or promote assets. Three-point exact fits explicitly have no residual degrees of freedom. The pure helper and fit are unit-tested; browser interaction is unverified. See [page georeferencing](PAGE_GEOREFERENCING.md).

`utm.js` provides a bounded WGS 84 inverse UTM operation. The local GeoJSON importer currently enables it only for explicitly declared EPSG:32644 legacy GeoJSON, requires 2D easting/northing metres inside zone 44N, records both source and scene CRS plus the operation, and leaves vertical reference unknown. It removes source projected bounding boxes and recomputes WGS 84 feature bounds. This path is for visual layer placement; it does not establish survey accuracy, a vertical datum, municipal authorization, or simulation eligibility. A published QGIS EPSG:32633 example checks the shared inverse-series implementation.

`hydrology-evidence.js` builds a versioned, run-linked trace for the synthetic rainfall report. It cross-checks gross rainfall volume against the manifest grid and rainfall input, reconciles the reported volume-balance residual, and retains source paths for each displayed metric. Branch comparisons are exact differences between two synthetic outputs. The report names real pipe performance, road access, groundwater/soil response, and downstream service impacts as not modeled. This is not a cascading city consequence engine and does not make a physical causal or safety claim; see [the evidence graph contract](HYDROLOGY_EVIDENCE_GRAPH.md).

## Coordinate model

The synthetic 256 m × 256 m square is centered on the approximate coordinate in `STUDY`. The local grid uses east/north offsets in metres; `geodesy.js` converts WGS 84 longitude/latitude through ellipsoid ECEF into the local ENU tangent frame and back onto the WGS 84 ellipsoid. The frame is mathematically defined, but its approximate anchor is not surveyed control and the synthetic geometry is not geographically verified. There is no authoritative vertical datum or terrain elevation in the prototype. The water raster currently occupies the longitude/latitude bounding rectangle of its ENU corners; that is a small-area display approximation.

The map uses an ellipsoid terrain provider. The OSM raster layer gives geographic context, but the 3D building masses are deterministic illustrative objects and do not claim to align with recorded footprints. Synthetic utility centerlines are positioned at the midpoint of their declared depth intervals in the x-ray view; these synthetic depths have no authoritative vertical datum and are not calibrated to surveyed terrain.

## Calculation scope

The rainfall method uses 8 m square cells, spatially uniform event rainfall distributed across six time intervals by the selected hyetograph, fixed synthetic infiltration rates, capacity sinks at synthetic drains, and an explicit downhill surface-routing approximation with a Manning-style velocity term. The model currently has a closed boundary, no pipe hydraulics, no surface barriers or curb geometry, no dynamic soil saturation, and no coupling to a validated 1D/2D solver. Water-balance closure is tested; that check establishes numerical accounting only, not physical validity. The renderer receives only the versioned synthetic raster fields and does not read raw model metrics.

Excavation intersects a rotated rectangular footprint with synthetic line segments and checks nominal asset depth intervals. Directly conflicting synthetic segments are clipped to that same footprint and drawn at the midpoint of their nominal vertical overlap with the entered cut. The rendering preview uses the entered width, length, orientation, and depth to make an ellipsoid cutaway (or a schematic fallback); it is not a surveyed terrain cut or a ground-response simulation. It does not model foundations, excavation support, soil movement, tree roots, groundwater, horizontal location uncertainty, or unknown services. The UI reports unknowns and does not provide a safe/unsafe verdict.

## Preliminary inlet exchange module

`src/inlet-exchange.js` computes an instantaneous signed weir/orifice discharge for one idealized interface. Inputs must include network head, surface depth, inlet bed elevation, weir length, opening area, both discharge coefficients, gravity, and head deadband. Positive flow means surface-to-network; negative means surcharge. `limitSurfaceCapture` caps only positive capture against the surface volume provided for a timestep. Neither function solves how the network head changes, constrains network-side stored volume, handles multiple connected inlets, smooths the exchange through time, nor advances surface momentum. Tests verify branch selection, formula arithmetic, overdraw prevention, and ledger accounting, but do not independently validate the physical relation. The module is isolated from the synthetic rainfall engine and browser UI until external solver behavior, coefficients, and timestepping are validated.

## Intended next architecture steps

1. Move from static browser modules to a supported TypeScript build after dependencies can be installed and lockfile/security review is possible.
2. Extend the local PDF candidate record into a human review workflow, then establish a geospatial asset schema with CRS, vertical datum, source license, source date, extraction method, accuracy, confidence/status, sensitivity, and review history. Keep extracted text separate from promoted infrastructure entities.
3. Store immutable source records separately from scenario change sets; move beyond browser-local IndexedDB and portable local files to an appropriate database or object store only when project sharing, retention, and access-control requirements are defined.
4. Use PostGIS and object storage for approved datasets, with role-based access for sensitive infrastructure layers.
5. Run engineering solvers in isolated asynchronous backend jobs. The current feasibility candidates are EPA SWMM for network hydraulics and ANUGA for surface flow; `stoiver/anuga_drainage` has had a remote source/license review but still needs a local install, version-compatibility check, and reproduced examples. See `docs/SOLVER_FEASIBILITY.md`. `src/inlet-exchange.js` currently provides an isolated, parameterized one-inlet exchange relation; `src/coupling-ledger.js` checks supplied transfer-volume accounting. Neither is a solver adapter. Follow the [simulation-to-rendering contract](SIMULATION_TO_RENDERING_CONTRACT.md) when converting actual solver outputs; connect them to the viewer only after adapters preserve units, timestamps, CRS, and solver QA fields.
6. Add model cards, parameter provenance, uncertainty bounds, benchmark cases, event calibration and independent validation before operational claims.

## Data access gate

The research workspace found a Ward 58 drainage drawing that warns against copying, reproduction, publication, and unauthorized handling. It was not used to build the prototype. Use it only after written permission explicitly covers digitization, derived data, display, report/export, and public release. Until then, underground assets remain synthetic.
