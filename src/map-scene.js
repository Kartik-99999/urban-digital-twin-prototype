import { STUDY, SYNTHETIC_ROAD_CORRIDORS, SYNTHETIC_UTILITIES } from "./model.js";
import {
  createComparisonRenderDelta,
  sampleComparisonDeltaAtLocal,
  sampleSimulationFieldAtLocal,
  validateSimulationResult,
} from "./simulation-result.js";
import { stepStreetPose } from "./street-navigation.js";
import { createExcavationAssetTraces, createExcavationCutaway } from "./excavation-geometry.js";
import { createWgs84EnuFrame, WGS84_LOCAL_FRAME_ID, WGS84_LOCAL_FRAME_TRANSFORM } from "./geodesy.js";
import { assertReviewedGeoJsonImport } from "./geospatial-import.js";
import { extractReviewedBuildingObstacles } from "./imported-building-obstacles.js";
import { extractReviewedRoadCorridors } from "./consequence-engine.js";
import { createPilotSolarTargetDate, easeEnvironmentTransition } from "./environment-cycle.js";
import { BUILDING_FOOTPRINT_STYLE, DEFAULT_IMPORTED_STYLE, osmVisualStyle } from "./osm-visual-style.js";
import {
  availableWaterFieldModes,
  extractVelocityArrows,
  WATER_FIELD_MODES,
  WaterGridPrimitive,
  waterCellLocalBounds,
  waterResultCellColorBytes,
} from "./water-grid-renderer.js";
import { createNeighborhoodArchitecture, paintNeighborhoodArchitecture } from "./neighborhood-architecture.js";
import { createPilotSurfacePrimitive, createStreetscapeSurfaces } from "./materials/pilot-surfaces.js";
import { RenderPassMetrics } from "./render-metrics.js";
import { createSurfacePrimitive, paintSurfaceContext, positionSurfaceMarker } from "./surface-context-renderer.js";
import { FlowTracers, resampleTrailInto } from "./flow-tracers.js";
import { BufferedFlowTracers, supportsBufferedFlowTracers } from "./buffered-flow-tracers.js";
import {
  isVisualBuildingHidden,
  paintFutureBuildings,
  pickFutureBuilding,
  syntheticBuildingId,
  visualBuildingDimensions,
  visualProposedBuildingDimensions,
  VisualBuildingEditRenderer,
} from "./visual-edit-renderer.js";
import {
  nearestStreetEntrance,
  computeSurfaceWetness,
  createSyntheticStreetscape,
  sampleDecorativeVehiclePoses,
} from "./pilot-streetscape.js";

const STREET_CAMERA_HEIGHT_M = 2.5;
const RECONSTRUCTED_BUILDING_STYLE = Object.freeze({
  key: "source-backed building",
  color: "#a2c5b6",
  fillAlpha: 1,
  strokeWidth: 1,
});
const STUDY_FRAME = createWgs84EnuFrame({
  longitudeDeg: STUDY.centerLon,
  latitudeDeg: STUDY.centerLat,
  ellipsoidHeightM: 0,
});

function radians(value) {
  return value * Math.PI / 180;
}

function toLocal(longitude, latitude) {
  const local = STUDY_FRAME.geographicToEnu(longitude, latitude);
  return { x: local.eastM, y: local.northM };
}

function localToDegrees(x, y) {
  const geographic = STUDY_FRAME.groundToGeographic(x, y);
  return [geographic.longitudeDeg, geographic.latitudeDeg];
}

function localRectangleToCesiumRectangle(westM, southM, eastM, northM) {
  const corners = [
    localToDegrees(westM, southM), localToDegrees(eastM, southM),
    localToDegrees(eastM, northM), localToDegrees(westM, northM),
  ];
  const longitudes = corners.map(([longitude]) => longitude);
  const latitudes = corners.map(([, latitude]) => latitude);
  return window.Cesium.Rectangle.fromDegrees(
    Math.min(...longitudes), Math.min(...latitudes),
    Math.max(...longitudes), Math.max(...latitudes),
  );
}

function importedPaths(geometry) {
  switch (geometry.type) {
    case "LineString": return [geometry.coordinates];
    case "MultiLineString": return geometry.coordinates;
    case "Polygon": return geometry.coordinates;
    case "MultiPolygon": return geometry.coordinates.flat();
    default: return [];
  }
}

function colorWithAlpha(color, alpha) {
  return `${color}${Math.round(Math.max(0, Math.min(1, alpha)) * 255).toString(16).padStart(2, "0")}`;
}

function importedFeatureAppearance(layer, feature, { showReconstruction = true } = {}) {
  const isOsm = layer.metadata.dataFormat === "OpenStreetMap XML 0.6";
  const properties = feature.properties;
  const provenance = layer.buildingProvenanceById?.get(feature.id);
  const reportedBaseHeightM = provenance?.baseHeightM ?? 0;
  const hasReportedHeight = showReconstruction && Number.isFinite(provenance?.heightM)
    && Number.isFinite(reportedBaseHeightM) && reportedBaseHeightM >= 0 && provenance.heightM > reportedBaseHeightM
    && (feature.geometry.type === "Polygon" || feature.geometry.type === "MultiPolygon");
  const hasOsmHeight = isOsm && properties?.feature_class === "building-footprint"
    && Number.isFinite(properties.visual_base_height_m)
    && Number.isFinite(properties.visual_top_height_m)
    && properties.visual_top_height_m > properties.visual_base_height_m;
  const style = hasReportedHeight ? RECONSTRUCTED_BUILDING_STYLE
    : isOsm ? osmVisualStyle(feature)
      : layer.metadata.assetCategory === "buildings" ? BUILDING_FOOTPRINT_STYLE : DEFAULT_IMPORTED_STYLE;
  return {
    provenance,
    style,
    baseHeightM: hasReportedHeight ? reportedBaseHeightM : hasOsmHeight ? properties.visual_base_height_m : null,
    topHeightM: hasReportedHeight ? provenance.heightM : hasOsmHeight ? properties.visual_top_height_m : null,
  };
}

function paintImportedGeometry(context, geometry, project, style, baseHeightM = null, topHeightM = null) {
  const color = style.color;
  if (geometry.type === "Point" || geometry.type === "MultiPoint") {
    const positions = geometry.type === "Point" ? [geometry.coordinates] : geometry.coordinates;
    for (const position of positions) {
      const local = toLocal(position[0], position[1]);
      const point = project(local.x, local.y, 1.3);
      context.beginPath();
      context.arc(point[0], point[1], 3.4, 0, Math.PI * 2);
      context.fillStyle = color;
      context.fill();
    }
    return;
  }
  if (["Polygon", "MultiPolygon"].includes(geometry.type) && Number.isFinite(baseHeightM) && Number.isFinite(topHeightM)
      && topHeightM > baseHeightM) {
    const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
    context.save();
    for (const polygon of polygons) {
      if (!Array.isArray(polygon?.[0]) || polygon[0].length < 4) continue;
      const rings = polygon.map((ring) => ring.slice(0, -1).map((position) => toLocal(position[0], position[1])));
      for (const ring of rings) {
        ring.forEach((point, index) => {
          const next = ring[(index + 1) % ring.length];
          const baseA = project(point.x, point.y, baseHeightM);
          const baseB = project(next.x, next.y, baseHeightM);
          const topB = project(next.x, next.y, topHeightM);
          const topA = project(point.x, point.y, topHeightM);
          context.beginPath();
          context.moveTo(baseA[0], baseA[1]);
          context.lineTo(baseB[0], baseB[1]);
          context.lineTo(topB[0], topB[1]);
          context.lineTo(topA[0], topA[1]);
          context.closePath();
          context.globalAlpha = index % 2 ? 0.42 : 0.62;
          context.fillStyle = color;
          context.fill();
          context.strokeStyle = color;
          context.lineWidth = 0.7;
          context.stroke();
        });
      }
      context.beginPath();
      for (const ring of rings) {
        ring.forEach((point, index) => {
          const projected = project(point.x, point.y, topHeightM);
          if (index) context.lineTo(projected[0], projected[1]);
          else context.moveTo(projected[0], projected[1]);
        });
        context.closePath();
      }
      context.globalAlpha = style.fillAlpha;
      context.fillStyle = color;
      context.fill("evenodd");
      context.globalAlpha = 1;
      context.strokeStyle = color;
      context.lineWidth = 1.1;
      context.stroke();
    }
    context.restore();
    return;
  }
  context.beginPath();
  for (const path of importedPaths(geometry)) {
    path.forEach((position, index) => {
      const local = toLocal(position[0], position[1]);
      const point = project(local.x, local.y, 1.3);
      if (index === 0) context.moveTo(point[0], point[1]);
      else context.lineTo(point[0], point[1]);
    });
    if (geometry.type === "Polygon" || geometry.type === "MultiPolygon") context.closePath();
  }
  context.strokeStyle = color;
  context.lineWidth = style.strokeWidth;
  context.shadowColor = color;
  context.shadowBlur = 6;
  context.stroke();
  context.shadowBlur = 0;
  if (geometry.type === "Polygon" || geometry.type === "MultiPolygon") {
    context.fillStyle = colorWithAlpha(color, style.fillAlpha);
    context.fill("evenodd");
  }
}

export function createBuildingFootprints() {
  const palette = ["#526c62", "#60766c", "#7c8072", "#59665f"];
  const result = [];
  for (let row = 0; row < 6; row += 1) {
    for (let col = 0; col < 7; col += 1) {
      const x = -112 + col * 37 + (row % 2) * 5;
      const y = -111 + row * 43;
      if (Math.abs(x + 80) < 13 || Math.abs(y + 42) < 12 || Math.abs(y - 18) < 11) continue;
      const seed = (row * 37 + col * 19 + 17) % 97;
      result.push({
        x,
        y,
        widthM: 15 + seed % 12,
        lengthM: 13 + (seed * 3) % 15,
        heightM: 6 + (seed * 7) % 30,
        color: palette[seed % palette.length],
      });
    }
  }
  return result;
}

export class MapScene {
  constructor({
    container,
    canvas,
    errorBanner,
    grid,
    onPick,
    onFieldInspect = () => {},
    onBuildingInspect = () => {},
    onEditableBuildingPick = () => {},
    onConstructionGroundPick = () => {},
    onStreetModeChange = () => {},
    onEnvironmentChange = () => {},
  }) {
    this.container = container;
    this.canvas = canvas;
    this.errorBanner = errorBanner;
    this.grid = grid;
    this.onPick = onPick;
    this.onFieldInspect = onFieldInspect;
    this.onBuildingInspect = onBuildingInspect;
    this.onEditableBuildingPick = onEditableBuildingPick;
    this.onConstructionGroundPick = onConstructionGroundPick;
    this.visualBuildingEdit = {
      selectedId: null, heights: {}, preview: null, proposedBuildings: [], constructionPreview: null, placementActive: false,
      removedBuildingIds: [], demolitionPreview: null,
    };
    this.visualBuildingEditRenderer = null;
    this.buildingInspectionByEntity = new WeakMap();
    this.buildingInspection = null;
    this.onStreetModeChange = onStreetModeChange;
    this.onEnvironmentChange = onEnvironmentChange;
    this.environmentMode = "day";
    this.streetShadowsEnabled = false;
    this.environmentTimeMs = createPilotSolarTargetDate(new Date(), "day").getTime();
    this.fallbackNightFactor = 0;
    this.environmentFrameHandle = null;
    this.buildings = createBuildingFootprints();
    // Display-only: hiding the generated massing never removes it from calculations.
    this.syntheticMassingVisible = true;
    this.architecture = createNeighborhoodArchitecture(this.buildings);
    this.architectureCanvas = null;
    this.waterCanvasCache = null;
    this.streetscape = createSyntheticStreetscape({
      corridors: SYNTHETIC_ROAD_CORRIDORS,
      buildings: this.buildings,
      extentM: STUDY.extentM,
    });
    this.roadSurfaceEntities = [];
    this.sidewalkEntities = [];
    this.streetscapeEntities = [];
    this.vehicleEntities = [];
    this.surfaceWetness = computeSurfaceWetness({ mode: "surface" });
    this.decorativeElapsedSec = 0;
    this.decorativeTrafficTimer = null;
    this.mode = "surface";
    this.sourcedSurfaceEnabled = false;
    this.surfaceSampleIndex = -1;
    this.waterFieldMode = "depth";
    this.drains = [];
    this.result = null;
    this.comparisonBaseline = null;
    this.comparisonBranch = null;
    this.comparisonDelta = null;
    this.frameIndex = 0;
    this.frameGeneration = 0;
    this.inspectedLocalPoint = null;
    this.focusTarget = null;
    this.focusEntity = null;
    this.excavationEntities = [];
    this.velocityEntities = [];
    this.flowTracers = new FlowTracers();
    this.flowTracerCollection = null;
    this.bufferedFlowTracers = null;
    this.flowTracerFrameHandle = null;
    this.flowTracerLastTimeMs = null;
    this.flowTracerFallbackTimeMs = 0;
    this.flowTracerFallbackCostMs = 0;
    this.flowTracerResampleScratch = { cumulative: new Float64Array(64) };
    this.excavationClippingPolygons = null;
    this.previousClippingPolygons = null;
    this.currentExcavation = null;
    this.fallbackExcavation = null;
    this.trenchStart = null;
    this.trenchStartEntity = null;
    this.pickArmed = false;
    this.zoomScale = 1;
    this.viewer = null;
    this.baseImageryLayer = null;
    this.utilityEntities = [];
    this.drainEntities = [];
    this.importedLayers = [];
    this.buildingEntities = [];
    this.waterLayer = null;
    this.waterGridPrimitive = null;
    this.renderMetrics = null;
    this.terrainLayer = null;
    this.fallbackVisible = false;
    this.streetMode = false;
    this.streetPose = null;
    this.streetKeys = new Set();
    this.streetLookDeltaX = 0;
    this.streetLookDeltaY = 0;
    this.streetFrameHandle = null;
    this.streetPreviousFrameTime = null;
    this.streetPointerLocked = false;
    this.previousCameraInputState = null;
    this.fallbackContext = canvas.getContext("2d");
    this.handleStreetKeyDown = (event) => this.onStreetKeyDown(event);
    this.handleStreetKeyUp = (event) => this.onStreetKeyUp(event);
    this.handleStreetBlur = () => this.streetKeys.clear();
    this.handleStreetMouseMove = (event) => this.onStreetMouseMove(event);
    this.handlePointerLockChange = () => this.onPointerLockChange();
    this.handleStreetCanvasClick = () => this.requestStreetPointerLock();
    window.addEventListener("keydown", this.handleStreetKeyDown);
    window.addEventListener("keyup", this.handleStreetKeyUp);
    window.addEventListener("blur", this.handleStreetBlur);
    window.addEventListener("mousemove", this.handleStreetMouseMove);
    document.addEventListener("pointerlockchange", this.handlePointerLockChange);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.canvas.addEventListener("click", (event) => this.handleFallbackPick(event));
    this.initialize();
    this.onEnvironmentChange({ mode: this.environmentMode, date: new Date(this.environmentTimeMs) });
  }

