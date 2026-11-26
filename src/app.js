import {
  ASSET_PROVENANCE,
  RAINFALL_PATTERNS,
  STUDY,
  SYNTHETIC_UTILITIES,
  checkExcavation,
  createSyntheticDrains,
  createSyntheticGrid,
  formatDepth,
} from "./model.js";
import { MapScene } from "./map-scene.js";
import { runRainfallScenario as executeRainfallScenario } from "./scenario.js";
import { exportScenarioBundle, importScenarioBundle, MAX_SCENARIO_BUNDLE_CHARS } from "./scenario-bundle.js";
import { addImportedScenarioSet, deleteScenarioSet, listScenarioSets, saveScenarioSet } from "./scenario-store.js";
import { createSyntheticRenderResult } from "./simulation-result.js";
import { GEOJSON_IMPORT_LIMITS, parseGeoJsonImport } from "./geospatial-import.js";
import { OSM_IMPORT_LIMITS, parseOsmXmlImport } from "./osm-import.js";

const $ = (selector) => document.querySelector(selector);
const grid = createSyntheticGrid();
const state = {
  mode: "surface",
  resultSet: null,
  activeScenario: "baseline",
  selectedLocation: { x: 0, y: 0 },
  isPicking: false,
  trialDrains: false,
  playing: false,
  playTimer: null,
  currentResult: null,
  currentRunRecord: null,
};

const elements = {
  scenarioTitle: $(".scenario-title-row h2"),
  scenarioType: $(".scenario-type"),
  scenarioIndex: $(".scenario-index"),
  scenarioState: $("#scenarioState"),
  scenarioFooterText: $("#scenarioFooterText"),
  compareButton: $("#compareButton"),
  compareButtonText: $("#compareButtonText"),
  modeNote: $("#modeNote"),
  timelineTitle: $("#timelineTitle"),
  clockReadout: $("#clockReadout"),
  timelineEnd: $("#timelineEnd"),
  timeSlider: $("#timeSlider"),
  rainfallSummary: $("#rainfallSummary"),
  stepReadout: $("#stepReadout"),
  playButton: $("#playButton"),
  rainTotal: $("#rainTotal"),
  rainDuration: $("#rainDuration"),
  rainPattern: $("#rainPattern"),
  intensityPreview: $("#intensityPreview"),
  drainToggle: $("#drainToggle"),
  pickLocationText: $("#pickLocationText"),
  excavationResult: $("#excavationResult"),
  comparisonRow: $("#comparisonRow"),
};

const dialogs = {
  geoJson: $("#geoJsonDialog"),
  excavation: $("#excavationDialog"),
  rainfall: $("#rainfallDialog"),
  report: $("#reportDialog"),
  about: $("#aboutDialog"),
  history: $("#historyDialog"),
};

let scene;

function openDialog(dialog) {
  if (!dialog.open) dialog.showModal();
}

function closeDialog(dialog) {
  if (dialog.open) dialog.close();
}

