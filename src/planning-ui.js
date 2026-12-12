import { interpretPlanningCommand } from "./planning-intent.js";
import { solverSourceLabel } from "./solver-results.js";

const LIVE_EXAMPLE = "Simulate 120 mm of uniform rainfall over three hours and compare adding a synthetic inlet at east 28 m, north -52 m, capacity 0.012 m³/s.";
const CATALOGUE_EXAMPLE = "Simulate 150 mm of uniform rainfall over three hours and compare blocking central-crossing.";
const PATTERNS = { uniform: "uniform", earlyBurst: "early burst", midEventPeak: "mid-event peak", lateBurst: "late burst" };
const PHASES = {
  approved: "Approved. Checking verified results.",
  submitting: "Submitting the approved case to the loopback solver.",
  queued: "Waiting for the local solver.",
  running: "Running in the local solver.",
  verifying: "Verifying the result bytes and case identity.",
  verified: "Verified.",
  failed: "Verification or execution failed.",
  stopped: "Stopped observing. Submitted solver work may continue.",
};

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function formatValue(value) {
  if (!Number.isFinite(value)) return "Unavailable";
  if (value === 0) return "0";
  return Number(value.toPrecision(6)).toLocaleString("en", { maximumSignificantDigits: 6 });
}

function formatMetric(value, unit) {
  return Number.isFinite(value) ? formatValue(value) + " " + unit : "Unavailable";
}

function describeIntervention(intervention) {
  if (!intervention) return "Unchanged synthetic inlet network";
  if (intervention.type === "addSyntheticInlet") {
    return "Add an inlet at E " + intervention.eastM + " m, N " + intervention.northM
      + " m with " + intervention.capacityM3s + " m³/s capacity";
  }
  return "Reduce " + intervention.group + " inlet capacity by " + intervention.blockedFraction * 100 + "%";
}

function comparisonTable(comparison) {
  const table = element("table");
  const head = table.createTHead().insertRow();
  for (const name of ["Metric", "Baseline", "Alternative", "Change"]) {
    const heading = element("th", name);
    heading.scope = "col";
    head.append(heading);
  }
  const rows = table.createTBody();
  for (const { label, unit, original, proposed, delta } of comparison.rows) {
    const row = rows.insertRow();
    const heading = element("th", label);
    heading.scope = "row";
    row.append(heading);
    for (const value of [original, proposed, delta]) row.append(element("td", formatMetric(value, unit)));
  }
  return table;
}

function explainStorage(comparison) {
  const storage = comparison.rows.find(({ key }) => key === "storedVolumeM3");
  if (!storage || !Number.isFinite(storage.delta)) return null;
  const when = "At T+" + comparison.period.endSeconds + " s, ";
  if (storage.delta === 0) return when + "both cases held the same final surface-water storage.";
  return when + "this case held " + formatMetric(Math.abs(storage.delta), storage.unit)
    + (storage.delta < 0 ? " less" : " more") + " surface water than the verified baseline.";
}

function showProvenance(card, record) {
  const { manifest, renderResult } = record;
  const producer = manifest.model.producer;
  const details = element("details");
  const data = element("dl");
  details.append(element("summary", "Inspect run evidence"), data);
  for (const [label, value] of [
    ["Producer", [producer.solver, producer.solverVersion, producer.flowAlgorithm].filter(Boolean).join(" ")],
    ["Source", solverSourceLabel(producer.source)],
    ["Mesh refinement", producer.refinement],
    ["Run ID", manifest.runId],
    ["Case identity", manifest.solverCaseKey],
    ["Result SHA-256", producer.resultSha256],
    ["Final frame", formatMetric(renderResult.frames.at(-1)?.timeSeconds, "s")],
    ["Inundation threshold", formatMetric(renderResult.fields.waterDepth.reportingThresholdM, "m")],
  ]) {
    data.append(element("dt", label), element("dd", value ?? "Unavailable"));
  }
  card.append(details);
}

function showPareto(container, report) {
  const pareto = report.evidence?.pareto;
  const identifiers = Array.isArray(pareto?.nondominated) ? pareto.nondominated
    : Array.isArray(pareto?.nondominatedCaseIds) ? pareto.nondominatedCaseIds : null;
  if (!identifiers?.length) return;
  const labels = identifiers.map((id) => report.outcomes.find((outcome) => outcome.id === id)?.label ?? id);
  const summary = element("p", "Nondominated in this experiment: " + labels.join(", ") + ".");
  summary.className = "planning-pareto";
  container.append(summary, element("p", "Objectives are final storage, inundated area and depth at the fixed probe. The comparison applies to these tested scenarios and mesh."));
}

