# Neighborhood rendering and asset register

The synthetic neighborhood uses 30 deterministic building footprints from the existing Chennai scenario. Daylight reveals alternating plaster finishes, recessed-looking glazing, concrete window hoods, striped shop awnings, shutters, terrace parapets, stair enclosures and ribbed cylindrical rooftop tanks. Footprint locations, heights, decorative details and apparent materials are illustrative. They carry no survey or building-inventory accuracy.

## Asset provenance

| Display asset | Origin and construction | Rights and reuse |
| --- | --- | --- |
| Building shells, facade details and terrace fittings | Original mathematical geometry and color values in `src/neighborhood-architecture.js`, generated from the existing synthetic masses | Project source. No third-party asset files, commercial imagery or reference textures are used. The repository has no declared redistribution license. |
| Streets, crossings, traffic, street furniture and planting | Existing original deterministic `src/pilot-streetscape.js` presets | Project source. Positions and dimensions are illustrative. |
| Basemap raster | Interactive OpenStreetMap tile service with in-view attribution. Partial tile outages leave the local Cesium scene available. | Existing service policy and attribution apply. See [OpenStreetMap's tile policy](https://operations.osmfoundation.org/policies/tiles/) and [attribution terms](https://www.openstreetmap.org/copyright). |
| Water display | Source depth, derived/published relative stage or branch depth difference for the active result frame | Inherits input provenance. Raster cells express field values on the source lattice. Decorative materials carry no hydraulic parameters. |
| Flow tracers | Original code in `src/flow-tracers.js`; particles advected through solver-emitted velocity at a declared 100× time-lapse | Project source. Appear only for results that carry velocity (currently the precomputed ANUGA catalogue); never for the screening model. |

## Rendering and editing

A shared ENU mesh description feeds Cesium and the orthographic fallback. The building preset generates 24,788 face polygons and 49,816 triangles. The Cesium renderer batches the building faces and street surfaces into two opaque primitives with a shared shader. Each face carries its colour, roughness and finish. Local metre coordinates drive plaster mottling, concrete variation, asphalt aggregate and staggered pavement joints. High-frequency detail fades at a distance. Cesium’s sun drives direct PBR lighting and the material adds a low-cost sky fill and wall-base contact shading. The street batch updates a wetness uniform from the existing presentation model. Terrain retains thin translucent ribbons and Underground hides the surface batches. Primitive count describes application objects and does not measure GPU draw calls. The camera's overview targets the neighborhood center. Street entry snaps to the nearest synthetic corridor and looks along its longer remaining segment.

The **Street shadows** control enables native Cesium sun shadows in Surface view. The illustrative buildings cast shadows onto roads, pavement and the nearby globe surface. The effect uses 1024-pixel shadow maps, a 200 m range, and Cesium's soft filtering. It is off by default, suspends when the massing is hidden or an analytical mode is active, and is available with the 3D renderer. The scene clock supplies the light direction. Facades receive their existing material lighting, and street furniture and imported layers do not cast shadows in this pass. [Cesium ShadowMap](https://cesium.com/learn/cesiumjs/ref-doc/ShadowMap.html) · [Apple M4 measurements](../benchmarks/reports/street-shadows-m4-rendering.md)

The canvas caches a transparent building layer for the current pixel size, device scale and zoom. Rainfall playback composites a nearest-neighbor RGBA image of the active source grid above road surfaces and below the buildings. Grid origin, cell spacing, row order, display threshold and comparison sign come from the result contract. The software renderer makes no new velocity or surface-elevation estimates. Underground and terrain views use the simpler massing to retain overlay legibility. Navigation and excavation continue to use the original synthetic footprints.

The two-point trench interaction uses the same local start coordinate for the map marker and trench editor. A second point or cancellation clears the marker. The centerline editor, width, orientation and excavation depth determine the resulting geometry.

## Storm viewing modes

Use **Field** in the water timeline to cycle the available views. **Depth** and **Stage** retain their analytical scales. **Δ Branch** uses the existing signed difference from an eligible comparison. **Flood extent** uses the active producer's declared depth reporting threshold, shown in centimetres. **Solver flow** draws arrows from the emitted velocity only where it is available. Direction follows the solver vector and length indicates relative speed. Use the probe for numerical velocity in m/s. Depth and stage may also show the existing 100× time-lapse flow trails while the active frame supports them.

**Cinematic** uses the same cells at the existing 4 mm display threshold. A batched Cesium material adds compressed optical depth, a sky and sun reflection approximation and standing ripples. Scenario forcing increases ripple strength during rain. The water stays on the existing visual carrier 8 cm above the pilot globe surface. The probe and legends retain the model's depth and relative stage, and the carrier does not depict surveyed flood elevation. The wet-cell mask comes from the active frame. The shader adds no flow direction, simulated splash or new wet cell. The shader animates at 30 Hz on wet frames and holds the ripple pattern still with reduced motion.

Cinematic water is available for compatible pilot-sized WebGL2 grids. The 2D canvas retains the analytical views and solver arrows. Rain and wet-road finishes are presentation effects. Wet asphalt and pavement use a deterministic rain-exposure lag over simulation time, driven only by the scenario forcing. Seeking and replay return the same finish for the same forcing and timestamp. Standing water is shown separately through the model's wet cells. Reflections do not sample buildings, vehicles or the scene colour. [Cesium Appearance](https://cesium.com/learn/cesiumjs/ref-doc/Appearance.html) · [Mapped M4 playback report](../benchmarks/reports/water-playback-m4.md)

## Browser verification and scope

Chromium 141 with Cesium 1.147.0 rendered the revised overview and street entry in the Playwright journey. At 1280 × 800 CSS pixels, one headless ANGLE SwiftShader run measured a 14.5 ms median main-thread render pass and a 1,164 ms median interval between requested street frames over 24 intervals (0.84 effective frames/s). Transparent local test tiles isolate the 3D display from the public basemap. This configuration rendered the buildings and roads but was too slow for comfortable continuous movement. Representative device GPU measurements and further scene-density and material work are outstanding. This scene is a procedural rendering milestone, with no claim of photorealism or measured local building geometry.

## Measured GPU rendering, 29 November 2026

`e2e/rendering.perf.mjs` (run with `npx playwright test -c playwright.gpu.config.mjs` in `e2e/`) repeats one journey on the host GPU and on SwiftShader: aerial view, ANUGA water with animated flow tracers, then street level. On an Apple M4 through ANGLE Metal (headless Chromium 141, 1280 × 800, DPR 1, transparent local tiles) the median interval between Cesium renders was 16.6 ms for the aerial view and street level (60 effective fps) and 16.7 ms with 640 animated tracers over ANUGA water (55.7 fps, p95 28 ms). SwiftShader on the same machine gave 5.3, 5.0 and 3.8 fps. The 60 Hz frame cadence caps these intervals, so they show headroom only down to that limit; GPU time was not measured. A visible Retina window (DPR 2) or a lower-end GPU will differ. [Report](../benchmarks/reports/rendering-apple-m4-2026-11-29.json)

## Mapped footprints and the massing toggle

Reviewing **Chennai pilot buildings** adds 51 whole OSM footprints (ODbL, reference only) with explicit outlines. The **▦** scene control hides the synthetic massing: the generated buildings disappear from Cesium and the canvas fallback, and first-person navigation collides with the mapped footprints instead. Excavation setbacks, water and every calculation keep using the synthetic grid, which the interface continues to label. OSM records no heights for these footprints, so they are drawn flat rather than extruded to an estimate.

## Building provenance and extrusion

After reviewing **Chennai pilot buildings**, use **Inspect mapped buildings** or select a visible footprint from Surface view. The inspector lists the OSM way version, footprint snapshot, coordinate reference system, rights, and individual height evidence. The inspector's footprint selector also works in the canvas fallback. Turn off synthetic massing to see the mapped context without overlapping illustrative buildings.

The exact pilot has no accepted source-backed heights. The factual layer displays flat footprints and preserves the two reported floor counts. The renderer supports source-driven base and top dimensions and a simplified roof cap. Its extrusions are verified with explicitly synthetic test geometry. The mapped reference, original synthetic street collision proxies, and scientific geometry keep their established roles. More detailed facades, actual roof form and streaming or level-of-detail work await building dimensions and expanded coverage.

## Sourced terrain

Open **Terrain** and switch **Elevation source** between the synthetic analytical
grid and **Copernicus surface context**. The crop is a 9 × 9 point lattice at
one arc-second spacing. The triangulated view preserves native horizontal
coordinates and shows height differences from the crop minimum on a display
surface with 1.25 m clearance above the globe. It uses no vertical exaggeration
or EGM2008-to-ellipsoid transform. The sample inspector shows the original
EGM2008 value, the relative displacement and the sample coordinates. Any
no-data sample leaves an open quad. Faces between the displayed points are
triangles for visual continuity. The source credits and reuse notice accompany
the dataset in the 3D viewer, canvas fallback and demo package.

This switch only selects a view. The globe provider, screening lattice,
street collision and sourced water frames keep their established geometry.
Starting an excavation in the sourced view returns to the synthetic Surface
view. [Crop provenance and command](../data/chennai-surface/NOTICE.md)

## Decorative monsoon presentation

Rain density eases over a fraction of a second during playback. The overlay
uses two fixed-capacity streak passes and a restrained screen-space veil only
in Cinematic mode. Night lighting dims the veil and streaks. Asphalt and
pavement vary their roughness as rain exposure rises, with analytic sky sheen
using the existing material pass. The rain overlay and road finish also work
with the canvas fallback. Standing water comes from the active simulation
frame. [Buffered tracer measurements](../benchmarks/reports/buffered-tracer-m4.md)

## Future building proposals

Use **Future** to pick an eligible synthetic building by its facade or roof,
or select it by name. An amber outline marks selection and a cyan outline
marks a live preview. Compare the original and proposed geometry at the
same camera pose. The original massing is kept. Future owns a pickable
architectural batch and uses per-asset vertical transforms with a fixed
footprint. Leaving Future releases its temporary WebGL resources. The
canvas fallback draws the matching height with simplified building faces
and supports native selection and numeric editing.

Construction uses the synthetic ENU ground plane in both renderers. The
3D draft shows a translucent volume and footprint outline. Committed
proposals reuse the procedural building materials. On mobile canvas,
the city sits above the Future panel so a ground click can place the draft
while the editing controls are open.

A Future proposal is visual-only. The editor pauses and hides the water
timeline during editing. Returning to Water restores the original geometry
and retains the run and frame. [Visual edit contract](VISUAL_EDIT_CONTRACT.md)
