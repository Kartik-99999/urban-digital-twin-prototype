# Data register and access status

Reviewed 27 November 2026. “Publicly viewable” and “technically queryable” do not establish redistribution, modification, or model-use rights. This register records what has been verified from source metadata and what remains unresolved.

| ID | Source and verified contents | Technical reference | Rights status for this project | Candidate use and gate |
|---|---|---|---|---|
| GCC-WARD-2025 | GCC GIS FeatureServer exposes polygon layer `EDP_wardBoundary_2025`; layer metadata lists ward, zone, ward ID, and a 32644 spatial reference. | [Layer metadata](https://gisgcc.chennaicorporation.gov.in/server/rest/services/GCCDepts/EDPMobile2025/FeatureServer/2) | Copyright text and reuse license were not stated in the inspected metadata. | Candidate source for selecting a ward outline. The local importer can convert an explicitly declared EPSG:32644 GeoJSON layer for session-only display, but this does not authorize retrieval, copying, or release. Do not use the service geometry until GCC confirms terms and the exact ward selection is verified. |
| GCC-SWD | GCC MapServer exposes `Storm_Water_Drain` as polylines. Metadata lists attributes for ward, location, drain type, cover, dimensions, manhole, material, flow, status, invert and start/end levels. The service reports EPSG:32644 and supports JSON/GeoJSON/PBF queries. | [Layer metadata](https://gisgcc.chennaicorporation.gov.in/server/rest/services/GCCDepts/GCC_COLLABORATION_LAYER/MapServer/8) · [service directory](https://gisgcc.chennaicorporation.gov.in/server/rest/services/GCCDepts/GCC_COLLABORATION_LAYER/MapServer) | No reuse license or export/publication permission appeared in the inspected metadata. Detailed utility attributes may also need access controls. | The importer can transform explicitly declared EPSG:32644 GeoJSON for session-only visual review. Discovery and coverage review only until GCC confirms access, model use, derivative geometry, display, reporting, public demo, and repository rights. |
| GCC-WARD-LEGACY | The collaboration MapServer also exposes ward polygons; metadata reports EPSG:32644 and numeric zone/ward fields. | [Ward layer metadata](https://gisgcc.chennaicorporation.gov.in/server/rest/services/GCCDepts/GCC_COLLABORATION_LAYER/MapServer/6) | No reuse license stated in inspected metadata. | Secondary reference only. Prefer the newer 2025 ward layer after the custodian clarifies its terms. |
| GCC-W58-SHEET | A 1:5,000 Ward 58, Zone V, Royapuram stormwater drawing is mirrored on OpenCity. The research copy is marked with a warning against publication, copying, and reproduction and says it is for authorized handling. | [OpenCity record and source sheet](https://data.opencity.in/dataset/e71414ae-d144-4e69-866d-48762c337929/resource/3e07d3e4-f434-4bab-8a19-4f4fb9144c14/download/4cd3edff-168e-4eb6-a95a-a3ebec0a4d85.pdf) | **Blocked pending written authorization from the data owner/custodian.** Online availability does not clear the warning. | Do not copy, vectorize, transcribe, publish, use for model calibration, or derive public assets from it until written terms explicitly permit each use. It is not included in this repository. |
| TN-RTFF | The official Chennai RTFF & SDSS page describes hydrologic rainfall-runoff, 1D channel, stormwater-drain, and 2D inundation models. It reports a 117 automatic rain-gauge, 30 weather-station, 185 water-level-recorder, and 58 gate-sensor acquisition network. | [Official system description](https://www.chennaifloodmonitor.tn.gov.in/Master/AboutUs) | The public page documents the system, not a raw-data API or reuse license. Gauge feeds and calibrated model access are not assumed available. | Request access to a specific high-frequency event and observation data if calibration is pursued. Coordinate with the system owner; design this project as a scenario-editing complement, not a duplicate forecast service. |
| IMD-RF-025 | Official page currently describes daily 0.25° gridded rainfall for 1901–2024, stored as 135 × 129 NetCDF grids, with a suggested research citation and a data disclaimer. | [IMD rainfall product](https://imdpune.gov.in/cmpg/Griddata/Rainfall_25_NetCDF.html) | Page does not state a broad redistribution license. Ask IMD about reuse and attribution before packaging data. | Regional historical context only. Daily grid values cannot supply a three-hour hyetograph or validate street flooding. |
| NRSC-CARTODEM | NRSC describes 30 m or coarser CartoDEM as available for free download; finer products have additional conditions. Bhuvan terms restrict copying, modification, derivative works, redistribution, and bulk feeds without written authorization. | [CartoDEM policy](https://www.nrsc.gov.in/nrscnew/Dataproducts_Thematic_cartodem.php?lang_code=en) · [Bhuvan terms](https://bhuvan-app1.nrsc.gov.in/flycatchers/terms.php) | Download availability alone does not establish permission to publish or derive. Bhuvan use requires content-specific review or written authorization for the intended use. | Regional terrain context only if its use is cleared. A 30 m DEM is too coarse for curb, road crown, inlet, or manhole flow paths. |
| OSM | Community-maintained roads, buildings, paths, land cover, and places with varying completeness. The app accepts user-supplied OSM XML 0.6; it converts tagged nodes, supported linear ways, closed ways selected by an explicit area-tag subset, and complete multipolygon areas into session-only vector layers. Relations support unordered/reversed `outer`/`inner` way fragments, multiple outers, courtyard holes, and exactly one outer assignment per inner. | [Copyright and ODbL](https://www.openstreetmap.org/copyright) · [tile policy](https://operations.osmfoundation.org/policies/tiles/) · [XML format](https://wiki.openstreetmap.org/wiki/Osm_format) · [area guidance](https://wiki.openstreetmap.org/wiki/Area) · [area key](https://wiki.openstreetmap.org/wiki/Key:area) · [multipolygon relation](https://wiki.openstreetmap.org/wiki/Multipolygon_relation) · [height tags](https://wiki.openstreetmap.org/wiki/Key:height) | ODbL attribution/share-alike applies to the database. The importer records the original-file hash, computed bounds, and a local user-attestation, but cannot authenticate a file, validate rights, or verify the user's claims. Height tags and their survey quality remain unverified. Unsupported/incomplete relation geometry is skipped with warnings; the bounded parser is not a full topology validator. The public raster tile service has separate interactive-use requirements and is not a bulk or offline source. | Imported OSM geometry and height extrusions are visual context only; they do not feed simulation. Tag-derived colors are decorative classes, not verified land cover or engineering meaning. No height is inferred from floor counts. Preserve visible attribution; assess ODbL obligations before publishing derivative databases. The live raster layer remains context only and its pixels are not used as source geometry. |
| KML-FORMAT | The import workflow accepts a bounded OGC KML 2.2 subset (Placemark Point/LineString/Polygon and MultiGeometry) and converts it to session-only GeoJSON. The format standard defines longitude, latitude, optional altitude coordinate tuples and altitude modes. | [OGC KML 2.2 Standard](https://docs.ogc.org/is/07-147r2/07-147r2.pdf) · [OGC KML standards page](https://www.ogc.org/standards/kml/) | This is a format capability, not a data source license. Every KML file retains its own author, license, attribution, and access restrictions; the importer cannot authenticate or clear those rights. | Styles, KMZ, GroundOverlay imagery, 3D Models, gx:Track, time spans, and remote NetworkLinks are not imported/fetched. KML Z values and altitude modes remain unverified source metadata and do not enter simulation. Review the actual source file's terms before display or reuse. |
| OGD-GODL | The national open-data portal applies GODL-India to datasets whose metadata identifies that license; some third-party material is excluded. | [GODL-India](https://www.data.gov.in/Godl) · [portal terms](https://www.data.gov.in/terms-of-use) | License is dataset-specific. A government source or a link on the portal is not enough unless the dataset is actually released under GODL-India. | Preferred source where a specific, compatible license is recorded and attribution is retained. |
| DST-GEO-2021 | India’s 2021 geospatial guidelines liberalize many domestic collection and production activities. They state 1 m horizontal and 3 m vertical on-site accuracy thresholds; finer-than-threshold data have Indian-entity and domestic storage/processing conditions, subject to sensitive-attribute rules. | [Official guidelines](https://www.geospatial.dst.gov.in/Guidelines.aspx) · [official PDF](https://dst.gov.in/sites/default/files/Final%20Approved%20Guidelines%20on%20Geospatial%20Data_0.pdf) | These rules do not grant rights to someone else’s dataset or override a source’s license, security classification, or site-access restrictions. | Apply an India-specific legal and security review before handling fine-accuracy or sensitive layers and before cloud deployment. This register is not legal advice. |

## Pilot status

Ward 58 is a **pilot candidate**, not a selected engineering boundary. GCC’s [2026 City Disaster Management Plan](https://chennaicorporation.gov.in/gcc/pdf/CDMP%20DIRECTORY%202026.pdf) lists Ward 58 within Zone V (Royapuram, wards 49–63). Ward and drain services are technically discoverable, but their reuse terms are unresolved. The city’s hydrologic catchments also do not necessarily follow ward lines.

The prototype’s 256 m square and map anchor are synthetic UI context only. They are not a surveyed boundary, official ward centroid, catchment, DEM, or licensed city dataset. No official polygon has been copied into the project. Do not infer that the current square has been checked against Ward 58.

The pilot boundary should be selected only after: (1) a permitted ward/catchment layer can be inspected, (2) the relevant drainage area and system outlet are established, (3) a model extent is agreed with an engineering reviewer, and (4) the source-use terms permit the planned display and exports.

## Minimum fields before any source layer is promoted

For each file, API layer, or coherent feature collection, record:

- Named owner/custodian and contact; service URL and layer ID; acquisition time and source version/date.
- License or written authorization, allowed transformation and derivative uses, required attribution, export/public-demo rights, retention, and hosting conditions.
- Sensitivity/access class; spatial CRS and units; vertical datum/benchmark and transformation method where applicable.
- Survey/observation epoch, scale or resolution, accuracy/uncertainty, missing coverage, extraction method, and human verification state.
- Checksums for permitted source files; source page/feature anchors; processing steps and software versions.

Use separate status values such as `synthetic`, `digitized_unverified`, `source_verified`, and `field_verified`. Missing records must stay unknown; they are not evidence that an asset is absent.

## Bundled street geometry at the model anchor

**OSM-CHENNAI-PANTHEON-20261128** contains 20 community-mapped street ways clipped to 80.2638–80.2662°E and 13.0738–13.0762°N around the existing Chennai display anchor. The named streets are Pantheon Road, Langs Garden Road, Whannels Road and Chennakulanthia Street. The area is identified by its streets. No ward boundary, authoritative catchment, ground elevation, building height, underground infrastructure or hydraulic input is claimed.

The editable road extract is licensed under ODbL 1.0 and attributed to © OpenStreetMap contributors. It carries a pinned SHA-256 and a separate source-version lock for 20 ways and 143 nodes. The published version was acquired from the small-area map endpoint on 28 November 2026. The browser requires session review and the collection is marked geographic reference only. The original mixed-content API payload is excluded. [Database notice and reproducibility instructions](../data/chennai-streets/NOTICE.md) · [OSM API object history](https://wiki.openstreetmap.org/wiki/API_v0.6)

## Bundled OSM pilot snapshots

`data/chennai-streets/` (20 road centerlines, 28 November 2026) and `data/chennai-buildings/` (51 building footprints, 29 November 2026) are version-locked OSM extracts of the same window under ODbL, each with a NOTICE, a lock of way and node versions, and a replay command that reproduced the distributed file byte for byte. Both are declared geographic reference only. Footprints carry no heights; none are estimated.

## Derived solver results

`data/solver-results/anuga-pilot/` contains ANUGA 4.2.0 outputs computed from the prototype's own synthetic grid, land cover and inlets (exported to `benchmarks/anuga/pilot-cases/`). No external geographic, municipal or meteorological data enters them, so they carry no third-party data rights. ANUGA is Apache-2.0 software; its outputs here are project-generated. They remain synthetic, uncalibrated and unsuitable for decisions about any real location. See the [notice](../data/solver-results/NOTICE.md).

## Procedural pilot finishes

**PILOT-SURFACES** (3 December 2026) contains original shaders, colour values and finish parameters authored in this repository. The generator in `src/materials/pilot-surfaces.js` creates plaster and concrete variation, window highlights, asphalt aggregate and pavement joints from the existing synthetic geometry's local metre coordinates. It uses no third-party texture, image, 3D asset or external request. There is no additional attribution requirement. The repository has no declared redistribution license. These finishes have no geographic accuracy or scientific use.

## GEO-1 building height evidence

| Source | Coverage and height results | Rights, measurement and role |
|---|---|---|
| OpenStreetMap Map API 0.6, 3 December 2026 | Exact pilot 80.2638–80.2662°E / 13.0738–13.0762°N has 51 eligible outlines, two `building:levels` values and zero explicit metric heights or building parts. The wider 1 km probe has 683 building ways and two building relations, 14 floor counts and zero height tags or parts. | ODbL 1.0. Attribute © OpenStreetMap contributors. CRS84 longitude/latitude. Mapping date, surveying method and positional accuracy can vary by object. A supported `height` tag expresses height above ground and is distinct from `building:levels`. Floor counts remain counts. [OSM height definition](https://wiki.openstreetmap.org/wiki/Key:height) · [OSM licence](https://www.openstreetmap.org/copyright) |
| Overture Maps Buildings 2026-11-18.0 | Exact pilot returned 102 buildings, two floor counts, zero reported heights and zero parts. The wider 1 km probe returned 1,826 buildings, 14 floor counts, zero heights and zero parts. | Buildings theme ODbL 1.0. Attribute Overture Maps Foundation and applicable original sources. The source can carry a footprint or a roofprint. Its height is a metric extent from bottom to top, and `min_height` places the base above ground. No validated local accuracy or measurement method is assumed. [Overture schema](https://docs.overturemaps.org/schema/reference/buildings/building/) · [Overture Buildings attribution](https://docs.overturemaps.org/attribution/#buildings) |

The original 51 outlines remain the geographic reference. The versioned sidecar records display evidence for those exact outlines. It carries no ground elevations, roof surveys, or model inputs. A floor-count conversion and spatial association of pixel-level roof estimates would have additional assumptions that this factual layer does not use.

## REN-2 water presentation

The cinematic appearance is original project GLSL written on 4 December 2026.
It uses analytic sky colour, Fresnel and standing ripples without external
textures, captured environment imagery or new external data. The renderer
consumes the unchanged versioned synthetic screening or pinned ANUGA results
already documented above. The model's depth and relative stage retain their
existing provenance. Decorative ripples receive only the scenario's forcing
intensity. No asset cost or third-party attribution is added.

## GEO-3 Chennai surface sampling experiment

| Source | Coverage, measurements and access | Reuse and current role |
|---|---|---|
| ESA Copernicus GLO-30 Public, Airbus/DLR WorldDEM-30 | Anonymous HTTPS download verified on 4 December 2026 for the Chennai N13 E080 tile. WGS 84 horizontal, EGM2008 orthometric elevation from the product specification, one-arc-second samples and a nominal global absolute vertical error below 4 m LE90. The local error is unknown. Includes structures and vegetation. | Public product terms permit redistribution and adaptation with the required attribution and liability notice. The crop experiment measures coverage for possible visual context. It provides no street terrain or hydraulic input. [Product](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM) · [Terms, article 6](https://dataspace.copernicus.eu/sites/default/files/media/files/2025-06/copernicus_contributing_mission_data_access_v2_cop_dem_licenses.pdf#page=23) |
| Google Research Open Buildings Temporal v1, derived from Copernicus Sentinel-2 | 2023 manifest and anonymous tile headers verified on 4 December 2026. The EPSG:32644 tile covers the whole pilot, with a 0.5 m raster and 4 m effective resolution. The height band estimates metres above local ground. Local pixel validity and local height error remain unknown. A windowed HTTP range read can avoid downloading the 1.6 GB tile. | Dual CC BY 4.0 or ODbL 1.0 with applicable attribution. Candidate for a labelled remote-sensing estimates layer after independent local checks, outside verified building heights and simulation inputs. [Research source and limitations](https://sites.research.google/gr/open-buildings/temporal/) · [2023 Chennai manifest](https://storage.googleapis.com/open-buildings-temporal-data/v1/manifests/3b_EPSG_32644_2023_06_30.json) |
| NRSC/ISRO CartoDEM | National stereo-derived DSM with 30 m public downloads. Review the selected release's height reference and accuracy before any transform. Local accuracy and data bytes were not tested. | Bhuvan terms restrict modification and redistribution pending written authorization or applicable product terms. No download or use for this project. [Technical specification](https://bhuvan-app1.nrsc.gov.in/2dresources/documents/4_Bhuvan_Data_Content_And_Map_Standards.pdf#page=47) · [Bhuvan terms](https://bhuvan-app1.nrsc.gov.in/flycatchers/terms.php) |

The exact 80.2638–80.2662° E, 13.0738–13.0762° N window contains 81 finite source
cell centres in a 9 × 9 crop. The unresampled surface values span 1.00–14.40 m
EGM2008. The coordinates select the geographical footprint window. The
hydraulic lattice remains the separately declared synthetic 32 × 32 grid.
The source GeoTIFF stays local. The app and demo include the 81 unresampled samples in a fingerprinted JSON crop with the adapted-product credit and liability notice. [Data and attribution](../data/chennai-surface/NOTICE.md)

Run from the repository root with Pillow 11.3.0 available:

```sh
curl --fail --location --output /tmp/chennai-glo30.tif \
  https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N13_00_E080_00_DEM/Copernicus_DSM_COG_10_N13_00_E080_00_DEM.tif
python3 scripts/check-pilot-surface-elevation.py /tmp/chennai-glo30.tif --check-context data/chennai-surface/pantheon-glo30.json
```

The script verifies the original raster hash and outputs the native crop hash
`b3d19182eedcec20621e86114cf4f89f2c1b83618f4d0fb599949dec86e0b5b8`, pixel
bounds and datum. There is no resampling or conversion to ellipsoidal height.

A later HTTP range read verified the official Open Buildings 2023 candidate in
the EPSG:32644 Chennai window. The 523 × 533 extent had 278,759 finite heights
from 0 to 18.5 m relative to local ground. The 0.5 m cell spacing accompanies
about 4 m effective resolution. All 51 pinned footprints intersect the window.
At an illustrative model-presence cutoff of 0.5, four footprints lacked any
sample with both positive estimated height and presence above the cutoff.
Twenty-three had fewer than half of their sample centres above it. This
cutoff has no local calibration, and the project has no surveyed check of
this year's height estimates. The app retains the 51 flat factual footprints.
[Provider dataset and reuse terms](https://developers.google.com/earth-engine/datasets/catalog/GOOGLE_Research_open-buildings-temporal_v1)
