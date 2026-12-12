import {
  ASSET_PROVENANCE,
  RAINFALL_PATTERNS,
  STUDY,
  SYNTHETIC_UTILITIES,
  createSyntheticDrains,
  createSyntheticGrid,
  formatDepth,
} from "./model.js";
import { initializeBuildingInspector } from "./building-inspector.js";
import { buildDrainagePlan } from "./drainage-plan.js";
import { compareVerifiedDrainage } from "./drainage-comparison.js";
import { assessLayerPromotion } from "./data-promotion.js";
import { excavationCenterline } from "./excavation-geometry.js";
import { MapScene } from "./map-scene.js";
import { initializeTerrainContext } from "./terrain-context-ui.js";
import { initializeVisualEditUI } from "./visual-edit-ui.js";
import { createPlanningExecution } from "./planning-execution.js";
import { initializePlanningUI } from "./planning-ui.js";
import { runRainfallScenario as executeRainfallScenario } from "./scenario.js";
import { exportScenarioBundle, importScenarioBundle, MAX_SCENARIO_BUNDLE_CHARS } from "./scenario-bundle.js";
import { addImportedScenarioSet, deleteScenarioSet, listScenarioSets, saveScenarioSet } from "./scenario-store.js";
import { FLOW_TRACER_SETTINGS } from "./flow-tracers.js";
import { createSyntheticRenderResult, describeSampleVelocity, describeSampleWetness } from "./simulation-result.js";
import {
  compareProducers,
  createMatchedSolverRunRecord,
  createSolverRenderResult,
  fetchVerifiedSolverPayload,
  findSolverEntry,
  SolverIntegrityError,
  loadSolverCatalog,
  solverSourceLabel,
} from "./solver-results.js";
import { buildPilotSolverCase } from "./pilot-solver-cases.js";
import { localSolverOrigin, solveLocalPilotCase } from "./local-solver-client.js";
import { createHydrologyEvidenceGraph } from "./hydrology-evidence.js";
import { createConsequenceGraph, describeConsequenceProducer } from "./consequence-engine.js";
import { DEWATERING_ADVISORY_DEPTH_M, buildExcavationProfileDiagramData, screenExcavationWithContext } from "./excavation-screening.js";
import { MAX_EXCAVATION_ALTERNATIVES, addExcavationAlternative, alternativeLabel, formatModelTime, summarizeExcavationAlternative } from "./excavation-alternatives.js";
import { buildPilotLocationIndex, searchPilotLocations } from "./spatial-search.js";
import { attestGeoJsonImportForSession, GEOJSON_IMPORT_LIMITS, parseGeoJsonImport } from "./geospatial-import.js";
import { OSM_IMPORT_LIMITS, parseOsmXmlImport } from "./osm-import.js";
import { KML_IMPORT_LIMITS, parseKmlImport } from "./kml-import.js";
import {
  createDocumentReviewRecord,
  DOCUMENT_REVIEW_LIMITS,
  isDocumentPageDecisionValid,
  matchesRecordedDocumentPageReview,
  parseDocumentCandidateRecord,
} from "./document-review.js";
import { initializePageGeoreferencingUI } from "./page-georeferencing-ui.js";
import { formatIndiaLocalTime } from "./environment-cycle.js";
import { RainOverlay, rainfallIntensityMmHr, rainfallSurfaceExposureMmHr } from "./weather-effects.js";
import { PLAYBACK_SPEED_OPTIONS, playbackIntervalMs } from "./pilot-streetscape.js";

const $ = (selector) => document.querySelector(selector);
const grid = createSyntheticGrid();
const urlOptions = new URLSearchParams(location.search);
const localSolver = localSolverOrigin(urlOptions.get("solver"), location);
const state = {
  mode: "surface",
  resultSet: null,
  activeScenario: "baseline",
  selectedLocation: { x: 0, y: 0 },
  isPicking: false,
  pickPurpose: "excavation",
  trenchStart: null,
  trialDrains: false,
  customVirtualDrains: [],
  playing: false,
  playbackSpeed: 1,
  playTimer: null,
  currentResult: null,
  currentRunRecord: null,
  evidenceGraph: null,
  consequenceGraph: null,
  producer: "screening",
  excavationAlternatives: Object.freeze([]),
  excavationAlternativeCount: 0,
  lastExcavation: null,
  producerPreference: urlOptions.get("producer") === "solver" ? "solver" : "screening",
  solver: { status: "idle", message: "", baseline: null, branch: null, entries: null },
};

let solverToken = 0;
let solverRequest = null;
let solverCatalogError = "";
let solverCatalogPromise = null;
const verifiedSolverResults = new Map();

// A failed catalogue load is retried on the next run instead of for the whole session.
function solverCatalog() {
  if (!solverCatalogPromise) {
    solverCatalogPromise = loadSolverCatalog().catch((error) => {
      solverCatalogError = error instanceof Error ? error.message : "Solver catalogue unavailable.";
      solverCatalogPromise = null;
      return null;
    });
  }
  return solverCatalogPromise;
}

// Verified results are immutable for a given catalogue fingerprint, so decode each once.
function loadVerifiedSolverResult(catalog, entry) {
  if (!verifiedSolverResults.has(entry.sha256)) {
    const pending = fetchVerifiedSolverPayload(catalog, entry)
      .then(async (payload) => ({ payload, renderResult: await createSolverRenderResult(payload, entry, { cells: grid }) }));
    pending.catch(() => verifiedSolverResults.delete(entry.sha256));
    verifiedSolverResults.set(entry.sha256, pending);
  }
  return verifiedSolverResults.get(entry.sha256);
}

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
  documentReview: $("#documentReviewDialog"),
};

let scene;
let terrainContextUi;
let futureEditor;
const rainOverlay = new RainOverlay($("#weatherCanvas"));
let pendingGeoJsonImport = null;
const buildingRecordsByLayer = new Map();
const buildingInspectorDialog = $("#buildingInspector");
const buildingInspector = initializeBuildingInspector(buildingInspectorDialog, $("#inspectPilotBuildings"));
buildingInspectorDialog.addEventListener("close", () => scene.setBuildingInspection(null));
let geoReviewEpoch = 0;
let documentReviewSession = null;
let documentReviewLoadEpoch = 0;
const pageGeoreferencingUI = initializePageGeoreferencingUI({
  root: dialogs.documentReview,
  hashBytes,
  downloadText,
});

function openDialog(dialog) {
  if (state.isPicking) finishMapPick();
  if (!dialog.open) dialog.showModal();
}

function closeDialog(dialog) {
  if (dialog.open) dialog.close();
}

async function fingerprintFile(file) {
  if (!globalThis.crypto?.subtle) {
    throw new Error("This browser cannot compute a source-file SHA-256 fingerprint. Open the prototype from localhost in a current browser.");
  }
  const bytes = await file.arrayBuffer();
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return { bytes, sha256: `sha256:${hex}` };
}

function clearPendingGeoJsonImport(message = null) {
  geoReviewEpoch += 1;
  pendingGeoJsonImport = null;
  $("#geoJsonReview").hidden = true;
  $("#geoJsonReviewSummary").replaceChildren();
  $("#geoJsonRightsConfirmed").checked = false;
  $("#addGeoJsonLayer").disabled = true;
  if (message) $("#geoJsonStatus").textContent = message;
}

function xmlRootLocalName(text) {
  let source = text.replace(/^\uFEFF/, "").trimStart();
  while (source.startsWith("<?") || source.startsWith("<!--")) {
    const endMarker = source.startsWith("<?") ? "?>" : "-->";
    const end = source.indexOf(endMarker);
    if (end < 0) return null;
    source = source.slice(end + endMarker.length).trimStart();
  }
  const match = /^<([A-Za-z_][\w:.-]*)\b/.exec(source);
  return match ? match[1].split(":").at(-1).toLowerCase() : null;
}

