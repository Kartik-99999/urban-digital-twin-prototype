# Initial feasibility and technical research

**Project name:** undecided  
**Research snapshot:** 27 November 2026 (follow-up rendering and solver-coupling review)
**Status:** research baseline; recommendations await approval and data-owner permissions

## 1. Project understanding

This is a scenario-analysis platform for urban decisions, with a geographically anchored 3D interface. The primary product is not a photorealistic city model by itself. It is a chain from a proposed edit, through evidence and engineering models, to a reproducible result with stated assumptions and uncertainty.

The system has five linked responsibilities:

1. **Represent:** maintain a versioned, multi-source model of terrain, buildings, roads, utilities, drainage, land cover, and relevant public services.
2. **Edit:** allow reversible changes to a scenario without changing the source city or source records.
3. **Simulate:** run domain models outside the renderer and store their input manifest and output fields.
4. **Explain:** connect each result to source records, model versions, assumptions, uncertainty, and downstream effects.
5. **Review:** let qualified people verify source documents, assets, scenario assumptions, and consequential conclusions.

At the start, this should be described as a **scenario-capable urban model**. “Digital twin” is a valid long-term ambition, but the phrase can imply a current, continuously synchronized counterpart. We do not yet have a confirmed live municipal feed, update service level, or two-way operational link. The product should state each layer’s date and refresh status rather than imply live synchronization.

The core invariant is: **the renderer visualizes model outputs; it does not invent them.** Every result has a source and model manifest. “No record found” is different from “field-verified absent.” A lack of utility data must never be visualized as an empty utility corridor.

## 2. Research findings and existing systems

### Relevant products and programmes