function downloadText(filename, content, mimeType = "application/json") {
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function drainsFromRunRecord(runRecord) {
  return runRecord.manifest.inputs.drainage.inlets.map((inlet) => ({
    id: inlet.id,
    kind: inlet.kind,
    x: inlet.local_position_m.east,
    y: inlet.local_position_m.north,
    capacityM3s: inlet.capacity_m3_per_s,
    provenance: { ...inlet.provenance },
  }));
}

function showRunInScene(runRecord, frameIndex = runRecord.output.steps) {
  scene.setDrains(drainsFromRunRecord(runRecord));
  scene.setSimulationResult(createSyntheticRenderResult(runRecord.output, runRecord.manifest));
  scene.setFrame(frameIndex);
}

function updateScenarioPanel() {
  const hasBranch = Boolean(state.resultSet && state.resultSet.branch);
  const viewingBranch = hasBranch && state.activeScenario === "branch";
  elements.scenarioTitle.textContent = viewingBranch ? "Trial drains · 02" : "Current conditions";
  elements.scenarioType.textContent = viewingBranch ? "VIRTUAL MITIGATION" : "BASELINE SNAPSHOT";
  elements.scenarioIndex.innerHTML = hasBranch ? "0" + (viewingBranch ? "2" : "1") + " <i>/</i> 02" : "01 <i>/</i> 01";
  elements.scenarioState.textContent = viewingBranch ? "MITIGATION BRANCH" : "BASELINE";
  elements.scenarioFooterText.textContent = viewingBranch ? "Two virtual drains · original preserved" : "Original city state preserved";
  elements.compareButton.hidden = !hasBranch;
  elements.compareButtonText.textContent = viewingBranch ? "Show baseline" : "Show trial drains";
  $("#runIdentifier").textContent = state.currentRunRecord
    ? state.currentRunRecord.manifest.runId.slice(-8).toUpperCase()
    : "NO RUN";
}

function makeHistoryItem(record) {
  const item = document.createElement("article");
  item.className = "history-item";
  const copy = document.createElement("div");
  copy.className = "history-copy";
  const heading = document.createElement("b");
  heading.textContent = record.branch ? "Baseline + virtual drain branch" : record.baseline.manifest.scenarioName;
  const details = document.createElement("small");
  const rain = record.baseline.manifest.inputs.rainfall;
  const patternLabel = RAINFALL_PATTERNS[rain.temporal_pattern]?.label || rain.temporal_pattern;
  details.textContent = new Date(record.createdAt).toLocaleString("en-IN") + " · " + rain.total_mm + " mm · " + patternLabel + " · " + rain.duration_hours + " h";
  const runId = document.createElement("code");
  runId.textContent = "RUN " + record.baselineRunId;
  copy.append(heading, details, runId);

  const loadButton = document.createElement("button");
  loadButton.type = "button";
  loadButton.className = "history-load";
  loadButton.textContent = "Load";
  loadButton.addEventListener("click", () => loadHistoryRecord(record));

  const deleteButton = document.createElement("button");
  deleteButton.type = "button";
  deleteButton.className = "history-delete";
  deleteButton.textContent = "Delete";
  deleteButton.setAttribute("aria-label", "Delete saved run " + record.baselineRunId);
  deleteButton.addEventListener("click", async () => {
    deleteButton.disabled = true;
    try {
      await deleteScenarioSet(record.baselineRunId);
      await refreshScenarioHistory();
    } catch (error) {
      $("#historyStatus").textContent = error instanceof Error ? error.message : "Could not delete the saved run.";
      deleteButton.disabled = false;
    }
  });
  const exportButton = document.createElement("button");
  exportButton.type = "button";
  exportButton.className = "history-export";
  exportButton.textContent = "Export";
  exportButton.addEventListener("click", async () => {
    exportButton.disabled = true;
    exportButton.textContent = "Checking…";
    try {
      const bundle = await exportScenarioBundle(record);
      downloadText("urban-scenario-" + record.baselineRunId.slice(-8) + ".json", bundle);
      $("#historyStatus").textContent = "Bundle exported after replaying its synthetic model inputs.";
    } catch (error) {
      $("#historyStatus").textContent = error instanceof Error ? error.message : "Could not export the scenario bundle.";
    } finally {
      exportButton.disabled = false;
      exportButton.textContent = "Export";
    }
  });
  item.append(copy, loadButton, exportButton, deleteButton);
  return item;
}

async function refreshScenarioHistory() {
  const list = $("#historyList");
  const status = $("#historyStatus");
  list.replaceChildren();
  try {
    const records = await listScenarioSets();
    $("#historyCount").textContent = String(records.length);
    status.textContent = records.length + (records.length === 1 ? " saved run in this browser" : " saved runs in this browser");
    if (!records.length) {
      const empty = document.createElement("div");
      empty.className = "history-empty";
      empty.textContent = "No runs saved yet. Run a rainfall scenario and it will appear here.";
      list.append(empty);
      return records;
    }
    for (const record of records) list.append(makeHistoryItem(record));
    return records;
  } catch (error) {
    $("#historyCount").textContent = "0";
    status.textContent = error instanceof Error ? error.message : "Local history is unavailable in this browser.";
    const empty = document.createElement("div");
    empty.className = "history-empty";
    empty.textContent = "This browser could not open local scenario storage. You can still run and export a scenario.";
    list.append(empty);
    return [];
  }
}

function renderImportedGeoJsonLayers() {
  const list = $("#geoJsonLayerList");
  list.replaceChildren();
  const layers = scene.getImportedLayers();
  const activeCredits = layers.filter((layer) => layer.show).map((layer) => (
    `${layer.metadata.layerName}: ${layer.metadata.attribution} (${layer.metadata.license})`
  ));
  const importedAttribution = $("#importedAttribution");
  importedAttribution.textContent = activeCredits.length ? ` · Imported: ${activeCredits.join("; ")}` : "";
  $("#mapAttribution").title = activeCredits.join("\n") || "Base imagery is shown for geographic context only.";
  for (const layer of layers) {
    const item = document.createElement("div");
    item.className = "geojson-layer-item";
    const details = document.createElement("div");
    const title = document.createElement("b");
    title.textContent = layer.metadata.layerName;
    const provenance = document.createElement("small");
    provenance.textContent = `${layer.featureCount} features · ${layer.metadata.sourceName} · ${layer.metadata.license} · ${layer.metadata.attribution} · UNVERIFIED`;
    details.append(title, provenance);

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.textContent = layer.show ? "Hide" : "Show";
    toggle.setAttribute("aria-label", `${layer.show ? "Hide" : "Show"} ${layer.metadata.layerName}`);
    toggle.addEventListener("click", () => {
      scene.setImportedLayerVisible(layer.id, !layer.show);
      renderImportedGeoJsonLayers();
    });

    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Remove";
    remove.setAttribute("aria-label", `Remove ${layer.metadata.layerName}`);
    remove.addEventListener("click", () => {
      scene.removeImportedLayer(layer.id);
      renderImportedGeoJsonLayers();
    });
    item.append(details, toggle, remove);
    list.append(item);
  }
}

function loadHistoryRecord(record) {
  state.resultSet = { baseline: record.baseline, branch: record.branch || null };
  state.activeScenario = record.branch && record.activeScenario === "branch" ? "branch" : "baseline";
  state.currentRunRecord = state.resultSet[state.activeScenario];
  state.currentResult = state.currentRunRecord.output;
  showRunInScene(state.currentRunRecord);
  updateMode("rainfall", { skipDialog: true });
  updateScenarioPanel();
  updateTimeline(state.currentResult.steps);
  setReport(state.resultSet.baseline, state.resultSet.branch);
  closeDialog(dialogs.history);
}

function updateMode(mode, options = {}) {
  state.mode = mode;
  document.querySelectorAll(".mode-button").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.mode === mode);
  });
  const notes = {
    surface: "Surface view · synthetic building massing",
    underground: "X-ray · diagram lines float above ground; depth is not to scale",
    terrain: "Elevation · synthetic 8 m grid; no surveyed DEM",
    rainfall: "Surface water · coarse 5 minute screening model",
  };
  elements.modeNote.textContent = notes[mode];
  scene.setMode(mode);
  if (mode === "rainfall" && !state.currentResult && !options.skipDialog) openDialog(dialogs.rainfall);
}