export function initializePlanningUI(dialog, { controller, preview, restore, downloadText }) {
  const find = (id) => dialog.querySelector("#" + id);
  const form = find("planningForm");
  const input = find("planningCommand");
  const status = find("planningStatus");
  const reviewSection = find("planningReview");
  const confirm = find("planningConfirm");
  const results = find("planningResults");
  const outcomes = find("planningOutcomes");
  const mapStatus = find("planningPreview");
  const mapPanel = find("planningMapPanel");
  const returnToResults = find("planningReturn");
  const stop = find("planningStop");
  let prepared = null;
  let report = null;
  let observing = false;
  let revision = 0;

  function announce(phase, text) {
    status.dataset.status = phase;
    status.textContent = text;
  }

  function leaveMapPreview() {
    dialog.classList.remove("is-map-preview");
    mapPanel.hidden = true;
    dialog.setAttribute("aria-labelledby", "planningHeading");
    restore();
  }

  function reset() {
    revision += 1;
    controller.invalidate();
    leaveMapPreview();
    prepared = null;
    report = null;
    observing = false;
    reviewSection.hidden = true;
    results.hidden = true;
    stop.hidden = true;
    announce("draft", "");
  }

  function chooseExample(command) {
    reset();
    input.value = command;
    input.focus();
  }

  function renderReport(value) {
    outcomes.replaceChildren();
    showPareto(outcomes, value);
    for (const row of value.outcomes) {
      const card = element("article");
      card.className = "planning-outcome";
      card.append(element("h4", row.label));
      if (!row.record) {
        card.append(element("p", row.reason ?? "This case has no verified result."));
        outcomes.append(card);
        continue;
      }
      card.append(element("p", solverSourceLabel(row.record.manifest.model.producer.source)));
      const view = element("button", "View final water field");
      view.className = "text-button planning-map-action";
      view.type = "button";
      view.addEventListener("click", () => {
        preview(row.record);
        mapStatus.textContent = "Map preview · " + row.label + " · final saved frame";
        mapPanel.hidden = false;
        dialog.classList.add("is-map-preview");
        dialog.setAttribute("aria-labelledby", "planningPreview");
        returnToResults.focus();
      });
      card.append(view);
      if (row.comparison?.status === "ready") {
        const explanation = explainStorage(row.comparison);
        if (explanation) card.append(element("p", explanation));
        card.append(comparisonTable(row.comparison));
      }
      if (row.comparison?.status === "incompatible") card.append(element("p", row.comparison.reason));
      showProvenance(card, row.record);
      outcomes.append(card);
    }
    results.hidden = false;
    find("planningResultsHeading").focus();
  }

  input.addEventListener("input", reset);
  find("planningUseExample").addEventListener("click", () => chooseExample(LIVE_EXAMPLE));
  find("planningUseCatalogue").addEventListener("click", () => chooseExample(CATALOGUE_EXAMPLE));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    reset();
    const requestRevision = revision;
    const interpreted = interpretPlanningCommand(input.value);
    if (interpreted.status !== "draft") {
      announce(interpreted.status, interpreted.message);
      return;
    }
    announce("draft", "Resolving the cases against the original synthetic grid.");
    try {
      const reviewed = await controller.review(interpreted.intent);
      if (requestRevision !== revision) return;
      prepared = reviewed;
      const rainfall = reviewed.intent.rainfall;
      find("planningReviewForcing").textContent = rainfall.totalMm + " mm over " + rainfall.durationMinutes
        + " minutes · " + PATTERNS[rainfall.pattern] + " rainfall";
      if (interpreted.defaults?.length) {
        find("planningReviewForcing").append(" · " + interpreted.defaults.join(" · "));
      }
      const { model, probe, budget } = reviewed;
      find("planningReviewForcing").append(" · " + model.solver + " " + model.solverVersion + ", " + model.flowAlgorithm
        + ", refinement " + model.refinement + " · probe E " + probe.eastM + " m, N " + probe.northM
        + " m · one case at a time, with up to " + budget.maximumObservationMinutes + " minutes of browser observation");
      const cases = reviewed.cases.map((item) => {
        const row = element("li");
        row.append(element("strong", item.label), element("p", describeIntervention(item.intervention)));
        if (item.intervention?.requested) {
          row.append(element("p", "Requested position and capacity: " + describeIntervention(item.intervention.requested)
            + ". The approved case uses the resolved values above."));
        }
        if (item.affectedCells.length) {
          const cells = item.affectedCells.map(({ row, column }) => "(" + (row + 1) + ", " + (column + 1) + ")");
          row.append(element("p", "Affected grid cells (row, column): " + cells.join(", ")));
        }
        row.append(element("code", item.solverCaseKey));
        return row;
      });
      find("planningCases").replaceChildren(...cases);
      reviewSection.hidden = false;
      confirm.disabled = false;
      announce("awaiting-confirmation", "Review the exact cases, then confirm to use the verified catalogue or the local solver.");
      confirm.focus();
    } catch (error) {
      if (requestRevision === revision) announce("invalid", error.message);
    }
  });

  confirm.addEventListener("click", async () => {
    if (!prepared || observing) return;
    const requestRevision = revision;
    const approval = prepared;
    prepared = null;
    observing = true;
    stop.hidden = false;
    confirm.disabled = true;
    try {
      const result = await controller.confirm(approval, { onStatus(update) {
        if (requestRevision !== revision) return;
        const message = PHASES[update.status] ?? update.status;
        announce(update.status, [update.label, message].filter(Boolean).join(" · "));
      } });
      if (requestRevision !== revision) return;
      report = result;
      announce(result.status, result.status === "verified"
        ? "Experiment verified. Inspect or export the evidence."
        : "Review each case for its verification status.");
      renderReport(result);
    } catch (error) {
      if (requestRevision === revision) {
        announce("failed", error.message + " Review the experiment again before retrying.");
      }
    } finally {
      if (requestRevision === revision) {
        observing = false;
        stop.hidden = true;
      }
    }
  });

  find("planningExport").addEventListener("click", () => {
    if (report?.evidence) downloadText("urban-drainage-experiment.json", JSON.stringify(report.evidence, null, 2) + "\n");
  });
  find("planningClose").addEventListener("click", () => dialog.close());
  stop.addEventListener("click", () => {
    reset();
    announce("stopped", PHASES.stopped);
    input.focus();
  });
  returnToResults.addEventListener("click", () => {
    leaveMapPreview();
    find("planningResultsHeading").focus();
  });
  dialog.addEventListener("close", () => {
    leaveMapPreview();
    if (report) return;
    const stopped = observing;
    reset();
    if (stopped) announce("stopped", PHASES.stopped);
  });
}
