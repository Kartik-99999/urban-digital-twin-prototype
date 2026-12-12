import { compareFloodRoadRoutes, loadPilotRoadExposure } from "./flood-road-exposure.js";

function option(value, label) {
  const element = document.createElement("option");
  element.value = value;
  element.textContent = label;
  return element;
}

function markerOptions(study) {
  const roadNames = new Map();
  for (const edge of study.edges) {
    if (!edge.name || edge.coverage === "outside-model") continue;
    for (const id of [edge.fromNodeId, edge.toNodeId]) {
      if (!roadNames.has(id)) roadNames.set(id, edge.name);
    }
  }
  return study.nodes.map(({ id, eastM, northM, kind }) => option(id,
    (roadNames.get(id) ?? "Mapped road") + (kind === "domain-boundary" ? " · boundary" : "")
    + " · E " + Math.round(eastM) + " m, N " + Math.round(northM) + " m"));
}

function diagram(canvas, study, routes) {
  const context = canvas.getContext("2d");
  if (!context) return;
  const { width, height } = canvas;
  const nodes = new Map(study.nodes.map((node) => [node.id, node]));
  const edges = new Map(study.edges.filter((edge) => edge.coverage !== "outside-model").map((edge) => [edge.id, edge]));
  const scale = (height - 20) / 256;
  const x = (value) => width / 2 + value * scale;
  const y = (value) => height / 2 - value * scale;
  context.fillStyle = "#0c1614";
  context.fillRect(0, 0, width, height);
  function stroke(ids, color, lineWidth, dash = []) {
    context.strokeStyle = color;
    context.lineWidth = lineWidth;
    context.setLineDash(dash);
    context.beginPath();
    for (const id of ids) {
      const edge = edges.get(id);
      const from = nodes.get(edge.fromNodeId);
      const to = nodes.get(edge.toNodeId);
      context.moveTo(x(from.eastM), y(from.northM));
      context.lineTo(x(to.eastM), y(to.northM));
    }
    context.stroke();
  }
  stroke(edges.keys(), "#344c46", 1);
  stroke([...edges.values()].filter(({ exceedsThreshold }) => exceedsThreshold).map(({ id }) => id), "#ffbc73", 2, [2, 2]);
  if (routes) {
    stroke(routes.baseline.edgeIds, "#78dbd0", 4);
    stroke(routes.constrained.edgeIds, "#c9f06c", 2, [4, 2]);
  }
}

function routeLabel({ status, distanceM }) {
  if (status === "connected") return distanceM.toFixed(1) + " m";
  if (status === "outside-model") return "endpoint outside modeled coverage";
  return "no connection through covered segments";
}

export function initializeRoadExposureUI(root) {
  const read = (id) => root.querySelector("#" + id);
  const frame = read("roadExposureFrame");
  const threshold = read("roadExposureThreshold");
  const status = read("roadExposureStatus");
  const controls = read("roadExposureControls");
  const from = read("roadExposureFrom");
  const to = read("roadExposureTo");
  const output = read("roadExposureResult");
  const canvas = read("roadExposureDiagram");
  let run = null;
  let study = null;
  let version = 0;

  function clear() {
    version += 1;
    study = null;
    status.textContent = "";
    output.textContent = "";
    controls.hidden = true;
  }

  function setRun(record) {
    if (record === run) return;
    run = record;
    clear();
    root.open = false;
    root.hidden = !run;
    if (!run) return;
    const frames = run.renderResult.frames;
    frame.replaceChildren(...frames.map(({ timeSeconds }, index) => option(String(index), "T+" + timeSeconds + " s")));
    frame.value = String(frames.length - 1);
  }

  frame.addEventListener("change", clear);
  threshold.addEventListener("input", clear);
  read("roadExposureLoad").addEventListener("click", async () => {
    clear();
    if (!run) return;
    const ticket = version;
    status.textContent = "Verifying roads and sampling the selected water frame.";
    try {
      const verified = await loadPilotRoadExposure(run, { frameIndex: Number(frame.value), thresholdM: threshold.valueAsNumber });
      if (ticket !== version) return;
      study = verified;
      from.replaceChildren(option("", "Select start"), ...markerOptions(study));
      to.replaceChildren(option("", "Select destination"), ...markerOptions(study));
      const { coverage, provenance } = study;
      const excluded = study.edges.filter(({ exceedsThreshold }) => exceedsThreshold).length;
      status.textContent = coverage.modelled + " fully modeled · " + coverage.partial + " clipped · "
        + coverage["outside-model"] + " outside · " + excluded + " exceed " + study.thresholdM + " m";
      read("roadExposureSource").textContent = provenance.geography.attribution + " · " + provenance.geography.license
        + " · " + provenance.solver.name + " " + provenance.solver.version + ", refinement " + provenance.solver.refinement
        + " · " + provenance.solver.runId + " · T+" + provenance.solver.timeSeconds + " s · " + provenance.solver.resultSha256;
      diagram(canvas, study, null);
      controls.hidden = false;
    } catch (error) {
      if (ticket === version) status.textContent = error.message;
    }
  });

  function clearRoute() {
    output.textContent = "";
    if (study) diagram(canvas, study, null);
  }
  from.addEventListener("change", clearRoute);
  to.addEventListener("change", clearRoute);

  read("roadExposureCompare").addEventListener("click", () => {
    if (!study) return;
    if (!from.value || !to.value || from.value === to.value) {
      output.textContent = "Choose two different modeled road points.";
      return;
    }
    const routes = compareFloodRoadRoutes(study, { fromNodeId: from.value, toNodeId: to.value });
    output.textContent = "Original geometry · " + routeLabel(routes.baseline)
      + ". Depth-filtered geometry · " + routeLabel(routes.constrained) + ".";
    if (Number.isFinite(routes.distanceDeltaM)) output.append(" Change " + routes.distanceDeltaM.toFixed(1) + " m.");
    diagram(canvas, study, routes);
  });
  return { setRun };
}