function formatClock(minute) {
  const hours = Math.floor(minute / 60);
  const minutes = minute % 60;
  return String(hours).padStart(2, "0") + ":" + String(minutes).padStart(2, "0");
}

function updateTimeline(frameIndex) {
  const result = state.currentResult;
  if (!result) {
    elements.clockReadout.textContent = "00:00";
    elements.stepReadout.textContent = "— / —";
    elements.timeSlider.disabled = true;
    elements.timeSlider.max = "36";
    elements.timeSlider.value = "0";
    elements.timeSlider.style.background = "linear-gradient(90deg, rgba(225,239,225,.2) 0%, rgba(225,239,225,.2) 100%)";
    elements.timelineEnd.textContent = "T+03H";
    elements.timelineTitle.textContent = "Ready to simulate";
    elements.rainfallSummary.textContent = "No active simulation";
    return;
  }

  const index = Math.max(0, Math.min(result.steps, frameIndex));
  const minute = result.frames[index].minute;
  const progress = result.steps ? index / result.steps * 100 : 0;
  elements.timeSlider.disabled = false;
  elements.timeSlider.max = String(result.steps);
  elements.timeSlider.value = String(index);
  elements.timeSlider.style.background = "linear-gradient(90deg, var(--acid) " + progress + "%, rgba(225,239,225,.2) " + progress + "%)";
  elements.clockReadout.textContent = formatClock(minute);
  elements.stepReadout.textContent = String(index).padStart(2, "0") + " / " + String(result.steps).padStart(2, "0") + " STEPS";
  const durationLabel = Number.isInteger(result.durationHours)
    ? String(result.durationHours).padStart(2, "0") + "H"
    : result.durationHours < 1
      ? String(Math.round(result.durationHours * 60)).padStart(2, "0") + "M"
      : result.durationHours.toFixed(1) + "H";
  elements.timelineEnd.textContent = "T+" + durationLabel;
  elements.timelineTitle.textContent = "Rainfall screening · peak " + formatDepth(result.metrics.peakDepthM);
  const patternLabel = RAINFALL_PATTERNS[result.rainfallPattern]?.label || "Custom pattern";
  elements.rainfallSummary.textContent = result.rainfallMm + " mm · " + patternLabel + " · " + result.durationHours + " h · " + result.metrics.drainCount + " synthetic inlets";
}