function renderGeoJsonReview(parsed) {
  const summary = $("#geoJsonReviewSummary");
  summary.replaceChildren();
  const metadata = parsed.metadata;
  const [west, south, east, north] = metadata.spatialExtentWgs84;
  const accuracy = metadata.positionalAccuracyM === null
    ? "Unknown; none supplied"
    : `${metadata.positionalAccuracyM} m${metadata.positionalAccuracyBasis ? ` · ${metadata.positionalAccuracyBasis}` : ""}`;
  const rows = [
    ["Layer / file", `${metadata.layerName} · ${metadata.sourceDocument}`],
    ["Source / published", `${metadata.sourceName} · ${metadata.sourceDate || "date unknown"}`],
    ["License / attribution", `${metadata.license} · ${metadata.attribution || "not supplied"}`],
    ["Location / category", `${metadata.sourceLocation || "location label not supplied"} · ${metadata.assetCategory}`],
    ["Features / geometry", `${parsed.featureCount} · ${metadata.geometryTypes.join(", ")}`],
    ["Computed WGS 84 bounds", `${west.toFixed(6)}, ${south.toFixed(6)} to ${east.toFixed(6)}, ${north.toFixed(6)}`],
    ["Declared positional accuracy", accuracy],
    ["Source extraction method", metadata.extractionMethod],
    ["Import processing", `${metadata.processingMethod}${metadata.processingNote ? ` · ${metadata.processingNote}` : ""}`],
    ["Source → scene CRS", `${metadata.sourceCoordinateReferenceSystem} → ${metadata.coordinateReferenceSystem}`],
    ...(metadata.coordinateTransformation === "identity" ? [] : [["Coordinate operation", metadata.coordinateTransformation]]),
    ["Vertical reference", metadata.verticalReferenceSystem],
    ["Source file SHA-256", metadata.sourceContentSha256],
    ...(parsed.buildingProvenanceById ? [
      ["Height coverage", `${parsed.heightCount} source-backed · ${parsed.featureCount - parsed.heightCount} unknown (flat footprints)`],
      ["Height evidence SHA-256", parsed.evidenceSha256],
    ] : []),
  ];
  for (const [label, value] of rows) {
    const item = document.createElement("div");
    const heading = document.createElement("b");
    heading.textContent = label;
    const text = document.createElement("span");
    text.textContent = value;
    item.append(heading, text);
    summary.append(item);
  }
  $("#geoJsonReview").hidden = false;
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

async function hashBytes(bytes) {
  if (!globalThis.crypto?.subtle) {
    throw new Error("This browser cannot verify SHA-256 fingerprints. Open the prototype from localhost in a current browser.");
  }
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return `sha256:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function clearDocumentReviewState(message = null) {
  documentReviewLoadEpoch += 1;
  if (documentReviewSession?.pdfUrl) URL.revokeObjectURL(documentReviewSession.pdfUrl);
  documentReviewSession = null;
  pageGeoreferencingUI.reset();
  $("#documentReviewWorkspace").hidden = true;
  $("#documentReviewSummary").replaceChildren();
  $("#documentPageReviewList").replaceChildren();
  $("#documentCandidateText").textContent = "No page selected.";
  $("#documentPdfPreview").removeAttribute("src");
  $("#openDocumentPdf").removeAttribute("href");
  $("#documentReviewAttestation").checked = false;
  $("#recordDocumentPageReview").disabled = true;
  $("#exportDocumentReview").disabled = true;
  if (message) $("#documentReviewStatus").textContent = message;
}

function clearDocumentReviewFiles() {
  clearDocumentReviewState("Local candidate and PDF cleared from this tab.");
  $("#documentRecordFile").value = "";
  $("#documentSourcePdf").value = "";
  $("#documentTranscriptDecision").value = "";
  $("#documentCorrectedText").value = "";
  $("#documentReviewerNote").value = "";
}

function documentDecisionLabel(decision) {
  return ({
    "matches-source": "Matches source",
    corrected: "Corrected transcript",
    "no-text-to-review": "No candidate text",
  })[decision] || "Pending review";
}

function currentDocumentDraft() {
  if (!documentReviewSession) return null;
  const pageNumber = documentReviewSession.currentPageIndex + 1;
  const page = documentReviewSession.record.pages[pageNumber - 1];
  const draft = {
    decision: $("#documentTranscriptDecision").value,
    correctedText: $("#documentCorrectedText").value,
    reviewerNote: $("#documentReviewerNote").value,
  };
  const hasInput = draft.decision || draft.correctedText || draft.reviewerNote;
  if (hasInput) documentReviewSession.drafts.set(pageNumber, draft);
  else documentReviewSession.drafts.delete(pageNumber);
  const previousReview = documentReviewSession.reviews.get(pageNumber);
  if (previousReview && !matchesRecordedDocumentPageReview(previousReview, draft)) {
    documentReviewSession.reviews.delete(pageNumber);
  }
  const valid = isDocumentPageDecisionValid(page, draft);
  $("#documentCorrectedTextField").hidden = draft.decision !== "corrected";
  $("#recordDocumentPageReview").disabled = !valid || draft.reviewerNote.length > DOCUMENT_REVIEW_LIMITS.reviewerNoteCharacters;
  return draft;
}

function renderDocumentReviewList() {
  if (!documentReviewSession) return;
  const list = $("#documentPageReviewList");
  list.replaceChildren();
  const { record, currentPageIndex, reviews } = documentReviewSession;
  for (let index = 0; index < record.pages.length; index += 1) {
    const page = record.pages[index];
    const item = document.createElement("div");
    item.className = "document-page-review-item";
    const label = document.createElement("span");
    label.textContent = `Page ${page.pageNumber} · ${page.pageLabel} · ${documentDecisionLabel(reviews.get(page.pageNumber)?.decision)}`;
    const open = document.createElement("button");
    open.type = "button";
    open.textContent = index === currentPageIndex ? "Viewing" : "Open";
    open.disabled = index === currentPageIndex;
    open.setAttribute("aria-label", `Review page ${page.pageNumber}`);
    open.addEventListener("click", () => showDocumentReviewPage(index));
    item.append(label, open);
    list.append(item);
  }
  const count = reviews.size;
  $("#documentReviewCount").textContent = `${count} / ${record.pages.length} pages reviewed`;
  $("#exportDocumentReview").disabled = count !== record.pages.length || !$("#documentReviewAttestation").checked;
}

function showDocumentReviewPage(index) {
  if (!documentReviewSession) return;
  currentDocumentDraft();
  const { record, pdfUrl } = documentReviewSession;
  const nextIndex = Math.max(0, Math.min(record.pages.length - 1, index));
  documentReviewSession.currentPageIndex = nextIndex;
  const page = record.pages[nextIndex];
  const pageNumber = page.pageNumber;
  pageGeoreferencingUI.updatePageContext({ pageNumber, sourcePdfSha256: documentReviewSession.sourcePdfSha256 });
  const draft = documentReviewSession.drafts.get(pageNumber) || documentReviewSession.reviews.get(pageNumber);
  $("#documentPageReadout").textContent = `PAGE ${pageNumber} / ${record.document.pageCount} · LABEL ${page.pageLabel}`;
  $("#documentPreviousPage").disabled = nextIndex === 0;
  $("#documentNextPage").disabled = nextIndex === record.pages.length - 1;
  $("#documentPdfPreview").src = `${pdfUrl}#page=${pageNumber}&view=FitH`;
  $("#openDocumentPdf").href = `${pdfUrl}#page=${pageNumber}`;
  $("#documentCandidateText").textContent = page.extractedTextCandidate || "No text candidate was extracted from this page.";
  $("#documentTranscriptDecision").value = draft?.decision || "";
  $("#documentCorrectedText").value = draft?.correctedText || "";
  $("#documentReviewerNote").value = draft?.reviewerNote || "";
  currentDocumentDraft();
  renderDocumentReviewList();
}

function renderDocumentReviewSummary() {
  const { record, recordFileName, recordFileSha256, sourcePdfFileName, sourcePdfSha256 } = documentReviewSession;
  const rows = [
    ["Source", record.document.sourceName],
    ["Document", record.document.sourceDocument],
    ["Selected PDF", sourcePdfFileName],
    ["PDF fingerprint", sourcePdfSha256],
    ["Candidate JSON", recordFileName],
    ["Record fingerprint", recordFileSha256],
    ["Rights / claims", "user-attested · unverified"],
  ];
  const summary = $("#documentReviewSummary");
  summary.replaceChildren();
  for (const [label, value] of rows) {
    const item = document.createElement("span");
    const heading = document.createElement("b");
    heading.textContent = `${label}: `;
    item.append(heading, document.createTextNode(String(value)));
    summary.append(item);
  }
}

async function loadDocumentReview() {
  const button = $("#loadDocumentReview");
  const recordFile = $("#documentRecordFile").files?.[0];
  const pdfFile = $("#documentSourcePdf").files?.[0];
  clearDocumentReviewState();
  if (!recordFile || !pdfFile) {
    $("#documentReviewStatus").textContent = "Choose both the candidate JSON and its original source PDF.";
    return;
  }
  if (recordFile.size > DOCUMENT_REVIEW_LIMITS.recordCharacters || pdfFile.size > DOCUMENT_REVIEW_LIMITS.pdfBytes) {
    $("#documentReviewStatus").textContent = "Candidate JSON exceeds 20 MB or source PDF exceeds 100 MB.";
    return;
  }
  button.disabled = true;
  button.textContent = "Verifying fingerprints…";
  $("#documentReviewStatus").textContent = "Reading the selected files locally and checking their fingerprints…";
  const loadEpoch = documentReviewLoadEpoch;
  try {
    const [recordBytes, pdfBytes] = await Promise.all([recordFile.arrayBuffer(), pdfFile.arrayBuffer()]);
    if (loadEpoch !== documentReviewLoadEpoch) return;
    if (new TextDecoder().decode(new Uint8Array(pdfBytes, 0, Math.min(pdfBytes.byteLength, 5))) !== "%PDF-") {
      throw new TypeError("Selected source file does not have a PDF signature.");
    }
    const recordText = new TextDecoder("utf-8", { fatal: true }).decode(recordBytes);
    const record = parseDocumentCandidateRecord(recordText);
    const [recordFileSha256, sourcePdfSha256] = await Promise.all([hashBytes(recordBytes), hashBytes(pdfBytes)]);
    if (loadEpoch !== documentReviewLoadEpoch) return;
    if (sourcePdfSha256 !== record.document.sourceContentSha256) {
      throw new TypeError("Selected PDF fingerprint does not match the source document recorded in the candidate JSON.");
    }
    documentReviewSession = {
      record,
      recordFileName: recordFile.name,
      recordFileSha256,
      sourcePdfFileName: pdfFile.name,
      sourcePdfSha256,
      pdfUrl: URL.createObjectURL(pdfFile),
      currentPageIndex: 0,
      reviews: new Map(),
      drafts: new Map(),
    };
    renderDocumentReviewSummary();
    $("#documentReviewWorkspace").hidden = false;
    showDocumentReviewPage(0);
    $("#documentReviewStatus").textContent = "Fingerprints match. Compare each page to the selected PDF; no file has been uploaded or saved.";
  } catch (error) {
    if (loadEpoch !== documentReviewLoadEpoch) return;
    $("#documentReviewStatus").textContent = error instanceof Error ? error.message : "Could not load this local document record.";
  } finally {
    button.disabled = false;
    button.textContent = "Verify files & open review";
  }
}

function recordCurrentDocumentPageReview() {
  if (!documentReviewSession) return;
  const draft = currentDocumentDraft();
  if ($("#recordDocumentPageReview").disabled) return;
  const pageNumber = documentReviewSession.currentPageIndex + 1;
  documentReviewSession.reviews.set(pageNumber, {
    pageNumber,
    decision: draft.decision,
    correctedText: draft.correctedText,
    reviewerNote: draft.reviewerNote,
    reviewedAt: new Date().toISOString(),
  });
  renderDocumentReviewList();
  $("#documentReviewStatus").textContent = `Page ${pageNumber} review recorded in this tab. The source candidate remains unchanged.`;
}

function exportDocumentReview() {
  if (!documentReviewSession) return;
  try {
    const reviews = documentReviewSession.record.pages.map((page) => documentReviewSession.reviews.get(page.pageNumber));
    const sidecar = createDocumentReviewRecord({
      record: documentReviewSession.record,
      recordFileName: documentReviewSession.recordFileName,
      recordFileSha256: documentReviewSession.recordFileSha256,
      sourcePdfFileName: documentReviewSession.sourcePdfFileName,
      sourcePdfSha256: documentReviewSession.sourcePdfSha256,
      pageReviews: reviews,
      reviewerAttestation: $("#documentReviewAttestation").checked,
    });
    downloadText(`urban-document-review-${documentReviewSession.recordFileSha256.slice(-8)}.json`, JSON.stringify(sidecar, null, 2));
    $("#documentReviewStatus").textContent = "Review sidecar exported locally. Source PDF and candidate record were not changed.";
  } catch (error) {
    $("#documentReviewStatus").textContent = error instanceof Error ? error.message : "Could not export the local review sidecar.";
  }
}

function solverAvailable() {
  return state.solver.status === "ready" && Boolean(state.solver.baseline)
    && (!state.resultSet?.branch || Boolean(state.solver.branch));
}

function producerRecords() {
  if (!state.resultSet) return null;
  if (state.producer === "solver" && solverAvailable()) {
    return { kind: "solver", baseline: state.solver.baseline, branch: state.resultSet.branch ? state.solver.branch : null };
  }
  return { kind: "screening", baseline: state.resultSet.baseline, branch: state.resultSet.branch };
}

function waterProducerLabel(result) {
  return result?.run?.producerKind === "external-solver" ? "ANUGA 2D" : "screening model";
}

function renderResultFor(runRecord) {
  return runRecord.renderResult || createSyntheticRenderResult(runRecord.output, runRecord.manifest, { cells: grid });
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

function syncComparisonInScene() {
  const records = producerRecords();
  if (records?.baseline && records?.branch) {
    scene.setComparisonResults(renderResultFor(records.baseline), renderResultFor(records.branch));
  } else {
    scene.setComparisonResults(null, null);
  }
}

function showRunInScene(runRecord, frameIndex = runRecord.output.steps) {
  scene.setDrains(drainsFromRunRecord(runRecord));
  const renderResult = renderResultFor(runRecord);
  scene.setSimulationResult(renderResult);
  scene.setFrame(frameIndex);
  updateFieldModeButton(renderResult);
  // A shown cut is re-screened against the new result, so nothing saved later mixes runs.
  // A screening failure must not abort the caller (saving a run, loading history).
  if (scene.currentExcavation) {
    try {
      runExcavationCheck();
    } catch (error) {
      forgetExcavationCheck();
      elements.excavationResult.textContent = `This cut could not be re-screened against the new result: ${error instanceof Error ? error.message : "screening failed"}`;
    }
  }
}

/** Point the scene, timeline and report at the selected producer's records. */
function applyProducerSelection(frameIndex = Number(elements.timeSlider.value) || 0) {
  const records = producerRecords();
  if (!records) return;
  state.currentRunRecord = records[state.activeScenario] || records.baseline;
  state.currentResult = state.currentRunRecord.output;
  const frame = Math.min(frameIndex, state.currentResult.steps);
  syncComparisonInScene();
  showRunInScene(state.currentRunRecord, frame);
  updateTimeline(frame);
  updateProducerControls();
  updateScenarioPanel();
  setReport(state.resultSet.baseline, state.resultSet.branch);
  if (state.mode === "rainfall") updateMode("rainfall", { skipDialog: true });
}

function setProducer(producer) {
  if (producer === "solver" && !solverAvailable()) return;
  state.producer = producer;
  state.producerPreference = producer;
  applyProducerSelection();
}

function updateProducerControls() {
  const button = $("#producerButton");
  if (!button) return;
  const available = solverAvailable();
  button.hidden = !available;
  button.dataset.producer = state.producer;
  button.textContent = state.producer === "solver" ? "Model: ANUGA 2D" : "Model: Screening";
  const badge = $("#producerBadge");
  if (badge) {
    badge.hidden = !state.resultSet;
    badge.dataset.producer = state.producer === "solver" ? "solver" : "screening";
    const producer = state.solver[state.activeScenario]?.manifest.model.producer ?? state.solver.baseline?.manifest.model.producer;
    badge.textContent = state.producer === "solver" && producer
      ? `${producer.solver} ${producer.solverVersion} · ${solverSourceLabel(producer.source)}`
      : (["checking", "solving"].includes(state.solver.status) ? "Checking solver cases…" : "Screening model");
  }
}

// Solver records belong to one result set; drop them before a new set renders.
function invalidateSolverResults() {
  solverToken += 1;
  solverRequest?.abort();
  state.solver = { status: "checking", message: "", baseline: null, branch: null, entries: null };
  state.producer = "screening";
  updateProducerControls();
  renderSolverSection();
}

/** Obtain a verified result for every member before enabling solver comparison. */
async function matchSolverResults(set, { signal, onProgress }) {
  const catalog = await solverCatalog();
  signal.throwIfAborted();
  if (!catalog && !localSolver) return { status: "unavailable", message: solverCatalogError || "Solver catalogue unavailable." };
  const [baselineEntry, branchEntry] = await Promise.all([
    findSolverEntry(catalog, set.baseline.manifest),
    set.branch ? findSolverEntry(catalog, set.branch.manifest) : null,
  ]);
  if (!localSolver && (!baselineEntry || (set.branch && !branchEntry))) {
    const unmatched = !baselineEntry ? "baseline" : "branch";
    return {
      status: "no-match",
      message: `No precomputed solver case matches the ${unmatched} inputs. Catalogued cases: ${catalog.entries.map((entry) => entry.title).join("; ")}.`,
    };
  }
  const load = async (record, entry, name) => {
    if (entry) return { ...await loadVerifiedSolverResult(catalog, entry), entry };
    try {
      const input = await buildPilotSolverCase({ manifest: record.manifest, cells: grid });
      onProgress(name, "submitting");
      const local = await solveLocalPilotCase(localSolver, input, { signal, onStatus: (status) => onProgress(name, status) });
      const renderResult = await createSolverRenderResult(local.payload, local.entry, { cells: grid, source: local.entry.source });
      onProgress(name, "verified");
      return { ...local, renderResult };
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : "Local solver result could not be verified.", { cause: error });
    }
  };
  const [base, branchResult] = await Promise.all([
    load(set.baseline, baselineEntry, "Baseline"),
    set.branch ? load(set.branch, branchEntry, "Branch") : null,
  ]);
  const baseline = await createMatchedSolverRunRecord({ payload: base.payload, renderResult: base.renderResult, browserRecord: set.baseline });
  const branch = branchResult
    ? await createMatchedSolverRunRecord({
      payload: branchResult.payload,
      renderResult: branchResult.renderResult,
      browserRecord: set.branch,
    }, baseline)
    : null;
  return {
    status: "ready",
    message: "Verified ANUGA results match every run in this scenario set.",
    baseline,
    branch,
    entries: { baseline: base.entry, branch: branchResult?.entry ?? null },
    refinementReport: catalog?.refinementReport,
  };
}

async function attachSolverResults() {
  solverRequest?.abort();
  const request = new AbortController();
  solverRequest = request;
  const token = ++solverToken;
  const set = state.resultSet;
  const progress = new Map();
  const onProgress = (name, status) => {
    if (token !== solverToken || request.signal.aborted || progress.get(name) === status) return;
    progress.set(name, status);
    state.solver = { ...state.solver, status: "solving",
      message: `Local ANUGA · ${Array.from(progress, ([run, stage]) => `${run} ${stage}`).join(" · ")}` };
    updateProducerControls();
    renderSolverSection();
  };
  state.solver = { status: "checking", message: "", baseline: null, branch: null, entries: null };
  state.producer = "screening";
  updateProducerControls();
  let next;
  // A redeploy can replace result files under an older in-memory catalogue. When a
  // cached catalogue fails verification, fetch it afresh and try once more before reporting.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const usedCachedCatalog = solverCatalogPromise !== null;
    try {
      next = await matchSolverResults(set, { signal: request.signal, onProgress });
      break;
    } catch (error) {
      next = { status: "error", message: error instanceof Error ? error.message : "Solver result could not be verified." };
      // A newer call owns the catalogue cache now; leave it alone.
      if (token !== solverToken) return;
      solverCatalogPromise = null;
      // Only a byte/size mismatch suggests a redeploy; other failures would fail again.
      if (!usedCachedCatalog || !(error instanceof SolverIntegrityError)) break;
    }
  }
  if (token !== solverToken || state.resultSet !== set) return;
  solverRequest = null;
  request.abort();
  state.solver = { baseline: null, branch: null, entries: null, ...next };
  if (state.producerPreference === "solver" && solverAvailable()) {
    state.producer = "solver";
    applyProducerSelection();
  } else {
    updateProducerControls();
    renderSolverSection();
  }
}

