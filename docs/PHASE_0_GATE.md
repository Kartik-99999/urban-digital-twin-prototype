# Phase 0 — permission and feasibility gate

Status: **in progress** · reviewed 26 November 2026

## Decision so far

Keep Ward 58, Zone V Royapuram, as the pilot candidate. GCC’s 2026 City Disaster Management Plan lists Zone V as Royapuram and includes wards 49–63; the GCC GIS portal exposes a 2025 ward boundary layer and a stormwater polyline layer. The service metadata does not state a reuse license. The Ward 58 stormwater drawing carries a reproduction/handling warning. As a result, the production pilot polygon and all real underground assets remain gated.

The current browser prototype can continue in synthetic mode. Its 256 m × 256 m model square is not the proposed engineering boundary. The current rainfall input is uniform and user-set, not an observed event. No municipal file or official utility geometry is loaded.

## Evidence gathered

| Question | Finding | Phase 0 consequence |
|---|---|---|
| Is there an official ward reference? | GCC GIS metadata exposes `EDP_wardBoundary_2025`, a polygon layer in EPSG:32644 with ward and zone fields. GCC’s 2026 plan places ward 58 in Zone V, Royapuram. | Confirm the exact feature and its license with GCC; do not treat metadata access as public reuse permission. |
| Is a drainage layer technically available? | The GCC collaboration service exposes `Storm_Water_Drain` polylines and detailed engineering attribute fields in EPSG:32644. | Obtain owner terms for query/export, model use, derived geometry, screenshots, public reports, and source-code publication. |
| Can the Ward 58 engineering sheet be used? | An online mirror exists, but the drawing carries a non-reproduction/authorized-handling warning. | No use until written authorization covers access, digitization, model use, derived assets, display, exports, and public release. |
| Is local rainfall available publicly at a useful interval? | IMD’s published 0.25° product is daily, 1901–2024. Chennai’s RTFF page describes local rain gauges but does not provide a reuse-cleared gauge feed. | Seek time-stamped 5–15 minute gauge data and an observed event through the system owner; do not use daily grids as a three-hour storm. |
| Is there an existing Chennai flood system? | RTFF & SDSS documents rainfall-runoff, channel, drainage, and 2D inundation modelling plus live acquisition equipment. | Position the work around user-authored alternatives, transparent provenance, and consequence explanations; do not present the prototype as a replacement forecast. |
| Is national DEM adequate? | NRSC describes 30 m or coarser CartoDEM access; that scale cannot resolve curb/crown/inlet flow paths. Bhuvan terms restrict derivation and redistribution absent authorization. | Obtain a permissioned local survey/DEM and road-crown/inlet observations before a calibrated surface-water model. |
| What do India’s geospatial guidelines establish? | The 2021 guidelines liberalize domestic mapping subject to sensitive-attribute rules and set 1 m horizontal / 3 m vertical thresholds, with conditions for finer-than-threshold data. | Obtain legal/security review for the project entity, fine-resolution storage, sensitive attributes, and exports. Dataset rights remain separate. |

The source links, metadata details, and license status are tracked in [the data register](DATA_REGISTER.md). The official ward-plan table reports ward ranges, not the exact Ward 58 geometry; the pilot boundary has not been measured or downloaded.

## Model and survey scope to request

Start with one small, connected drainage catchment inside the candidate ward. Select its size after the authorized source extent, outlet, and terrain data are known; do not choose a fixed 0.5–1 km² merely because it fits a demo. Request:

1. A permitted ward boundary and the stormwater service’s layer-use conditions.
2. A drainage plan or network with IDs, geometry, inverts/levels, dimensions, topology, flow direction, condition/status, survey date, CRS, vertical datum and benchmark.
3. A local terrain source with known vertical datum and sufficient resolution to represent road crowns, kerbs, channels, and depressions; a surveyed subset if no such source exists.
4. A real event’s 5–15 minute rainfall series, drain/water-level observations, flood extent/depth observations, and timing/location quality metadata.
5. An engineering reviewer and permission to compare the model with observations.

The first real scenario should be one measured rainfall event, one documented drain change, and one independently observed output. Before those inputs exist, keep the synthetic scenario clearly labeled and use no real-world performance claims.

## Draft request for a data-use decision

This text is ready for the project owner to send to Greater Chennai Corporation and TNUIFSL/RTFF data custodians. Replace the bracketed details and split the questions by dataset owner. It is a request draft; no request has been submitted.

> **Subject:** Request for data-use terms and permission for a Chennai urban drainage simulation demonstrator
>
> We are developing an open-source urban-planning demonstrator using a small study area in Ward 58, Zone V, Royapuram. We found the GCC GIS ward and stormwater service metadata and a Ward 58 stormwater drawing. We have not copied or digitized the drawing or incorporated the service data.
>
> Please confirm, separately for each dataset/service: (1) whether access and query are permitted for a student/research/hackathon prototype; (2) whether geometry and attributes may be used as model inputs and transformed into derived simulation assets; (3) whether those assets and results may be displayed in an interactive web demo, screenshots/video, downloadable reports, and public source code; (4) required attribution, review, security, access-control, storage-location, and retention conditions; (5) restrictions on exact utility details or public outputs; and (6) whether the Ward 58 drawing may be digitized and used for model setup or validation despite its reproduction warning.
>
> For any supplied data, please also identify the authoritative version/date, coordinate reference system and units, vertical datum/benchmark, survey epoch, accuracy/quality statement, topology/field definitions, known gaps, and the appropriate technical contact. We can keep source files restricted and use a synthetic public demo unless explicit publication rights are granted.
>
> Proposed contact: [name/organization/contact]. Proposed public repository: [URL, if created]. Please state which requested uses are approved, declined, or require a separate agreement.

## Exit checks

- [ ] Written terms for the GCC ward polygon and stormwater service.
- [ ] Written decision on the Ward 58 sheet, including derived vectors and model use.
- [ ] Candidate boundary intersects an authorized drainage catchment and has a known outlet.
- [ ] Terrain, rainfall, and validation data are named with source, epoch, resolution, CRS, datum, rights, and contact.
- [ ] Geospatial/sensitive-data and hosting review completed for the project’s actual entity and intended resolution.
- [ ] Event and intervention scope agreed with an engineering reviewer.
- [x] Synthetic-only public fallback remains available and visibly labeled.

Until the open items are resolved, continue only with synthetic engineering workflow and schema work.