function formatArea(areaM2) {
  if (areaM2 >= 10000) return (areaM2 / 10000).toFixed(2) + " ha";
  return Math.round(areaM2) + " m²";
}

function setReport(baseline, branch) {
  const displayed = branch || baseline;
  const result = displayed.output;
  $("#reportPeak").textContent = formatDepth(result.metrics.peakDepthM);
  $("#reportArea").textContent = formatArea(result.metrics.peakAffectedAreaM2);
  $("#reportStored").textContent = Math.round(result.metrics.storedVolumeM3).toLocaleString("en-IN") + " m³";
  $("#reportRunId").textContent = displayed.manifest.runId;
  $("#reportParentId").textContent = displayed.manifest.parentRunId || "— baseline —";
  const error = Math.abs(result.metrics.massBalanceErrorM3);
  $("#reportBalance").textContent = error < 0.01 ? "CLOSED · " + error.toFixed(4) + " m³ error" : "CHECK · " + error.toFixed(2) + " m³ residual";
  if (branch) {
    const depthChange = (branch.output.metrics.peakDepthM - baseline.output.metrics.peakDepthM) * 100;
    const storageChange = branch.output.metrics.storedVolumeM3 - baseline.output.metrics.storedVolumeM3;
    const sign = (value) => value > 0 ? "+" : "";
    $("#reportDelta").textContent = sign(depthChange) + depthChange.toFixed(1) + " cm peak · " + sign(storageChange) + Math.round(storageChange).toLocaleString("en-IN") + " m³ retained";
    elements.comparisonRow.hidden = false;
  } else {
    elements.comparisonRow.hidden = true;
  }
}

async function runRainfallScenario() {
  const rainfallMm = Number(elements.rainTotal.value);
  const durationHours = Number(elements.rainDuration.value);
  if (!Number.isFinite(rainfallMm) || rainfallMm < 0 || rainfallMm > 500 || !Number.isFinite(durationHours) || durationHours <= 0 || durationHours > 24) {
    elements.intensityPreview.textContent = "Enter valid event values";
    return;
  }
  const runButton = $("#runRain");
  runButton.disabled = true;
  runButton.textContent = "Building run manifest…";
  try {
    const baseline = await executeRainfallScenario({
      scenarioName: "Baseline rainfall",
      rainfallMm,
      durationHours,
      rainfallPattern: elements.rainPattern.value,
      hyetographWeights: RAINFALL_PATTERNS[elements.rainPattern.value].weights,
      cells: grid,
      drains: createSyntheticDrains(false),
    });
    const branch = state.trialDrains
      ? await executeRainfallScenario({
        scenarioName: "Two virtual drains",
        parentRunId: baseline.manifest.runId,
        rainfallMm,
        durationHours,
        rainfallPattern: elements.rainPattern.value,
        hyetographWeights: RAINFALL_PATTERNS[elements.rainPattern.value].weights,
        cells: grid,
        drains: createSyntheticDrains(true),
        changes: [{ type: "add_virtual_drains", count: 2, provenance_status: "synthetic" }],
      })
      : null;
    state.resultSet = { baseline, branch };
    state.activeScenario = branch ? "branch" : "baseline";
    state.currentRunRecord = branch || baseline;
    state.currentResult = state.currentRunRecord.output;
    const visibleDrains = createSyntheticDrains(Boolean(branch));
    scene.setDrains(visibleDrains);
    scene.setSimulationResult(createSyntheticRenderResult(state.currentResult, state.currentRunRecord.manifest));
    scene.setFrame(state.currentResult.steps);
    scene.setMode("rainfall");
    updateMode("rainfall", { skipDialog: true });
    updateScenarioPanel();
    updateTimeline(state.currentResult.steps);
    setReport(baseline, branch);
    try {
      await saveScenarioSet(state.resultSet, state.activeScenario);
      await refreshScenarioHistory();
      elements.scenarioFooterText.textContent = "Run saved locally · original preserved";
    } catch (error) {
      elements.scenarioFooterText.textContent = "Run calculated · local save unavailable";
      $("#openHistory").title = error instanceof Error ? error.message : "Could not save this run locally.";
    }
    closeDialog(dialogs.rainfall);
    openDialog(dialogs.report);
  } catch (error) {
    elements.intensityPreview.textContent = error instanceof Error ? error.message : "Unable to build this run.";
  } finally {
    runButton.disabled = false;
    runButton.innerHTML = "Run scenario <span>→</span>";
  }
}