const WATER_FIELD_LABELS = {
  depth: "Depth",
  stage: "Stage (rel.)",
  delta: "Δ Branch",
  extent: "Flood extent",
  flow: "Solver flow",
  cinematic: "Cinematic",
};

function updateFieldModeButton(renderResult = scene?.result) {
  const button = $("#waterFieldModeButton");
  if (!button) return;
  const modes = scene?.waterDisplayModes() ?? ["depth"];
  button.hidden = modes.length < 2 || state.mode !== "rainfall";
  const activeMode = scene?.waterFieldMode || "depth";
  const visible = Boolean(renderResult) && state.mode === "rainfall";
  const deltaLegend = $("#waterDeltaLegend");
  if (deltaLegend) deltaLegend.hidden = activeMode !== "delta" || !visible;
  const legend = $("#waterDisplayLegend");
  legend.hidden = activeMode === "delta" || !visible;
  legend.dataset.mode = activeMode;
  const depthThreshold = renderResult?.fields?.waterDepth?.reportingThresholdM;
  const tracerNote = scene?.flowTracers.active
    ? ` · streaks at ${FLOW_TRACER_SETTINGS.timeScale}× time-lapse`
    : "";
  const modeLabels = {
    depth: `Depth · lighter cyan is shallower${tracerNote}`,
    stage: `Stage · relative elevation, m${tracerNote}`,
    extent: `Flood extent · depth ≥ ${Number((depthThreshold * 100).toFixed(2))} cm · reporting threshold`,
    flow: "Solver flow · arrows show direction and relative speed",
    cinematic: "Modeled wet cells · decorative ripples and sky reflection",
  };
  legend.textContent = modeLabels[activeMode] ?? "";
  button.setAttribute("aria-pressed", String(activeMode !== "depth"));
  button.textContent = `Field: ${WATER_FIELD_LABELS[activeMode]}`;
  button.title = `Cycle water display · ${modes.map(mode => WATER_FIELD_LABELS[mode]).join(" · ")}`;
}

function renderFieldInspection(sample) {
  const readout = $("#fieldInspectReadout");
  if (!readout) return;
  if (!sample) {
    readout.hidden = true;
    readout.textContent = "";
    return;
  }
  readout.hidden = false;
  if (!sample.inBounds) {
    readout.textContent = `Field probe (${sample.eastM.toFixed(1)} m E, ${sample.northM.toFixed(1)} m N): outside the simulation grid.`;
    return;
  }
  const depthText = `${(sample.waterDepthM * 100).toFixed(2)} cm (${sample.waterDepthM.toFixed(4)} m)`;
  const bedText = sample.bedElevationM !== null ? ` · rel. bed ${sample.bedElevationM.toFixed(2)} m` : "";
  const stageText = sample.waterSurfaceStageM !== null
    ? ` · stage ${sample.waterSurfaceStageM.toFixed(2)} m (${sample.verticalDatum})`
    : "";
  const deltaText = Number.isFinite(sample.depthDeltaM)
    ? ` · Δ ${sample.depthDeltaM >= 0 ? "+" : ""}${(sample.depthDeltaM * 100).toFixed(2)} cm (${
      sample.baselineDepthM !== null && sample.branchDepthM !== null
        ? `${(sample.baselineDepthM * 100).toFixed(1)}→${(sample.branchDepthM * 100).toFixed(1)} cm`
        : "branch − baseline"
    })`
    : "";
  readout.textContent = `Cell [${sample.column},${sample.row}] · depth ${depthText}${bedText}${stageText}${deltaText} · ${describeSampleWetness(sample)} · ${describeSampleVelocity(sample)} · ${sample.classification}`;
}

function updateScenarioPanel() {
  const hasBranch = Boolean(state.resultSet && state.resultSet.branch);
  const viewingBranch = hasBranch && state.activeScenario === "branch";
  const branch = hasBranch ? state.resultSet.branch : null;
  const changes = branch?.manifest?.scenarioDefinition?.changes || [];
  const hasAdd = changes.some((item) => item.type === "add_virtual_drains");
  const hasBlock = changes.some((item) => item.type === "block_synthetic_inlets");
  const isPresetTwo = changes.length === 1 && changes[0].type === "add_virtual_drains" && changes[0].count === 2 && branch?.manifest?.scenarioName === "Two virtual drains";
  let branchTitle = "Custom drainage · 02";
  let branchType = "SCENARIO INTERVENTION";
  let branchState = "SCENARIO BRANCH";
  let branchCompareLabel = "Show branch";
  if (isPresetTwo) {
    branchTitle = "Trial drains · 02";
    branchType = "VIRTUAL MITIGATION";
    branchState = "MITIGATION BRANCH";
    branchCompareLabel = "Show trial drains";
  } else if (hasBlock && !hasAdd) {
    branchTitle = "Drainage blockage · 02";
    branchType = "SYNTHETIC STRESS TEST";
    branchState = "BLOCKAGE BRANCH";
    branchCompareLabel = "Show blocked branch";
  }
  elements.scenarioTitle.textContent = viewingBranch ? branchTitle : "Synthetic baseline";
  elements.scenarioType.textContent = viewingBranch ? branchType : "BASELINE SNAPSHOT";
  elements.scenarioIndex.innerHTML = hasBranch ? "0" + (viewingBranch ? "2" : "1") + " <i>/</i> 02" : "01 <i>/</i> 01";
  elements.scenarioState.textContent = viewingBranch ? branchState : "BASELINE";
  elements.scenarioFooterText.textContent = viewingBranch
    ? (isPresetTwo ? "Two virtual drains · original preserved" : `${branch.manifest.scenarioName} · original preserved`)
    : "Original city state preserved";
  elements.compareButton.hidden = !hasBranch;
  elements.compareButtonText.textContent = viewingBranch ? "Show baseline" : branchCompareLabel;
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
  heading.textContent = record.branch ? `Baseline + ${record.branch.manifest.scenarioName}` : record.baseline.manifest.scenarioName;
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
  const visibleBuildingRecords = new Map();
  for (const layer of layers) {
    if (!layer.show) continue;
    for (const [featureId, provenance] of buildingRecordsByLayer.get(layer.id) ?? []) {
      visibleBuildingRecords.set(featureId, provenance);
    }
  }
  buildingInspector.setRecords(visibleBuildingRecords);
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
    const reviewStatus = layer.metadata.userAttestedAuthorized
      ? "USER-ATTESTED FOR LOCAL DISPLAY · DATA UNVERIFIED"
      : "UNREVIEWED";
    const accuracyLabel = layer.metadata.positionalAccuracyM === null
      ? "accuracy unknown"
      : `declared ${layer.metadata.positionalAccuracyM} m`;
    const digestLabel = layer.metadata.sourceContentSha256?.slice(0, 19) || "hash unavailable";
    const navNote = layer.importedObstacleCount > 0 ? ` · ${layer.importedObstacleCount} nav footprint(s)` : "";
    provenance.textContent = `${layer.featureCount} ${layer.metadata.assetCategory} · ${layer.metadata.sourceName} · ${layer.metadata.sourceDate || "date unknown"} · ${layer.metadata.sourceLocation || "location unspecified"} · ${accuracyLabel} · ${reviewStatus}${navNote} · ${digestLabel}`;
    provenance.title = [
      `Document: ${layer.metadata.sourceDocument}`,
      `License: ${layer.metadata.license}`,
      `Attribution: ${layer.metadata.attribution}`,
      `Source CRS: ${layer.metadata.sourceCoordinateReferenceSystem}`,
      `Scene CRS: ${layer.metadata.coordinateReferenceSystem}`,
      `Coordinate operation: ${layer.metadata.coordinateTransformation}`,
      `Vertical reference: ${layer.metadata.verticalReferenceSystem}`,
      `Accuracy basis: ${layer.metadata.positionalAccuracyBasis || "not supplied"}`,
      `Extraction: ${layer.metadata.extractionMethod}`,
      `Import processing: ${layer.metadata.processingMethod}${layer.metadata.processingNote ? ` · ${layer.metadata.processingNote}` : ""}`,
      `Human review: ${layer.metadata.humanReviewedAt || "not reviewed"}`,
      `SHA-256: ${layer.metadata.sourceContentSha256 || "not available"}`,
      "Verification: unverified user import; not used by simulation.",
    ].join("\n");
    const promotion = assessLayerPromotion(layer);
    const readiness = document.createElement("details");
    readiness.className = "promotion-readiness";
    readiness.dataset.status = promotion.status;
    const readinessSummary = document.createElement("summary");
    readinessSummary.textContent = `Calculation use: ${promotion.status.replaceAll("-", " ")} · ${promotion.metCount}/${promotion.criteriaCount} criteria met · not promoted`;
    const criteriaList = document.createElement("ul");
    for (const item of promotion.criteria) {
      const entry = document.createElement("li");
      entry.dataset.status = item.status;
      entry.textContent = `${item.status === "met" ? "✓" : "✗"} ${item.label} — ${item.evidence}${item.remedy ? ` · Next: ${item.remedy}` : ""}`;
      criteriaList.append(entry);
    }
    readiness.append(readinessSummary, criteriaList);
    details.append(title, provenance, readiness);

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.textContent = layer.show ? "Hide" : "Show";
    toggle.setAttribute("aria-label", `${layer.show ? "Hide" : "Show"} ${layer.metadata.layerName}`);
    toggle.addEventListener("click", () => {
      scene.setImportedLayerVisible(layer.id, !layer.show);
      renderImportedGeoJsonLayers();
      if (state.resultSet) setReport(state.resultSet.baseline, state.resultSet.branch);
    });

    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Remove";
    remove.setAttribute("aria-label", `Remove ${layer.metadata.layerName}`);
    remove.addEventListener("click", () => {
      scene.removeImportedLayer(layer.id);
      buildingRecordsByLayer.delete(layer.id);
      renderImportedGeoJsonLayers();
      if (state.resultSet) setReport(state.resultSet.baseline, state.resultSet.branch);
    });
    item.append(details, toggle, remove);
    list.append(item);
  }
}

function loadHistoryRecord(record) {
  state.resultSet = { baseline: record.baseline, branch: record.branch || null };
  invalidateSolverResults();
  state.activeScenario = record.branch && record.activeScenario === "branch" ? "branch" : "baseline";
  state.currentRunRecord = state.resultSet[state.activeScenario];
  state.currentResult = state.currentRunRecord.output;
  syncComparisonInScene();
  showRunInScene(state.currentRunRecord);
  updateMode("rainfall", { skipDialog: true });
  updateScenarioPanel();
  updateTimeline(state.currentResult.steps);
  setReport(state.resultSet.baseline, state.resultSet.branch);
  closeDialog(dialogs.history);
  attachSolverResults();
}

function updateMode(mode, options = {}) {
  if (state.isPicking) finishMapPick();
  if (mode === "future") {
    if (scene.streetMode) scene.exitStreetNavigation({ reason: "future", animate: false });
    stopPlayback();
  }
  state.mode = mode;
  document.querySelectorAll(".mode-button").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.mode === mode);
    button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  });
  const notes = {
    surface: scene.syntheticMassingVisible
      ? "Surface view · synthetic building massing"
      : "Surface view · synthetic massing hidden · reviewed OSM footprints are reference only",
    underground: "X-ray · diagram lines float above ground; depth is not to scale",
    terrain: "Elevation · synthetic 8 m grid; no surveyed DEM",
    rainfall: state.currentRunRecord?.renderResult
      ? "Water · ANUGA 2D, original synthetic geometry · rain decorative"
      : "Water · original synthetic geometry · time-step-sensitive depths · rain decorative",
    future: "Future · visual proposals · hydraulic impacts unevaluated",
  };
  elements.modeNote.textContent = notes[mode];
  scene.setMode(mode);
  terrainContextUi?.setVisible(mode === "terrain");
  document.body.classList.toggle("is-future-mode", mode === "future");
  $("#scenarioControls").hidden = mode === "terrain" || mode === "future";
  futureEditor?.setVisible(mode === "future");
  updateTerrainPresentation();
  $("#streetShadows").disabled = mode !== "surface" || !scene.syntheticMassingVisible;
  updateFieldModeButton();
  if (mode !== "rainfall" && mode !== "terrain") renderFieldInspection(null);
  updateRainOverlay(Number(elements.timeSlider.value) || 0);
  if (mode === "rainfall" && !state.currentResult && !options.skipDialog) openDialog(dialogs.rainfall);
}

function updateTerrainPresentation() {
  $("#streetMode").disabled = !scene.streetNavigationAvailable || scene.sourcedSurfaceShown;
  document.body.classList.toggle("is-sourced-terrain", scene.sourcedSurfaceShown);
  if (state.mode === "terrain") {
    elements.modeNote.textContent = scene.sourcedSurfaceShown
      ? "Copernicus surface · relative display · visual context only"
      : "Elevation · synthetic 8 m analytical grid";
  }
}

function updateRainOverlay(frameIndex) {
  const active = state.mode === "rainfall";
  const rainfall = state.currentRunRecord?.manifest?.inputs?.rainfall;
  const frame = state.currentResult?.frames?.[frameIndex];
  let intensityMmHr = 0;
  let exposureMmHr = 0;
  if (active && rainfall && frame) {
    const forcing = {
      totalMm: rainfall.total_mm,
      durationMinutes: rainfall.duration_hours * 60,
      weights: rainfall.hyetograph_interval_weights,
    };
    intensityMmHr = rainfallIntensityMmHr(forcing, frame.minute);
    exposureMmHr = rainfallSurfaceExposureMmHr(forcing, frame.minute);
  }
  rainOverlay.setState({
    active,
    intensityMmHr,
    cinematic: scene.waterFieldMode === "cinematic",
    night: scene.environmentMode === "night",
  });
  scene.setSurfaceWetness({ rainfallIntensityMmHr: intensityMmHr, rainfallExposureMmHr: exposureMmHr });
}

function formatClock(minute) {
  const hours = Math.floor(minute / 60);
  const minutes = minute % 60;
  return String(hours).padStart(2, "0") + ":" + String(minutes).padStart(2, "0");
}

