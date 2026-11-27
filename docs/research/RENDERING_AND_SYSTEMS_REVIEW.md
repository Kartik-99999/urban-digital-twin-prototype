# Rendering architecture and adjacent-systems review

**Reviewed:** 27 November 2026. This is a research update, not a final renderer decision or a claim of novelty.

## What the current repository actually renders

Inspection of `index.html` and `src/map-scene.js` confirms a static HTML/CSS application using vanilla JavaScript modules and CesiumJS 1.147 from a CDN. It is not currently a React, TypeScript, or Vite application. The scene uses an ellipsoid terrain provider, OSM raster tiles for visual context, a WGS 84 ellipsoid ECEF-to-local ENU conversion anchored at an approximate Royapuram location, generated synthetic box building masses, and synthetic utility/drain features. The ENU anchor is not a surveyed control point, and the synthetic vertical datum remains unknown. User-imported OSM XML can provide additional visual roads, rail, land-cover, water, and footprints through a bounded tag-aware way/relation subset; building ways and supported multipolygon areas with explicit `height` and optional `min_height` tags can be extruded. Those values remain unverified display attributes, not engineering geometry. The UI supports surface, underground, terrain, and rainfall views around one approximate pilot anchor.

The source does not implement photogrammetric buildings, surveyed city terrain, moving traffic, weather cycles, or physically rendered rainfall. It now draws decorative screen-space rain streaks whose density follows the active run's six-interval forcing and current output frame; these are presentation effects and do not alter simulated water depths. This implementation has unit-tested forcing conversion but has not yet been visually inspected in a browser. A view-only solar lighting control moves Cesium's scene clock between 16:00 and 20:30 Asia/Kolkata and enables sun-driven globe and atmosphere lighting; the transition takes 1.8 seconds and respects reduced-motion preferences. The local canvas fallback uses a restrained night tint. Lighting changes presentation only and does not alter scenario inputs. There are no authored building windows, street lights, calibrated local solar shading, or dynamic weather cycles. A first-person camera mode transitions to a low ellipsoid camera, supports pointer-lock mouse look and bounded WASD/arrow movement, and hides most of the overlay UI. The excavation editor shares a tested oriented footprint with its synthetic intersection check and draws a dimensioned ellipsoid cutaway with Cesium clipping polygons when supported; direct synthetic conflicts are clipped to that footprint and drawn at their nominal overlap depth. The fallback draws a schematic open pit with the same traces. This rendering does not simulate soil or modify a terrain dataset. Street movement has no terrain collision or building avoidance. The water display represents the current synthetic screen-model result; it is not output from ANUGA or SWMM. This is a functioning geospatial interaction prototype, not yet a cinematic reality engine.

### Time-varying water layer update

The previous small-grid path generated a PNG data URL and replaced a `SingleTileImageryProvider` imagery layer for each selected timestep. The pilot-sized path now builds one batched Cesium `Primitive` with one rectangle per model cell and updates per-instance colors and visibility for each frame. Cesium's `Primitive` API documents that these attributes are modifiable after readiness; the implementation waits for `Primitive.ready` from `Scene.postRender` before applying them. This avoids repeating imagery-provider creation and base64 encoding for the current 1,024-cell pilot grid, but no browser or GPU profile is available, so a performance improvement is not yet measured. The old imagery path remains for grids above 4,096 cells. The primitive is display-only, keeps the prior 4 mm display threshold and 0.72 opacity, and does not modify the result contract or imply hydraulic accuracy. The 0.08 m ellipsoid offset is a visualization accommodation; it is not a surveyed road or terrain elevation.

## Additional adjacent systems

The earlier [initial research](INITIAL_RESEARCH.md) reviews Virtual Singapore, ArcGIS Urban, Bentley iTwin, Project PLATEAU, Chennai RTFF/SDSS, and iFLOWS-Mumbai. This pass adds systems that directly affect the proposed differentiation.