function compareBranch() {
  if (!state.resultSet || !state.resultSet.branch) return;
  state.activeScenario = state.activeScenario === "branch" ? "baseline" : "branch";
  state.currentRunRecord = state.resultSet[state.activeScenario];
  state.currentResult = state.currentRunRecord.output;
  showRunInScene(state.currentRunRecord, Number(elements.timeSlider.value));
  updateScenarioPanel();
  updateTimeline(Math.min(Number(elements.timeSlider.value), state.currentResult.steps));
  const currentFrame = Number(elements.timeSlider.value);
  scene.setFrame(currentFrame);
}

function updateRainIntensity() {
  const rainfall = Number(elements.rainTotal.value);
  const duration = Number(elements.rainDuration.value);
  const intensity = duration > 0 ? rainfall / duration : 0;
  elements.intensityPreview.innerHTML = Number.isFinite(intensity)
    ? intensity.toFixed(1) + " <i>mm / h</i>"
    : "—";
  const weights = RAINFALL_PATTERNS[elements.rainPattern.value]?.weights || RAINFALL_PATTERNS.uniform.weights;
  const peak = Math.max(...weights, 1);
  document.querySelectorAll(".rain-bars i").forEach((bar, index) => {
    const weight = weights[index] || 0;
    bar.style.height = (4 + 20 * weight / peak) + "px";
    bar.setAttribute("aria-label", "Interval " + (index + 1) + ": " + Math.round(weight / weights.reduce((sum, item) => sum + item, 0) * 100) + " percent of event total");
  });
}

function runExcavationCheck() {
  const form = $("#excavationForm");
  const values = new FormData(form);
  const dimensions = {
    x: state.selectedLocation.x,
    y: state.selectedLocation.y,
    lengthM: Number(values.get("length")),
    widthM: Number(values.get("width")),
    depthM: Number(values.get("depth")),
    angleDeg: Number(values.get("angle")),
  };
  if (Object.values(dimensions).some((value) => !Number.isFinite(value))
      || dimensions.lengthM <= 0 || dimensions.lengthM > 80
      || dimensions.widthM <= 0 || dimensions.widthM > 12
      || dimensions.depthM <= 0 || dimensions.depthM > 8
      || dimensions.angleDeg < -180 || dimensions.angleDeg > 180) {
    elements.excavationResult.textContent = "Enter valid positive excavation dimensions.";
    return;
  }
  const result = checkExcavation(dimensions);
  const box = elements.excavationResult;
  box.className = "result-box";
  if (result.status === "potential-conflict") {
    box.classList.add("is-warning");
    const details = result.direct.map((asset) => asset.name + " (top " + asset.depthTopM.toFixed(2) + " m below grade)").join("; ");
    box.innerHTML = "<span class=\"result-glyph\">!</span><span><b>Potential overlap in synthetic records:</b> " + details + ". Field verification is required.</span>";
  } else if (result.status === "nearby") {
    box.classList.add("is-warning");
    const details = result.nearby.map((asset) => asset.name).join(", ");
    box.innerHTML = "<span class=\"result-glyph\">!</span><span>Within about 2 m of a synthetic line: " + details + ". Model geometry is coarse.</span>";
  } else {
    box.classList.add("is-clear");
    box.innerHTML = "<span class=\"result-glyph\">✓</span><span>No crossing found in the synthetic lines checked. This does not establish that excavation is safe.</span>";
  }
  scene.showExcavation({ ...dimensions, status: result.status, directAssets: result.direct });
}