| System | Established capability | Implication for this project |
|---|---|---|
| [Virtual Singapore](https://www.tech.gov.sg/technews/5-things-to-know-about-virtual-singapore/) | Government-led, semantically enriched 3D city model used to combine static and dynamic data and explore planning, environment, and infrastructure scenarios. | Proves that an integrated city model and multi-domain experimentation are established ambitions. The opening is not “first city twin”; it is a transparent, open, India-ready workflow around source provenance, local data gaps, and user-editable, reproducible scenarios. |
| [ArcGIS Urban](https://doc.esri.com/en/arcgis-urban/latest/get-started/get-started-what-is-urban.html) | Web-based 3D city planning, zoning and land-use edits, metrics, public review, and scenario comparison. | Strong planning comparator. Its documented core is plan and development scenario analysis; this project can focus on evidence-preserving infrastructure edits and coupling to engineering solvers. It is proprietary and depends on Esri licensing and services. |
| [Bentley iTwin](https://developer.bentley.com/itwinplatform/) | Cloud APIs for integrating engineering models, reality capture, GIS and sensor information for infrastructure asset lifecycles. | Strong infrastructure and engineering-data comparator. It validates the need for model federation and version tracking, but is a commercial platform rather than an open-source civic twin. |
| [Project PLATEAU](https://www.mlit.go.jp/plateau/en/) | Japan’s public 3D city model programme; CityGML-based semantic models and documented planning, environment, disaster and mobility uses. Current programme information reports models for roughly 250 cities. Dataset licenses are published and can vary. | A practical open-data and standardization reference. Study its data products and conversion examples rather than inventing a new city-model format. |
| [Google Maps Platform 3D Tiles](https://developers.google.com/maps/documentation/tile/policies) / Google Earth | Excellent geographic context and photorealistic viewing where available; not a user-editable engineering model. | Use only as an optional, licensed visualization layer. Google’s policy prohibits extracting, tracing, digitizing, analyzing, or deriving geodata and 3D models from its imagery/tiles, and restricts caching and offline use. Do not use it as simulation input or as a substitute for an independently licensed/editable city model. |
| [Chennai RTFF & SDSS](https://www.chennaifloodmonitor.tn.gov.in/Master/AboutUs) | Tamil Nadu’s flood forecasting and spatial DSS documents a rainfall forecast, rainfall-runoff, 1D channel flow, lake/reservoir guidance, stormwater drain model, 2D inundation model, and web DSS. It reports street-level inundation forecasts for selected flood-vulnerable areas. | This is an existing public system and a direct adjacent capability. Do not claim to be Chennai’s first flood twin or reproduce its forecasts. A distinct project contribution would be user-authored planning scenarios, public evidence/provenance, and cross-system consequences, ideally interoperating with or complementing the existing system with permission. |
| [iFLOWS-Mumbai](https://www.nccr.gov.in/sites/default/files/iflmumbai_2.pdf) | Government flood early-warning and WebGIS decision-support system for Mumbai, combining rainfall, drainage, river, coastal and inundation concerns. | Confirms that Indian operational flood decision systems already exist. Focus on scenario editing and data governance, not another warning dashboard. |

### Academic and engineering research

- A systematic review and Delphi survey identified 23 urban digital twin challenges, with interoperability, data quality, governance, trust, practical value, and organizational issues among the recurring problems. This supports treating provenance, rights, and interoperability as core product features rather than documentation chores: [Lei et al., *Challenges of urban digital twins*](https://doi.org/10.1016/j.autcon.2022.104716).
- Research on urban surface-water flooding finds that 2D shallow-water models can represent spatial depth and velocity, while coupled 1D drainage and 2D surface models are used to represent exchange between pipes and the street. The quality of a model depends on topography, roughness, drainage layout, boundary conditions, and validation—not on animation quality: [Guo et al., *Urban surface water flood modelling*](https://hess.copernicus.org/articles/25/2843/2021/).
- Chennai flood modelling research specifically notes the value of high-resolution topography and coupled river, drainage and surface-water models. This reinforces that national-scale DEMs and daily gridded rainfall are context layers, not adequate street-level inputs: [Chennai high-resolution topographic flood study](https://link.springer.com/article/10.1007/s44327-026-00238-8).
- Critical work on city-scale digital twins cautions that complex cities cannot be fully represented or predicted in detail, even with extensive data. A credible system should present bounded, conditional model results and uncertainty, not a single authoritative “future city” prediction: [Cozzolino & Moroni, *Insurmountable limitations of city-scale digital twins?*](https://doi.org/10.1007/s43762-025-00174-0).

### Genuine opportunity

The defensible opportunity is a combination, not an unsupported world-first claim:

1. **Evidence-native model objects:** every asset and parameter carries source, date, coordinate and vertical reference, extraction method, license, accuracy, verification state, and uncertainty.
2. **Rights-aware document-to-model workflow:** scanned Indian plans can be converted to structured assets with page-level traceability, coordinate-fit residuals, and human review. The system can preserve unavailable or ambiguous values instead of filling them.
3. **Reproducible city scenarios:** branch from an immutable baseline; keep edits, solver inputs, versions, outputs, and reports together, so two proposed alternatives can be compared and rerun.
4. **Conditional consequence chains:** connect model outputs to explicit mechanisms and downstream systems. Each edge states its evidence, assumptions, model, spatial scope, and uncertainty. A possible consequence must not be presented as guaranteed.
5. **India-specific operating model:** combine public data where genuinely reusable, locally generated data where necessary, and restricted municipal layers behind access control. That is more realistic than assuming all government records are open.

These are product and architecture opportunities inferred from the reviewed literature, existing platforms, and the Indian data-access examples below. They are not claims of global novelty.

## 3. Indian data inventory and data rights

“Viewable online,” “downloadable,” “publicly funded,” and “openly licensed for redistribution” are different states. Keep a data-rights record for every layer. Do not ship a dataset until both its technical quality and reuse terms are understood.

The live source metadata and current access gates are maintained in the repository’s [data register](../DATA_REGISTER.md).

| Source | Relevant information | Access and practical resolution | Reuse / caveats | Initial role |
|---|---|---|---|---|
| [DST 2021 geospatial guidelines](https://www.geospatial.dst.gov.in/Guidelines.aspx) and [National Geospatial Policy 2022](https://www.pmrda.gov.in/wp-content/uploads/2025/03/National-Geospatial-Policy.pdf) | Rules and policy for acquiring, producing, storing and sharing geospatial data. | India’s policy liberalizes many domestic mapping activities, but sensitive attributes, Indian-entity requirements, and domestic storage/processing requirements for finer-than-threshold data matter. The 2021 guidelines state 1 m horizontal and 3 m vertical threshold values and specify conditions for data finer than those values. | This is not a blanket license to reuse another owner’s content or to publish sensitive utility layers. Have Indian geospatial counsel review the product’s entity, processing, hosting, and export model before collecting or hosting fine-resolution data. | Compliance requirements for survey, hosting, and data release. |
| [Survey of India Online Maps Portal](https://onlinemaps.surveyofindia.gov.in/FAQs.aspx) | Political and administrative boundaries, Open Series Maps, DTM and vector products. | Political PDFs and some administrative boundaries are free to download; other products depend on registration, user category, and pricing. Portal FAQ describes dataset-specific access. | Use Survey of India political boundaries as the standard. Check each product’s terms; free access is not automatically a general open-data license. | National/state/ward context and approved control information. |
| [ISRO NRSC CartoDEM](https://www.nrsc.gov.in/nrscnew/Dataproducts_Thematic_cartodem.php?lang_code=en) and [Bhuvan terms](https://bhuvan-app1.nrsc.gov.in/flycatchers/terms.php) | DEM, satellite imagery and thematic layers. | NRSC describes 30 m or coarser satellite-derived DEM as free to download; finer products have additional user-category/clearance conditions. Bhuvan terms restrict copying, modification, derivative works, redistribution, and bulk access without written authorization. | Download availability is not a blanket reuse right. Confirm separate product terms and get authorization for model use, derived outputs, and public distribution. A 30 m grid is not adequate to infer curb, road-crown, inlet, or manhole flow paths. | Regional terrain and context only after reuse terms are confirmed; not street-scale flood terrain. |
| [IMD gridded rainfall](https://imdpune.gov.in/cmpg/Griddata/Rainfall_25_NetCDF.html) | Daily rainfall over India. | Official page describes 0.25° daily rainfall grids, 1901–2024 (roughly tens of kilometres between grid points). | The page provides a citation and a data-quality disclaimer but no broad redistribution license. Daily grid cells cannot reconstruct a user’s three-hour storm hyetograph. Seek station/automatic weather station data and applicable reuse terms for local validation. | Historical regional context only; user-entered rainfall for MVP; local gauges for later calibration. |
| [Copernicus Data Space](https://dataspace.copernicus.eu/terms-and-conditions) | Sentinel-1 radar and Sentinel-2 multispectral imagery; land and water change context. | Free, full and open access under Copernicus terms. Sentinel-2 is 10 m for visible/NIR bands; radar can support event/flood extent analysis subject to imagery timing and processing. | Follow the Sentinel legal notice and attribution requirements. Not building-façade detail, not a street-scale terrain model. | Land-cover and historical surface-change context; post-event flood evidence where acquisition timing allows. |
| [OpenStreetMap](https://www.openstreetmap.org/copyright) | Roads, paths, building footprints, water features and place features, with uneven local completeness. | Downloadable from providers and regional extracts; community-maintained, with variable completeness and positional quality. | ODbL attribution and share-alike obligations apply to the database. Keep OSM-derived database content and other licensed datasets distinguishable. | Routing, road and building context; field review required. |
| [Overture Maps](https://overturemaps.org/about/faq/) | Buildings, places, transportation, divisions and base data. | Bulk geospatial releases; coverage and quality vary by theme and place. | A mix of licenses: many themes use CDLA-Permissive-2.0, while some include OSM-derived ODbL data. Use the official theme attribution/license data rather than assuming one license applies to every feature. | Alternative building/road baseline; compare against OSM and local records. |
| [GCC GIS REST service](https://gisgcc.chennaicorporation.gov.in/server/rest/services/GCCDepts/GCC_COLLABORATION_LAYER/MapServer) and [2025 ward boundary layer](https://gisgcc.chennaicorporation.gov.in/server/rest/services/GCCDepts/EDPMobile2025/FeatureServer/2) | Exposes stormwater lines and city feature layers; the 2025 service exposes ward polygons and ward/zone fields. Inspected layer metadata reports EPSG:32644 and JSON/GeoJSON/PBF support. | Technically queryable online; inspected metadata did not state reuse license or publication permission. | Treat access as discovery, not permission to bulk-download, derive, or redistribute. Request written terms from GCC before incorporation. | Candidate official data source after owner approval. |
| [GCC Ward 58 stormwater survey sheet](https://data.opencity.in/dataset/e71414ae-d144-4e69-866d-48762c337929/resource/3e07d3e4-f434-4bab-8a19-4f4fb9144c14/download/4cd3edff-168e-4eb6-a95a-a3ebec0a4d85.pdf) | A 1:5,000 drawing for Ward 58, Zone V, Royapuram. The sheet includes manhole identifiers, drain dimensions, invert/drain-top/road-edge levels, map grid, control points, flow arrows and some reverse-gradient markers. It states UTM Zone 44N, WGS84 spheroid, MSL datum, and survey dates 12–19 December 2020. | Scanned engineering sheet mirrored by OpenCity; not a clean geospatial vector dataset. Some manholes were inaccessible. | **The sheet itself carries a warning: not to publish, copy, or reproduce; keep in safe custody and handle by authorized persons only. Do not copy its contents into the public repository or MVP. Obtain written authorization from GCC/TNUIFSL and the custodian before use.** An online copy does not cancel the document’s restriction. | Strongest candidate for a permissioned technical pilot, but an explicit data-rights gate. |
| [India-WRIS / NWIC](https://nwic.in/wris/) | National water resources, river basins, reservoirs, groundwater and related themes; portal describes more than 130 GIS layers. | Web platform and module-based access; exact downloadable assets and reuse terms vary. | Confirm terms for each layer and any account-specific restrictions. National-scale layers do not replace local surveyed drainage or terrain. | Basin, river and water-body context. |
| [Open Government Data Platform India](https://www.data.gov.in/Godl) | Data published by ministries and other government organizations. | Dataset catalog and APIs for some data. | GODL-India applies to content explicitly released under that license. The portal notes that data ownership remains with the respective ministry/department/organization. Read each dataset record; do not presume every government PDF or map is GODL-India. | Demographic, environmental and administrative context when a specific dataset is licensed. |
| [India Urban Data Exchange (IUDX)](https://iudx.org.in/) | City data exchange APIs for urban services and governance. | Data providers decide what is offered and under what access conditions; API discovery is not equivalent to public raw-data access. | Check the city/provider’s terms, credentials, privacy classification and service-level conditions. | Possible future municipal feed integration. |
| [PM Gati Shakti / NGDR](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2201280&lang=2&reg=48) | Cross-ministry and state infrastructure layers and planning analytics. | Official releases describe access through registration and query/analytics interfaces for private and academic users. | Not a public bulk-download license. Access is layer- and role-dependent; never assume utility data can be exported or republished. | Potential authorized government collaboration. |
| Municipal master plans, CAD, drainage, sewer, water and power records | Highest-value local engineering detail. | Availability is city-, project-, and department-specific. Many plans are scans, restricted PDFs, or gated GIS services. | Obtain custodian, license, security classification, allowed model use, attribution wording, refresh date, and storage conditions in writing. | Primary source for physical asset simulation after authorization and review. |

### Data quality rules

- Carry source ID, source URL/owner, acquisition date, source epoch, license, coordinate reference system, vertical datum, accuracy, extraction method, confidence, verification state, and review trail on each feature or coherent feature set.
- Use explicit statuses such as **synthetic**, **digitized_unverified**, **source_verified**, **field_verified**, and **operationally_confirmed**. Do not collapse them into a single confidence score.
- Record “unmapped/unknown in source version X” separately from “surveyed and absent.” A missing segment in a public map is not proof of a drainage gap.
- Preserve original PDFs and source files only when permitted. Store a checksum, page number, table/feature anchor, and transformation record even when a restricted original must remain in a controlled vault.
- Use explicit horizontal CRS and vertical datum conversions. The Ward 58 source’s UTM/WGS84 plus MSL levels are not enough unless its benchmark and transformation method are also understood.

## 4. Pilot location recommendation

### Proposed pilot: a small study area inside Ward 58, Zone V, Royapuram, Chennai

Select a working boundary after checking the permitted ward boundary, connected drainage catchment, outfall, source coverage, and field plan. A 0.5–1 km² extent is only a possible starting scale, not a selected pilot polygon; do not assume the entire ward is one hydrologically closed catchment. This is a recommended research pilot, not a claim that its data are cleared for use.

**Why it is promising:**

- Chennai is a flat, monsoon-exposed city. The Greater Chennai Corporation describes the city’s low mean elevation and water stagnation/flooding concerns on its [stormwater department page](https://portal.chennaicorporation.gov.in/gcc/department/storm-water/).
- The corporation exposes a technically queryable stormwater drain layer and a wider set of road/building/ward layers in its GIS REST service.
- GCC’s 2026 City Disaster Management Plan lists Zone V as Royapuram and wards 49–63, including Ward 58. This confirms the administrative context; the exact pilot boundary and service reuse terms remain unresolved.
- A concrete Ward 58, Royapuram survey drawing includes a drainage network and measured levels/dimensions, enabling a meaningful document-intelligence and drainage-topology workflow if the custodian authorizes it.
- Chennai already has an official real-time flood forecasting and SDSS system. That is a project asset and potential integration partner, not an empty market. The project should add user-authored planning alternatives and traceable impact analysis.

**Hard permission gate:** the Ward 58 sheet warns against publication, copying, reproduction, and unauthorized handling. Until GCC/TNUIFSL grants written permission, it must not be copied into this workspace, public datasets, screenshots, derived public vectors, or a demonstration. Confirm whether the REST layer has separate export/reuse terms.

**Fallback demo if permission is unavailable:** keep Chennai as the geographic context but use a clearly labeled synthetic underground network and user-specified rainfall. Base-map features must come from reusable sources, such as OSM or Copernicus data, with required attribution. The demo may show model mechanics; it must not claim real drain deficiencies, actual utility conflicts, or operational flood prediction. Alternatively, choose a different neighborhood only after a source-by-source license audit; moving cities does not automatically solve utility-data rights.

### Shortlist comparison

| Candidate | Strength | Limitation | Assessment |
|---|---|---|---|
| Chennai, Ward 58 / Royapuram | Identified GCC GIS services and detailed drain survey document; established flood DSS and clear urban-water use case. | Survey sheet is expressly restricted; municipal permission is essential. Existing flood forecasting means project scope must be complementary. | Best technical pilot if permission is obtained; otherwise synthetic-only prototype. |
| Bengaluru | BBMP stormwater maps and an extensive urban water-body/drainage context. | In this initial research pass, no comparably rich, clearly reusable manhole-level dataset with explicit license was verified. | Keep as a second-choice data audit. |
| Surat | Active urban GIS and stormwater planning interest; Indian academic and studio work has modeled flood/blue-green infrastructure scenarios. | No openly reusable, detailed neighborhood drainage record with a clear data license was verified in this pass. | Strong later partner candidate; needs primary-source inventory. |

## 5. Rendering and 3D architecture comparison

| Approach | Strengths | Tradeoffs | Fit |
|---|---|---|---|
| **CesiumJS + 3D Tiles** | Native globe-to-neighborhood navigation; geospatial camera/terrain; 3D Tiles is an [OGC standard](https://www.ogc.org/standards/3DTiles/) for streaming large photogrammetry, buildings, BIM/CAD, instances and point clouds; CesiumJS is [Apache 2.0](https://cesium.com/platform/cesiumjs). | More specialized than a general game engine; use local 3D Tiles production for authored/permissioned city geometry. Google photorealistic tiles remain a separately licensed visual layer. | **Recommended web renderer** for global → city navigation and georeferenced layers. |
| **MapLibre GL JS + Three.js / custom layers** | Open-source TypeScript/WebGL map renderer; global projection, vector maps, terrain, building extrusion and custom 3D layers; can combine with Three.js. | Not a full 3D geospatial scene engine by itself; using multiple rendering libraries introduces depth, coordinate-frame and picking complexity; verify 3D Tiles integration path and maturity before depending on it. | Best if the product becomes mainly 2D/vector-first or a focused local map. Plausible fallback. |
| **Three.js / React Three Fiber** | Flexible, expressive scenes and polished local 3D interaction. | The team must build much of the GIS behavior: globe-to-local precision, terrain integration, coordinate transforms, tiling/LOD, feature picking and geospatial metadata. | Use for bounded simulations or scene-specific effects, not as the first geographic foundation. Avoid running a second renderer in MVP. |
| **Unreal Engine + Pixel Streaming** | Highest ceiling for cinematic lighting, materials, weather, detailed geometry and game-like navigation; browser clients can view streamed WebRTC output. | Requires server GPU instances, signaling/WebRTC operations, per-session capacity and network quality; results are streamed pixels rather than a lightweight locally rendered web scene. Harder to scale affordably and audit interactively. | Research/marketing visualization later, or a controlled high-end kiosk; not the open, low-friction hackathon MVP. |

### Recommendation

Use **React + TypeScript + Vite + CesiumJS** as the browser shell and primary renderer. Keep the city as geospatial data, not one monolithic game level. Use 3D Tiles for streamable buildings/photogrammetry/point clouds where the license and survey resolution support it; use GeoJSON/OGC API Features or vector tiles for editable assets and overlays; use Cloud Optimized GeoTIFF/GeoTIFF for terrain and result rasters. Build a cinematic visual treatment with authored lighting, cloud/rain shaders, camera choreography and PBR assets that belong to the project.

The water effect reads a time-indexed simulation output (depth/velocity rasters or mesh values) and interpolates it for rendering. A shader may improve appearance but cannot change the simulated wet/dry cells or invent a flow path. If a water result is too coarse to look smooth, render it honestly at its model resolution and show its resolution in metadata.

Use Google Photorealistic 3D Tiles only as an optional context layer after testing coverage and pricing, preserving its dynamic attribution. Google policy specifically disallows deriving or extracting data from these tiles and prohibits analytics/non-visual use. Street View likewise belongs only in a licensed viewing flow, not as a source to infer infrastructure or a dataset to archive.

## 6. Scientific simulation architecture

### Rainfall, drainage, and surface water

An MVP can use a modular **1D drainage + 2D surface-water** design:

1. **Rainfall input:** a user-defined time series/hyetograph (for example, 150 mm over three hours with an explicit temporal distribution), with rainfall totals and units validated. Treat the event as a scenario assumption. Daily IMD gridded rainfall cannot generate its within-event time distribution.
2. **Runoff and pipe network:** EPA [SWMM](https://www.epa.gov/water-research/storm-water-management-model-swmm) is a mature open-source model for runoff and routing in pipes, channels, nodes, storage, pumps, orifices, weirs and inlets. Use the official solver or a thin, well-documented adapter. A drainage edit changes the model input and yields a new run, never a hand-painted capacity result.
3. **Surface domain:** evaluate **ANUGA** as the open-source 2D shallow-water solver. Its official documentation describes a Python package for flood and tsunami flows and documents rainfall operators, CRS handling, meshes, and GPU/multicore options. It can represent water depth and flow over an explicit terrain mesh.
4. **Coupling:** a third-party candidate, [`stoiver/anuga_drainage`](https://github.com/stoiver/anuga_drainage), now documents ANUGA↔SWMM/PySWMM and ANUGA↔pipedream coupling with bidirectional junction exchange and volume diagnostics. It has not been installed, audited, or reproduced here, so this is not yet a verified turnkey integration. Audit and reproduce its dry, capture, surcharge, overflow, timestep, and mass-balance cases before adopting it; write a bounded project-specific adapter only if it fails a documented requirement. Until then, present SWMM and ANUGA as separate modules or use an explicitly simplified screening model.
5. **Terrain and surface properties:** include road crowns/curbs, buildings or obstructions, land-cover roughness, infiltration, depression storage, drainage inlets, boundary conditions and outfalls only when the data supports them. National DEM alone cannot infer these features.
6. **Calibration/validation:** obtain observed rainfall at useful time intervals, high-water marks, time-stamped photos or surveyed flood extents, surveyed terrain, and network records. Calibrate against one event and validate against an independent event. Until then, label outputs experimental and avoid operational return-period claims.

Every run manifest should record: scenario ID; input dataset/version IDs; CRS and vertical datum; rainfall time series; infiltration and roughness parameters; solver/build version; spatial mesh/raster size; boundary conditions; coupling scheme; timestep policy; run date; convergence/quality flags; mass-balance error; and output checksums.

### Excavation and infrastructure conflicts

- Represent an excavation as a user-defined 3D volume, not a point buffer alone.
- Compare it to documented asset geometries in a local metric CRS. Expand the comparison by horizontal and vertical position uncertainty from the records and survey.
- Return **potential_intersection**, **within_uncertainty_clearance**, **no_recorded_intersection**, or **insufficient_data**. Do not return “safe” from incomplete records.
- Keep a network’s record completeness visible. A known road pipe from a surveyed plan can coexist with unknown water, sewer, electric, gas, or telecom assets.
- Estimate effects to foundations, trees and soil only when their locations, engineering properties, and applicable validated model are available. Otherwise show the relevant missing evidence and recommend field verification; do not simulate a deterministic failure.

### Drainage intelligence and development scenarios

- Determine network connectivity, invert direction, slope, dimensions, capacity and outfall reach from verified attributes. A line touching another line on a map is not proof of hydraulic connectivity.
- Distinguish **unmapped**, **disconnected in source topology**, **surveyed reverse gradient**, **blocked (observed)**, and **undersized under event X**. These have different evidence requirements.
- Treat a blockage as a user-defined scenario unless confirmed by inspection. Treat drainage “deficiency” as a modeled bottleneck under stated rainfall/terrain/condition assumptions, not a fact inferred from sparse map coverage.
- Development edits can change impervious area, runoff, population/water demand and network loading only when the corresponding coefficients or service models exist. Do not silently use generic Indian-city coefficients as measured local values.

### Cascading consequence engine

Prototype a typed dependency graph in the application database (PostgreSQL/PostGIS plus graph-edge tables; NetworkX for offline analysis if useful). Do not add a graph database in the first release without evidence that PostgreSQL is inadequate.

Example conditional chain:

“new building footprint” → “higher impervious fraction (if material/area classification is verified)” → “more runoff (SWMM/ANUGA output under rainfall scenario)” → “drain surcharge (network result)” → “road water depth (surface result)” → “route segment below access threshold” → “additional travel time or loss of access for a hospital route (routing assumptions).”

Every edge stores: mechanism, condition, spatial join/method, evidence and source IDs, model/run ID if applicable, threshold, assumptions, uncertainty, and whether it is observed, model-derived, or inferred. Without calibrated probabilities, present conditional chains and ranges, not probabilities or certainty language.

### Scenario history (“Git for urban reality”)

- Immutable source baseline with a dataset manifest and checksums.
- Scenario branch points to a parent baseline/branch and stores a compact change set: add/move/resize/remove asset, alter material/land use, block/unblock drain, change rainfall/model parameter.
- Store each result against scenario hash + input manifest + model version; a change invalidates dependent results.
- Support compare, fork, merge review, undo/redo, and export. Keep a human-readable audit record and a machine-reproducible model input file.
- A branch is never merged into the “current city” dataset without an authorized human data-custodian workflow.

## 7. Proposed system architecture

~~~mermaid
flowchart TD
  A[Source documents and geodata] --> B[Rights and provenance registry]
  B --> C[Ingestion and QA: OCR, georeference, transform, human review]
  C --> D[(PostgreSQL + PostGIS canonical asset store)]
  C --> E[(Object storage: source files, COGs, 3D Tiles, results)]
  D --> F[Scenario API: FastAPI]
  E --> F
  F --> G[Job queue and isolated model workers]
  G --> H[SWMM drainage model]
  G --> I[ANUGA surface solver]
  H <--> J[Coupling adapter and mass-balance checks]
  I <--> J
  H --> K[Versioned result store]
  I --> K
  K --> L[Conditional consequence graph and report builder]
  D --> M[OGC feature/vector tile services]
  E --> N[3D Tiles and terrain streaming]
  M --> O[React + TypeScript + CesiumJS scene]
  N --> O
  K --> O
  L --> O
~~~

**Suggested initial components (proposed, not locked):**

- **UI:** React, TypeScript, Vite; CesiumJS; accessible 2D panel and data-inspection UI alongside the 3D city.
- **Spatial store:** PostgreSQL + PostGIS; immutable object storage in India for high-resolution project data where applicable; GDAL, Rasterio, GeoPandas and Shapely for ingestion/processing.
- **Interchange/serving:** GeoPackage for controlled offline exchange; GeoJSON for small editable features; OGC API Features/tiles or vector tiles for online access; COG for raster layers; OGC 3D Tiles and glTF for large 3D scene assets. Maintain CRS metadata through every conversion.
- **Application API:** FastAPI with an explicit versioned API schema. Run long simulations as queued, isolated containers. Keep render traffic separate from simulation compute.
- **Async work:** a simple queue such as RQ/Celery plus Redis for MVP; object store for inputs/outputs; later evaluate a managed scheduler only if workload needs it.
- **Models:** SWMM for drainage; ANUGA for 2D surface water; solver adapters behind a stable input/output contract. Add SUMO, EPANET, pandapower or other domain engines only after evidence and a concrete use case justify the integration.
- **Document pipeline:** retain original bytes and checksums when allowed; OCR/table extraction and vector-PDF parsing produce candidate objects with page and coordinate references; georeferencing residuals and table QA appear in review UI; human approval is required before simulation-grade status.
- **Security:** role-based layer access, encryption, audit logs and data-locality controls. Sensitive underground asset geometry should be private by default. Public users can see deliberately generalized or synthetic representations only where authorized.

Avoid Next.js SSR for the first scene unless product needs justify it; a GPU-heavy Cesium client is simpler as a Vite app, with backend APIs. Avoid running Cesium, MapLibre, and a full Three.js scene in parallel in the MVP. A single coordinate authority and render loop reduce precision and interaction bugs.

## 8. Complexity, resources, and major risks

### Complexity estimate

| Workstream | Complexity | Why |
|---|---:|---|
| 3D globe and neighborhood experience | High | Scene streaming, coordinate precision, LOD, licensing, accessibility and mobile performance. |
| Source-document conversion | Very high | Mixed PDFs/CAD/GIS, scanned drawings, local datums, different revisions, and permissions; extraction quality requires human review. |
| Excavation conflict checks | Medium for prototype; very high for operational use | Geometry intersection is straightforward; data completeness, vertical accuracy and liability semantics are not. |
| Flood/drain simulation | Very high | Local terrain and rainfall resolution, drainage calibration, coupling, boundary conditions, and validation dominate the effort. |
| Causal consequences and uncertainty | Very high | Each additional dependency requires evidence, domain rules and validation; an opaque LLM chain would be unsafe and unscientific. |
| Security and open-source release | High | Public repository, controlled data, attribution, sensitive infrastructure and India data-locality obligations must coexist. |

### Team and time envelope

- **Hackathon demo:** 4–6 people with preprocessed data: GIS/data engineer, full-stack/3D engineer, hydrology/modeling engineer, product/UI engineer, and a person covering QA/research/documentation. A 24–48 hour event can deliver a polished interaction and one preconfigured/small-area model path; it cannot responsibly create and validate a municipal flood model from scratch.
- **Credible MVP after hackathon:** approximately 8–12 weeks for 4–6 people if authorization and data access arrive early. This includes one neighborhood, one excavation check, one rainfall/drainage scenario, one editable intervention and a reproducible comparison, not the complete future platform.
- **Field and domain input:** municipal data custodian; civil/stormwater engineer; licensed Indian surveying/photogrammetry partner; hydrologist; and a reviewer familiar with geospatial data policy. At least one field validation day and a written data-use agreement are gating resources.
- **Compute:** browser-side rendering should use progressive streaming and local GPU. Pilot simulation can run in a 4–16 vCPU container; large 2D meshes may need more CPU/RAM or accelerator capacity, which must be measured on a real sample. Do not budget a high-end GPU fleet before profiling. A 3D photogrammetry capture and processing workflow can dominate storage and field cost; obtain a local quote rather than assuming a free national dataset supplies this.

### Major technical and product risks

1. **Data rights and security:** the best Ward 58 sheet says not to publish or reproduce. Resolve permissions before public build or demo. A 2021 liberalization policy does not erase a source document’s explicit custody terms or a dataset’s owner license.
2. **Terrain and datum:** coarser DEMs miss road crowns, kerbs, drains and local sinks. Vertical datum/benchmark mismatches can make shallow-water depths meaningless.
3. **Rainfall:** IMD’s public grid is daily and coarse. A three-hour scenario needs a specified hyetograph or a local high-frequency gauge. A total alone does not uniquely define a storm.
4. **Missing underground assets:** incomplete utilities make excavation conflict results one-sided. “No clash found” is not proof of safe excavation.
5. **Model validity:** runoff coefficients, infiltration, friction, blockage, water levels and boundary conditions require calibration. Pretty animated water cannot repair a weak model.
6. **Coupling and runtime:** a third-party ANUGA–SWMM coupling candidate is documented, but it has not been audited or reproduced locally; it may not fit the project's solver versions, timing, or validation requirements. Fine meshes can become slow and large; asynchronous jobs, progress status and scale-aware resolution are required.
7. **Misleading certainty:** consequence graphs can make speculation look scientific. Tag observed/modelled/inferred links separately and expose assumptions and uncertainty.
8. **Rendering versus analytical geometry:** Google Photorealistic 3D Tiles and Street View are licensed visual services, not a source for extracting simulation-ready footprints, terrain or utilities.
9. **Sensitive data exposure:** detailed sewer, power, water, telecom and facility layers can be sensitive. Restrict by role, generalize public views and audit every export.
10. **Scope:** do not attempt every utility, AI document type, traffic model, weather effect and city at once. Deliver one well-evidenced drainage/excavation scenario first.

## 9. MVP definition

The hackathon-ready demonstration should tell one complete story: **a user edits one scenario, submits a storm or excavation proposal, gets a model-backed result, and sees the evidence and uncertainty.**

1. Cesium globe and smooth transition to the selected Chennai neighborhood, with licensed base layers and source attribution.
2. Georeferenced buildings/roads/terrain at a clearly stated resolution and source age; no unsupported photorealism claims.
3. Underground overlay that is either (a) specifically authorized and source-traceable, or (b) visibly labelled synthetic. Never blend the two without a legend.
4. User-drawn excavation prism with depth/width/length. Return potential conflicts or insufficient data using 3D/uncertainty-aware geometric checks.
5. User-entered rainfall total, duration, and hyetograph. Run a small-area model or replay a versioned output generated by the same solver and inputs. Do not animate a fixed path and call it a simulation.
6. Water-depth/runoff display driven by raster or mesh output with a time slider. Show result timestep and cell/mesh resolution.
7. Add/remove/resize a drain in a separate branch, rerun, and compare result metrics and maps.
8. Explain one conditional consequence chain and list the input records, assumptions, solver version, unknowns and uncertainty.
9. Export a compact report containing scenario ID, data/model manifest, map, measured outputs, caveats and attribution.

For a strict hackathon timebox, precompute the solver output but include a small live scenario parameter path that calls the same solver and returns new output. The UI can be polished; scientific limits must remain visible. If no permission is available, use synthetic underground assets and state that the Chennai demonstration is not a real infrastructure assessment.

## 10. Research sources

**Government and standards:** [DST geospatial guidelines](https://www.geospatial.dst.gov.in/Guidelines.aspx), [National Geospatial Policy PDF](https://www.pmrda.gov.in/wp-content/uploads/2025/03/National-Geospatial-Policy.pdf), [Survey of India Online Maps FAQ](https://onlinemaps.surveyofindia.gov.in/FAQs.aspx), [NRSC CartoDEM](https://www.nrsc.gov.in/nrscnew/Dataproducts_Thematic_cartodem.php?lang_code=en), [Bhuvan download help](https://bhuvan-app3.nrsc.gov.in/data/download/help/source/html/steps_to_download_data.htm), [IMD rainfall grid](https://imdpune.gov.in/cmpg/Griddata/Rainfall_25_NetCDF.html), [Copernicus terms](https://dataspace.copernicus.eu/terms-and-conditions), [GODL-India](https://www.data.gov.in/Godl), [India-WRIS](https://nwic.in/wris/), [IUDX](https://iudx.org.in/), [PM Gati Shakti release](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2201280&lang=2&reg=48), [GCC stormwater department](https://portal.chennaicorporation.gov.in/gcc/department/storm-water/), [GCC GIS REST](https://gisgcc.chennaicorporation.gov.in/server/rest/services/GCCDepts/GCC_COLLABORATION_LAYER/MapServer), [Chennai RTFF & SDSS](https://www.chennaifloodmonitor.tn.gov.in/Master/AboutUs), [iFLOWS-Mumbai](https://www.nccr.gov.in/sites/default/files/iflmumbai_2.pdf).

**Licensing and 3D:** [OpenStreetMap license](https://www.openstreetmap.org/copyright), [Overture license FAQ](https://overturemaps.org/about/faq/), [Google Map Tiles policy](https://developers.google.com/maps/documentation/tile/policies), [OGC 3D Tiles](https://www.ogc.org/standards/3DTiles/), [CesiumJS](https://cesium.com/platform/cesiumjs), [MapLibre GL JS](https://maplibre.org/projects/gl-js/), [Unreal Pixel Streaming](https://dev.epicgames.com/documentation/en-us/unreal-engine/overview-of-pixel-streaming-in-unreal-engine), [Project PLATEAU](https://www.mlit.go.jp/plateau/en/).

**Simulation and research:** [EPA SWMM](https://www.epa.gov/water-research/storm-water-management-model-swmm), [ANUGA documentation](https://anuga.readthedocs.io/en/stable/), [urban flood model review](https://hess.copernicus.org/articles/25/2843/2021/), [urban digital twin challenge review](https://doi.org/10.1016/j.autcon.2022.104716), [critical limits of city twins](https://doi.org/10.1007/s43762-025-00174-0), [Chennai high-resolution flood model study](https://link.springer.com/article/10.1007/s44327-026-00238-8).