| System | Verified capability from reviewed sources | Product implication |
|---|---|---|
| [MIT CityScope](https://www.media.mit.edu/projects/cityscope/overview/) | An open-source family of tangible and digital urban-planning platforms for collaborative exploration of spatial interventions. MIT describes deployments for planning and public decision-making. | Participatory scenario exploration is established work. The opportunity is an evidence-linked, geographically grounded workflow with engineering model outputs; CityScope deployments and their scope should be assessed individually before making comparative claims. |
| [UrbanSim / UDST](https://github.com/udst/urbansim) | Open-source Python statistical model components for regional land-use and development planning, commonly combined with transport and network-analysis components. Commercial UrbanSim services also exist. | Land-use and transport interactions already have mature modeling work. Do not imply that a generic consequence graph alone is original; focus on connecting scenario edits to sourced physical assets and validated domain solvers. |
| [Digital Twin Victoria](https://www.land.vic.gov.au/maps-and-spatial/digital-twin-victoria/dtv-platform) | A state spatial platform federating 2D, 3D, and live datasets; its documented experiences include detailed 3D places, pedestrian exploration, time-dependent shadows, measurement, and visual comparison. | It is a practical benchmark for data federation and spatial UX. Its existence shows that a broad public spatial twin is not itself a differentiator; Indian data rights, provenance, and validated intervention workflows matter. |
| [InfraRisk](https://www.sciencedirect.com/science/article/pii/S2210670722002839) | An open-source Python platform for simulating hazard-driven failures, dependencies, recovery, and resilience measures across interconnected power, water, and transport networks. Its documentation describes adapters to domain network tools. | This directly overlaps the proposed cascading-consequence ambition. Study its system boundaries, failure propagation, recovery modeling, and metrics; do not claim cascading infrastructure analysis as a world-first. It is complementary to detailed 2D surface hydraulics and an immersive geospatial scene. |
| [India Call Before u Dig (CBuD)](https://eservices.dot.gov.in/call-before-u-dig) | A Department of Telecommunications service that lets excavation agencies submit a mapped dig area, identify relevant asset owners, notify them, and track responses. | The platform must complement established excavation coordination. CBuD is not evidence that public, simulation-ready utility geometries or a reusable asset API are available; verify access directly with owners before integrating any asset records. |
| [NVIDIA Omniverse](https://docs.nvidia.com/omniverse/) | An OpenUSD-based application and services ecosystem for 3D scene assembly, rendering, physics workflows, and GPU-backed app streaming. Some libraries are marked pre-release in its current documentation. | Useful as a high-end asset-authoring, engineering visualization, or controlled kiosk reference. RTX rendering and streamed-app operations are a materially different deployment model from an open browser GIS and require their own hardware, licensing, and operating-cost assessment. |

These sources describe different product categories and levels of evidence. The comparison is not a feature-by-feature benchmark, and it does not establish that any system lacks capabilities beyond those in its reviewed materials.

## Rendering architecture findings

### CesiumJS remains the best current web-scene candidate

CesiumJS provides a high-precision WGS84 globe, streaming terrain and 3D Tiles, geospatial geometry, terrain/vector draping, clipping, and particle-system APIs. Its Primitive API exposes custom geometry and GLSL appearances for more advanced scene work. Those capabilities fit the current need to connect globe navigation, real geospatial references, editable features, and time-varying scientific output in one scene.

The current implementation uses only a small part of that capability. It can progressively replace generated boxes with independently sourced and licensed glTF/3D Tiles assets while keeping editable infrastructure features and simulation outputs in separate canonical GIS data. A visual tileset must not become the source of truth for excavation or hydraulic calculations.

### Keep WebGPU and game-engine rendering as measured alternatives

Three.js `WebGPURenderer` can use WebGPU and fall back to WebGL 2, but its official guide still describes it as experimental and documents migration gaps for custom shader materials and post-processing. It also does not supply Cesium's global geospatial model. It is appropriate for a contained visual/compute experiment after a benchmark, not yet for the authoritative city renderer.

Unreal Pixel Streaming and Omniverse can pursue substantially higher local-scene visual fidelity, but stream rendered frames from a GPU host to browser clients. Epic documents hardware video-encoder requirements and WebRTC setup; NVIDIA documents GPU/RTX-specific rendering and streaming workflows. These options add server GPU capacity, streaming operations, bandwidth, and client-latency constraints. Keep them as a separately costed kiosk or showcase path, not a silent assumption for the open web MVP.

### Proposed pilot rendering path

This remains a proposal under D-003/D-004, not an irreversible choice:

1. Keep CesiumJS as the sole authoritative geospatial renderer for the next browser pilot iteration.
2. Replace the approximate degree-offset transform with a documented projected/local coordinate transform tied to a CRS and vertical datum before using any surveyed data.
3. Stream only licensed visual geometry through glTF/3D Tiles; store asset IDs, editable geometry, source lineage, and scientific values in separate data structures.
4. Render water from time-indexed solver fields at their native resolution. Shaders may interpolate or improve appearance, but may not change wet/dry cells, depths, or flow paths.
5. Treat rain particles, wet-road reflections, clouds, and cinematic color treatment as decorative unless they are explicitly tied to model variables. Label the distinction.
6. Benchmark a bounded neighborhood on representative hardware before committing to WebGPU, a second renderer, or server-side pixel streaming.

The first-person camera and solar lighting are interaction increments rather than a new reality renderer. No photorealistic asset pipeline or rendering-performance benchmark has been implemented. The next visual engineering spike should use a licensed or deliberately synthetic asset set, expose rendering-performance measurements, and preserve the current prototype as the fallback.

## Solver coupling discovery

This research pass found a third-party project, [`stoiver/anuga_drainage`](https://github.com/stoiver/anuga_drainage), that already combines ANUGA with either PySWMM/SWMM or a `pipedream` network backend. Its docs describe bidirectional weir/orifice exchange at junctions and a separate three-part volume audit for the surface solver, 1D network solver, and coupling.

This materially updates the earlier assumption that no ready-made coupling adapter had been identified. It is now a candidate to audit before writing a project-specific coupling loop. Its documentation reports that stock PySWMM 2.1 advances in whole-second strides, while the pipedream path has a fork-specific NumPy/Pandas compatibility dependency. The package has not been installed, its source has not been independently audited, and none of its examples or conservation claims has been reproduced in this environment. See [solver feasibility](../SOLVER_FEASIBILITY.md).

## Sources accessed 27 November 2026

- [CesiumJS learning and API](https://cesium.com/learn/cesiumjs-learn/), [custom geometry and appearances](https://cesium.com/learn/cesiumjs-learn/cesiumjs-geometry-appearances/), [Primitive](https://cesium.com/learn/cesiumjs/ref-doc/Primitive.html), [RectangleGeometry](https://cesium.com/learn/cesiumjs/ref-doc/RectangleGeometry.html), [terrain](https://cesium.com/learn/cesiumjs-learn/cesiumjs-terrain/), [Globe lighting](https://cesium.com/learn/cesiumjs/ref-doc/Globe.html), and [dynamic atmosphere lighting](https://cesium.com/learn/cesiumjs/ref-doc/Atmosphere.html).
- [Three.js WebGPU renderer guide](https://threejs.org/manual/pages/webgpurenderer).
- [Epic Pixel Streaming reference](https://dev.epicgames.com/documentation/unreal-engine/unreal-engine-pixel-streaming-reference?lang=en-US).
- [NVIDIA Omniverse documentation](https://docs.nvidia.com/omniverse/).
- [MIT CityScope](https://www.media.mit.edu/projects/cityscope/overview/), [UrbanSim repository](https://github.com/udst/urbansim), [Digital Twin Victoria platform](https://www.land.vic.gov.au/maps-and-spatial/digital-twin-victoria/dtv-platform), [InfraRisk paper](https://www.sciencedirect.com/science/article/pii/S2210670722002839), [India CBuD service](https://eservices.dot.gov.in/call-before-u-dig).
- [ANUGA drainage coupling repository](https://github.com/stoiver/anuga_drainage), [coupling method](https://anuga-drainage.readthedocs.io/en/latest/coupling.html), [installation constraints](https://anuga-drainage.readthedocs.io/en/latest/installation.html), and [volume-balance diagnostics](https://anuga-drainage.readthedocs.io/en/latest/diagnostics.html).