function exportSummary() {
  if (!state.resultSet) return;
  const baselineRun = state.resultSet.baseline;
  const branchRun = state.resultSet.branch;
  const baseline = baselineRun.output;
  const branch = branchRun ? branchRun.output : null;
  const report = {
    title: "Urban scenario prototype · rainfall screening summary",
    generatedAt: new Date().toISOString(),
    runManifests: {
      baseline: baselineRun.manifest,
      branch: branchRun ? branchRun.manifest : null,
    },
    study: {
      locationContext: STUDY.coordinateNote,
      centerApproximate: { latitude: STUDY.centerLat, longitude: STUDY.centerLon },
      grid: STUDY.cols + " x " + STUDY.rows,
      cellSizeM: STUDY.cellSizeM,
      inputProvenance: ASSET_PROVENANCE,
    },
    rainfall: {
      totalMm: baseline.rainfallMm,
      durationHours: baseline.durationHours,
      meanIntensityMmHr: baseline.intensityMmHr,
      temporalPattern: baseline.rainfallPattern,
      hyetographWeights: baseline.hyetographWeights,
    },
    calculationModel: baseline.model,
    baseline: baseline.metrics,
    trialDrains: branch ? branch.metrics : null,
    activeView: state.activeScenario,
    limitations: [
      baseline.model.name + "; not a calibrated hydrodynamic model.",
      baseline.model.flow,
      baseline.model.drainage,
      baseline.model.infiltration,
      "Synthetic drainage drawing and infrastructure assets only; no authorized municipal measurements are included.",
      "Not engineering approval, flood forecast, or excavation clearance.",
    ],
  };
  downloadText("synthetic-rainfall-screening-summary.json", JSON.stringify(report, null, 2));
}

async function exportCurrentScenarioBundle() {
  if (!state.resultSet) return;
  const record = {
    baselineRunId: state.resultSet.baseline.manifest.runId,
    activeScenario: state.activeScenario,
    baseline: state.resultSet.baseline,
    branch: state.resultSet.branch,
  };
  const bundle = await exportScenarioBundle(record);
  downloadText("urban-scenario-" + record.baselineRunId.slice(-8) + ".json", bundle);
}

function handleMapPick(location) {
  state.selectedLocation = location;
  elements.pickLocationText.textContent = "Local offset: " + location.x.toFixed(1) + " m east, " + location.y.toFixed(1) + " m north";
  elements.modeNote.textContent = "Location selected · " + location.x.toFixed(0) + " m E / " + location.y.toFixed(0) + " m N";
  if (state.isPicking) {
    state.isPicking = false;
    openDialog(dialogs.excavation);
  }
}

scene = new MapScene({
  container: $("#cesiumContainer"),
  canvas: $("#fallbackCanvas"),
  errorBanner: $("#cesiumError"),
  grid,
  onPick: handleMapPick,
  onStreetModeChange: (active, details = {}) => {
    const button = $("#streetMode");
    button.setAttribute("aria-pressed", String(active));
    button.textContent = active ? "EXIT" : "1P";
    button.setAttribute("aria-label", active ? "Exit street-level exploration" : "Enter street-level exploration");
    button.title = active ? "Exit street-level exploration · Escape" : "Street-level exploration · W A S D · click map for mouse look";
    button.disabled = !details.available;
    document.body.classList.toggle("is-street-mode", active);
    if (active) {
      if (state.isPicking) {
        state.isPicking = false;
        scene.cancelPick();
      }
      elements.modeNote.textContent = details.reason === "pointer-lock-denied"
        ? "Street view · mouse look unavailable; use WASD and arrow keys"
        : "Street view · WASD move · Shift run · click for mouse look · Escape exit · synthetic ground, no collision";
    } else if (state.mode) {
      updateMode(state.mode, { skipDialog: true });
    }
  },
});
$("#streetMode").disabled = !scene.streetNavigationAvailable;
$("#streetMode").title = scene.streetNavigationAvailable
  ? "Street-level exploration · W A S D · click map for mouse look"
  : "Street-level exploration requires the Cesium renderer";
scene.setDrains(createSyntheticDrains(false));
scene.setMode("surface");
updateScenarioPanel();
updateTimeline(0);
updateRainIntensity();
refreshScenarioHistory();

document.querySelectorAll(".mode-button").forEach((button) => {
  button.addEventListener("click", () => updateMode(button.dataset.mode));
});