function updateTimeline(frameIndex) {
  const result = state.currentResult;
  const disabled = !result;
  for (const selector of ["#stepBackButton", "#playButton", "#stepForwardButton", "#playbackSpeedButton", "#resetTimelineButton"]) {
    const button = $(selector);
    if (button) button.disabled = disabled;
  }
  if (!result) {
    updateRainOverlay(0);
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
  updateRainOverlay(index);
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
  const solverView = Boolean(state.currentRunRecord?.renderResult);
  elements.timelineTitle.textContent = (solverView ? "ANUGA 2D · peak " : "Rainfall screening · peak ") + formatDepth(result.metrics.peakDepthM);
  const patternLabel = RAINFALL_PATTERNS[result.rainfallPattern]?.label || "Custom pattern";
  elements.rainfallSummary.textContent = result.rainfallMm + " mm · " + patternLabel + " · " + result.durationHours + " h · " + result.metrics.drainCount + " synthetic inlets";
}

function formatArea(areaM2) {
  if (areaM2 >= 10000) return (areaM2 / 10000).toFixed(2) + " ha";
  return Math.round(areaM2) + " m²";
}

function formatEvidenceValue(node) {
  if (typeof node.value === "string") return `${node.value} · ${node.unit}`;
  if (node.unit === "mm") return `${node.value.toLocaleString("en-IN", { maximumFractionDigits: 2 })} mm${node.detailValue === undefined ? "" : ` · ${node.detailValue} ${node.detailUnit}`}`;
  if (node.unit === "m") return `${node.value.toFixed(3)} m`;
  if (node.unit === "m²") return formatArea(node.value);
  if (node.unit === "m³") return `${node.value.toLocaleString("en-IN", { maximumFractionDigits: 2 })} m³`;
  return String(node.value);
}

function renderEvidenceNode(node) {
  const card = document.createElement("article");
  card.className = `evidence-node evidence-${node.group}`;
  card.dataset.evidenceNodeId = node.id;
  const group = document.createElement("span");
  group.className = "evidence-node-kind";
  group.textContent = node.group.replaceAll("-", " ").toUpperCase();
  const title = document.createElement("h4");
  title.textContent = node.title;
  const value = document.createElement("b");
  value.textContent = formatEvidenceValue(node);
  const explanation = document.createElement("p");
  explanation.textContent = node.explanation;
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = "Source and provenance";
  const list = document.createElement("ul");
  for (const evidence of node.evidence) {
    const item = document.createElement("li");
    const path = document.createElement("code");
    path.textContent = evidence.path;
    const evidenceValue = document.createElement("span");
    evidenceValue.textContent = `${String(evidence.value)}${evidence.unit ? ` ${evidence.unit}` : ""} · ${evidence.sourceClass}`;
    item.append(path, evidenceValue);
    list.append(item);
  }
  details.append(summary, list);
  card.append(group, title, value, explanation, details);
  return card;
}

function renderHydrologyEvidenceGraph(graph) {
  const container = $("#reportEvidence");
  container.replaceChildren();
  const heading = document.createElement("div");
  heading.className = "evidence-heading";
  const title = document.createElement("h3");
  title.textContent = "Evidence trace";
  const caption = document.createElement("p");
  caption.textContent = state.producer === "solver"
    ? "Browser screening-model run for the same inputs (not the ANUGA result above): inputs, water-balance terms and sampled outputs. It does not infer downstream city impacts."
    : "Model-linked inputs, water-balance terms, and sampled outputs. This trace records what the synthetic run computed; it does not infer downstream city impacts.";
  heading.append(title, caption);
  container.append(heading);

  const runIds = [...new Set(graph.nodes.map((node) => node.runId))];
  for (let index = 0; index < runIds.length; index += 1) {
    const runId = runIds[index];
    const nodes = graph.nodes.filter((node) => node.runId === runId);
    const run = document.createElement("section");
    run.className = "evidence-run";
    const runHeading = document.createElement("h4");
    runHeading.textContent = `${index === 0 ? "Baseline" : "Trial branch"} · ${runId}`;
    run.append(runHeading);

    const start = document.createElement("div");
    start.className = "evidence-start";
    for (const node of nodes.filter((item) => item.group === "input" || item.group === "execution")) start.append(renderEvidenceNode(node));
    run.append(start);

    const budgetTitle = document.createElement("h5");
    budgetTitle.textContent = "Water-balance terms";
    const budget = document.createElement("div");
    budget.className = "evidence-node-grid";
    for (const node of nodes.filter((item) => item.group === "water-balance")) budget.append(renderEvidenceNode(node));
    run.append(budgetTitle, budget);

    const spatialTitle = document.createElement("h5");
    spatialTitle.textContent = "Spatial summaries emitted by the run";
    const spatial = document.createElement("div");
    spatial.className = "evidence-node-grid evidence-spatial-grid";
    for (const node of nodes.filter((item) => item.group === "spatial-output")) spatial.append(renderEvidenceNode(node));
    run.append(spatialTitle, spatial);

    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    const runPrefix = index === 0 ? "baseline-" : "branch-";
    const runEdges = graph.edges.filter((edge) => edge.from.startsWith(runPrefix));
    const relations = document.createElement("details");
    relations.className = "evidence-relations";
    const relationSummary = document.createElement("summary");
    relationSummary.textContent = "How this trace links the values";
    const relationList = document.createElement("ul");
    for (const edge of runEdges.filter((item) => item.relation === "scenario-input")) {
      const item = document.createElement("li");
      item.textContent = `${nodeById.get(edge.from)?.title || edge.from} → ${nodeById.get(edge.to)?.title || edge.to} (scenario input)`;
      relationList.append(item);
    }
    const outputEdges = runEdges.filter((item) => item.relation === "reported-model-output");
    if (outputEdges.length) {
      const item = document.createElement("li");
      const outputs = outputEdges.map((edge) => nodeById.get(edge.to)?.title || edge.to).join(", ");
      item.textContent = `Calculation used → ${outputs} (reported model outputs)`;
      relationList.append(item);
    }
    const accountingEdges = runEdges.filter((item) => item.relation === "water-balance-accounting");
    if (accountingEdges.length) {
      const item = document.createElement("li");
      const terms = accountingEdges.map((edge) => nodeById.get(edge.to)?.title || edge.to).join(", ");
      item.textContent = `Gross rainfall volume → ${terms} (water-balance bookkeeping; not a physical causal claim)`;
      relationList.append(item);
    }
    relations.append(relationSummary, relationList);
    run.append(relations);
    container.append(run);
  }

  if (graph.scenarioComparison.length) {
    const section = document.createElement("section");
    section.className = "evidence-comparison";
    const heading = document.createElement("h4");
    heading.textContent = "Trial branch minus baseline";
    const caveat = document.createElement("p");
    caveat.textContent = "Numeric differences between the two run outputs; they are not calibrated real-world effects.";
    const list = document.createElement("dl");
    for (const comparison of graph.scenarioComparison) {
      const term = document.createElement("dt");
      term.textContent = comparison.metric;
      const value = document.createElement("dd");
      value.textContent = `${comparison.difference > 0 ? "+" : ""}${comparison.difference.toLocaleString("en-IN", { maximumFractionDigits: 3 })} ${comparison.unit}`;
      const provenance = document.createElement("small");
      provenance.textContent = `baseline ${comparison.baseline.runId} · branch ${comparison.branch.runId}`;
      list.append(term, value, provenance);
    }
    section.append(heading, caveat, list);
    container.append(section);
  }

  const unknowns = document.createElement("section");
  unknowns.className = "evidence-unknowns";
  const unknownHeading = document.createElement("h4");
  unknownHeading.textContent = "Not evaluated by this run";
  const unknownList = document.createElement("ul");
  for (const item of graph.notEvaluated) {
    const row = document.createElement("li");
    const topic = document.createElement("b");
    topic.textContent = `${item.topic} · ${item.status}`;
    const reason = document.createElement("span");
    reason.textContent = item.reason;
    row.append(topic, reason);
    unknownList.append(row);
  }
  unknowns.append(unknownHeading, unknownList);
  container.append(unknowns);
}

function renderConsequenceGraph(graph, activeRunId) {
  const container = $("#reportConsequences");
  if (!container) return;
  container.replaceChildren();
  const heading = document.createElement("div");
  heading.className = "evidence-heading";
  const title = document.createElement("h3");
  title.textContent = "Conditional road-corridor screening";
  const caption = document.createElement("p");
  const producer = describeConsequenceProducer(state.currentRunRecord);
  const depthSource = producer.kind === "external-solver"
    ? `Depths and speeds: ${producer.retainedLabel} on synthetic inputs.`
    : "Depths: synthetic screening model.";
  caption.textContent = `${depthSource} Distinguishes user changes, direct model depths, geometric length >= ${graph.thresholds.disruptionDepthM.toFixed(2)} m / ${graph.thresholds.cautionDepthM.toFixed(2)} m, conditional flags, and unverified assumptions. No risk scores are generated.`;
  heading.append(title, caption);
  container.append(heading);

  const isBranchActive = Boolean(graph.branchRunId && activeRunId === graph.branchRunId);
  const evaluations = isBranchActive ? graph.corridorEvaluations.branch : graph.corridorEvaluations.baseline;
  const comparisonById = new Map(graph.branchComparisons.map((item) => [item.corridorId, item]));

  const gridEl = document.createElement("div");
  gridEl.className = "consequence-grid";
  for (const evaluation of evaluations) {
    const card = document.createElement("article");
    const statusClass = evaluation.screeningStatus === "conditional-disruption-flag"
      ? " is-disruption"
      : evaluation.screeningStatus === "conditional-caution-flag"
        ? " is-caution"
        : "";
    card.className = `consequence-card${statusClass}`;

    const head = document.createElement("div");
    head.className = "consequence-card-head";
    const provTag = document.createElement("span");
    provTag.className = "consequence-tag";
    provTag.textContent = evaluation.provenanceStatus === "unverified-user-import"
      ? "UNVERIFIED IMPORT · CONDITIONAL"
      : "SYNTHETIC CORRIDOR · CONDITIONAL";
    head.append(provTag);

    const cardTitle = document.createElement("h4");
    cardTitle.textContent = evaluation.corridorName;

    const metric = document.createElement("b");
    if (!evaluation.inSimulationGrid) {
      metric.textContent = "Outside modeled raster extent";
    } else {
      const comp = comparisonById.get(evaluation.corridorId);
      const deltaSuffix = comp
        ? ` (branch ${comp.peakDepthDeltaM >= 0 ? "+" : ""}${(comp.peakDepthDeltaM * 100).toFixed(1)} cm)`
        : "";
      const speedSuffix = typeof evaluation.peakSpeedMps === "number" ? ` · peak cell-mean ${evaluation.peakSpeedMps.toFixed(2)} m/s` : "";
      metric.textContent = `Peak ${(evaluation.peakDepthM * 100).toFixed(1)} cm · ${evaluation.maxLengthAboveDisruptionM.toFixed(1)} m >= ${(graph.thresholds.disruptionDepthM * 100).toFixed(0)} cm${speedSuffix}${deltaSuffix}`;
    }

    const explanation = document.createElement("p");
    explanation.textContent = evaluation.inSimulationGrid
      ? `${evaluation.screeningStatus.replaceAll("-", " ")} · ${evaluation.maxLengthAboveCautionM.toFixed(1)} m of ${evaluation.totalLengthInGridM.toFixed(1)} m >= ${(graph.thresholds.cautionDepthM * 100).toFixed(0)} cm · uncalibrated screening only.`
      : "No part of this polyline intersects the 256 m × 256 m model extent.";

    card.append(head, cardTitle, metric, explanation);

    if (evaluation.inSimulationGrid && evaluation.peakLocationLocal) {
      const focusBtn = document.createElement("button");
      focusBtn.type = "button";
      focusBtn.className = "consequence-focus";
      focusBtn.textContent = "Focus in 3D";
      focusBtn.addEventListener("click", () => {
        closeDialog(dialogs.report);
        scene.setFrame(evaluation.peakFrameIndex);
        updateMode("rainfall", { skipDialog: true });
        updateTimeline(evaluation.peakFrameIndex);
        scene.focusLocalArea({
          eastM: evaluation.peakLocationLocal.eastM,
          northM: evaluation.peakLocationLocal.northM,
          label: evaluation.corridorName,
        });
      });
      card.append(focusBtn);
    }
    gridEl.append(card);
  }
  container.append(gridEl);
}

// Non-breaking spaces keep each value on one line with its unit.
function formatProducerMetric(value, unit) {
  if (unit === "m") return (value * 100).toFixed(1) + "\u00a0cm";
  if (unit === "m²") return formatArea(value).replace(" ", "\u00a0");
  if (Math.abs(value) < 0.01 && value !== 0) return value.toExponential(1) + "\u00a0m³";
  return value.toLocaleString("en-IN", { maximumFractionDigits: 1 }) + "\u00a0m³";
}

function formatRelativeDifference(relative) {
  const rounded = Math.round(relative * 1000) / 10;
  if (rounded === 0) return "0.0%";
  return (rounded > 0 ? "+" : "") + rounded.toFixed(1) + "%";
}

function renderProducerComparison(label, screeningRecord, solverRecord) {
  const section = document.createElement("section");
  section.className = "solver-comparison";
  const title = document.createElement("h4");
  title.textContent = label;
  const table = document.createElement("table");
  const head = document.createElement("tr");
  for (const text of ["Quantity", "Screening model", "ANUGA 2D", "Difference"]) {
    const cell = document.createElement("th");
    cell.textContent = text;
    head.append(cell);
  }
  table.append(head);
  for (const row of compareProducers(screeningRecord, solverRecord)) {
    const tr = document.createElement("tr");
    tr.dataset.metric = row.key;
    const values = [
      row.label,
      formatProducerMetric(row.screening, row.unit),
      formatProducerMetric(row.solver, row.unit),
      row.key === "massBalanceErrorM3" || row.relativeDifference === null
        ? "—"
        : formatRelativeDifference(row.relativeDifference) + (row.key === "drainedVolumeM3" ? " · not mesh-converged" : ""),
    ];
    for (const text of values) {
      const cell = document.createElement("td");
      cell.textContent = text;
      tr.append(cell);
    }
    table.append(tr);
  }
  section.append(title, table);
  return section;
}

function renderDrainageComparison() {
  const section = $("#reportDrainageComparison");
  const baseline = state.solver.baseline;
  const branch = state.solver.branch;
  section.replaceChildren();
  section.hidden = !baseline || !branch;
  if (section.hidden) return;
  const comparison = compareVerifiedDrainage(baseline, branch);
  const title = document.createElement("h3");
  title.textContent = "Original and proposed drainage";
  const scope = document.createElement("p");
  scope.className = "solver-hint";
  section.append(title, scope);
  if (comparison.status !== "ready") {
    scope.textContent = comparison.reason;
    return;
  }
  const { intervention, original, proposal, producer, rainfall, period, depthThresholdM } = comparison;
  const pattern = RAINFALL_PATTERNS[rainfall.pattern]?.label ?? rainfall.pattern;
  scope.textContent = `Verified ${producer.solver} ${producer.version} · ${producer.algorithm} · refinement ${producer.refinement} · ${rainfall.totalMm} mm · ${pattern} · ${formatModelTime(period.startSeconds)} to ${formatModelTime(period.endSeconds)} · ${period.frameCount} saved frames`;
  const runs = document.createElement("ul");
  runs.className = "comparison-run-details";
  for (const [label, run] of [["Original", original], ["Proposal", proposal]]) {
    const item = document.createElement("li");
    item.textContent = `${label} · ${run.scenarioName} · ${solverSourceLabel(run.source)} · ${run.runId}`;
    item.title = run.resultSha256;
    runs.append(item);
  }
  const changes = document.createElement("details");
  changes.className = "comparison-inlet-changes";
  const changeSummary = document.createElement("summary");
  changeSummary.textContent = [
    ["Added", intervention.added], ["Removed", intervention.removed], ["Changed", intervention.changed],
  ].filter(([, ids]) => ids.length).map(([label, ids]) => `${label} ${ids.join(", ")}`).join(" · ");
  const inletDetails = document.createElement("ul");
  const inletText = ({ position, capacityM3s }) =>
    `${capacityM3s} m³/s at ${position.east} m E, ${position.north} m N`;
  for (const { id, original: before, proposed: after } of intervention.inlets) {
    const item = document.createElement("li");
    item.textContent = `${id} · ${before ? inletText(before) : "absent"} → ${after ? inletText(after) : "absent"}`;
    inletDetails.append(item);
  }
  changes.append(changeSummary, inletDetails);
  const table = document.createElement("table");
  const header = table.createTHead().insertRow();
  for (const label of ["Quantity", "Original", "Proposal", "Change"]) {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = label;
    header.append(cell);
  }
  const body = table.createTBody();
  for (const { key, label, unit, original: a, proposed: b, delta } of comparison.rows) {
    const row = body.insertRow();
    row.dataset.metric = key;
    const name = document.createElement("th");
    name.scope = "row";
    name.textContent = key === "affectedAreaM2" ? `${label} ≥ ${depthThresholdM * 100} cm` : label;
    row.append(name);
    row.insertCell().textContent = formatProducerMetric(a, unit);
    row.insertCell().textContent = formatProducerMetric(b, unit);
    row.insertCell().textContent = delta === 0 ? formatProducerMetric(0, unit)
      : (delta > 0 ? "+" : "−") + formatProducerMetric(Math.abs(delta), unit);
  }
  const limits = document.createElement("p");
  limits.className = "solver-hint";
  limits.textContent = "Inlet capture varies with mesh resolution. The cases use synthetic terrain and capacity-sink inlets. Building proposal impacts remain unevaluated in the app.";
  section.append(runs, changes, table, limits);
}

function renderSolverSection() {
  const container = $("#reportSolver");
  if (!container) return;
  renderDrainageComparison();
  const toggleHadFocus = document.activeElement?.id === "reportProducerToggle";
  container.replaceChildren();
  if (!state.resultSet) return;
  const heading = document.createElement("div");
  heading.className = "evidence-heading";
  const title = document.createElement("h3");
  title.textContent = "External 2D solver";
  const caption = document.createElement("p");
  heading.append(title, caption);
  container.append(heading);
  container.dataset.status = state.solver.status;
  const status = state.solver.status;
  if (status === "checking" || status === "idle") {
    caption.textContent = "Checking the precomputed solver catalogue for these exact inputs…";
    return;
  }
  if (status !== "ready") {
    caption.textContent = state.solver.message;
    if (status === "no-match") {
      const hint = document.createElement("p");
      hint.className = "solver-hint";
      hint.textContent = "ANUGA results are precomputed only for the catalogued cases listed above; any other rainfall, pattern or drainage input uses the screening model only.";
      container.append(hint);
    }
    return;
  }
  const solver = state.solver.baseline.manifest.model.producer;
  const entry = state.solver.entries.baseline;
  caption.textContent = `${solver.solver} ${solver.solverVersion} (${solver.flowAlgorithm}, ${solver.triangles.toLocaleString("en-IN")} triangles) solved these synthetic inputs. Each result file matched its reported SHA-256 before use.`;
  const checks = document.createElement("ul");
  checks.className = "solver-checks";
  for (const [label, run] of [["Baseline", state.solver.baseline], ["Branch", state.solver.branch]]) {
    if (!run) continue;
    const passed = Object.values(run.solverChecks).filter(Boolean).length;
    const total = Object.keys(run.solverChecks).length;
    const item = document.createElement("li");
    const producer = run.manifest.model.producer;
    item.textContent = `${label}: ${solverSourceLabel(producer.source)} · ${passed}/${total} solver checks passed · volume residual ${run.output.metrics.massBalanceErrorM3.toExponential(1)} m³ · lake-at-rest ${run.lakeAtRest.passed ? "held" : "FAILED"} · ${producer.caseId}`;
    checks.append(item);
  }
  container.append(checks);
  container.append(renderProducerComparison("Baseline · same inputs, two producers", state.resultSet.baseline, state.solver.baseline));
  if (state.resultSet.branch && state.solver.branch) {
    container.append(renderProducerComparison("Branch · same inputs, two producers", state.resultSet.branch, state.solver.branch));
  }
  const captureNote = document.createElement("p");
  captureNote.className = "solver-hint";
  captureNote.textContent = `Inlet capture is not mesh-converged: in the refinement study (${state.solver.refinementReport || "refinement report"}) ANUGA's capacity-sink capture kept changing as the mesh was refined, so its difference from the screening model is indicative only.`;
  container.append(captureNote);
  const footer = document.createElement("div");
  footer.className = "solver-footer";
  const fingerprint = document.createElement("code");
  fingerprint.textContent = entry.sha256.slice(0, 23) + "…";
  fingerprint.title = entry.sha256;
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "text-button";
  toggle.id = "reportProducerToggle";
  toggle.textContent = state.producer === "solver" ? "Show screening model" : "Show ANUGA result";
  toggle.addEventListener("click", () => setProducer(state.producer === "solver" ? "screening" : "solver"));
  footer.append(fingerprint, toggle);
  container.append(footer);
  if (toggleHadFocus) toggle.focus();
}

function setReport(screeningBaseline, screeningBranch) {
  // The evidence graph always documents the browser run the user computed.
  state.evidenceGraph = createHydrologyEvidenceGraph({ baseline: screeningBaseline, branch: screeningBranch });
  renderHydrologyEvidenceGraph(state.evidenceGraph);
  const records = producerRecords() || { kind: "screening", baseline: screeningBaseline, branch: screeningBranch };
  const { baseline, branch } = records;
  const displayed = branch || baseline;
  const result = displayed.output;
  state.consequenceGraph = createConsequenceGraph({
    baseline,
    baselineRenderResult: renderResultFor(baseline),
    branch,
    branchRenderResult: branch ? renderResultFor(branch) : null,
    importedCorridors: scene.getImportedRoadCorridors(),
  });
  const solverView = records.kind === "solver";
  $("#reportEyebrow").textContent = solverView ? "ANUGA 2D SOLVER OUTPUT · SYNTHETIC INPUTS" : "SCREENING OUTPUT · SYNTHETIC INPUTS";
  $("#reportLimit").textContent = solverView
    ? "ANUGA computed these depths from synthetic terrain, roughness, infiltration and inlets. The run passed volume accounting and lake-at-rest checks. The pilot refinement study found that inlet capture varies with mesh resolution. Inlets are capacity sinks with no pipe network. These results cannot establish real flood depth, drainage performance, or safe access."
    : "This output describes the synthetic screening model only. Calculated depths and flow paths change substantially when the model time step changes, so they cannot support flood or engineering decisions. The results do not establish real flood depth, drainage performance, or safe access. Terrain, infiltration, drains and utilities are illustrative.";
  renderSolverSection();
  renderConsequenceGraph(state.consequenceGraph, displayed.manifest.runId);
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

function renderCustomDrainList() {
  const list = $("#customDrainList");
  if (!list) return;
  list.replaceChildren();
  for (let index = 0; index < state.customVirtualDrains.length; index += 1) {
    const drain = state.customVirtualDrains[index];
    const row = document.createElement("div");
    row.className = "custom-drain-item";
    const label = document.createElement("span");
    label.textContent = `Virtual #${index + 1} · ${drain.x.toFixed(1)} m E, ${drain.y.toFixed(1)} m N · ${(drain.capacityM3s * 1000).toFixed(1)} L/s`;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Remove";
    remove.addEventListener("click", () => {
      state.customVirtualDrains.splice(index, 1);
      renderCustomDrainList();
    });
    row.append(label, remove);
    list.append(row);
  }
}

function buildBranchDrainagePlan(baseDrains) {
  return buildDrainagePlan({
    baseDrains,
    trialDrains: state.trialDrains,
    customVirtualDrains: state.customVirtualDrains,
    blockGroupKey: $("#drainBlockGroup")?.value || "none",
    blockageFraction: Number($("#drainBlockFraction")?.value),
  });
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
    const baseDrains = createSyntheticDrains(false);
    const baseline = await executeRainfallScenario({
      scenarioName: "Baseline rainfall",
      rainfallMm,
      durationHours,
      rainfallPattern: elements.rainPattern.value,
      hyetographWeights: RAINFALL_PATTERNS[elements.rainPattern.value].weights,
      cells: grid,
      drains: baseDrains,
    });
    const branchPlan = buildBranchDrainagePlan(baseDrains);
    const branch = branchPlan
      ? await executeRainfallScenario({
        scenarioName: branchPlan.scenarioName,
        parentRunId: baseline.manifest.runId,
        rainfallMm,
        durationHours,
        rainfallPattern: elements.rainPattern.value,
        hyetographWeights: RAINFALL_PATTERNS[elements.rainPattern.value].weights,
        cells: grid,
        drains: branchPlan.drains,
        changes: branchPlan.changes,
      })
      : null;
    state.resultSet = { baseline, branch };
    invalidateSolverResults();
    state.activeScenario = branch ? "branch" : "baseline";
    state.currentRunRecord = branch || baseline;
    state.currentResult = state.currentRunRecord.output;
    syncComparisonInScene();
    showRunInScene(state.currentRunRecord);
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
    attachSolverResults();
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
  const records = producerRecords();
  state.currentRunRecord = records[state.activeScenario];
  state.currentResult = state.currentRunRecord.output;
  showRunInScene(state.currentRunRecord, Number(elements.timeSlider.value));
  updateScenarioPanel();
  updateTimeline(Math.min(Number(elements.timeSlider.value), state.currentResult.steps));
  const currentFrame = Number(elements.timeSlider.value);
  scene.setFrame(currentFrame);
  if (state.consequenceGraph) renderConsequenceGraph(state.consequenceGraph, state.currentRunRecord.manifest.runId);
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

function renderExcavationBox(screening) {
  const box = elements.excavationResult;
  box.className = "result-box";
  box.replaceChildren();
  const glyph = document.createElement("span");
  glyph.className = "result-glyph";
  const body = document.createElement("span");

  const status = screening.overallStatus;
  if (status === "potential-conflict" || status === "horizontal-overlap-depth-unknown") {
    box.classList.add("is-warning");
    glyph.textContent = "!";
  } else if (status === "nearby") {
    box.classList.add("is-warning");
    glyph.textContent = "!";
  } else {
    box.classList.add("is-clear");
    glyph.textContent = "✓";
  }

  const parts = [];
  const synDirect = screening.syntheticUtilities.direct;
  const synNearby = screening.syntheticUtilities.nearby;
  const bldgDirect = screening.syntheticBuildingProximity.direct;
  const bldgNearby = screening.syntheticBuildingProximity.nearby;
  const impOverlaps = screening.importedLayerOverlaps;

  if (synDirect.length) {
    parts.push(`Potential overlap in synthetic records: ${synDirect.map((a) => `${a.name} (top ${a.depthTopM.toFixed(2)} m)`).join("; ")}.`);
  } else if (synNearby.length) {
    parts.push(`Within 2 m of synthetic line(s): ${synNearby.map((a) => a.name).join(", ")}.`);
  }
  if (bldgDirect.length) {
    parts.push(`Intersects ${bldgDirect.length} synthetic building footprint(s) (footing depth unknown).`);
  } else if (bldgNearby.length) {
    parts.push(`Within ${screening.syntheticBuildingProximity.setbackBufferM} m setback of ${bldgNearby.length} synthetic building(s).`);
  }
  if (screening.roadCorridorOverlaps?.length) {
    parts.push(`Cuts ${screening.roadCorridorOverlaps.map((r) => r.name).join(", ")} (illustrative roadway corridor).`);
  }
  if (screening.surfaceWaterExposure?.dewateringAdvisory) {
    const water = screening.surfaceWaterExposure;
    const source = waterProducerLabel(scene.result) + " at " + formatModelTime(scene.result?.frames?.[water.frameIndex]?.timeSeconds);
    parts.push(`Modeled surface ponding at footprint (${source}: up to ${(water.peakWaterDepthM * 100).toFixed(1)} cm across ${water.wetCellCount} cell(s); screening only).`);
  }
  if (impOverlaps.length) {
    const labels = impOverlaps.slice(0, 3).map((item) => {
      const bufLabel = item.declaredAccuracyM !== null
        ? `±${item.effectiveBufferM.toFixed(1)} m declared`
        : `±${item.effectiveBufferM.toFixed(1)} m unknown-accuracy buffer`;
      return `${item.featureName} [${item.assetCategory}; ${bufLabel}; depth unknown]`;
    });
    const extra = impOverlaps.length > 3 ? ` (+${impOverlaps.length - 3} more)` : "";
    parts.push(`Unverified imported overlap(s): ${labels.join("; ")}${extra}.`);
  }
  if (parts.length === 0) {
    parts.push("No crossing found in synthetic lines, synthetic buildings, or visible imported infrastructure layers checked.");
  }
  parts.push("Unmapped utilities, soil stability, and actual depths remain unknown; this does not certify excavation safety.");
  body.textContent = parts.join(" ");
  box.append(glyph, body);
}

function drawExcavationProfile(dimensions, screening) {
  const canvas = $("#excavationProfileCanvas");
  const scaleLabel = $("#excavationProfileScale");
  if (!canvas) return;
  const profile = buildExcavationProfileDiagramData(dimensions, screening);
  if (scaleLabel) scaleLabel.textContent = `0 – ${profile.maxProfileDepthM.toFixed(1)} m`;
  const context = canvas.getContext?.("2d");
  if (!context) return;

  const w = canvas.width || 380;
  const h = canvas.height || 148;
  context.clearRect(0, 0, w, h);
  context.fillStyle = "#0c1412";
  context.fillRect(0, 0, w, h);

  const groundY = 26;
  const bottomY = h - 16;
  const depthScale = (bottomY - groundY) / profile.maxProfileDepthM;
  const yForDepth = (depthM) => groundY + depthM * depthScale;

  // Depth grid lines each 1 m
  context.strokeStyle = "rgba(226, 240, 225, 0.08)";
  context.lineWidth = 1;
  context.fillStyle = "#7a887f";
  context.font = "9px monospace";
  for (let m = 1; m <= Math.floor(profile.maxProfileDepthM); m += 1) {
    const ym = yForDepth(m);
    context.beginPath();
    context.moveTo(28, ym);
    context.lineTo(w - 8, ym);
    context.stroke();
    context.fillText(`${m}m`, 4, ym + 3);
  }

  // Optional active surface water ponding banner above datum
  if (profile.waterExposure?.dewateringAdvisory) {
    const pondHeight = Math.min(12, Math.max(4, profile.waterExposure.peakWaterDepthM * 25));
    context.fillStyle = "rgba(120, 219, 208, 0.35)";
    context.fillRect(60, groundY - pondHeight, w - 120, pondHeight);
    context.fillStyle = "#8ce7dc";
    context.fillText(`Surface water ${(profile.waterExposure.peakWaterDepthM * 100).toFixed(1)} cm`, 64, groundY - 4);
  }

  // Road carriageway slab indicator when trench intersects a synthetic corridor
  if (profile.roadCorridorOverlaps?.length) {
    context.fillStyle = "rgba(162, 174, 166, 0.45)";
    context.fillRect(48, groundY - 3, w - 96, 3);
  }

  // Ground line (relative approx datum)
  context.strokeStyle = "rgba(201, 240, 108, 0.72)";
  context.lineWidth = 1.5;
  context.beginPath();
  context.moveTo(28, groundY);
  context.lineTo(w - 8, groundY);
  context.stroke();

  // Proposed excavation cut envelope
  const trenchW = Math.max(76, Math.min(180, profile.trenchWidthM * 42));
  const trenchX = (w - trenchW) / 2;
  const trenchBottomY = Math.min(bottomY, yForDepth(profile.trenchDepthM));
  context.fillStyle = "rgba(255, 188, 115, 0.12)";
  context.fillRect(trenchX, groundY, trenchW, trenchBottomY - groundY);
  context.strokeStyle = "#ffbc73";
  context.lineWidth = 1.5;
  context.setLineDash([4, 3]);
  context.strokeRect(trenchX, groundY, trenchW, trenchBottomY - groundY);
  context.setLineDash([]);
  context.fillStyle = "#f2c68c";
  context.fillText(`Cut ${profile.trenchWidthM.toFixed(1)}×${profile.trenchDepthM.toFixed(1)}m`, trenchX + 6, trenchBottomY - 5);

  // Synthetic utilities positioned by declared top/bottom depth intervals
  for (let index = 0; index < profile.utilities.length; index += 1) {
    const asset = profile.utilities[index];
    const yTop = yForDepth(asset.depthTopM);
    const yBot = yForDepth(asset.depthBottomM);
    const barH = Math.max(4, yBot - yTop);
    const direct = asset.relation === "direct";
    const barX = direct ? trenchX - 18 : trenchX + trenchW + 8;
    const barW = direct ? trenchW + 36 : 70;
    context.fillStyle = asset.color || "#78dbd0";
    context.globalAlpha = direct ? 0.92 : 0.45;
    context.fillRect(barX, yTop, barW, barH);
    context.globalAlpha = 1;
    context.fillStyle = "#e3ece4";
    context.fillText(`${asset.name} (${asset.depthTopM.toFixed(2)}–${asset.depthBottomM.toFixed(2)}m)`, Math.min(w - 175, Math.max(32, barX + 4)), yTop - 2);
  }

  // Explicit unknown-depth warning zone for unverified imported infrastructure overlaps
  if (profile.importedUnknowns.length > 0) {
    const unkY = bottomY - 14;
    context.fillStyle = "rgba(255, 137, 110, 0.16)";
    context.fillRect(32, unkY, w - 44, 14);
    context.strokeStyle = "rgba(255, 137, 110, 0.65)";
    context.strokeRect(32, unkY, w - 44, 14);
    context.fillStyle = "#ff9d86";
    const first = profile.importedUnknowns[0];
    context.fillText(
      `Imported (${profile.importedUnknowns.length}): depth UNKNOWN · ±${first.effectiveBufferM.toFixed(1)}m horiz.`,
      38,
      unkY + 10,
    );
  }
}

function readExcavationFormDimensions() {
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
  if (!form.checkValidity() || Object.values(dimensions).some((value) => !Number.isFinite(value))
      || dimensions.lengthM <= 0 || dimensions.lengthM > 80
      || dimensions.widthM <= 0 || dimensions.widthM > 12
      || dimensions.depthM <= 0 || dimensions.depthM > 8
      || dimensions.angleDeg < -180 || dimensions.angleDeg > 180) {
    return null;
  }
  return dimensions;
}

const volumeFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 3 });

function updateExcavationVolume(dimensions) {
  $("#excavationVolume").value = dimensions
    ? volumeFormat.format(dimensions.widthM * dimensions.lengthM * dimensions.depthM) + " m³"
    : "—";
}

function forgetExcavationCheck() {
  state.lastExcavation = null;
  $("#saveExcavationAlternative").disabled = true;
}

function runExcavationCheck() {
  const dimensions = readExcavationFormDimensions();
  updateExcavationVolume(dimensions);
  if (!dimensions) {
    elements.excavationResult.textContent = "Enter valid positive excavation dimensions.";
    forgetExcavationCheck();
    return;
  }
  const screening = screenExcavationWithContext(dimensions, {
    syntheticBuildings: scene.buildings,
    reviewedImports: scene.getReviewedImportRecords(),
    simulationRenderResult: scene.result,
    frameIndex: scene.frameIndex,
  });
  renderExcavationBox(screening);
  drawExcavationProfile(dimensions, screening);
  // Record the result this cut was screened against now, not when it is saved.
  state.lastExcavation = {
    dimensions,
    screening,
    producerLabel: waterProducerLabel(scene.result),
    timeSeconds: scene.result?.frames?.[screening.surfaceWaterExposure?.frameIndex]?.timeSeconds ?? null,
  };
  $("#saveExcavationAlternative").disabled = false;
  scene.showExcavation({
    ...dimensions,
    status: screening.overallStatus === "horizontal-overlap-depth-unknown" ? "nearby" : screening.overallStatus,
    directAssets: screening.syntheticUtilities.direct,
  });
}

$("#excavationPresetBar")?.addEventListener("click", (event) => {
  const button = event.target.closest(".excavation-preset-btn");
  if (!button) return;
  const form = $("#excavationForm");
  form.elements.namedItem("length").value = button.dataset.length;
  form.elements.width.value = button.dataset.width;
  form.elements.depth.value = button.dataset.depth;
  form.elements.angle.value = button.dataset.angle;
  runExcavationCheck();
});

$("#excavationNudgePad")?.addEventListener("click", (event) => {
  const button = event.target.closest(".excavation-nudge-btn");
  if (!button) return;
  const dx = Number(button.dataset.dx) || 0;
  const dy = Number(button.dataset.dy) || 0;
  const dangle = Number(button.dataset.dangle) || 0;
  state.selectedLocation = {
    x: Math.max(-124, Math.min(124, Number((state.selectedLocation.x + dx).toFixed(1)))),
    y: Math.max(-124, Math.min(124, Number((state.selectedLocation.y + dy).toFixed(1)))),
  };
  elements.pickLocationText.textContent = `Local offset: ${state.selectedLocation.x.toFixed(1)} m east, ${state.selectedLocation.y.toFixed(1)} m north`;
  const form = $("#excavationForm");
  if (dangle !== 0) {
    let angle = (Number(form.elements.angle.value) || 0) + dangle;
    while (angle > 180) angle -= 360;
    while (angle < -180) angle += 360;
    form.elements.angle.value = String(Number(angle.toFixed(3)));
  }
  runExcavationCheck();
});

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
    evidenceGraph: state.evidenceGraph,
    consequenceGraph: state.consequenceGraph,
    metricsProducer: "screening-model (baseline, trialDrains, calculationModel and evidenceGraph describe the browser run)",
    consequenceProducer: state.producer,
    externalSolver: solverAvailable()
      ? {
          status: state.solver.status,
          catalogEntries: state.solver.entries,
          baselineRun: { manifest: state.solver.baseline.manifest, metrics: state.solver.baseline.output.metrics, checks: state.solver.baseline.solverChecks, lakeAtRest: state.solver.baseline.lakeAtRest },
          branchRun: state.solver.branch
            ? { manifest: state.solver.branch.manifest, metrics: state.solver.branch.output.metrics, checks: state.solver.branch.solverChecks, lakeAtRest: state.solver.branch.lakeAtRest }
            : null,
          producerComparison: {
            baseline: compareProducers(state.resultSet.baseline, state.solver.baseline),
            branch: state.solver.branch ? compareProducers(state.resultSet.branch, state.solver.branch) : null,
          },
          drainageComparison: state.solver.branch ? compareVerifiedDrainage(state.solver.baseline, state.solver.branch) : null,
          refinementReport: state.solver.refinementReport,
          limitation: "ANUGA results on synthetic inputs. Inlets use capacity sinks. The model has no field calibration or validation.",
        }
      : { status: state.solver.status, message: state.solver.message },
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

function finishMapPick() {
  state.isPicking = false;
  state.pickPurpose = "excavation";
  state.trenchStart = null;
  scene.cancelPick();
  scene.setTrenchStart(null);
  document.body.classList.remove("is-map-picking");
  $("#mapPickPrompt").hidden = true;
}

function startMapPick(purpose, instruction) {
  if (scene.streetMode) scene.exitStreetNavigation();
  if (scene.sourcedSurfaceShown || state.mode === "future") updateMode("surface", { skipDialog: true });
  state.pickPurpose = purpose;
  state.isPicking = true;
  state.trenchStart = null;
  closeDialog(purpose === "drain" ? dialogs.rainfall : dialogs.excavation);
  document.body.classList.add("is-map-picking");
  $("#mapPickPrompt").hidden = false;
  $("#mapPickInstruction").textContent = instruction;
  $("#cancelMapPick").focus();
  scene.armPick();
}

function cancelMapPick() {
  const dialog = state.pickPurpose === "drain" ? dialogs.rainfall : dialogs.excavation;
  finishMapPick();
  openDialog(dialog);
}

function handleMapPick(location) {
  if (!state.isPicking) return;
  const purpose = state.pickPurpose;
  if (purpose === "trench-line") {
    if (!state.trenchStart) {
      state.trenchStart = location;
      scene.setTrenchStart(location);
      $("#mapPickInstruction").textContent = "Select the end of the trench, 1–80 m from the start.";
      scene.armPick();
      return;
    }
    let cut;
    try {
      cut = excavationCenterline(state.trenchStart, location);
    } catch (error) {
      $("#mapPickInstruction").textContent = error.message;
      scene.armPick();
      return;
    }
    location = { x: cut.x, y: cut.y };
    const form = $("#excavationForm");
    form.elements.namedItem("length").value = cut.lengthM.toFixed(3);
    form.elements.angle.value = cut.angleDeg.toFixed(3);
  }
  finishMapPick();
  if (purpose === "drain") {
    $("#customDrainEast").value = location.x.toFixed(1);
    $("#customDrainNorth").value = location.y.toFixed(1);
    elements.modeNote.textContent = "Drain inlet candidate · " + location.x.toFixed(0) + " m E / " + location.y.toFixed(0) + " m N";
    openDialog(dialogs.rainfall);
    return;
  }
  state.selectedLocation = location;
  elements.pickLocationText.textContent = "Local offset: " + location.x.toFixed(1) + " m east, " + location.y.toFixed(1) + " m north";
  elements.modeNote.textContent = "Location selected · " + location.x.toFixed(0) + " m E / " + location.y.toFixed(0) + " m N";
  runExcavationCheck();
  openDialog(dialogs.excavation);
}

scene = new MapScene({
  container: $("#cesiumContainer"),
  canvas: $("#fallbackCanvas"),
  errorBanner: $("#cesiumError"),
  grid,
  onPick: handleMapPick,
  onFieldInspect: renderFieldInspection,
  onEditableBuildingPick: (id) => futureEditor?.selectBuilding(id),
  onConstructionGroundPick: (point) => futureEditor?.placeConstruction(point),
  onBuildingInspect: (record) => {
    if (record) buildingInspector.show(record.featureId);
  },
  onStreetModeChange: (active, details = {}) => {
    const button = $("#streetMode");
    button.setAttribute("aria-pressed", String(active));
    button.textContent = active ? "EXIT" : "1P";
    button.setAttribute("aria-label", active ? "Exit street-level exploration" : "Enter street-level exploration");
    button.title = active ? "Exit street-level exploration · Escape" : "Street-level exploration · W A S D · click map for mouse look";
    button.disabled = !details.available;
    $("#streetShadows").hidden = !details.available;
    document.body.classList.toggle("is-street-mode", active);
    if (active) {
      if (state.isPicking) finishMapPick();
      const importedCount = details.obstacleSummary?.importedBuildingCount || 0;
      const collisionNote = importedCount > 0
        ? `synthetic + ${importedCount} unverified imported building footprint(s) (session-only clearance)`
        : "synthetic building clearance only";
      elements.modeNote.textContent = details.reason === "pointer-lock-denied"
        ? `Street view · mouse look unavailable; use WASD and arrow keys · ${collisionNote}`
        : `Street view · WASD move · Shift run · click for mouse look · Escape exit · ${collisionNote}`;
    } else if (state.mode) {
      updateMode(state.mode, { skipDialog: true });
    }
  },
  onEnvironmentChange: ({ mode, date }) => {
    const button = $("#lightingToggle");
    const localTime = formatIndiaLocalTime(date);
    const night = mode === "night";
    button.textContent = night ? "☾" : "☼";
    button.setAttribute("aria-pressed", String(night));
    button.setAttribute("aria-label", night ? "Switch scene lighting to daytime" : "Switch scene lighting to nighttime");
    button.title = `View-only solar lighting · ${localTime} IST · ${night ? "switch to day" : "switch to night"}`;
    if (scene) updateRainOverlay(Number(elements.timeSlider.value) || 0);
  },
});
terrainContextUi = initializeTerrainContext(scene, $("#terrainPanel"), updateTerrainPresentation);
futureEditor = initializeVisualEditUI($("#futurePanel"), { scene, downloadText });
const planningDialog = $("#planningDialog");
const planning = createPlanningExecution({
  solverOrigin: localSolver,
  pageLocation: location,
  getBaselineIdentity: () => String(solverToken) + ":" + (state.resultSet?.baseline.manifest.runId ?? "original"),
});
let priorPlanningFieldMode = null;
initializePlanningUI(planningDialog, {
  controller: planning,
  downloadText,
  preview(record) {
    priorPlanningFieldMode ??= scene.waterFieldMode;
    scene.setComparisonResults(null, null);
    scene.setSimulationResult(record.renderResult);
    scene.setFrame(record.renderResult.frames.length - 1);
    scene.setDrains(drainsFromRunRecord(record));
    scene.setMode("rainfall");
    scene.setWaterFieldMode("depth");
  },
  restore() {
    if (priorPlanningFieldMode === null) return;
    const current = state.currentRunRecord;
    scene.setDrains(current ? drainsFromRunRecord(current) : createSyntheticDrains(false));
    scene.setSimulationResult(current ? renderResultFor(current) : null);
    syncComparisonInScene();
    scene.setFrame(Number(elements.timeSlider.value) || 0);
    scene.setMode(state.mode);
    scene.setWaterFieldMode(priorPlanningFieldMode);
    priorPlanningFieldMode = null;
  },
});
$("#planningOpen").addEventListener("click", () => {
  stopPlayback();
  openDialog(planningDialog);
});
if (new URLSearchParams(location.search).get("renderMetrics") === "1") {
  // Read-only diagnostics for browser verification; exposes no mutable scene state.
  window.__urbanTwinFlowTracers = () => Object.freeze(scene.flowTracerStatus());
  window.__urbanTwinStreetObstacles = () => Object.freeze(scene.getStreetObstacleSummary());
  window.__urbanTwinVisualBuildingEdit = (assetId) => Object.freeze(scene.getVisualBuildingEditStatus(assetId));
  window.__urbanTwinConstructionGround = (eastM, northM) => scene.getVisualConstructionGroundPosition(eastM, northM);
}
$("#streetMode").disabled = !scene.streetNavigationAvailable;
$("#streetShadows").hidden = !scene.streetNavigationAvailable;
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

$("#excavateButton").addEventListener("click", () => {
  const preview = readExcavationFormDimensions();
  updateExcavationVolume(preview);
  if (preview) {
    const screening = screenExcavationWithContext(preview, {
      syntheticBuildings: scene.buildings,
      reviewedImports: scene.getReviewedImportRecords(),
      simulationRenderResult: scene.result,
      frameIndex: scene.frameIndex,
    });
    drawExcavationProfile(preview, screening);
  }
  openDialog(dialogs.excavation);
});
$("#rainButton").addEventListener("click", () => openDialog(dialogs.rainfall));
$("#aboutButton").addEventListener("click", () => openDialog(dialogs.about));
$("#importGeoJsonButton").addEventListener("click", () => openDialog(dialogs.geoJson));
$("#reviewDocumentButton").addEventListener("click", () => openDialog(dialogs.documentReview));
$("#loadDocumentReview").addEventListener("click", loadDocumentReview);
$("#clearDocumentReview").addEventListener("click", clearDocumentReviewFiles);
$("#documentRecordFile").addEventListener("change", () => clearDocumentReviewState("Candidate file selection changed. Verify both files again before reviewing."));
$("#documentSourcePdf").addEventListener("change", () => clearDocumentReviewState("PDF file selection changed. Verify both files again before reviewing."));
$("#documentPreviousPage").addEventListener("click", () => showDocumentReviewPage(documentReviewSession.currentPageIndex - 1));
$("#documentNextPage").addEventListener("click", () => showDocumentReviewPage(documentReviewSession.currentPageIndex + 1));
for (const selector of ["#documentTranscriptDecision", "#documentCorrectedText", "#documentReviewerNote"]) {
  $(selector).addEventListener("input", () => {
    currentDocumentDraft();
    renderDocumentReviewList();
  });
  $(selector).addEventListener("change", () => {
    currentDocumentDraft();
    renderDocumentReviewList();
  });
}
$("#recordDocumentPageReview").addEventListener("click", recordCurrentDocumentPageReview);
$("#documentReviewAttestation").addEventListener("change", renderDocumentReviewList);
$("#exportDocumentReview").addEventListener("click", exportDocumentReview);
dialogs.documentReview.addEventListener("close", clearDocumentReviewFiles);
$("#chooseGeoJsonButton").addEventListener("click", () => $("#geoJsonFile").click());
$("#cancelGeoJson").addEventListener("click", () => closeDialog(dialogs.geoJson));
$("#geoJsonFile").addEventListener("change", (event) => {
  clearPendingGeoJsonImport("Selected file changed. Validate and review it before adding the visual layer.");
  const file = event.currentTarget.files?.[0];
  $("#geoJsonFileName").textContent = file ? file.name : "No file selected";
  if (file) {
    const format = /\.osm$/i.test(file.name) ? "OSM XML 0.6"
      : /\.kml$/i.test(file.name) ? "KML 2.2"
        : /\.xml$/i.test(file.name) ? "XML · detected from root element" : "GeoJSON";
    $("#geoJsonStatus").textContent = `${(file.size / 1024).toFixed(1)} KB · detected as ${format} · input limits apply`;
  }
});
const geoJsonProvenanceFields = [
  "#geoJsonLayerName", "#geoJsonSourceName", "#geoJsonLicense", "#geoJsonSourceDate",
  "#geoJsonSourceLocation", "#geoJsonAssetCategory", "#geoJsonAccuracy",
  "#geoJsonAccuracyBasis", "#geoJsonExtractionMethod", "#geoJsonAttribution",
];
for (const selector of geoJsonProvenanceFields) {
  $(selector).addEventListener("input", () => {
    clearPendingGeoJsonImport("Provenance changed. Validate and review the file again.");
  });
  $(selector).addEventListener("change", () => {
    clearPendingGeoJsonImport("Provenance changed. Validate and review the file again.");
  });
}
async function reviewPinnedPilotLayer(loaderName, checkingText, readyText) {
  clearPendingGeoJsonImport(checkingText);
  const epoch = geoReviewEpoch;
  try {
    const geography = await import("./pilot-geography.js");
    const parsed = await geography[loaderName]();
    if (geoReviewEpoch !== epoch) return;
    pendingGeoJsonImport = parsed;
    renderGeoJsonReview(parsed);
    $("#geoJsonStatus").textContent = readyText;
  } catch (error) {
    if (geoReviewEpoch === epoch) $("#geoJsonStatus").textContent = error.message;
  }
}

$("#reviewPilotStreets").addEventListener("click", () => reviewPinnedPilotLayer(
  "loadPilotStreetLayer",
  "Checking the bundled Chennai street extract…",
  "Review the source and extent before adding these public streets as visual context.",
));
$("#reviewPilotBuildings").addEventListener("click", () => reviewPinnedPilotLayer(
  "loadPilotBuildingReconstruction",
  "Checking the bundled Chennai footprints and height evidence…",
  "Review the source, height coverage and extent before adding the building layer.",
));
$("#reviewGeoJsonButton").addEventListener("click", async () => {
  const file = $("#geoJsonFile").files?.[0];
  const button = $("#reviewGeoJsonButton");
  const status = $("#geoJsonStatus");
  if (!file) {
    status.textContent = "Choose a GeoJSON or OSM XML file first.";
    return;
  }
  button.disabled = true;
  button.textContent = "Checking…";
  clearPendingGeoJsonImport();
  const epoch = geoReviewEpoch;
  status.textContent = "Validating coordinates and geometry, computing file fingerprint and geographic bounds…";
  try {
    const maximumCharacters = Math.max(GEOJSON_IMPORT_LIMITS.maxCharacters, OSM_IMPORT_LIMITS.maxCharacters, KML_IMPORT_LIMITS.maxCharacters);
    if (file.size > maximumCharacters) {
      throw new RangeError(`Selected file exceeds the ${maximumCharacters} byte import limit.`);
    }
    const { bytes, sha256 } = await fingerprintFile(file);
    if (geoReviewEpoch !== epoch) return;
    const sourceText = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const xmlRoot = xmlRootLocalName(sourceText);
    const isOsm = xmlRoot ? xmlRoot === "osm" : /\.osm$/i.test(file.name);
    const isKml = xmlRoot ? xmlRoot === "kml" : /\.kml$/i.test(file.name);
    const metadata = {
      layerName: $("#geoJsonLayerName").value || file.name,
      sourceName: $("#geoJsonSourceName").value || (isOsm ? "OpenStreetMap" : file.name),
      license: $("#geoJsonLicense").value || (isOsm ? "Open Database License 1.0 (ODbL)" : "Unspecified · review required"),
      attribution: $("#geoJsonAttribution").value || (isOsm ? "© OpenStreetMap contributors" : $("#geoJsonSourceName").value || file.name),
      sourceDate: $("#geoJsonSourceDate").value || null,
      sourceLocation: $("#geoJsonSourceLocation").value,
      assetCategory: $("#geoJsonAssetCategory").value,
      positionalAccuracyM: $("#geoJsonAccuracy").value,
      positionalAccuracyBasis: $("#geoJsonAccuracyBasis").value,
      extractionMethod: $("#geoJsonExtractionMethod").value,
      sourceContentSha256: sha256,
    };
    const parsed = isOsm
      ? parseOsmXmlImport(sourceText, metadata, file.name)
      : isKml
        ? parseKmlImport(sourceText, metadata, file.name)
        : parseGeoJsonImport(sourceText, metadata, file.name);
    pendingGeoJsonImport = parsed;
    renderGeoJsonReview(parsed);
    $("#addGeoJsonLayer").disabled = !$("#geoJsonRightsConfirmed").checked;
    const conversionWarnings = parsed.conversionSummary?.warnings || [];
    const warningText = conversionWarnings.length ? ` Conversion notes: ${conversionWarnings.join(" ")}` : "";
    status.textContent = `Validated ${parsed.featureCount} features. Nothing has been added to the scene; source and data claims remain unverified.${warningText}`;
  } catch (error) {
    if (epoch === geoReviewEpoch) status.textContent = error instanceof Error ? error.message : "Could not import this vector layer.";
  } finally {
    button.disabled = false;
    button.textContent = "Validate & review";
  }
});
$("#geoJsonRightsConfirmed").addEventListener("change", (event) => {
  $("#addGeoJsonLayer").disabled = !pendingGeoJsonImport || !event.currentTarget.checked;
});
$("#addGeoJsonLayer").addEventListener("click", async () => {
  const status = $("#geoJsonStatus");
  const button = $("#addGeoJsonLayer");
  if (!pendingGeoJsonImport || !$("#geoJsonRightsConfirmed").checked) {
    status.textContent = "Validate the file and confirm local display authorization before adding it.";
    return;
  }
  button.disabled = true;
  button.textContent = "Adding…";
  status.textContent = "Adding this user-attested, unverified layer to the current browser session…";
  try {
    const reviewed = attestGeoJsonImportForSession(pendingGeoJsonImport, {
      authorized: true,
      reviewedAt: new Date().toISOString(),
    });
    const provenance = reviewed.buildingProvenanceById;
    const layer = await scene.addGeoJsonLayer(reviewed, { buildingProvenanceById: provenance });
    if (provenance) buildingRecordsByLayer.set(layer.id, provenance);
    const conversionWarnings = reviewed.conversionSummary?.warnings || [];
    const heightSummary = provenance
      ? ` ${reviewed.heightCount} source-backed heights · ${reviewed.featureCount - reviewed.heightCount} flat footprints with unknown heights.`
      : reviewed.metadata.dataFormat === "OpenStreetMap XML 0.6"
      ? ` ${reviewed.conversionSummary.heightTaggedBuildings} OSM building footprints use explicit height tags; ${reviewed.conversionSummary.buildingFootprintsWithoutHeight} have no supported height. Reconstructed ${reviewed.conversionSummary.multipolygonRelationsRendered} multipolygon area relation(s); skipped ${reviewed.conversionSummary.multipolygonRelationsSkipped} eligible relation(s). Other relation types or unsupported area tags are not imported; no heights are inferred.`
      : reviewed.metadata.dataFormat === "KML 2.2"
        ? ` Parsed ${reviewed.conversionSummary.placemarks} Placemarks as ${reviewed.conversionSummary.renderedFeatures} vector features; KML styles and vertical interpretation are not applied.`
        : "";
    const obstacleSummary = layer.obstacleSummary;
    const obstacleText = obstacleSummary?.importedPolygons
      ? ` Extracted ${obstacleSummary.importedPolygons} unverified building polygon(s) for street-camera clearance (session-only; not verified or used by simulation).`
      : "";
    const skippedObstacleParts = [];
    if (obstacleSummary?.skippedInvalidGeometry) skippedObstacleParts.push(`${obstacleSummary.skippedInvalidGeometry} invalid`);
    if (obstacleSummary?.skippedOutOfBounds) skippedObstacleParts.push(`${obstacleSummary.skippedOutOfBounds} outside pilot bounds`);
    if (obstacleSummary?.skippedElevatedStructures) skippedObstacleParts.push(`${obstacleSummary.skippedElevatedStructures} elevated`);
    if (obstacleSummary?.cappedObstacles) skippedObstacleParts.push(`${obstacleSummary.cappedObstacles} over obstacle limit`);
    const skippedText = skippedObstacleParts.length
      ? ` Skipped ${skippedObstacleParts.join(", ")} building polygon(s) from navigation collision.`
      : "";
    const warningText = conversionWarnings.length ? ` Conversion notes: ${conversionWarnings.join(" ")}` : "";
    renderImportedGeoJsonLayers();
    if (state.resultSet) setReport(state.resultSet.baseline, state.resultSet.branch);
    status.textContent = `Added ${layer.featureCount} visual features to this session. The source is user-attested for local display; data claims remain unverified.${heightSummary}${obstacleText}${skippedText}${warningText}`;
    $("#geoJsonFile").value = "";
    $("#geoJsonFileName").textContent = "No file selected";
    clearPendingGeoJsonImport();
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not add this visual layer.";
  } finally {
    button.disabled = !pendingGeoJsonImport || !$("#geoJsonRightsConfirmed").checked;
    button.innerHTML = "Add visual layer <span>→</span>";
  }
});
$("#runRain").addEventListener("click", runRainfallScenario);
$("#runExcavation").addEventListener("click", runExcavationCheck);
$("#saveExcavationAlternative").addEventListener("click", () => {
  if (!state.lastExcavation) return;
  const { dimensions, screening, producerLabel, timeSeconds } = state.lastExcavation;
  state.excavationAlternativeCount += 1;
  const alternative = summarizeExcavationAlternative(dimensions, screening, {
    label: alternativeLabel(state.excavationAlternativeCount),
    producerLabel,
    timeSeconds,
  });
  state.excavationAlternatives = addExcavationAlternative(state.excavationAlternatives, alternative);
  renderExcavationAlternatives();
});

function renderExcavationAlternatives() {
  const section = $("#excavationAlternatives");
  const table = $("#excavationAlternativesTable");
  const list = state.excavationAlternatives;
  section.hidden = list.length === 0;
  table.replaceChildren();
  if (!list.length) return;
  const rows = [
    ["Centre (local m)", (a) => `${a.centerLocalM.eastM.toFixed(1)} E, ${a.centerLocalM.northM.toFixed(1)} N`],
    ["Cut (L × W × D)", (a) => `${a.lengthM.toFixed(1)} × ${a.widthM.toFixed(1)} × ${a.depthM.toFixed(1)} m`],
    ["Volume", (a) => `${a.volumeM3.toFixed(1)}\u00a0m³`],
    ["Screening status", (a) => a.statusLabel],
    ["Synthetic utilities intersected", (a) => a.syntheticUtilitiesIntersected.length ? a.syntheticUtilitiesIntersected.join(", ") : "none recorded"],
    ["Synthetic utilities within 2 m", (a) => String(a.syntheticUtilitiesNearby)],
    ["Synthetic buildings within setback", (a) => String(a.syntheticBuildingsWithinSetback)],
    ["Synthetic road corridors cut", (a) => String(a.roadCorridorsCut)],
    ["Imported overlaps · depth unknown", (a) => String(a.importedOverlapsDepthUnknown)],
    ["Modeled ponding at cut", (a) => (a.pondingState === "advisory"
      ? `${(a.modeledPondingM * 100).toFixed(1)}\u00a0cm`
      : (a.pondingState === "no-run" ? "no run" : `below ${DEWATERING_ADVISORY_DEPTH_M * 1000} mm advisory`))],
    ["Water result screened", (a) => (a.waterSource
      ? `${a.waterSource.producerLabel} · run ${a.waterSource.runLabel} · ${a.waterSource.timeLabel}`
      : "—")],
    ["Unmapped infrastructure", (a) => a.unmappedInfrastructure],
  ];
  const head = document.createElement("tr");
  head.append(document.createElement("th"));
  list.forEach((alternative, index) => {
    const cell = document.createElement("th");
    const focus = document.createElement("button");
    focus.type = "button";
    focus.className = "excavation-alt-focus";
    focus.textContent = alternative.label;
    focus.title = "Restore this cut in the editor and 3D view";
    focus.addEventListener("click", () => restoreExcavationAlternative(index));
    cell.append(focus);
    head.append(cell);
  });
  table.append(head);
  for (const [label, read] of rows) {
    const tr = document.createElement("tr");
    const name = document.createElement("th");
    name.scope = "row";
    name.textContent = label;
    tr.append(name);
    for (const alternative of list) {
      const td = document.createElement("td");
      td.textContent = read(alternative);
      tr.append(td);
    }
    table.append(tr);
  }
  const note = document.createElement("caption");
  note.textContent = `Up to ${MAX_EXCAVATION_ALTERNATIVES} cuts. Counts come from the same synthetic and reviewed-import screening; none of them establishes that a cut is safe. Ponding is the depth at the named run's screened frame, so cuts screened against different runs or times are not directly comparable.`;
  table.prepend(note);
}

function restoreExcavationAlternative(index) {
  const alternative = state.excavationAlternatives[index];
  if (!alternative) return;
  const form = $("#excavationForm");
  form.elements.namedItem("length").value = alternative.lengthM;
  form.elements.width.value = alternative.widthM;
  form.elements.depth.value = alternative.depthM;
  form.elements.angle.value = alternative.angleDeg;
  state.selectedLocation = { x: alternative.centerLocalM.eastM, y: alternative.centerLocalM.northM };
  elements.pickLocationText.textContent = `Local offset: ${state.selectedLocation.x.toFixed(1)} m east, ${state.selectedLocation.y.toFixed(1)} m north`;
  runExcavationCheck();
}
$("#excavationForm").addEventListener("input", () => {
  if (scene.currentExcavation) runExcavationCheck();
  else {
    // The form no longer describes the last checked cut.
    forgetExcavationCheck();
    updateExcavationVolume(readExcavationFormDimensions());
  }
});
function refreshPilotSearchResults() {
  const input = $("#pilotSearchInput");
  const list = $("#pilotSearchResults");
  if (!input || !list) return;
  const query = input.value;
  if (!query.trim()) {
    list.hidden = true;
    list.replaceChildren();
    return;
  }
  const index = buildPilotLocationIndex({
    syntheticBuildings: scene.buildings,
    reviewedImports: scene.getReviewedImportRecords(),
  });
  const matches = searchPilotLocations(index, query, { limit: 8 });
  list.replaceChildren();
  if (!matches.length) {
    list.hidden = true;
    return;
  }
  for (const match of matches) {
    const option = document.createElement("button");
    option.type = "button";
    option.className = "pilot-search-item";
    const name = document.createElement("span");
    name.textContent = match.label;
    const tag = document.createElement("small");
    tag.textContent = match.provenanceStatus === "synthetic" ? "SYNTHETIC" : "UNVERIFIED IMPORT";
    option.append(name, tag);
    option.addEventListener("click", () => {
      scene.focusLocalArea({ eastM: match.eastM, northM: match.northM, label: match.label });
      list.hidden = true;
      input.value = match.label;
    });
    list.append(option);
  }
  list.hidden = false;
}
$("#pilotSearchInput")?.addEventListener("input", refreshPilotSearchResults);
$("#pilotSearchInput")?.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    const first = $("#pilotSearchResults .pilot-search-item");
    if (first) first.click();
  } else if (event.key === "Escape") {
    $("#pilotSearchResults").hidden = true;
  }
});
$("#compareButton").addEventListener("click", compareBranch);
$("#producerButton").addEventListener("click", () => setProducer(state.producer === "solver" ? "screening" : "solver"));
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