  initialize() {
    try {
      if (!window.Cesium) throw new Error("Cesium library did not load");
      this.initializeCesium();
    } catch (error) {
      this.showFallback();
      this.errorBanner.hidden = false;
      this.errorBanner.textContent = "3D map service unavailable. Using the local canvas.";
    }
    this.resize();
  }

  initializeCesium() {
    const Cesium = window.Cesium;
    this.viewer = new Cesium.Viewer(this.container, {
      animation: false,
      baseLayer: false,
      baseLayerPicker: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      fullscreenButton: false,
      infoBox: false,
      selectionIndicator: false,
      timeline: false,
      vrButton: false,
      shouldAnimate: false,
      terrainProvider: new Cesium.EllipsoidTerrainProvider(),
      requestRenderMode: true,
      maximumRenderTimeChange: Number.POSITIVE_INFINITY,
      sceneMode: Cesium.SceneMode.SCENE3D,
    });
    const anchor = Cesium.Cartesian3.fromDegrees(STUDY.centerLon, STUDY.centerLat);
    const webgl2 = Boolean(this.viewer.canvas.getContext("webgl2"));
    this.useBufferedFlowTracers = supportsBufferedFlowTracers(Cesium, webgl2);
    this.waterGridPrimitive = new WaterGridPrimitive({
      Cesium,
      scene: this.viewer.scene,
      upWC: webgl2 ? Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(anchor) : null,
      rectangleForCell: (grid, row, column) => {
        const bounds = waterCellLocalBounds(grid, row, column);
        return localRectangleToCesiumRectangle(bounds.westM, bounds.southM, bounds.eastM, bounds.northM);
      },
    });
    if (new URLSearchParams(window.location.search).get("renderMetrics") === "1") {
      this.renderMetrics = new RenderPassMetrics({ scene: this.viewer.scene });
      window.__urbanTwinRenderMetrics = this.renderMetrics;
      console.info("Render diagnostics enabled. Inspect window.__urbanTwinRenderMetrics.snapshot(); values are main-thread render-pass durations, not GPU time or FPS.");
    }
    this.viewer.scene.renderError.addEventListener(() => {
      if (this.fallbackVisible) return;
      this.showFallback();
      this.errorBanner.hidden = false;
      this.errorBanner.textContent = "3D rendering stopped. Using the local canvas.";
    });
    this.viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString("#66726c");
    this.viewer.clock.currentTime = Cesium.JulianDate.fromDate(new Date(this.environmentTimeMs));
    this.viewer.clock.shouldAnimate = false;
    this.viewer.scene.globe.enableLighting = true;
    this.viewer.scene.globe.dynamicAtmosphereLighting = true;
    this.viewer.scene.globe.dynamicAtmosphereLightingFromSun = true;
    this.viewer.scene.globe.showGroundAtmosphere = true;
    this.viewer.scene.atmosphere.dynamicLighting = Cesium.DynamicAtmosphereLightingType.SUNLIGHT;
    this.viewer.scene.backgroundColor = Cesium.Color.fromCssColorString("#121c19");
    this.viewer.scene.screenSpaceCameraController.minimumZoomDistance = 130;
    this.viewer.scene.screenSpaceCameraController.maximumZoomDistance = 50000;
    this.viewer.canvas.addEventListener("click", this.handleStreetCanvasClick);

    const credit = new Cesium.Credit("© <a href=\"https://www.openstreetmap.org/copyright\" target=\"_blank\">OpenStreetMap contributors</a>", true);
    const provider = new Cesium.UrlTemplateImageryProvider({
      url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      credit,
      minimumLevel: 0,
      maximumLevel: 19,
    });
    this.baseImageryLayer = this.viewer.imageryLayers.addImageryProvider(provider);
    this.baseImageryLayer.brightness = 0.57;
    this.baseImageryLayer.contrast = 1.08;
    this.baseImageryLayer.saturation = 0.48;
    this.baseImageryLayer.gamma = 0.9;
    let imageryErrors = 0;
    provider.errorEvent.addEventListener(() => {
      imageryErrors += 1;
      if (imageryErrors >= 4 && !this.fallbackVisible) {
        this.errorBanner.hidden = false;
        this.errorBanner.textContent = "Some basemap tiles are unavailable. The local 3D model is active.";
      }
    });

    const pilotModelMatrix = Cesium.Transforms.eastNorthUpToFixedFrame(anchor);
    this.pilotModelMatrix = pilotModelMatrix;
    this.pilotInverseModelMatrix = Cesium.Matrix4.inverseTransformation(pilotModelMatrix, new Cesium.Matrix4());
    this.addSyntheticRoads(pilotModelMatrix);
    this.addSyntheticBuildings(pilotModelMatrix);
    this.architecturePrimitive.shadows = Cesium.ShadowMode.CAST_ONLY;
    this.streetSurfacePrimitive.shadows = Cesium.ShadowMode.RECEIVE_ONLY;
    this.viewer.terrainShadows = Cesium.ShadowMode.RECEIVE_ONLY;
    const shadowMap = this.viewer.shadowMap;
    shadowMap.size = 1024;
    shadowMap.maximumDistance = 200;
    shadowMap.darkness = 0.58;
    shadowMap.softShadows = true;
    this.addSyntheticUtilities();
    this.addSyntheticDrains(this.drains);
    this.addStudyExtent();
    this.installPickHandler();
    this.renderTerrainLayer();
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    this.flyToOverview(reduced ? 0 : 2.2, true);
  }

  flyToOverview(duration, opening = false) {
    const Cesium = window.Cesium;
    const center = Cesium.Cartesian3.fromDegrees(STUDY.centerLon, STUDY.centerLat, 5);
    const study = new Cesium.BoundingSphere(center, STUDY.extentM * 0.7);
    if (opening && duration > 0) {
      this.viewer.camera.viewBoundingSphere(study, new Cesium.HeadingPitchRange(radians(15), radians(-58), 680));
      this.viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    }
    this.viewer.camera.flyToBoundingSphere(study, {
      offset: new Cesium.HeadingPitchRange(radians(27), radians(-42), 375),
      duration,
    });
  }

  addStudyExtent() {
    const Cesium = window.Cesium;
    const half = STUDY.extentM / 2;
    this.studyRectangle = localRectangleToCesiumRectangle(-half, -half, half, half);
    const outline = [
      localToDegrees(-half, -half), localToDegrees(half, -half),
      localToDegrees(half, half), localToDegrees(-half, half), localToDegrees(-half, -half),
    ];
    this.viewer.entities.add({
      id: "synthetic-study-boundary",
      polyline: {
        positions: Cesium.Cartesian3.fromDegreesArray(outline.flat()),
        width: 1.5,
        material: Cesium.Color.fromCssColorString("#c9f06c").withAlpha(0.68),
        clampToGround: true,
      },
    });
  }

  get streetNavigationAvailable() {
    return Boolean(this.viewer && !this.fallbackVisible);
  }