$("#excavateButton").addEventListener("click", () => openDialog(dialogs.excavation));
$("#rainButton").addEventListener("click", () => openDialog(dialogs.rainfall));
$("#aboutButton").addEventListener("click", () => openDialog(dialogs.about));
$("#importGeoJsonButton").addEventListener("click", () => openDialog(dialogs.geoJson));
$("#chooseGeoJsonButton").addEventListener("click", () => $("#geoJsonFile").click());
$("#cancelGeoJson").addEventListener("click", () => closeDialog(dialogs.geoJson));
$("#geoJsonFile").addEventListener("change", (event) => {
  const file = event.currentTarget.files?.[0];
  $("#geoJsonFileName").textContent = file ? file.name : "No file selected";
  if (file) {
    const format = /\.(?:osm|xml)$/i.test(file.name) ? "OSM XML 0.6" : "GeoJSON";
    $("#geoJsonStatus").textContent = `${(file.size / 1024).toFixed(1)} KB · detected as ${format} · input limits apply`;
  }
});
$("#addGeoJsonLayer").addEventListener("click", async () => {
  const file = $("#geoJsonFile").files?.[0];
  const button = $("#addGeoJsonLayer");
  const status = $("#geoJsonStatus");
  if (!file) {
    status.textContent = "Choose a GeoJSON or OSM XML file first.";
    return;
  }
  button.disabled = true;
  button.textContent = "Validating…";
  status.textContent = "Checking coordinates, geometry, size, and provenance fields…";
  try {
    const maximumCharacters = Math.max(GEOJSON_IMPORT_LIMITS.maxCharacters, OSM_IMPORT_LIMITS.maxCharacters);
    if (file.size > maximumCharacters) {
      throw new RangeError(`Selected file exceeds the ${maximumCharacters} byte import limit.`);
    }
    const sourceText = await file.text();
    const isOsm = /\.(?:osm|xml)$/i.test(file.name) || /^\s*(?:<\?xml[^?]*\?>\s*)?<osm\b/i.test(sourceText);
    const parsed = isOsm
      ? parseOsmXmlImport(sourceText, {
        layerName: $("#geoJsonLayerName").value || file.name,
        sourceName: $("#geoJsonSourceName").value || "OpenStreetMap",
        license: $("#geoJsonLicense").value || "Open Database License 1.0 (ODbL)",
        attribution: $("#geoJsonAttribution").value || "© OpenStreetMap contributors",
        sourceDate: $("#geoJsonSourceDate").value || null,
      }, file.name)
      : parseGeoJsonImport(sourceText, {
        layerName: $("#geoJsonLayerName").value || file.name,
        sourceName: $("#geoJsonSourceName").value || file.name,
        license: $("#geoJsonLicense").value || "Unspecified · review required",
        attribution: $("#geoJsonAttribution").value || $("#geoJsonSourceName").value || file.name,
        sourceDate: $("#geoJsonSourceDate").value || null,
      }, file.name);
    const layer = await scene.addGeoJsonLayer(parsed);
    renderImportedGeoJsonLayers();
    const conversionWarnings = parsed.conversionSummary?.warnings || [];
    const warningText = conversionWarnings.length ? ` Conversion notes: ${conversionWarnings.join(" ")}` : "";
    const heightSummary = parsed.conversionSummary
      ? ` ${parsed.conversionSummary.heightTaggedBuildings} building footprints use explicit OSM height tags; ${parsed.conversionSummary.buildingFootprintsWithoutHeight} have no tagged height and remain flat. No heights are inferred.`
      : "";
    status.textContent = `Loaded ${layer.featureCount} features for this browser session. Source and rights details remain unverified.${heightSummary}${warningText}`;
    $("#geoJsonFile").value = "";
    $("#geoJsonFileName").textContent = "No file selected";
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not import this vector layer.";
  } finally {
    button.disabled = false;
    button.innerHTML = "Add layer <span>→</span>";
  }
});
$("#runRain").addEventListener("click", runRainfallScenario);
$("#runExcavation").addEventListener("click", runExcavationCheck);
$("#compareButton").addEventListener("click", compareBranch);
$("#reportExport").addEventListener("click", exportSummary);
$("#reportBundleExport").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  button.textContent = "Validating bundle…";
  try {
    await exportCurrentScenarioBundle();
    $("#reportBundleStatus").textContent = "Bundle downloaded after validating its manifest and replaying the model.";
  } catch (error) {
    $("#reportBundleStatus").textContent = error instanceof Error ? error.message : "Could not export the scenario bundle.";
  } finally {
    button.disabled = false;
    button.textContent = "Export bundle";
  }
});
$("#openHistory").addEventListener("click", async () => {
  openDialog(dialogs.history);
  await refreshScenarioHistory();
});
$("#refreshHistory").addEventListener("click", refreshScenarioHistory);
$("#importBundleButton").addEventListener("click", () => $("#bundleFile").click());
$("#bundleFile").addEventListener("change", async (event) => {
  const input = event.currentTarget;
  const file = input.files?.[0];
  if (!file) return;
  const status = $("#historyStatus");
  if (file.size > MAX_SCENARIO_BUNDLE_CHARS) {
    status.textContent = "Bundle exceeds the 25 MB import limit.";
    input.value = "";
    return;
  }
  status.textContent = "Checking the bundle fingerprint and replaying the model…";
  try {
    const record = await importScenarioBundle(await file.text());
    await addImportedScenarioSet(record);
    await refreshScenarioHistory();
    status.textContent = "Bundle imported and replay-checked. It is saved only in this browser.";
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not import this scenario bundle.";
  } finally {
    input.value = "";
  }
});