$("#pickLocationButton").addEventListener("click", () =>
  startMapPick("excavation", "Select the center of the cut inside the study extent."));
$("#drawTrenchButton").addEventListener("click", () =>
  startMapPick("trench-line", "Select the start of the trench inside the study extent."));
$("#pickDrainLocationButton").addEventListener("click", () =>
  startMapPick("drain", "Select a virtual inlet location inside the study extent."));
$("#cancelMapPick").addEventListener("click", cancelMapPick);
$("#addCustomDrainButton").addEventListener("click", () => {
  const east = Number($("#customDrainEast").value);
  const north = Number($("#customDrainNorth").value);
  const capacity = Number($("#customDrainCapacity").value);
  if (!Number.isFinite(east) || !Number.isFinite(north) || !Number.isFinite(capacity) || capacity <= 0 || capacity > 0.08) {
    elements.intensityPreview.textContent = "Enter valid virtual inlet coordinates & capacity";
    return;
  }
  if (state.customVirtualDrains.length >= 30) {
    elements.intensityPreview.textContent = "Custom virtual inlet limit reached (max 30)";
    return;
  }
  const usedIds = new Set(state.customVirtualDrains.map((drain) => drain.id));
  let nextNumber = 1;
  while (usedIds.has("custom-virtual-" + nextNumber)) nextNumber += 1;
  state.customVirtualDrains.push({
    id: "custom-virtual-" + nextNumber,
    x: Math.max(-124, Math.min(124, Number(east.toFixed(1)))),
    y: Math.max(-124, Math.min(124, Number(north.toFixed(1)))),
    capacityM3s: Number(capacity.toFixed(6)),
  });
  renderCustomDrainList();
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

function applyTimelineFrame(index) {
  if (!state.currentResult) return;
  const clamped = Math.max(0, Math.min(state.currentResult.steps, Math.trunc(index)));
  elements.timeSlider.value = String(clamped);
  scene.setFrame(clamped);
  updateTimeline(clamped);
}

elements.timeSlider.addEventListener("input", () => {
  applyTimelineFrame(Number(elements.timeSlider.value));
});

function stopPlayback() {
  state.playing = false;
  window.clearInterval(state.playTimer);
  state.playTimer = null;
  elements.playButton.textContent = "▶";
  elements.playButton.setAttribute("aria-label", "Play timeline");
}

function startPlayInterval() {
  window.clearInterval(state.playTimer);
  state.playTimer = window.setInterval(() => {
    const next = Number(elements.timeSlider.value) + 1;
    if (next > state.currentResult.steps) {
      stopPlayback();
      return;
    }
    applyTimelineFrame(next);
  }, playbackIntervalMs(state.playbackSpeed));
}

elements.playButton.addEventListener("click", () => {
  if (!state.currentResult) return;
  if (state.playing) {
    stopPlayback();
    return;
  }
  if (Number(elements.timeSlider.value) >= state.currentResult.steps) {
    applyTimelineFrame(0);
  }
  state.playing = true;
  elements.playButton.textContent = "Ⅱ";
  elements.playButton.setAttribute("aria-label", "Pause timeline");
  startPlayInterval();
});

$("#stepBackButton").addEventListener("click", () => {
  if (!state.currentResult) return;
  if (state.playing) stopPlayback();
  applyTimelineFrame(Number(elements.timeSlider.value) - 1);
});

$("#stepForwardButton").addEventListener("click", () => {
  if (!state.currentResult) return;
  if (state.playing) stopPlayback();
  applyTimelineFrame(Number(elements.timeSlider.value) + 1);
});

$("#playbackSpeedButton").addEventListener("click", () => {
  const currentIdx = PLAYBACK_SPEED_OPTIONS.indexOf(state.playbackSpeed);
  state.playbackSpeed = PLAYBACK_SPEED_OPTIONS[(currentIdx + 1) % PLAYBACK_SPEED_OPTIONS.length];
  const label = state.playbackSpeed + "×";
  $("#playbackSpeedButton").textContent = label;
  $("#playbackSpeedButton").setAttribute("aria-label", "Playback speed " + label);
  if (state.playing) startPlayInterval();
});

$("#resetTimelineButton").addEventListener("click", () => {
  if (!state.currentResult) return;
  stopPlayback();
  scene.clearFieldInspection();
  applyTimelineFrame(0);
});

$("#zoomIn").addEventListener("click", () => scene.zoom(1));
$("#zoomOut").addEventListener("click", () => scene.zoom(-1));
$("#resetView").addEventListener("click", () => scene.resetView());
$("#lightingToggle").addEventListener("click", () => scene.toggleSolarLighting());
$("#streetShadows").addEventListener("click", (event) => {
  event.currentTarget.setAttribute("aria-pressed", String(scene.toggleStreetShadows()));
});
$("#massingToggle").addEventListener("click", (event) => {
  const visible = scene.setSyntheticMassingVisible(!scene.syntheticMassingVisible);
  event.currentTarget.setAttribute("aria-pressed", String(!visible));
  event.currentTarget.title = visible
    ? "Hide the synthetic building massing to see reviewed OSM footprints · calculations keep the synthetic grid"
    : "Show the synthetic building massing";
  updateMode(state.mode, { skipDialog: true });
});
$("#waterFieldModeButton").addEventListener("click", () => {
  const modes = scene.waterDisplayModes();
  const currentIndex = modes.indexOf(scene.waterFieldMode);
  const next = modes[(currentIndex + 1) % modes.length];
  scene.setWaterFieldMode(next);
  updateFieldModeButton();
  updateRainOverlay(Number(elements.timeSlider.value) || 0);
});
$("#streetMode").addEventListener("click", () => {
  if (!scene.toggleStreetNavigation()) {
    elements.modeNote.textContent = "Street view requires the Cesium renderer; the local illustration is not navigable in 3D";
  }
});

window.addEventListener("keydown", (event) => {
  if (planningDialog.open) return;
  if (state.isPicking) {
    if (event.key === "Escape") {
      event.preventDefault();
      cancelMapPick();
    }
    return;
  }
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement
      || event.target instanceof HTMLSelectElement || event.target.isContentEditable) return;
  if (scene.streetMode && event.key !== "Escape") return;
  if (event.key === "1") updateMode("surface");
  if (event.key === "2") updateMode("underground");
  if (event.key === "3") updateMode("terrain");
  if (event.key === "4") updateMode("rainfall");
  if (event.key === "5" && !document.querySelector("dialog[open]")) updateMode("future");
  if (event.key.toLowerCase() === "e" && !dialogs.geoJson.open && !dialogs.documentReview.open && !dialogs.excavation.open && !dialogs.rainfall.open && !dialogs.report.open) {
    if (scene.sourcedSurfaceShown || state.mode === "future") updateMode("surface", { skipDialog: true });
    openDialog(dialogs.excavation);
  }

});

window.addEventListener("beforeunload", () => {
  stopPlayback();
  rainOverlay.destroy();
  clearDocumentReviewFiles();
  scene.destroy();
});