  toggleStreetNavigation() {
    if (this.streetMode) {
      this.exitStreetNavigation({ reason: "user" });
      return true;
    }
    if (!this.streetNavigationAvailable || this.sourcedSurfaceShown || this.mode === "future") return false;
    const Cesium = window.Cesium;
    const centerScreen = new Cesium.Cartesian2(this.viewer.canvas.clientWidth / 2, this.viewer.canvas.clientHeight / 2);
    const centerCartesian = this.viewer.camera.pickEllipsoid(centerScreen, this.viewer.scene.globe.ellipsoid);
    const centerCartographic = centerCartesian
      ? Cesium.Cartographic.fromCartesian(centerCartesian)
      : Cesium.Cartographic.fromDegrees(STUDY.centerLon, STUDY.centerLat);
    const centerLocal = toLocal(Cesium.Math.toDegrees(centerCartographic.longitude), Cesium.Math.toDegrees(centerCartographic.latitude));
    const halfExtent = STUDY.extentM / 2;
    // Enter on the closest illustrated road and look along its length. The
    // previous aerial center can otherwise leave the eye inside a building.
    const road = nearestStreetEntrance(centerLocal, SYNTHETIC_ROAD_CORRIDORS, halfExtent);
    const initialLocal = road.position;
    this.streetPose = {
      longitudeDeg: localToDegrees(initialLocal.x, initialLocal.y)[0],
      latitudeDeg: localToDegrees(initialLocal.x, initialLocal.y)[1],
      headingRad: road.headingRad,
      pitchRad: -0.08,
    };
    this.streetKeys.clear();
    this.setBuildingInspection(null);
    this.streetMode = true;
    const controller = this.viewer.scene.screenSpaceCameraController;
    this.previousCameraInputState = controller.enableInputs;
    controller.enableInputs = false;
    // The aerial controller clamps the eye to ground + minimumZoomDistance (130 m)
    // whenever it renders; street navigation owns the camera height instead.
    this.previousCollisionDetection = controller.enableCollisionDetection;
    controller.enableCollisionDetection = false;
    this.viewer.camera.cancelFlight();
    this.viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(this.streetPose.longitudeDeg, this.streetPose.latitudeDeg, STREET_CAMERA_HEIGHT_M),
      orientation: { heading: this.streetPose.headingRad, pitch: this.streetPose.pitchRad, roll: 0 },
      duration: 1.3,
      complete: () => {
        if (this.streetMode) this.startStreetNavigationLoop();
      },
    });
    this.onStreetModeChange(true, {
      available: true,
      reason: "entered",
      obstacleSummary: this.getStreetObstacleSummary(),
    });
    return true;
  }

  getStreetNavigationObstacles() {
    const importedObstacles = this.importedLayers
      .filter((layer) => layer.show)
      .flatMap((layer) => layer.obstacles || []);
    // Walls you cannot see are not obstacles: hidden synthetic massing leaves navigation to mapped footprints.
    const synthetic = this.syntheticMassingVisible ? this.buildings : [];
    return {
      synthetic,
      imported: importedObstacles,
      all: [...synthetic, ...importedObstacles],
    };
  }

  getStreetObstacleSummary() {
    const visibleImportedLayers = this.importedLayers.filter((layer) => layer.show && layer.obstacles?.length);
    const importedBuildingCount = visibleImportedLayers.reduce((sum, layer) => sum + layer.obstacles.length, 0);
    return {
      syntheticBuildingCount: this.syntheticMassingVisible ? this.buildings.length : 0,
      importedBuildingCount,
      importedLayerCount: visibleImportedLayers.length,
    };
  }

  exitStreetNavigation({ reason = "user", animate = true } = {}) {
    if (!this.streetMode) return;
    this.streetMode = false;
    this.streetPose = null;
    this.streetKeys.clear();
    this.streetLookDeltaX = 0;
    this.streetLookDeltaY = 0;
    if (this.streetFrameHandle !== null) cancelAnimationFrame(this.streetFrameHandle);
    this.streetFrameHandle = null;
    this.streetPreviousFrameTime = null;
    if (document.pointerLockElement === this.viewer?.canvas) document.exitPointerLock();
    if (this.viewer) {
      this.viewer.camera.cancelFlight();
      if (this.previousCameraInputState !== null) {
        this.viewer.scene.screenSpaceCameraController.enableInputs = this.previousCameraInputState;
      }
      const cartographic = this.viewer.camera.positionCartographic;
      const aerial = {
        destination: window.Cesium.Cartesian3.fromRadians(cartographic.longitude, cartographic.latitude, 150),
        orientation: { heading: this.viewer.camera.heading, pitch: radians(-48), roll: 0 },
      };
      if (!animate && !this.fallbackVisible) {
        // Lift the eye before collision detection returns, or Cesium's 130 m clamp jerks it upward.
        this.viewer.camera.setView(aerial);
      }
      if (this.previousCollisionDetection !== null && this.previousCollisionDetection !== undefined) {
        this.viewer.scene.screenSpaceCameraController.enableCollisionDetection = this.previousCollisionDetection;
      }
      if (animate && !this.fallbackVisible) {
        this.viewer.camera.flyTo({ ...aerial, duration: 1 });
      }
      this.viewer.scene.requestRender();
    }
    this.previousCameraInputState = null;
    this.previousCollisionDetection = null;
    this.onStreetModeChange(false, { available: this.streetNavigationAvailable, reason });
  }

  onStreetKeyDown(event) {
    if (!this.streetMode || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement
      || event.target?.isContentEditable || event.target?.closest?.("dialog[open]")) return;
    if (event.key === "Escape") {
      event.preventDefault();
      this.exitStreetNavigation({ reason: "escape" });
      return;
    }
    const key = event.key.toLowerCase();
    if (!["w", "a", "s", "d", "arrowup", "arrowleft", "arrowdown", "arrowright", "shift"].includes(key)) return;
    event.preventDefault();
    this.streetKeys.add(key);
  }

  onStreetKeyUp(event) {
    this.streetKeys.delete(event.key.toLowerCase());
  }

  onStreetMouseMove(event) {
    if (!this.streetMode || document.pointerLockElement !== this.viewer?.canvas) return;
    this.streetLookDeltaX += event.movementX;
    this.streetLookDeltaY += event.movementY;
  }

  requestStreetPointerLock() {
    if (!this.streetMode || document.pointerLockElement === this.viewer?.canvas) return;
    try {
      const request = this.viewer?.canvas.requestPointerLock?.();
      if (request && typeof request.catch === "function") {
        request.catch(() => this.onStreetModeChange(true, { available: true, reason: "pointer-lock-denied" }));
      } else if (!request) {
        this.onStreetModeChange(true, { available: true, reason: "pointer-lock-denied" });
      }
    } catch {
      this.onStreetModeChange(true, { available: true, reason: "pointer-lock-denied" });
    }
  }

  onPointerLockChange() {
    const locked = document.pointerLockElement === this.viewer?.canvas;
    const wasLocked = this.streetPointerLocked;
    this.streetPointerLocked = locked;
    if (this.streetMode && wasLocked && !locked) this.exitStreetNavigation({ reason: "pointer-lock-ended" });
  }

  startStreetNavigationLoop() {
    if (!this.streetMode || this.streetFrameHandle !== null) return;
    this.streetPreviousFrameTime = performance.now();
    const tick = (time) => {
      if (!this.streetMode || !this.viewer || !this.streetPose) {
        this.streetFrameHandle = null;
        return;
      }
      const elapsed = Math.max(0, (time - this.streetPreviousFrameTime) / 1000);
      this.streetPreviousFrameTime = time;
      const pressed = this.streetKeys;
      const input = {
        forward: pressed.has("w") || pressed.has("arrowup"),
        backward: pressed.has("s") || pressed.has("arrowdown"),
        left: pressed.has("a"),
        right: pressed.has("d"),
        turnLeft: pressed.has("arrowleft"),
        turnRight: pressed.has("arrowright"),
        run: pressed.has("shift"),
        lookDeltaX: this.streetLookDeltaX,
        lookDeltaY: this.streetLookDeltaY,
      };
      this.streetLookDeltaX = 0;
      this.streetLookDeltaY = 0;
      const moved = Object.values(input).some((value) => value === true || (typeof value === "number" && value !== 0));
      const coasting = Math.hypot(this.streetPose.velocityEastMps ?? 0, this.streetPose.velocityNorthMps ?? 0) > 1e-5;
      if (moved || coasting) {
        this.streetPose = stepStreetPose(this.streetPose, input, elapsed, this.getStreetNavigationObstacles().all);
        const Cesium = window.Cesium;
        this.viewer.camera.setView({
          destination: Cesium.Cartesian3.fromDegrees(this.streetPose.longitudeDeg, this.streetPose.latitudeDeg, STREET_CAMERA_HEIGHT_M),
          orientation: { heading: this.streetPose.headingRad, pitch: this.streetPose.pitchRad, roll: 0 },
        });
        this.viewer.scene.requestRender();
      }
      this.streetFrameHandle = requestAnimationFrame(tick);
    };
    this.streetFrameHandle = requestAnimationFrame(tick);
  }

  addSyntheticRoads(modelMatrix) {
    const Cesium = window.Cesium;
    this.streetSurfacePrimitive = this.viewer.scene.primitives.add(createPilotSurfacePrimitive(
      Cesium, createStreetscapeSurfaces(this.streetscape), modelMatrix, "pilot-street-surfaces",
    ));
    // Analytical terrain keeps its existing translucent ribbons.
    const { sidewalkHex, roadAsphaltHex } = this.surfaceWetness;
    for (const walk of this.streetscape.sidewalks) {
      const hierarchy = walk.polygon.map(([e, n]) => {
        const [lon, lat] = localToDegrees(e, n);
        return Cesium.Cartesian3.fromDegrees(lon, lat);
      });
      this.sidewalkEntities.push(this.viewer.entities.add({
        id: walk.id,
        show: false,
        polygon: {
          hierarchy: new Cesium.PolygonHierarchy(hierarchy),
          height: 0.015,
          material: Cesium.Color.fromCssColorString(sidewalkHex).withAlpha(0.22),
        },
      }));
    }
    for (const road of this.streetscape.carriageways) {
      const hierarchy = road.polygon.map(([e, n]) => {
        const [lon, lat] = localToDegrees(e, n);
        return Cesium.Cartesian3.fromDegrees(lon, lat);
      });
      this.roadSurfaceEntities.push(this.viewer.entities.add({
        id: road.id,
        show: false,
        polygon: {
          hierarchy: new Cesium.PolygonHierarchy(hierarchy),
          height: 0.03,
          material: Cesium.Color.fromCssColorString(roadAsphaltHex).withAlpha(0.25),
        },
      }));
    }
    for (let index = 0; index < this.streetscape.laneMarkings.length; index += 1) {
      const [a, b] = this.streetscape.laneMarkings[index];
      const [lonA, latA] = localToDegrees(a[0], a[1]);
      const [lonB, latB] = localToDegrees(b[0], b[1]);
      this.streetscapeEntities.push(this.viewer.entities.add({
        id: `streetscape-dash-${index}`,
        polyline: {
          positions: Cesium.Cartesian3.fromDegreesArrayHeights([lonA, latA, 0.05, lonB, latB, 0.05]),
          width: 1.5,
          material: Cesium.Color.fromCssColorString("#dfe7df").withAlpha(0.32),
        },
      }));
    }
    for (let index = 0; index < this.streetscape.crosswalks.length; index += 1) {
      const [a, b] = this.streetscape.crosswalks[index];
      const [lonA, latA] = localToDegrees(a[0], a[1]);
      const [lonB, latB] = localToDegrees(b[0], b[1]);
      this.streetscapeEntities.push(this.viewer.entities.add({
        id: `streetscape-crosswalk-${index}`,
        polyline: {
          positions: Cesium.Cartesian3.fromDegreesArrayHeights([lonA, latA, 0.05, lonB, latB, 0.05]),
          width: 2.2,
          material: Cesium.Color.fromCssColorString("#e8efe7").withAlpha(0.4),
        },
      }));
    }
    for (const light of this.streetscape.streetlights) {
      const [lon, lat] = localToDegrees(light.x, light.y);
      this.streetscapeEntities.push(this.viewer.entities.add({
        id: light.id,
        position: Cesium.Cartesian3.fromDegrees(lon, lat, light.heightM / 2),
        cylinder: {
          length: light.heightM,
          topRadius: 0.1,
          bottomRadius: 0.15,
          material: Cesium.Color.fromCssColorString("#8f9c95").withAlpha(0.85),
        },
      }));
    }
    for (const tree of this.streetscape.trees) {
      const [lon, lat] = localToDegrees(tree.x, tree.y);
      this.streetscapeEntities.push(this.viewer.entities.add({
        id: `${tree.id}-trunk`,
        position: Cesium.Cartesian3.fromDegrees(lon, lat, tree.trunkHeightM / 2),
        cylinder: {
          length: tree.trunkHeightM,
          topRadius: 0.2,
          bottomRadius: 0.28,
          material: Cesium.Color.fromCssColorString("#5a4a3f").withAlpha(0.9),
        },
      }));
      this.streetscapeEntities.push(this.viewer.entities.add({
        id: `${tree.id}-canopy`,
        position: Cesium.Cartesian3.fromDegrees(lon, lat, tree.canopyHeightM),
        ellipsoid: {
          radii: new Cesium.Cartesian3(tree.canopyRadiusM, tree.canopyRadiusM, tree.canopyRadiusM * 0.9),
          material: Cesium.Color.fromCssColorString(tree.color).withAlpha(0.86),
        },
      }));
    }
    for (const pose of sampleDecorativeVehiclePoses(this.streetscape, this.decorativeElapsedSec)) {
      const [lon, lat] = localToDegrees(pose.x, pose.y);
      const hpr = new Cesium.HeadingPitchRoll(pose.headingRad, 0, 0);
      const orientation = Cesium.Transforms.headingPitchRollQuaternion(Cesium.Cartesian3.fromDegrees(lon, lat, 0.7), hpr);
      this.vehicleEntities.push(this.viewer.entities.add({
        id: pose.id,
        position: Cesium.Cartesian3.fromDegrees(lon, lat, 0.72),
        orientation,
        box: {
          dimensions: new Cesium.Cartesian3(1.8, 3.9, 1.35),
          material: Cesium.Color.fromCssColorString(pose.color).withAlpha(0.92),
        },
      }));
    }
    for (const corridor of SYNTHETIC_ROAD_CORRIDORS) {
      const positions = corridor.coordinates.map(([east, north]) => {
        const [longitude, latitude] = localToDegrees(east, north);
        return Cesium.Cartesian3.fromDegrees(longitude, latitude);
      });
      this.viewer.entities.add({
        id: corridor.id,
        polyline: {
          positions,
          width: 4,
          material: Cesium.Color.fromCssColorString("#c5d0c1").withAlpha(0.22),
          clampToGround: true,
        },
      });
    }
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches !== true && !this.decorativeTrafficTimer) {
      this.decorativeTrafficTimer = window.setInterval(() => {
        if (typeof document !== "undefined" && document.hidden) return;
        if (!this.fallbackVisible && (this.mode === "surface" || this.mode === "rainfall")) {
          this.stepDecorativeTraffic(0.6);
        }
      }, 600);
    }
  }

  stepDecorativeTraffic(deltaSeconds = 0.6) {
    if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) return;
    this.decorativeElapsedSec += deltaSeconds;
    const poses = sampleDecorativeVehiclePoses(this.streetscape, this.decorativeElapsedSec);
    if (this.viewer && !this.fallbackVisible && window.Cesium) {
      const Cesium = window.Cesium;
      for (let index = 0; index < this.vehicleEntities.length && index < poses.length; index += 1) {
        const entity = this.vehicleEntities[index];
        const pose = poses[index];
        const [lon, lat] = localToDegrees(pose.x, pose.y);
        const position = Cesium.Cartesian3.fromDegrees(lon, lat, 0.72);
        entity.position = position;
        entity.orientation = Cesium.Transforms.headingPitchRollQuaternion(
          position,
          new Cesium.HeadingPitchRoll(pose.headingRad, 0, 0),
        );
      }
      this.viewer.scene.requestRender();
    } else if (this.fallbackVisible) {
      this.drawFallback();
    }
  }

  setSurfaceWetness({ rainfallIntensityMmHr = 0, rainfallExposureMmHr = rainfallIntensityMmHr } = {}) {
    this.waterGridPrimitive?.setRainIntensity(rainfallIntensityMmHr);
    this.surfaceWetness = computeSurfaceWetness({
      rainfallIntensityMmHr: rainfallExposureMmHr,
    });
    if (this.viewer && !this.fallbackVisible && window.Cesium) {
      this.streetSurfacePrimitive.appearance.material.uniforms.wetness = this.surfaceWetness.wetness;
      this.viewer.scene.requestRender();
    }
    if (this.fallbackVisible) this.drawFallback();
    return this.surfaceWetness;
  }

  addSyntheticBuildings(modelMatrix) {
    const Cesium = window.Cesium;
    this.architecturePrimitive = this.viewer.scene.primitives.add(createPilotSurfacePrimitive(
      Cesium, this.architecture.flatMap(({ faces }) => faces), modelMatrix, "pilot-building-surfaces",
    ));
    for (let index = 0; index < this.buildings.length; index += 1) {
      const building = this.buildings[index];
      const [longitude, latitude] = localToDegrees(building.x, building.y);
      const entity = this.viewer.entities.add({
        id: syntheticBuildingId(index),
        show: false,
        position: Cesium.Cartesian3.fromDegrees(longitude, latitude, building.heightM / 2),
        box: {
          dimensions: new Cesium.Cartesian3(building.widthM, building.lengthM, building.heightM),
          material: Cesium.Color.fromCssColorString(building.color).withAlpha(0.7),
          outline: true,
          outlineColor: Cesium.Color.fromCssColorString("#d0dfcf").withAlpha(0.24),
        },
      });
      this.buildingEntities.push(entity);
    }
  }

  addSyntheticUtilities() {
    const Cesium = window.Cesium;
    for (const asset of SYNTHETIC_UTILITIES) {
      const positions = asset.coordinates.map((point) => {
        const [longitude, latitude] = localToDegrees(point[0], point[1]);
        const depthM = (asset.depthTopM + asset.depthBottomM) / 2;
        return Cesium.Cartesian3.fromDegrees(longitude, latitude, -depthM);
      });
      const line = this.viewer.entities.add({
        id: "utility-" + asset.id,
        polyline: {
          positions,
          width: 3,
          material: Cesium.Color.fromCssColorString(asset.color).withAlpha(0.95),
          clampToGround: false,
        },
      });
      line.show = false;
      this.utilityEntities.push(line);
    }
  }

  drainMarkerStyle(kind) {
    if (kind === "virtual scenario inlet") return { color: "#78dbd0", pixelSize: 10, radius: 5 };
    if (kind === "blocked synthetic inlet") return { color: "#ff896e", pixelSize: 9, radius: 4.5 };
    if (kind === "derated synthetic inlet") return { color: "#ffbc73", pixelSize: 8.5, radius: 4.2 };
    return { color: "#c9f06c", pixelSize: 7, radius: 3.5 };
  }

  addSyntheticDrains(drains) {
    const Cesium = window.Cesium;
    for (const entity of this.drainEntities) this.viewer.entities.remove(entity);
    this.drainEntities = [];
    for (const drain of drains) {
      const [longitude, latitude] = localToDegrees(drain.x, drain.y);
      const style = this.drainMarkerStyle(drain.kind);
      const entity = this.viewer.entities.add({
        id: "drain-" + drain.id,
        position: Cesium.Cartesian3.fromDegrees(longitude, latitude, 2.2),
        point: {
          pixelSize: style.pixelSize,
          color: Cesium.Color.fromCssColorString(style.color),
          outlineColor: Cesium.Color.fromCssColorString("#07100f"),
          outlineWidth: 1,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
      entity.show = this.mode === "underground";
      this.drainEntities.push(entity);
    }
    this.viewer.scene.requestRender();
  }

  installPickHandler() {
    const Cesium = window.Cesium;
    const handler = new Cesium.ScreenSpaceEventHandler(this.viewer.canvas);
    handler.setInputAction((movement) => {
      if (this.streetMode) return;
      if (!this.pickArmed && this.mode === "future") {
        if (this.visualBuildingEdit.placementActive) {
          const position = this.pickConstructionGround(movement.position);
          if (position) this.onConstructionGroundPick(position);
        } else {
          this.onEditableBuildingPick(this.visualBuildingEditRenderer?.pick(movement.position) ?? null);
        }
        return;
      }
      if (!this.pickArmed && this.mode === "surface") {
        if (!this.importedLayers.some((layer) => layer.show && layer.buildingProvenanceById?.size)) return;
        const entity = this.viewer.scene.pick(movement.position)?.id;
        this.setBuildingInspection(this.buildingInspectionByEntity.get(entity) ?? null);
        return;
      }
      const point = this.viewer.camera.pickEllipsoid(movement.position, this.viewer.scene.globe.ellipsoid);
      if (!point) return;
      const cartographic = Cesium.Cartographic.fromCartesian(point);
      const local = toLocal(Cesium.Math.toDegrees(cartographic.longitude), Cesium.Math.toDegrees(cartographic.latitude));
      if (this.pickArmed) {
        if (Math.abs(local.x) > STUDY.extentM / 2 || Math.abs(local.y) > STUDY.extentM / 2) return;
        this.pickArmed = false;
        this.onPick(local);
        return;
      }
      if (!this.sourcedSurfaceShown && this.result && (this.mode === "rainfall" || this.mode === "terrain")) {
        this.inspectSimulationAtLocal(local.x, local.y);
      }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
    this.pickHandler = handler;
  }

  setBuildingInspection(inspection) {
    if (!inspection && !this.buildingInspection) return;
    this.buildingInspection = inspection;
    this.onBuildingInspect(inspection?.provenance ?? null);
  }

  renderTerrainLayer() {
    if (!this.viewer) return;
    const canvas = document.createElement("canvas");
    canvas.width = STUDY.cols;
    canvas.height = STUDY.rows;
    const context = canvas.getContext("2d");
    const elevations = this.grid.map((cell) => cell.elevationM);
    const min = Math.min(...elevations);
    const max = Math.max(...elevations);
    for (const cell of this.grid) {
      const normalized = (cell.elevationM - min) / (max - min || 1);
      const hue = 18 + normalized * 105;
      const light = 34 + normalized * 20;
      context.fillStyle = "hsla(" + hue + ", 47%, " + light + "%, 0.84)";
      context.fillRect(cell.col, STUDY.rows - cell.row - 1, 1, 1);
    }
    this.addRasterLayer(canvas.toDataURL(), "synthetic-terrain").then((layer) => {
      if (!layer) return;
      this.terrainLayer = layer;
      layer.alpha = 0.68;
      layer.show = this.mode === "terrain" && !this.sourcedSurfaceShown;
    });
  }

  addRasterLayer(url, name, rectangle = this.studyRectangle) {
    const Cesium = window.Cesium;
    const generationKey = name === "synthetic-water" ? ++this.frameGeneration : null;
    return Cesium.SingleTileImageryProvider.fromUrl(url, {
      rectangle,
      credit: new Cesium.Credit(name === "synthetic-water" ? "Synthetic surface water model" : "Synthetic elevation grid"),
    }).then((provider) => {
      if (generationKey !== null && generationKey !== this.frameGeneration) return null;
      if (!this.viewer || this.fallbackVisible) return null;
      const layer = this.viewer.imageryLayers.addImageryProvider(provider);
      layer.alpha = 0.7;
      this.viewer.scene.requestRender();
      return layer;
    }).catch(() => null);
  }

  async addGeoJsonLayer(importRecord, { buildingProvenanceById = null } = {}) {
    assertReviewedGeoJsonImport(importRecord);
    const obstacleExtraction = extractReviewedBuildingObstacles(importRecord);
    const corridorExtraction = extractReviewedRoadCorridors(importRecord);
    const { metadata } = importRecord;
    const layer = {
      id: metadata.id,
      metadata,
      geojson: importRecord.geojson,
      importRecord,
      obstacles: obstacleExtraction.obstacles,
      obstacleSummary: obstacleExtraction.summary,
      roadCorridors: corridorExtraction.corridors,
      buildingProvenanceById,
      dataSources: [],
      surfaceModeVisibility: new Map(),
      show: true,
    };
    if (this.viewer && !this.fallbackVisible) {
      const Cesium = window.Cesium;
      const ellipsoidGround = this.viewer.terrainProvider instanceof Cesium.EllipsoidTerrainProvider;
      const features = layer.geojson.features;
      const groupsByKey = new Map();
      const addToGroup = (feature, style, extruded, surfaceOnly) => {
        const key = `${style.key}:${extruded ? "extruded" : "ground"}:${surfaceOnly}`;
        if (!groupsByKey.has(key)) {
          groupsByKey.set(key, {
            label: `${style.key}${extruded && surfaceOnly === undefined ? " · height-tagged" : ""}`,
            style,
            extruded,
            surfaceOnly,
            features: [],
          });
        }
        groupsByKey.get(key).features.push(feature);
      };
      for (const feature of features) {
        const { style, provenance, topHeightM } = importedFeatureAppearance(layer, feature);
        // The per-entity marker survives Cesium splitting a MultiPolygon into
        // several entities. The original reviewed import stays unmodified.
        const renderFeature = provenance ? {
          ...feature,
          properties: { ...feature.properties, urban_pilot_feature_id: feature.id },
        } : feature;
        if (style === RECONSTRUCTED_BUILDING_STYLE) {
          // Keep the footprint legible over analytical terrain, water and cutaways.
          addToGroup(renderFeature, style, true, true);
          addToGroup(renderFeature, BUILDING_FOOTPRINT_STYLE, false, false);
        } else {
          addToGroup(renderFeature, style, topHeightM !== null);
        }
      }
      const groups = [...groupsByKey.values()];
      const dataSources = [];
      for (const group of groups) {
        const dataSource = await Cesium.GeoJsonDataSource.load({ type: "FeatureCollection", features: group.features }, {
          clampToGround: !group.extruded,
          markerSize: 9,
          markerColor: Cesium.Color.fromCssColorString(group.style.color),
          stroke: Cesium.Color.fromCssColorString(group.style.color),
          strokeWidth: group.style.strokeWidth,
          fill: Cesium.Color.fromCssColorString(group.style.color).withAlpha(group.style.fillAlpha),
          describe: () => "Imported visual context. User-attested for this browser session; source, license, accuracy, and asset claims remain unverified. Not used by simulation.",
        });
        dataSource.name = `${layer.metadata.layerName} · ${group.label}`;
        if (group.surfaceOnly !== undefined) layer.surfaceModeVisibility.set(dataSource, group.surfaceOnly);
        const time = Cesium.JulianDate.now();
        if (buildingProvenanceById) {
          for (const entity of dataSource.entities.values) {
            const id = entity.properties?.urban_pilot_feature_id?.getValue(time);
            const provenance = buildingProvenanceById.get(id);
            if (entity.polygon && provenance) this.buildingInspectionByEntity.set(entity, { layerId: layer.id, provenance });
          }
        }
        if (group.extruded) {
          for (const entity of dataSource.entities.values) {
            if (!entity.polygon || !entity.properties) continue;
            const reported = this.buildingInspectionByEntity.get(entity)?.provenance;
            const baseHeightM = reported ? (reported.baseHeightM ?? 0) : entity.properties.visual_base_height_m?.getValue(time);
            const topHeightM = reported ? reported.heightM : entity.properties.visual_top_height_m?.getValue(time);
            entity.polygon.height = baseHeightM;
            entity.polygon.extrudedHeight = topHeightM;
            if (ellipsoidGround) {
              // The ellipsoid provider's ground height is exactly zero. A relative
              // reference would sample the coarse globe mesh while tiles refine.
              entity.polygon.heightReference = Cesium.HeightReference.NONE;
              entity.polygon.extrudedHeightReference = Cesium.HeightReference.NONE;
            } else {
              entity.polygon.heightReference = baseHeightM === 0
                ? Cesium.HeightReference.CLAMP_TO_GROUND
                : Cesium.HeightReference.RELATIVE_TO_GROUND;
              entity.polygon.extrudedHeightReference = Cesium.HeightReference.RELATIVE_TO_GROUND;
            }
            entity.polygon.perPositionHeight = false;
            entity.polygon.material = Cesium.Color.fromCssColorString(group.style.color).withAlpha(group.style.fillAlpha);
            entity.polygon.outline = true;
            entity.polygon.outlineColor = Cesium.Color.fromCssColorString("#d7fff7").withAlpha(0.8);
          }
        }
        if (!group.extruded && group.style === BUILDING_FOOTPRINT_STYLE) {
          // Ground-clamped polygons cannot draw outlines; trace each mapped footprint explicitly.
          for (const entity of dataSource.entities.values) {
            const hierarchy = entity.polygon?.hierarchy?.getValue(time);
            if (!hierarchy?.positions?.length) continue;
            entity.polyline = new Cesium.PolylineGraphics({
              positions: [...hierarchy.positions, hierarchy.positions[0]],
              clampToGround: true,
              width: 2,
              material: Cesium.Color.fromCssColorString("#d7fff7").withAlpha(0.9),
            });
          }
        }
        dataSources.push(dataSource);
      }
      layer.dataSources = dataSources;
      this.syncImportedLayerVisibility(layer);
      try {
        for (const dataSource of dataSources) await this.viewer.dataSources.add(dataSource);
      } catch (error) {
        for (const dataSource of dataSources) this.viewer.dataSources.remove(dataSource, true);
        throw error;
      }
    }
    this.importedLayers.push(layer);
    if (layer.dataSources.length) this.viewer.scene.requestRender();
    this.drawFallback();
    if (this.streetMode) {
      this.onStreetModeChange(true, {
        available: true,
        reason: "obstacles-updated",
        obstacleSummary: this.getStreetObstacleSummary(),
      });
    }
    return {
      ...layer.metadata,
      featureCount: importRecord.featureCount,
      obstacleSummary: layer.obstacleSummary,
    };
  }

  setImportedLayerVisible(id, visible) {
    const layer = this.importedLayers.find((entry) => entry.id === id);
    if (!layer) return false;
    layer.show = Boolean(visible);
    if (!layer.show && this.buildingInspection?.layerId === id) this.setBuildingInspection(null);
    this.syncImportedLayerVisibility(layer);
    if (layer.dataSources.length) this.viewer.scene.requestRender();
    this.drawFallback();
    if (this.streetMode) {
      this.onStreetModeChange(true, {
        available: true,
        reason: "obstacles-updated",
        obstacleSummary: this.getStreetObstacleSummary(),
      });
    }
    return true;
  }

  syncImportedLayerVisibility(layer) {
    for (const dataSource of layer.dataSources) {
      const surfaceOnly = layer.surfaceModeVisibility.get(dataSource);
      dataSource.show = layer.show && (surfaceOnly === undefined || surfaceOnly === (this.mode === "surface"));
    }
  }

  removeImportedLayer(id) {
    const index = this.importedLayers.findIndex((entry) => entry.id === id);
    if (index < 0) return false;
    const [layer] = this.importedLayers.splice(index, 1);
    if (this.buildingInspection?.layerId === id) this.setBuildingInspection(null);
    if (this.viewer) {
      for (const dataSource of layer.dataSources) this.viewer.dataSources.remove(dataSource, true);
      if (layer.dataSources.length) this.viewer.scene.requestRender();
    }
    this.drawFallback();
    if (this.streetMode) {
      this.onStreetModeChange(true, {
        available: true,
        reason: "obstacles-updated",
        obstacleSummary: this.getStreetObstacleSummary(),
      });
    }
    return true;
  }

  getImportedLayers() {
    return this.importedLayers.map(({ id, metadata, geojson, show, obstacles, roadCorridors }) => ({
      id,
      metadata,
      featureCount: geojson.features.length,
      importedObstacleCount: obstacles?.length || 0,
      importedRoadCorridorCount: roadCorridors?.length || 0,
      show,
    }));
  }

  getImportedRoadCorridors() {
    return this.importedLayers
      .filter((layer) => layer.show && layer.roadCorridors?.length)
      .flatMap((layer) => layer.roadCorridors);
  }

  getReviewedImportRecords() {
    return this.importedLayers
      .filter((layer) => layer.show && layer.importRecord)
      .map((layer) => layer.importRecord);
  }

  focusLocalArea({ eastM, northM, label = "" }) {
    if (!Number.isFinite(eastM) || !Number.isFinite(northM)) {
      throw new TypeError("Focus coordinates must be finite local metres.");
    }
    this.focusTarget = { eastM, northM, label: String(label || "") };
    if (this.viewer && !this.fallbackVisible) {
      const Cesium = window.Cesium;
      if (this.focusEntity) this.viewer.entities.remove(this.focusEntity);
      const [longitude, latitude] = localToDegrees(eastM, northM);
      this.focusEntity = this.viewer.entities.add({
        id: "consequence-focus-marker",
        position: Cesium.Cartesian3.fromDegrees(longitude, latitude, 0.35),
        point: {
          pixelSize: 12,
          color: Cesium.Color.fromCssColorString("#ffbc73"),
          outlineColor: Cesium.Color.fromCssColorString("#07100f"),
          outlineWidth: 2,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
      this.viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(longitude, latitude, 115),
        orientation: { heading: radians(12), pitch: radians(-56), roll: 0 },
        duration: 1.0,
      });
      this.viewer.scene.requestRender();
    } else {
      this.drawFallback();
    }
    if (this.result) {
      this.inspectSimulationAtLocal(eastM, northM);
    }
    return this.focusTarget;
  }

  setMode(mode) {
    this.mode = mode;
    const editing = mode === "future";
    if (editing && this.streetMode) this.exitStreetNavigation({ reason: "editing", animate: false });
    if (!editing) this.destroyVisualBuildingEditRenderer();
    if (mode !== "surface") this.setBuildingInspection(null);
    for (const layer of this.importedLayers) this.syncImportedLayerVisibility(layer);
    if (this.fallbackVisible) {
      this.syncFlowTracers();
      this.drawFallback();
    }
    if (!this.viewer || this.fallbackVisible || !this.baseImageryLayer) return;
    const underground = mode === "underground";
    this.baseImageryLayer.alpha = underground ? 0.32 : 0.78;
    for (const entity of this.utilityEntities) entity.show = underground;
    for (const entity of this.drainEntities) entity.show = underground;
    const architectureMode = editing || mode === "surface" || mode === "rainfall";
    this.streetSurfacePrimitive.show = architectureMode;
    const analyticalTerrain = mode === "terrain" && !this.sourcedSurfaceShown;
    for (const entity of this.sidewalkEntities) entity.show = analyticalTerrain;
    for (const entity of this.roadSurfaceEntities) entity.show = analyticalTerrain;
    for (const entity of this.streetscapeEntities) entity.show = architectureMode;
    for (const entity of this.vehicleEntities) entity.show = architectureMode;
    this.architecturePrimitive.show = this.syntheticMassingVisible && architectureMode && !editing;
    this.syncStreetShadows();
    for (let index = 0; index < this.buildingEntities.length; index += 1) {
      const building = this.buildings[index];
      this.buildingEntities[index].show = this.syntheticMassingVisible && !architectureMode && !this.sourcedSurfaceShown;
      this.buildingEntities[index].box.material = window.Cesium.Color.fromCssColorString(building.color)
        .withAlpha(underground ? 0.18 : mode === "terrain" ? 0.26 : 0.68);
    }
    for (const entity of this.excavationEntities) entity.show = !editing;
    if (this.excavationClippingPolygons) this.excavationClippingPolygons.enabled = !editing;
    if (this.trenchStartEntity) this.trenchStartEntity.show = !editing;
    if (this.focusEntity) this.focusEntity.show = !editing;
    if (editing && !this.visualBuildingEditRenderer) {
      this.visualBuildingEditRenderer = new VisualBuildingEditRenderer(
        window.Cesium, this.viewer.scene, this.pilotModelMatrix, this.buildings, this.architecture, this.visualBuildingEdit,
      );
    }
    if (this.waterLayer) this.waterLayer.show = mode === "rainfall";
    this.waterGridPrimitive?.setVisible(mode === "rainfall" && Boolean(this.result));
    this.syncFlowTracers();
    this.refreshVelocityEntities();
    if (this.terrainLayer) this.terrainLayer.show = analyticalTerrain;
    if (this.sourcedSurfacePrimitive) {
      this.sourcedSurfacePrimitive.show = this.sourcedSurfaceShown;
      this.updateSurfaceSampleMarker();
    }
    this.viewer.scene.requestRender();
  }

  setSyntheticMassingVisible(visible) {
    this.syntheticMassingVisible = Boolean(visible);
    if (this.viewer && !this.fallbackVisible) this.setMode(this.mode);
    this.drawFallback();
    return this.syntheticMassingVisible;
  }

  setVisualBuildingEdit({
    selectedId = null,
    heights = {},
    preview = null,
    proposedBuildings = [],
    constructionPreview = null,
    placementActive = false,
    removedBuildingIds = [],
    demolitionPreview = null,
  } = {}) {
    this.visualBuildingEdit = {
      selectedId, heights, preview, proposedBuildings, constructionPreview, placementActive, removedBuildingIds, demolitionPreview,
    };
    if (this.mode !== "future") return;
    this.visualBuildingEditRenderer?.update(this.visualBuildingEdit);
    this.drawFallback();
  }

  destroyVisualBuildingEditRenderer() {
    this.visualBuildingEditRenderer?.destroy();
    this.visualBuildingEditRenderer = null;
  }

  getVisualBuildingEditStatus(assetId = this.visualBuildingEdit.selectedId) {
    const edit = this.visualBuildingEdit;
    const { selectedId, preview, proposedBuildings, constructionPreview, placementActive, removedBuildingIds, demolitionPreview } = edit;
    const active = this.mode === "future";
    const renderer = this.visualBuildingEditRenderer;
    const removed = removedBuildingIds.includes(assetId);
    const building = removed ? null : this.buildings.find((_, index) => syntheticBuildingId(index) === assetId);
    const proposal = removed ? null : proposedBuildings.find(({ id }) => id === assetId);
    const dimensions = proposal
      ? visualProposedBuildingDimensions(proposal, this.visualBuildingEdit)
      : building ? visualBuildingDimensions(building, assetId, this.visualBuildingEdit) : null;
    const ready = active && (this.fallbackVisible || Boolean(renderer?.batch.ready));
    const visible = Boolean(ready && dimensions && (this.fallbackVisible
      ? !isVisualBuildingHidden(edit, assetId)
      : renderer.isBuildingRendered(assetId)));
    const roofPosition = visible
      ? this.visualEditClientPosition(proposal?.eastM ?? building.x, proposal?.northM ?? building.y, dimensions.heightM)
      : null;
    const overlay = renderer?.replacements.get(assetId);
    const construction = renderer?.constructions.get(assetId);
    return {
      active,
      ready: ready && (!overlay?.show || overlay.ready) && (!proposal || this.fallbackVisible || Boolean(construction?.primitive.ready)),
      selectedId,
      assetId: dimensions ? assetId : null,
      kind: proposal ? "proposed" : building ? "synthetic" : null,
      ...dimensions,
      visible,
      previewing: preview?.assetId === assetId,
      roofPosition,
      overlayCount: renderer?.overlayCount ?? 0,
      primitiveCount: renderer?.collection.length ?? 0,
      constructionCount: active ? (renderer?.constructions.size ?? proposedBuildings.length) : 0,
      constructionPreview: active && constructionPreview ? { ...constructionPreview } : null,
      constructionPreviewReady: active && (this.fallbackVisible
        ? Boolean(this.fallbackConstructionPreviewRendered)
        : Boolean(renderer?.constructionGhost?.show && renderer.constructionGhost.ready)),
      removedBuildingIds: active ? [...removedBuildingIds] : [],
      demolitionPreview: active && demolitionPreview ? { ...demolitionPreview } : null,
      demolitionPreviewReady: active && Boolean(demolitionPreview) && (this.fallbackVisible
        ? !removedBuildingIds.includes(demolitionPreview.assetId)
        : Boolean(renderer?.demolitionGhost?.ready)),
      placementActive: active && placementActive,
      renderer: this.fallbackVisible ? "canvas" : "cesium",
    };
  }

  visualEditClientPosition(eastM, northM, upM) {
    if (this.fallbackVisible) {
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      const project = this.createFallbackProjection(this.fallbackProjectionMetrics(rect.width, rect.height));
      const [x, y] = project(eastM, northM, upM);
      return { x: rect.left + x, y: rect.top + y };
    }
    if (!this.viewer) return null;
    const Cesium = window.Cesium;
    const point = Cesium.Matrix4.multiplyByPoint(this.pilotModelMatrix,
      new Cesium.Cartesian3(eastM, northM, upM), new Cesium.Cartesian3());
    const pixel = Cesium.SceneTransforms.worldToWindowCoordinates(this.viewer.scene, point);
    const rect = this.viewer.canvas.getBoundingClientRect();
    return pixel ? { x: rect.left + pixel.x, y: rect.top + pixel.y } : null;
  }

  getVisualConstructionGroundPosition(eastM, northM) {
    if (this.mode !== "future" || !Number.isFinite(eastM) || !Number.isFinite(northM)) return null;
    return this.visualEditClientPosition(eastM, northM, 0);
  }

  pickConstructionGround(position) {
    const Cesium = window.Cesium;
    const ray = this.viewer.camera.getPickRay(position);
    if (!ray) return null;
    const origin = Cesium.Matrix4.multiplyByPoint(this.pilotInverseModelMatrix, ray.origin, new Cesium.Cartesian3());
    const direction = Cesium.Matrix4.multiplyByPointAsVector(
      this.pilotInverseModelMatrix, ray.direction, new Cesium.Cartesian3(),
    );
    // Match the rendered construction datum (pilot ENU up=0), including when
    // another building under the pointer would intercept a depth-buffer pick.
    if (direction.z >= -1e-8) return null;
    const distance = -origin.z / direction.z;
    if (!Number.isFinite(distance) || distance < 0) return null;
    return { eastM: origin.x + distance * direction.x, northM: origin.y + distance * direction.y };
  }

  get sourcedSurfaceShown() {
    return this.mode === "terrain" && this.sourcedSurfaceEnabled;
  }

  selectTerrainContext(mesh) {
    this.sourcedSurfaceEnabled = Boolean(mesh);
    if (mesh) {
      if (this.streetMode) this.exitStreetNavigation({ reason: "terrain", animate: false });
      this.clearFieldInspection();
      this.sourcedSurfaceMesh = mesh;
      if (this.viewer && !this.fallbackVisible && !this.sourcedSurfacePrimitive) {
        const Cesium = window.Cesium;
        this.sourcedSurfacePrimitive = this.viewer.scene.primitives.add(createSurfacePrimitive(Cesium, mesh));
        this.sourcedSurfaceMarker = this.viewer.entities.add({
          show: false,
          point: {
            pixelSize: 9, color: Cesium.Color.fromCssColorString("#ffe1a5"),
            outlineColor: Cesium.Color.fromCssColorString("#16251f"), outlineWidth: 1.5,
          },
        });
      }
    }
    this.setMode(this.mode);
  }

  selectSurfaceSample(index) {
    this.surfaceSampleIndex = index;
    this.updateSurfaceSampleMarker();
    this.drawFallback();
    this.viewer?.scene.requestRender();
  }

  updateSurfaceSampleMarker() {
    if (this.sourcedSurfaceMarker) {
      const sample = this.sourcedSurfaceShown ? this.sourcedSurfaceMesh.samples[this.surfaceSampleIndex] : null;
      positionSurfaceMarker(window.Cesium, this.sourcedSurfaceMarker, sample);
    }
  }

  setComparisonResults(baselineResult, branchResult) {
    if (!baselineResult || !branchResult) {
      this.comparisonBaseline = null;
      this.comparisonBranch = null;
      this.comparisonDelta = null;
      this.waterGridPrimitive?.setComparisonDelta(null);
      if (this.waterFieldMode === "delta") {
        this.waterFieldMode = "depth";
        this.waterGridPrimitive?.setFieldMode("depth");
      }
      if (this.result && !WaterGridPrimitive.supportsGrid(this.result.grid)) this.refreshWaterLayer();
      if (this.inspectedLocalPoint && this.result) {
        this.inspectSimulationAtLocal(this.inspectedLocalPoint.eastM, this.inspectedLocalPoint.northM);
      }
      this.drawFallback();
      return null;
    }
    const delta = createComparisonRenderDelta(baselineResult, branchResult);
    this.comparisonBaseline = baselineResult;
    this.comparisonBranch = branchResult;
    this.comparisonDelta = delta;
    this.waterGridPrimitive?.setComparisonDelta(delta);
    if (this.result && !WaterGridPrimitive.supportsGrid(this.result.grid)) this.refreshWaterLayer();
    if (this.inspectedLocalPoint && this.result) {
      this.inspectSimulationAtLocal(this.inspectedLocalPoint.eastM, this.inspectedLocalPoint.northM);
    }
    this.drawFallback();
    return delta;
  }

  waterDisplayModes() {
    return availableWaterFieldModes(this.result, {
      comparison: Boolean(this.comparisonDelta),
      cinematic: !this.fallbackVisible && this.waterGridPrimitive?.supportsCinematic(this.result?.grid),
    });
  }

  usesWaterFlowTracers() {
    return this.waterFieldMode === "depth" || this.waterFieldMode === "stage";
  }

  setWaterFieldMode(mode) {
    if (!WATER_FIELD_MODES.includes(mode)) {
      throw new TypeError(`Unsupported water display field mode: ${String(mode)}.`);
    }
    const nextMode = this.waterDisplayModes().includes(mode) ? mode : "depth";
    this.waterFieldMode = nextMode;
    this.waterGridPrimitive?.setFieldMode(nextMode);
    if (this.result && !WaterGridPrimitive.supportsGrid(this.result.grid)) {
      this.refreshWaterLayer();
    }
    this.syncFlowTracers();
    this.refreshVelocityEntities();
    this.drawFallback();
    return this.waterFieldMode;
  }

  inspectSimulationAtLocal(eastM, northM) {
    if (!this.result) {
      this.inspectedLocalPoint = null;
      this.onFieldInspect(null);
      return null;
    }
    const baseSample = sampleSimulationFieldAtLocal(this.result, this.frameIndex, eastM, northM);
    let sample = baseSample;
    if (baseSample.inBounds && this.comparisonDelta) {
      const deltaSample = sampleComparisonDeltaAtLocal(this.comparisonDelta, this.frameIndex, eastM, northM, {
        baselineResult: this.comparisonBaseline,
        branchResult: this.comparisonBranch,
      });
      if (deltaSample.inBounds) {
        sample = Object.freeze({
          ...baseSample,
          depthDeltaM: deltaSample.depthDeltaM,
          baselineDepthM: deltaSample.baselineDepthM,
          branchDepthM: deltaSample.branchDepthM,
        });
      }
    }
    this.inspectedLocalPoint = sample.inBounds ? { eastM, northM } : null;
    this.onFieldInspect(sample);
    return sample;
  }

  clearFieldInspection() {
    this.inspectedLocalPoint = null;
    this.onFieldInspect(null);
  }

  syncStreetShadows() {
    this.viewer.shadows = this.streetShadowsEnabled && this.mode === "surface" && this.syntheticMassingVisible;
  }

  toggleStreetShadows() {
    if (!this.streetNavigationAvailable) return false;
    this.streetShadowsEnabled = !this.streetShadowsEnabled;
    this.syncStreetShadows();
    this.viewer.scene.requestRender();
    return this.streetShadowsEnabled;
  }

  toggleSolarLighting() {
    const nextMode = this.environmentMode === "day" ? "night" : "day";
    const currentDate = this.viewer && !this.fallbackVisible
      ? window.Cesium.JulianDate.toDate(this.viewer.clock.currentTime)
      : new Date(this.environmentTimeMs);
    const targetDate = createPilotSolarTargetDate(currentDate, nextMode);
    const startTimeMs = currentDate.getTime();
    const endTimeMs = targetDate.getTime();
    const startNightFactor = this.fallbackNightFactor;
    const endNightFactor = nextMode === "night" ? 1 : 0;
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    if (this.environmentFrameHandle !== null) cancelAnimationFrame(this.environmentFrameHandle);
    this.environmentFrameHandle = null;
    this.environmentMode = nextMode;
    this.onEnvironmentChange({ mode: nextMode, date: targetDate });

    const applyTime = (timestamp, nightFactor) => {
      this.environmentTimeMs = timestamp;
      this.fallbackNightFactor = nightFactor;
      if (this.viewer) {
        this.viewer.clock.currentTime = window.Cesium.JulianDate.fromDate(new Date(timestamp));
        this.viewer.scene.requestRender();
      }
      if (this.fallbackVisible) this.drawFallback();
    };

    if (reducedMotion || Math.abs(endTimeMs - startTimeMs) < 1) {
      applyTime(endTimeMs, endNightFactor);
      return this.environmentMode;
    }

    const durationMs = 1_800;
    let animationStart = null;
    const animate = (frameTime) => {
      if (animationStart === null) animationStart = frameTime;
      const progress = Math.max(0, Math.min(1, (frameTime - animationStart) / durationMs));
      const eased = easeEnvironmentTransition(progress);
      applyTime(
        startTimeMs + (endTimeMs - startTimeMs) * eased,
        startNightFactor + (endNightFactor - startNightFactor) * eased,
      );
      if (progress < 1) this.environmentFrameHandle = requestAnimationFrame(animate);
      else this.environmentFrameHandle = null;
    };
    this.environmentFrameHandle = requestAnimationFrame(animate);
    return this.environmentMode;
  }

  setDrains(drains) {
    this.drains = drains;
    if (this.viewer && !this.fallbackVisible) this.addSyntheticDrains(drains);
    if (this.fallbackVisible) this.drawFallback();
  }

  setResult(result) {
    return this.setSimulationResult(result);
  }

  setSimulationResult(result) {
    const normalized = result ? validateSimulationResult(result) : null;
    const horizontal = normalized?.spatialReference.horizontal;
    const anchor = horizontal?.anchorWgs84;
    if (normalized && (horizontal.id !== WGS84_LOCAL_FRAME_ID
      || horizontal.units !== "m"
      || horizontal.axisOrder.join(",") !== "east,north"
      || horizontal.transform !== WGS84_LOCAL_FRAME_TRANSFORM
      || !Number.isFinite(anchor?.longitudeDeg)
      || !Number.isFinite(anchor?.latitudeDeg)
      || anchor.ellipsoidHeightM !== 0
      || Math.abs(anchor.longitudeDeg - STUDY.centerLon) > 1e-9
      || Math.abs(anchor.latitudeDeg - STUDY.centerLat) > 1e-9)) {
      throw new TypeError("This viewer currently supports the prototype's WGS 84 local ENU frame at the Chennai pilot anchor only.");
    }
    this.result = normalized;
    this.waterCanvasCache = null;
    this.frameIndex = this.result ? this.result.frames.length - 1 : 0;
    const matchesComparison = Boolean(
      this.comparisonDelta
      && this.result
      && (this.result.run.runId === this.comparisonDelta.baselineRunId
        || this.result.run.runId === this.comparisonDelta.branchRunId),
    );
    if (!matchesComparison && this.comparisonDelta) {
      this.comparisonBaseline = null;
      this.comparisonBranch = null;
      this.comparisonDelta = null;
      this.waterGridPrimitive?.setComparisonDelta(null);
    }
    if (!this.waterDisplayModes().includes(this.waterFieldMode)) {
      this.waterFieldMode = "depth";
      this.waterGridPrimitive?.setFieldMode("depth");
    }
    this.syncFlowTracers();
    this.refreshWaterLayer();
    if (this.inspectedLocalPoint && this.result) {
      this.inspectSimulationAtLocal(this.inspectedLocalPoint.eastM, this.inspectedLocalPoint.northM);
    } else if (!this.result) {
      this.clearFieldInspection();
    }
    this.drawFallback();
  }

  /** Bind tracers to the active velocity frame; hidden for Δ mode and velocity-free results. */
  syncFlowTracers() {
    const show = this.mode === "rainfall" && Boolean(this.result) && this.usesWaterFlowTracers();
    const active = show && this.flowTracers.setField(this.result, this.frameIndex);
    if (!show) this.flowTracers.clear();
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    if (active && reducedMotion) this.flowTracers.settle();
    this.renderFlowTracers();
    if (active && !reducedMotion) this.startFlowTracerLoop();
    else this.stopFlowTracerLoop();
  }

  /** Velocity arrows stand in for tracers on a velocity-bearing result; never over the Δ field. */
  showsVelocityArrows() {
    return this.mode === "rainfall" && Boolean(this.result?.fields?.velocity?.available)
      && (this.waterFieldMode === "flow" || (this.usesWaterFlowTracers() && !this.flowTracers.active));
  }

  fallbackTracerIntervalMs() {
    return Math.max(40, 4 * this.flowTracerFallbackCostMs);
  }

  flowTracerStatus() {
    return {
      fallbackRedrawIntervalMs: this.fallbackVisible ? Math.round(this.fallbackTracerIntervalMs()) : null,
      velocityArrows: this.showsVelocityArrows() ? extractVelocityArrows(this.result, this.frameIndex).length : 0,
      active: this.flowTracers.active,
      animating: this.flowTracerFrameHandle !== null,
      visibleTrails: this.flowTracers.trails().length,
      timeScale: this.flowTracers.settings.timeScale,
      frameIndex: this.flowTracers.frameIndex,
      producerKind: this.flowTracers.result?.run?.producerKind || null,
    };
  }

  renderFlowTracers() {
    if (!this.viewer || this.fallbackVisible) return;
    const scene = this.viewer.scene;
    if (!this.flowTracers.active) {
      if (this.flowTracerCollection) this.flowTracerCollection.show = false;
      scene.requestRender();
      return;
    }
    if (this.useBufferedFlowTracers) {
      if (!this.bufferedFlowTracers) {
        this.bufferedFlowTracers = new BufferedFlowTracers(window.Cesium, {
          frame: STUDY_FRAME,
          count: this.flowTracers.settings.count,
          trailPoints: this.flowTracers.settings.trailPoints,
          color: window.Cesium.Color.fromCssColorString("#dffcff").withAlpha(0.7),
        });
        this.flowTracerCollection = scene.primitives.add(this.bufferedFlowTracers.collection);
      }
      this.bufferedFlowTracers.update(this.flowTracers.particles);
    } else {
      this.renderLegacyFlowTracers();
    }
    scene.requestRender();
  }

  renderLegacyFlowTracers() {
    const Cesium = window.Cesium;
    const vertexCount = this.flowTracers.settings.trailPoints;
    if (!this.flowTracerCollection) {
      this.flowTracerCollection = this.viewer.scene.primitives.add(new Cesium.PolylineCollection());
      const color = Cesium.Color.fromCssColorString("#dffcff").withAlpha(0.7);
      // Every polyline keeps the same vertex count, so per-frame updates rewrite
      // positions instead of rebuilding the collection's vertex arrays.
      const initial = Array.from({ length: vertexCount }, (_, index) => new Cesium.Cartesian3(index, 0, 0));
      this.flowTracerScratch = [];
      for (let index = 0; index < this.flowTracers.settings.count; index += 1) {
        this.flowTracerCollection.add({
          show: false,
          width: 2,
          positions: initial,
          material: Cesium.Material.fromType("Color", { color }),
        });
        this.flowTracerScratch.push({
          local: new Float64Array(vertexCount * 2),
          positions: Array.from({ length: vertexCount }, () => new Cesium.Cartesian3()),
        });
      }
    }
    this.flowTracerCollection.show = true;
    const particles = this.flowTracers.particles;
    for (let index = 0; index < this.flowTracerCollection.length; index += 1) {
      const polyline = this.flowTracerCollection.get(index);
      const particle = particles[index];
      const scratch = this.flowTracerScratch[index];
      // Resample into reusable buffers: this runs for every tracer on every animation frame.
      if (!particle?.active || !resampleTrailInto(particle.trail, vertexCount, scratch.local, this.flowTracerResampleScratch)) {
        if (polyline.show) polyline.show = false;
        continue;
      }
      for (let point = 0; point < vertexCount; point += 1) {
        STUDY_FRAME.groundToCartesian(
          scratch.local[point * 2], scratch.local[point * 2 + 1], 0.2, scratch.positions[point],
        );
      }
      polyline.positions = scratch.positions;
      if (!polyline.show) polyline.show = true;
    }
  }

  removeFlowTracerCollection() {
    if (!this.flowTracerCollection) return;
    this.viewer.scene.primitives.remove(this.flowTracerCollection);
    this.flowTracerCollection = null;
    this.bufferedFlowTracers = null;
    this.flowTracerScratch = null;
  }

  startFlowTracerLoop() {
    if (this.flowTracerFrameHandle !== null) return;
    this.flowTracerLastTimeMs = null;
    const tick = (timeMs) => {
      if (!this.flowTracers.active || this.mode !== "rainfall") {
        this.flowTracerFrameHandle = null;
        return;
      }
      const dt = this.flowTracerLastTimeMs === null ? 0 : (timeMs - this.flowTracerLastTimeMs) / 1000;
      this.flowTracerLastTimeMs = timeMs;
      if (document.visibilityState === "visible") {
        this.flowTracers.step(dt);
        if (this.fallbackVisible) {
          // The canvas fallback repaints the whole scene; keep that under a quarter of the frame budget.
          if (timeMs - this.flowTracerFallbackTimeMs > this.fallbackTracerIntervalMs()) {
            this.flowTracerFallbackTimeMs = timeMs;
            const started = performance.now();
            this.drawFallback();
            this.flowTracerFallbackCostMs = performance.now() - started;
          }
        } else {
          this.renderFlowTracers();
        }
      }
      this.flowTracerFrameHandle = requestAnimationFrame(tick);
    };
    this.flowTracerFrameHandle = requestAnimationFrame(tick);
  }

  stopFlowTracerLoop() {
    if (this.flowTracerFrameHandle !== null) cancelAnimationFrame(this.flowTracerFrameHandle);
    this.flowTracerFrameHandle = null;
  }

  setFrame(index) {
    if (!this.result) return;
    this.frameIndex = Math.max(0, Math.min(this.result.frames.length - 1, index));
    this.syncFlowTracers();
    this.refreshWaterLayer();
    if (this.inspectedLocalPoint) {
      this.inspectSimulationAtLocal(this.inspectedLocalPoint.eastM, this.inspectedLocalPoint.northM);
    }
    this.drawFallback();
  }

  makeWaterCanvas() {
    const prior = this.waterCanvasCache;
    if (prior && prior.result === this.result && prior.frameIndex === this.frameIndex
        && prior.fieldMode === this.waterFieldMode && prior.delta === this.comparisonDelta) return prior.canvas;
    const canvas = document.createElement("canvas");
    canvas.width = this.result.grid.columns;
    canvas.height = this.result.grid.rows;
    const context = canvas.getContext("2d");
    const pixels = context.createImageData(canvas.width, canvas.height);
    const frame = this.result.frames[this.frameIndex];
    for (let index = 0; index < frame.waterDepthM.length; index += 1) {
      const color = waterResultCellColorBytes(
        this.result,
        this.frameIndex,
        index,
        this.waterFieldMode,
        this.comparisonDelta,
      );
      if (!color) continue;
      const row = Math.floor(index / this.result.grid.columns);
      const column = index % this.result.grid.columns;
      const rasterRow = this.result.grid.rowOrder === "south-to-north" ? this.result.grid.rows - row - 1 : row;
      pixels.data.set(color, 4 * (rasterRow * canvas.width + column));
    }
    context.putImageData(pixels, 0, 0);
    this.waterCanvasCache = { canvas, result: this.result, frameIndex: this.frameIndex, fieldMode: this.waterFieldMode, delta: this.comparisonDelta };
    return canvas;
  }

  waterRectangle() {
    const { grid } = this.result;
    return localRectangleToCesiumRectangle(
      grid.originEastM,
      grid.originNorthM,
      grid.originEastM + grid.columns * grid.cellSizeM,
      grid.originNorthM + grid.rows * grid.cellSizeM,
    );
  }

  refreshVelocityEntities() {
    if (!this.viewer || this.fallbackVisible) return;
    for (const entity of this.velocityEntities) this.viewer.entities.remove(entity);
    this.velocityEntities = [];
    if (!this.showsVelocityArrows()) return;
    const arrows = extractVelocityArrows(this.result, this.frameIndex);
    if (!arrows.length) return;
    const Cesium = window.Cesium;
    const color = Cesium.Color.fromCssColorString("#e8fffb").withAlpha(0.85);
    const material = this.waterFieldMode === "flow" ? new Cesium.PolylineArrowMaterialProperty(color) : color;
    for (let index = 0; index < arrows.length; index += 1) {
      const arrow = arrows[index];
      const [startLon, startLat] = localToDegrees(arrow.startEastM, arrow.startNorthM);
      const [endLon, endLat] = localToDegrees(arrow.endEastM, arrow.endNorthM);
      this.velocityEntities.push(this.viewer.entities.add({
        id: `water-velocity-${index}`,
        polyline: {
          positions: Cesium.Cartesian3.fromDegreesArrayHeights([startLon, startLat, 0.14, endLon, endLat, 0.14]),
          width: this.waterFieldMode === "flow" ? 5 : 2,
          material,
          clampToGround: false,
        },
      }));
    }
  }

  async refreshWaterLayer() {
    if (!this.viewer || this.fallbackVisible) return;
    this.refreshVelocityEntities();
    if (!this.result) {
      this.frameGeneration += 1;
      this.waterGridPrimitive?.setResult(null);
      if (this.waterLayer) this.viewer.imageryLayers.remove(this.waterLayer, true);
      this.waterLayer = null;
      return;
    }

    if (this.waterGridPrimitive && WaterGridPrimitive.supportsGrid(this.result.grid)) {
      this.frameGeneration += 1;
      if (this.waterLayer) this.viewer.imageryLayers.remove(this.waterLayer, true);
      this.waterLayer = null;
      this.waterGridPrimitive.setVisible(this.mode === "rainfall");
      this.waterGridPrimitive.setFieldMode(this.waterFieldMode);
      this.waterGridPrimitive.setResult(this.result, this.frameIndex);
      return;
    }

    this.waterGridPrimitive?.setResult(null);
    const priorLayer = this.waterLayer;
    this.waterLayer = null;
    const addPromise = this.addRasterLayer(this.makeWaterCanvas().toDataURL(), "synthetic-water", this.waterRectangle());
    if (priorLayer) this.viewer.imageryLayers.remove(priorLayer, true);
    const layer = await addPromise;
    if (!layer) return;
    this.waterLayer = layer;
    layer.alpha = 1; // RGBA pixels already contain the display opacity.
    layer.show = this.mode === "rainfall";
    this.viewer.scene.requestRender();
  }

  clearExcavationVisuals() {
    if (this.viewer) {
      for (const entity of this.excavationEntities) this.viewer.entities.remove(entity);
      const globe = this.viewer.scene.globe;
      if (this.excavationClippingPolygons) {
        if (globe.clippingPolygons === this.excavationClippingPolygons) {
          globe.clippingPolygons = this.previousClippingPolygons;
        }
        this.excavationClippingPolygons.removeAll();
      }
    }
    this.excavationEntities = [];
    this.excavationClippingPolygons = null;
    this.previousClippingPolygons = null;
    this.currentExcavation = null;
    this.fallbackExcavation = null;
  }

  showExcavation({ x, y, widthM, lengthM, depthM, angleDeg = 0, status = "no-recorded-conflict", directAssets = [] }) {
    this.clearExcavationVisuals();
    const excavation = { x, y, widthM, lengthM, depthM, angleDeg, status, directAssets };
    this.currentExcavation = excavation;
    if (!this.viewer || this.fallbackVisible) {
      this.fallbackExcavation = excavation;
      this.drawFallback();
      return "schematic-cutaway";
    }

    const geometry = createExcavationCutaway(excavation);
    const assetTraces = createExcavationAssetTraces(directAssets, excavation);
    const Cesium = window.Cesium;
    const color = status === "potential-conflict" ? "#ff896e" : status === "nearby" ? "#ffc274" : "#c9f06c";
    const surface = geometry.footprint.map(([east, north]) => {
      const [longitude, latitude] = localToDegrees(east, north);
      return Cesium.Cartesian3.fromDegrees(longitude, latitude, 0);
    });
    const supportsCutaway = Cesium.ClippingPolygonCollection.isSupported(this.viewer.scene);
    if (supportsCutaway) {
      const clippingPolygons = new Cesium.ClippingPolygonCollection();
      clippingPolygons.add(new Cesium.ClippingPolygon({ positions: surface }));
      this.previousClippingPolygons = this.viewer.scene.globe.clippingPolygons;
      this.excavationClippingPolygons = clippingPolygons;
      this.viewer.scene.globe.clippingPolygons = clippingPolygons;

      geometry.walls.forEach((wall, index) => {
        const positions = wall.map(([east, north, height]) => {
          const [longitude, latitude] = localToDegrees(east, north);
          return Cesium.Cartesian3.fromDegrees(longitude, latitude, height);
        });
        this.excavationEntities.push(this.viewer.entities.add({
          id: `proposed-excavation-wall-${index}`,
          polygon: {
            hierarchy: new Cesium.PolygonHierarchy(positions),
            perPositionHeight: true,
            material: Cesium.Color.fromCssColorString(color).withAlpha(index % 2 ? 0.62 : 0.78),
            outline: false,
          },
        }));
      });
      const floor = geometry.floor.map(([east, north, height]) => {
        const [longitude, latitude] = localToDegrees(east, north);
        return Cesium.Cartesian3.fromDegrees(longitude, latitude, height);
      });
      this.excavationEntities.push(this.viewer.entities.add({
        id: "proposed-excavation-floor",
        polygon: {
          hierarchy: new Cesium.PolygonHierarchy(floor),
          perPositionHeight: true,
          material: Cesium.Color.fromCssColorString("#17201c").withAlpha(0.96),
          outline: true,
          outlineColor: Cesium.Color.fromCssColorString(color),
        },
      }));
      for (const [index, trace] of assetTraces.entries()) {
        const positions = trace.coordinates.map(([east, north]) => {
          const [longitude, latitude] = localToDegrees(east, north);
          return Cesium.Cartesian3.fromDegrees(longitude, latitude, -trace.depthM);
        });
        if (positions.length === 1) {
          this.excavationEntities.push(this.viewer.entities.add({
            id: `excavation-conflict-${trace.assetId}-${index}`,
            position: positions[0],
            point: {
              pixelSize: 10,
              color: Cesium.Color.fromCssColorString(trace.color),
              outlineColor: Cesium.Color.fromCssColorString("#ff896e"),
              outlineWidth: 3,
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            },
          }));
        } else {
          this.excavationEntities.push(this.viewer.entities.add({
            id: `excavation-conflict-${trace.assetId}-${index}`,
            polyline: {
              positions,
              width: 6,
              material: new Cesium.PolylineOutlineMaterialProperty({
                color: Cesium.Color.fromCssColorString(trace.color),
                outlineColor: Cesium.Color.fromCssColorString("#ff896e"),
                outlineWidth: 2,
              }),
              clampToGround: false,
            },
          }));
        }
      }
    }

    const rim = surface.map((point) => {
      const cartographic = Cesium.Cartographic.fromCartesian(point);
      return Cesium.Cartesian3.fromRadians(cartographic.longitude, cartographic.latitude, 0.12);
    });
    this.excavationEntities.push(this.viewer.entities.add({
      id: "proposed-excavation-rim",
      polyline: {
        positions: [...rim, rim[0]],
        width: 3,
        material: Cesium.Color.fromCssColorString(color),
        clampToGround: false,
      },
    }));
    if (!supportsCutaway) {
      this.excavationEntities.push(this.viewer.entities.add({
        id: "proposed-excavation-footprint",
        polygon: {
          hierarchy: new Cesium.PolygonHierarchy(surface),
          height: 0.1,
          material: Cesium.Color.fromCssColorString(color).withAlpha(0.18),
          outline: true,
          outlineColor: Cesium.Color.fromCssColorString(color),
        },
      }));
    }
    this.viewer.scene.requestRender();
    return supportsCutaway ? "ellipsoid-cutaway" : "outline-only";
  }

  setTrenchStart(point) {
    if (point && (!Number.isFinite(point.x) || !Number.isFinite(point.y))) {
      throw new TypeError("The trench start needs finite local east/north coordinates.");
    }
    this.trenchStart = point ? { x: point.x, y: point.y } : null;
    if (this.trenchStartEntity) this.viewer.entities.remove(this.trenchStartEntity);
    this.trenchStartEntity = null;
    if (this.viewer && !this.fallbackVisible) {
      if (this.trenchStart) {
        const Cesium = window.Cesium;
        const [lon, lat] = localToDegrees(point.x, point.y);
        this.trenchStartEntity = this.viewer.entities.add({
          id: "trench-start-marker",
          position: Cesium.Cartesian3.fromDegrees(lon, lat, 0.14),
          point: {
            pixelSize: 10, color: Cesium.Color.fromCssColorString("#ffbc73"),
            outlineColor: Cesium.Color.fromCssColorString("#352a1e"), outlineWidth: 2,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        });
      }
      this.viewer.scene.requestRender();
    } else {
      this.drawFallback();
    }
  }

  armPick() {
    this.setBuildingInspection(null);
    this.pickArmed = true;
  }

  cancelPick() {
    this.pickArmed = false;
  }

  showFallback() {
    this.setBuildingInspection(null);
    this.destroyVisualBuildingEditRenderer();
    if (this.decorativeTrafficTimer) {
      clearInterval(this.decorativeTrafficTimer);
      this.decorativeTrafficTimer = null;
    }
    const activeExcavation = this.currentExcavation || this.fallbackExcavation;
    this.clearExcavationVisuals();
    this.currentExcavation = activeExcavation;
    this.fallbackExcavation = activeExcavation;
    this.fallbackVisible = true;
    this.removeFlowTracerCollection();
    this.waterGridPrimitive?.setVisible(false);
    if (this.waterFieldMode === "cinematic") {
      this.waterFieldMode = "depth";
      this.waterGridPrimitive?.setFieldMode("depth");
    }
    if (this.streetMode) this.exitStreetNavigation({ reason: "fallback", animate: false });
    else if (this.viewer) queueMicrotask(() => this.onStreetModeChange(false, { available: false, reason: "fallback" }));
    this.container.style.visibility = "hidden";
    this.canvas.hidden = false;
    this.drawFallback();
  }

  fallbackProjectionMetrics(width, height) {
    const scale = Math.min(width / 575, height / 335) * 0.92 * this.zoomScale;
    const centerX = width * 0.49;
    // Future's mobile controls occupy the lower viewport. Keep the ground
    // target above them for both construction picking and comparison.
    const centerY = height * (width <= 700 && this.mode === "future" ? 0.37 : 0.54);
    return { scale, centerX, centerY };
  }

  createFallbackProjection({ scale, centerX, centerY }) {
    return (x, y, z = 0) => [centerX + (x - y) * scale * 1.12,
      centerY + (x + y) * scale * 0.43 - z * scale * 1.4];
  }

  fallbackScreenToLocal(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const width = rect.width || this.canvas.clientWidth || this.container.clientWidth;
    const height = rect.height || this.canvas.clientHeight || this.container.clientHeight;
    if (!width || !height) return { x: 0, y: 0 };
    const { scale, centerX, centerY } = this.fallbackProjectionMetrics(width, height);
    const px = clientX - rect.left - centerX;
    const py = clientY - rect.top - centerY;
    const diff = px / (scale * 1.12);
    const sum = py / (scale * 0.43);
    return { x: (sum + diff) * 0.5, y: (sum - diff) * 0.5 };
  }

  handleFallbackPick(event) {
    if (!this.fallbackVisible) return;
    if (!this.pickArmed && this.mode === "future") {
      if (this.visualBuildingEdit.placementActive) {
        const { x, y } = this.fallbackScreenToLocal(event.clientX, event.clientY);
        this.onConstructionGroundPick({ eastM: x, northM: y });
      } else {
        const rect = this.canvas.getBoundingClientRect();
        const project = this.createFallbackProjection(this.fallbackProjectionMetrics(rect.width, rect.height));
        this.onEditableBuildingPick(pickFutureBuilding(this.buildings, this.visualBuildingEdit, project,
          event.clientX - rect.left, event.clientY - rect.top));
      }
      return;
    }
    const { x, y } = this.fallbackScreenToLocal(event.clientX, event.clientY);
    if (this.pickArmed) {
      if (Math.abs(x) > STUDY.extentM / 2 || Math.abs(y) > STUDY.extentM / 2) return;
      this.pickArmed = false;
      this.onPick({ x, y });
      return;
    }
    if (!this.sourcedSurfaceShown && this.result && (this.mode === "rainfall" || this.mode === "terrain")) {
      this.inspectSimulationAtLocal(x, y);
    }
  }

  drawFallback() {
    if (!this.fallbackVisible || !this.canvas || this.canvas.hidden) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = this.canvas.clientWidth || this.container.clientWidth;
    const height = this.canvas.clientHeight || this.container.clientHeight;
    if (!width || !height) return;
    if (this.canvas.width !== Math.round(width * ratio)) this.canvas.width = Math.round(width * ratio);
    if (this.canvas.height !== Math.round(height * ratio)) this.canvas.height = Math.round(height * ratio);
    const context = this.fallbackContext;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const gradient = context.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, "#13211c");
    gradient.addColorStop(0.55, "#28352f");
    gradient.addColorStop(1, "#101a17");
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);

    const metrics = this.fallbackProjectionMetrics(width, height);
    const { scale, centerX, centerY } = metrics;
    const project = this.createFallbackProjection(metrics);
    if (this.sourcedSurfaceShown) {
      const verticalShift = width < 700 ? height * 0.13 : 0;
      const projectRelief = (x, y, z) => [centerX + (x - y) * scale * 1.12,
        centerY - verticalShift + (x + y) * scale * 0.43 - z * scale * 1.4];
      paintSurfaceContext(context, this.sourcedSurfaceMesh, projectRelief, toLocal, this.surfaceSampleIndex);
      return;
    }
    const ground = [[-128, -128], [128, -128], [128, 128], [-128, 128]].map((point) => project(point[0], point[1]));
    context.beginPath();
    ground.forEach((point, index) => index ? context.lineTo(point[0], point[1]) : context.moveTo(point[0], point[1]));
    context.closePath();
    context.fillStyle = "rgba(111, 125, 108, .25)";
    context.fill();
    context.strokeStyle = "rgba(201,240,108,.6)";
    context.lineWidth = 1;
    context.stroke();

    if (this.mode === "terrain") {
      for (const cell of this.grid) {
        const corners = [[-4,-4], [4,-4], [4,4], [-4,4]];
        context.beginPath();
        corners.forEach(([dx, dy], i) => {
          const [px, py] = project(cell.x + dx, cell.y + dy);
          if (i === 0) context.moveTo(px, py);
          else context.lineTo(px, py);
        });
        context.closePath();
        const normalized = (cell.elevationM - 7.8) / 2.8;
        context.fillStyle = "hsla(" + (24 + Math.max(0, Math.min(1, normalized)) * 105) + ", 48%, 48%, .42)";
        context.fill();
      }
    }

    context.lineCap = "round";
    context.lineJoin = "round";
    const roadAlpha = this.mode === "underground" ? 0.28 : 0.92;
    for (const walk of this.streetscape.sidewalks) {
      const pts = walk.polygon.map((point) => project(point[0], point[1], 0.02));
      context.beginPath();
      pts.forEach((pt, idx) => (idx ? context.lineTo(pt[0], pt[1]) : context.moveTo(pt[0], pt[1])));
      context.closePath();
      context.fillStyle = colorWithAlpha(this.surfaceWetness.sidewalkHex, roadAlpha * 0.9);
      context.fill();
    }
    for (const road of this.streetscape.carriageways) {
      const pts = road.polygon.map((point) => project(point[0], point[1], 0.05));
      context.beginPath();
      pts.forEach((pt, idx) => (idx ? context.lineTo(pt[0], pt[1]) : context.moveTo(pt[0], pt[1])));
      context.closePath();
      context.fillStyle = colorWithAlpha(this.surfaceWetness.roadAsphaltHex, roadAlpha);
      context.fill();
      if (this.surfaceWetness.sheenAlpha > 0.02 && this.mode !== "underground") {
        context.strokeStyle = `rgba(120, 219, 208, ${(this.surfaceWetness.sheenAlpha * 0.7).toFixed(3)})`;
        context.lineWidth = 1.1;
        context.stroke();
      }
    }
    context.strokeStyle = this.mode === "underground" ? "rgba(223, 231, 223, .14)" : "rgba(223, 231, 223, .36)";
    context.lineWidth = 1.1;
    for (const dash of this.streetscape.laneMarkings) {
      const a = project(dash[0][0], dash[0][1], 0.12);
      const b = project(dash[1][0], dash[1][1], 0.12);
      context.beginPath();
      context.moveTo(a[0], a[1]);
      context.lineTo(b[0], b[1]);
      context.stroke();
    }
    context.strokeStyle = this.mode === "underground" ? "rgba(232, 239, 231, .16)" : "rgba(232, 239, 231, .45)";
    context.lineWidth = 1.8;
    for (const bar of this.streetscape.crosswalks) {
      const a = project(bar[0][0], bar[0][1], 0.12);
      const b = project(bar[1][0], bar[1][1], 0.12);
      context.beginPath();
      context.moveTo(a[0], a[1]);
      context.lineTo(b[0], b[1]);
      context.stroke();
    }
    // Paint the active result's own cell lattice above the roads. Drawing by
    // source pixels also supports result grids independent of the demo terrain.
    if (this.mode === "rainfall" && this.result) {
      const { columns, rows, originEastM, originNorthM, cellSizeM } = this.result.grid;
      const north = originNorthM + rows * cellSizeM;
      const [x0, y0] = project(originEastM, north);
      const [x1, y1] = project(originEastM + cellSizeM, north);
      const [x2, y2] = project(originEastM, north - cellSizeM);
      context.save();
      context.transform(x1 - x0, y1 - y0, x2 - x0, y2 - y0, x0, y0);
      context.imageSmoothingEnabled = false;
      context.drawImage(this.makeWaterCanvas(), 0, 0, columns, rows);
      context.restore();
      context.strokeStyle = "rgba(232, 255, 251, 0.85)";
      context.lineWidth = 1.4;
      for (const arrow of this.showsVelocityArrows() ? extractVelocityArrows(this.result, this.frameIndex) : []) {
        const start = project(arrow.startEastM, arrow.startNorthM, 0.14);
        const end = project(arrow.endEastM, arrow.endNorthM, 0.14);
        context.beginPath();
        context.moveTo(start[0], start[1]);
        context.lineTo(end[0], end[1]);
        if (this.waterFieldMode === "flow") {
          const dx = end[0] - start[0];
          const dy = end[1] - start[1];
          const length = Math.hypot(dx, dy);
          const scale = Math.min(0.48, 6 / length);
          const alongX = dx * scale;
          const alongY = dy * scale;
          context.moveTo(end[0] - alongX - alongY * 0.65, end[1] - alongY + alongX * 0.65);
          context.lineTo(end[0], end[1]);
          context.lineTo(end[0] - alongX + alongY * 0.65, end[1] - alongY - alongX * 0.65);
        }
        context.stroke();
      }
      if (this.flowTracers.active) {
        context.strokeStyle = "rgba(223, 252, 255, 0.62)";
        context.lineWidth = 1.1;
        context.beginPath();
        for (const tracer of this.flowTracers.trails()) {
          const [e0, n0] = tracer.trail[0];
          const p0 = project(e0, n0, 0.2);
          context.moveTo(p0[0], p0[1]);
          for (let point = 1; point < tracer.trail.length; point += 1) {
            const [e, n] = tracer.trail[point];
            const projected = project(e, n, 0.2);
            context.lineTo(projected[0], projected[1]);
          }
        }
        context.stroke();
      }
    }

    if (this.mode === "surface" || this.mode === "rainfall" || this.mode === "future") {
      for (const light of this.streetscape.streetlights) {
        const base = project(light.x, light.y, 0.1);
        const top = project(light.x, light.y, light.heightM);
        context.beginPath();
        context.moveTo(base[0], base[1]);
        context.lineTo(top[0], top[1]);
        context.strokeStyle = "rgba(154, 168, 160, .65)";
        context.lineWidth = 1.2;
        context.stroke();
        context.beginPath();
        context.arc(top[0], top[1], 1.7, 0, Math.PI * 2);
        context.fillStyle = this.environmentMode === "night" ? "#ffd89a" : "rgba(224, 235, 226, .6)";
        context.fill();
      }
      for (const tree of this.streetscape.trees) {
        const base = project(tree.x, tree.y, 0.1);
        const top = project(tree.x, tree.y, tree.canopyHeightM);
        context.beginPath();
        context.moveTo(base[0], base[1]);
        context.lineTo(top[0], top[1]);
        context.strokeStyle = "#5a4a3f";
        context.lineWidth = 1.6;
        context.stroke();
        context.beginPath();
        context.arc(top[0], top[1], Math.max(2.8, tree.canopyRadiusM * scale * 1.15), 0, Math.PI * 2);
        context.fillStyle = colorWithAlpha(tree.color, 0.88);
        context.fill();
      }
      for (const pose of sampleDecorativeVehiclePoses(this.streetscape, this.decorativeElapsedSec)) {
        const fx = Math.sin(pose.headingRad) * 1.9;
        const fy = Math.cos(pose.headingRad) * 1.9;
        const rx = fy * 0.45;
        const ry = -fx * 0.45;
        const corners = [
          [pose.x + fx + rx, pose.y + fy + ry],
          [pose.x + fx - rx, pose.y + fy - ry],
          [pose.x - fx - rx, pose.y - fy - ry],
          [pose.x - fx + rx, pose.y - fy + ry],
        ].map((pt) => project(pt[0], pt[1], 0.9));
        context.beginPath();
        corners.forEach((pt, idx) => (idx ? context.lineTo(pt[0], pt[1]) : context.moveTo(pt[0], pt[1])));
        context.closePath();
        context.fillStyle = pose.color;
        context.fill();
      }
    }

    if (this.focusTarget && this.mode !== "future") {
      const target = project(this.focusTarget.eastM, this.focusTarget.northM, 0.4);
      context.beginPath();
      context.arc(target[0], target[1], 8, 0, Math.PI * 2);
      context.strokeStyle = "#ffbc73";
      context.lineWidth = 2;
      context.stroke();
    }

    if (this.mode === "future") {
      this.fallbackConstructionPreviewRendered = paintFutureBuildings(context, this.buildings, this.visualBuildingEdit, project);
    } else if (!this.syntheticMassingVisible) {
      // Generated massing hidden by the viewer; mapped footprints draw with the imported layers.
    } else if (this.mode === "surface" || this.mode === "rainfall") {
      // Camera and geometry stay fixed during playback. Rebuild the transparent
      // architecture layer only when its pixel projection changes.
      const key = [width, height, ratio, this.zoomScale].join("/");
      if (this.architectureCanvas?.key !== key) {
        const canvas = document.createElement("canvas");
        canvas.width = this.canvas.width;
        canvas.height = this.canvas.height;
        const layer = canvas.getContext("2d");
        layer.setTransform(ratio, 0, 0, ratio, 0, 0);
        paintNeighborhoodArchitecture(layer, this.architecture, project);
        this.architectureCanvas = { key, canvas };
      }
      context.drawImage(this.architectureCanvas.canvas, 0, 0, width, height);
    } else {
      for (const building of this.buildings) {
        const x = building.x;
        const y = building.y;
        const w = building.widthM / 2;
        const l = building.lengthM / 2;
        const base = [[x - w, y - l], [x + w, y - l], [x + w, y + l], [x - w, y + l]].map((point) => project(point[0], point[1]));
        const top = [[x - w, y - l], [x + w, y - l], [x + w, y + l], [x - w, y + l]].map((point) => project(point[0], point[1], building.heightM));
        context.beginPath();
        context.moveTo(top[1][0], top[1][1]); context.lineTo(base[1][0], base[1][1]);
        context.lineTo(base[2][0], base[2][1]); context.lineTo(top[2][0], top[2][1]); context.closePath();
        context.fillStyle = "rgba(27, 39, 33, .94)";
        context.fill();
        context.beginPath();
        context.moveTo(top[2][0], top[2][1]); context.lineTo(base[2][0], base[2][1]);
        context.lineTo(base[3][0], base[3][1]); context.lineTo(top[3][0], top[3][1]); context.closePath();
        context.fillStyle = "rgba(47, 63, 53, .94)";
        context.fill();
        context.beginPath();
        top.forEach((point, index) => index ? context.lineTo(point[0], point[1]) : context.moveTo(point[0], point[1]));
        context.closePath();
        context.fillStyle = this.mode === "underground" ? "rgba(120, 143, 128, .25)" : building.color;
        context.strokeStyle = "rgba(212, 228, 204, .22)";
        context.lineWidth = 0.7;
        context.fill();
        context.stroke();
      }
    }

    for (const layer of this.importedLayers) {
      if (!layer.show) continue;
      for (const feature of layer.geojson.features) {
        const { style, baseHeightM, topHeightM } = importedFeatureAppearance(layer, feature, {
          showReconstruction: this.mode === "surface",
        });
        paintImportedGeometry(context, feature.geometry, project, style, baseHeightM, topHeightM);
      }
    }

    if (this.mode === "underground") {
      for (const asset of SYNTHETIC_UTILITIES) {
        const depthM = (asset.depthTopM + asset.depthBottomM) / 2;
        context.beginPath();
        asset.coordinates.forEach((point, index) => {
          const projected = project(point[0], point[1], -depthM);
          if (index) context.lineTo(projected[0], projected[1]); else context.moveTo(projected[0], projected[1]);
        });
        context.strokeStyle = asset.color;
        context.lineWidth = 2.3;
        context.shadowBlur = 8;
        context.shadowColor = asset.color;
        context.stroke();
        context.shadowBlur = 0;
      }
      for (const drain of this.drains) {
        const point = project(drain.x, drain.y, 2);
        const style = this.drainMarkerStyle(drain.kind);
        context.beginPath();
        context.arc(point[0], point[1], style.radius, 0, Math.PI * 2);
        context.fillStyle = style.color;
        context.fill();
      }
    }

    if (this.fallbackExcavation && this.mode !== "future") {
      const item = this.fallbackExcavation;
      const geometry = createExcavationCutaway(item);
      const projectRing = (ring) => ring.map(([east, north, height = 0]) => project(east, north, height));
      const top = projectRing(geometry.footprint);
      const floor = projectRing(geometry.floor);
      const color = item.status === "potential-conflict" ? "#ff896e" : item.status === "nearby" ? "#ffc274" : "#c9f06c";
      geometry.walls.forEach((wall, index) => {
        const points = projectRing(wall);
        context.beginPath();
        points.forEach((point, pointIndex) => pointIndex ? context.lineTo(point[0], point[1]) : context.moveTo(point[0], point[1]));
        context.closePath();
        context.fillStyle = index % 2 ? "rgba(24, 38, 32, .88)" : color;
        context.globalAlpha = index % 2 ? 0.92 : 0.54;
        context.fill();
        context.globalAlpha = 1;
        context.strokeStyle = color;
        context.lineWidth = 1;
        context.stroke();
      });
      context.beginPath();
      floor.forEach((point, index) => index ? context.lineTo(point[0], point[1]) : context.moveTo(point[0], point[1]));
      context.closePath();
      context.fillStyle = "rgba(12, 18, 16, .96)";
      context.fill();
      context.strokeStyle = color;
      context.lineWidth = 1.2;
      context.stroke();
      for (const trace of createExcavationAssetTraces(item.directAssets || [], item)) {
        const points = trace.coordinates.map(([east, north]) => project(east, north, -trace.depthM));
        context.beginPath();
        if (points.length === 1) {
          context.arc(points[0][0], points[0][1], 4, 0, Math.PI * 2);
          context.fillStyle = trace.color;
          context.fill();
          context.strokeStyle = "#ff896e";
          context.lineWidth = 2;
          context.stroke();
        } else {
          points.forEach((point, index) => index ? context.lineTo(point[0], point[1]) : context.moveTo(point[0], point[1]));
          context.strokeStyle = "#ff896e";
          context.lineWidth = 4;
          context.shadowBlur = 6;
          context.shadowColor = trace.color;
          context.stroke();
          context.shadowBlur = 0;
          context.lineWidth = 1.5;
          context.strokeStyle = trace.color;
          context.stroke();
        }
      }
      context.beginPath();
      top.forEach((point, index) => index ? context.lineTo(point[0], point[1]) : context.moveTo(point[0], point[1]));
      context.closePath();
      context.strokeStyle = color;
      context.lineWidth = 2.2;
      context.stroke();
    }

    if (this.trenchStart && this.mode !== "future") {
      const [px, py] = project(this.trenchStart.x, this.trenchStart.y, 0.14);
      context.beginPath();
      context.arc(px, py, 5, 0, 2 * Math.PI);
      context.fillStyle = "#ffbc73";
      context.strokeStyle = "#352a1e";
      context.lineWidth = 2;
      context.fill();
      context.stroke();
    }

    const vignette = context.createRadialGradient(width * 0.5, height * 0.5, Math.min(width, height) * 0.22, width * 0.5, height * 0.5, Math.max(width, height) * 0.72);
    vignette.addColorStop(0, "rgba(0,0,0,0)");
    vignette.addColorStop(1, "rgba(2,7,6,.54)");
    if (this.fallbackNightFactor > 0) {
      context.save();
      context.globalCompositeOperation = "multiply";
      context.fillStyle = `rgba(12, 20, 42, ${Math.min(0.72, this.fallbackNightFactor * 0.72)})`;
      context.fillRect(0, 0, width, height);
      context.restore();
    }
    context.fillStyle = vignette;
    context.fillRect(0, 0, width, height);
  }

  zoom(direction) {
    if (this.viewer && !this.fallbackVisible) {
      const factor = direction > 0 ? 0.72 : 1.38;
      this.viewer.camera.zoomIn(this.viewer.camera.positionCartographic.height * (1 - factor));
      this.viewer.scene.requestRender();
    } else {
      this.zoomScale = Math.max(0.65, Math.min(2.2, this.zoomScale * (direction > 0 ? 1.16 : 0.86)));
      this.drawFallback();
    }
  }

  resetView() {
    if (this.streetMode) this.exitStreetNavigation({ reason: "reset", animate: false });
    if (this.viewer && !this.fallbackVisible) {
      this.flyToOverview(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0 : 1.2);
    }
    this.zoomScale = 1;
    this.drawFallback();
  }

  resize() {
    if (this.viewer) this.viewer.resize();
    this.drawFallback();
  }

  destroy() {
    this.stopFlowTracerLoop();
    this.removeFlowTracerCollection();
    this.destroyVisualBuildingEditRenderer();
    if (this.decorativeTrafficTimer) {
      clearInterval(this.decorativeTrafficTimer);
      this.decorativeTrafficTimer = null;
    }
    if (this.streetMode) this.exitStreetNavigation({ reason: "destroy", animate: false });
    if (this.environmentFrameHandle !== null) cancelAnimationFrame(this.environmentFrameHandle);
    this.environmentFrameHandle = null;
    this.resizeObserver.disconnect();
    this.waterGridPrimitive?.destroy();
    this.comparisonBaseline = null;
    this.comparisonBranch = null;
    this.comparisonDelta = null;
    this.renderMetrics?.destroy();
    if (window.__urbanTwinRenderMetrics === this.renderMetrics) delete window.__urbanTwinRenderMetrics;
    this.renderMetrics = null;
    window.removeEventListener("keydown", this.handleStreetKeyDown);
    window.removeEventListener("keyup", this.handleStreetKeyUp);
    window.removeEventListener("blur", this.handleStreetBlur);
    window.removeEventListener("mousemove", this.handleStreetMouseMove);
    document.removeEventListener("pointerlockchange", this.handlePointerLockChange);
    if (this.viewer) this.viewer.canvas.removeEventListener("click", this.handleStreetCanvasClick);
    if (this.pickHandler) this.pickHandler.destroy();
    if (this.viewer) this.viewer.destroy();
  }
}