$("#pickLocationButton").addEventListener("click", () => {
  state.isPicking = true;
  closeDialog(dialogs.excavation);
  elements.modeNote.textContent = "Pick an excavation location inside the outlined study extent";
  scene.armPick();
});

$("#cancelExcavation").addEventListener("click", () => closeDialog(dialogs.excavation));
$("#cancelRain").addEventListener("click", () => closeDialog(dialogs.rainfall));
$("#reportClose").addEventListener("click", () => closeDialog(dialogs.report));
$("#rainTotal").addEventListener("input", updateRainIntensity);
$("#rainDuration").addEventListener("input", updateRainIntensity);
elements.rainPattern.addEventListener("change", updateRainIntensity);
elements.drainToggle.addEventListener("click", () => {
  state.trialDrains = !state.trialDrains;
  elements.drainToggle.classList.toggle("is-on", state.trialDrains);
});

elements.timeSlider.addEventListener("input", () => {
  const index = Number(elements.timeSlider.value);
  scene.setFrame(index);
  updateTimeline(index);
});

function stopPlayback() {
  state.playing = false;
  window.clearInterval(state.playTimer);
  state.playTimer = null;
  elements.playButton.textContent = "▶";
  elements.playButton.setAttribute("aria-label", "Play timeline");
}

elements.playButton.addEventListener("click", () => {
  if (!state.currentResult) return;
  if (state.playing) {
    stopPlayback();
    return;
  }
  if (Number(elements.timeSlider.value) >= state.currentResult.steps) {
    elements.timeSlider.value = "0";
    scene.setFrame(0);
    updateTimeline(0);
  }
  state.playing = true;
  elements.playButton.textContent = "Ⅱ";
  elements.playButton.setAttribute("aria-label", "Pause timeline");
  state.playTimer = window.setInterval(() => {
    const next = Number(elements.timeSlider.value) + 1;
    if (next > state.currentResult.steps) {
      stopPlayback();
      return;
    }
    elements.timeSlider.value = String(next);
    scene.setFrame(next);
    updateTimeline(next);
  }, 360);
});

$("#zoomIn").addEventListener("click", () => scene.zoom(1));
$("#zoomOut").addEventListener("click", () => scene.zoom(-1));
$("#resetView").addEventListener("click", () => scene.resetView());
$("#streetMode").addEventListener("click", () => {
  if (!scene.toggleStreetNavigation()) {
    elements.modeNote.textContent = "Street view requires the Cesium renderer; the local illustration is not navigable in 3D";
  }
});

window.addEventListener("keydown", (event) => {
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target.isContentEditable) return;
  if (scene.streetMode && event.key !== "Escape") return;
  if (event.key === "1") updateMode("surface");
  if (event.key === "2") updateMode("underground");
  if (event.key === "3") updateMode("terrain");
  if (event.key === "4") updateMode("rainfall");
  if (event.key.toLowerCase() === "e" && !dialogs.geoJson.open && !dialogs.excavation.open && !dialogs.rainfall.open && !dialogs.report.open) openDialog(dialogs.excavation);
  if (event.key === "Escape" && state.isPicking) {
    state.isPicking = false;
    scene.cancelPick();
  }
});

window.addEventListener("beforeunload", () => {
  stopPlayback();
  scene.destroy();
});
