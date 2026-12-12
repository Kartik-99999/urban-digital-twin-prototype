import { VISUAL_EDIT_LIMITS, VisualEditHistory } from "./visual-edit-history.js";
import { CONSTRUCTION_GEOMETRY_LIMITS, normalizeConstructionGeometry } from "./visual-construction-geometry.js";

const LOCAL_EDIT_KEY = "urban-visual-edit-workspace-v1";

function heightLabel(heightM) {
  return `${Number(heightM.toFixed(3))} m`;
}

function buildingLabel(id) {
  if (id.startsWith("proposed-building-")) return `Proposal ${id.slice("proposed-building-".length)}`;
  const number = Number(id.slice("synthetic-building-".length)) + 1;
  return `Building ${number}`;
}

export function initializeVisualEditUI(panel, { scene, downloadText }) {
  const get = (id) => panel.querySelector(`#future${id}`);
  const history = new VisualEditHistory(scene.buildings);
  const assetPicker = get("Asset");
  const branchPicker = get("Branch");
  const heightInput = get("Height");
  const status = get("Status");
  let snapshot = history.snapshot();
  let selectedId = null;
  let comparing = false;
  let busy = false;
  let constructing = false;
  let invalidPlacement = null;
  let constructionError = "";
  const constructionInputs = {
    eastM: get("East"), northM: get("North"), widthM: get("Width"), lengthM: get("Length"),
    rotationDeg: get("Rotation"), heightM: get("NewHeight"),
  };
  const constructionDefaults = { eastM: "", northM: "", widthM: 12, lengthM: 16, rotationDeg: 0, heightM: 18 };
  const { minimumDimensionM, maximumDimensionM, minimumHeightM, maximumHeightM } = CONSTRUCTION_GEOMETRY_LIMITS;
  for (const input of [constructionInputs.widthM, constructionInputs.lengthM]) {
    input.min = minimumDimensionM;
    input.max = maximumDimensionM;
  }
  constructionInputs.rotationDeg.min = 0;
  constructionInputs.rotationDeg.max = 359.99;
  constructionInputs.heightM.min = minimumHeightM;
  constructionInputs.heightM.max = maximumHeightM;

  heightInput.min = String(VISUAL_EDIT_LIMITS.minimumHeightM);
  heightInput.max = String(VISUAL_EDIT_LIMITS.maximumHeightM);
  get("BranchName").maxLength = VISUAL_EDIT_LIMITS.maxBranchNameChars;

  function visibleBuildings() {
    if (comparing) return snapshot.baseline;
    const removed = new Set(snapshot.removedBuildingIds);
    return [...snapshot.baseline.filter(({ id }) => !removed.has(id)), ...snapshot.proposedBuildings];
  }

  function render({ keepInput = false, message = "" } = {}) {
    snapshot = history.snapshot();
    const { branches, activeBranchId, committedHeights, preview, commands, cursor,
      proposedBuildings, constructionPreview, demolitionPreview, removedBuildingIds } = snapshot;
    const buildings = visibleBuildings();
    const demolishing = Boolean(demolitionPreview);
    const asset = buildings.find((item) => item.id === selectedId);
    if (!asset && !comparing) selectedId = null;
    const heightM = asset ? (comparing ? asset.heightM : committedHeights[asset.id] ?? asset.heightM) : null;
    const proposedHeightM = preview && !comparing && preview.assetId === selectedId ? preview.heightM : heightM;
    const branchLabels = branches.map(({ id, name }) => (
      branches.some((branch) => branch.id !== id && branch.name === name) ? `${name} · ${id}` : name
    ));
    if (branchPicker.options.length !== branches.length
        || branches.some((branch, index) => branchPicker.options[index].value !== branch.id
          || branchPicker.options[index].text !== branchLabels[index])) {
      branchPicker.replaceChildren(...branches.map(({ id }, index) => new Option(branchLabels[index], id)));
    }
    branchPicker.value = activeBranchId;
    if (assetPicker.options.length !== buildings.length + 1
        || buildings.some((building, index) => assetPicker.options[index + 1].value !== building.id)) {
      assetPicker.replaceChildren(new Option("Choose or select on the map", ""),
        ...buildings.map(({ id }) => new Option(buildingLabel(id), id)));
    }
    assetPicker.value = asset?.id ?? "";
    assetPicker.disabled = demolishing;
    get("Construct").setAttribute("aria-pressed", String(constructing));
    get("Construct").disabled = demolishing;
    get("Construction").hidden = !constructing;
    get("BuildingPicker").hidden = constructing;
    get("Build").disabled = !constructionPreview;
    const placementStatus = get("ConstructionStatus");
    placementStatus.dataset.invalid = String(Boolean(constructionError));
    placementStatus.textContent = constructionError || (constructionPreview
      ? "Footprint checks passed. Ready to commit this visual proposal."
      : "Choose the centre of the proposed footprint.");
    get("Identity").hidden = constructing;
    get("Identity").textContent = asset
      ? `${asset.id} · ${activeBranchId} · ${asset.widthM} × ${asset.lengthM} m footprint`
      : activeBranchId;
    get("Inspector").hidden = !asset || constructing || demolishing;
    if (asset) {
      get("OriginalLabel").textContent = asset.id.startsWith("proposed-building-") ? "Construction height" : "Original height";
      get("Original").textContent = heightLabel(asset.heightM);
      get("Committed").textContent = heightLabel(heightM);
      const delta = proposedHeightM - asset.heightM;
      get("Delta").textContent = `${delta > 0 ? "+" : ""}${heightLabel(delta)}`;
      if (!keepInput) heightInput.value = String(proposedHeightM);
    }
    const invalidInput = keepInput && Boolean(message);
    heightInput.setAttribute("aria-invalid", String(invalidInput));
    heightInput.disabled = comparing && removedBuildingIds.includes(selectedId);
    get("Commit").disabled = !preview || comparing;
    get("Cancel").disabled = (!preview && !invalidInput) || comparing;
    get("Demolish").disabled = comparing;
    get("Demolition").hidden = !demolishing;
    get("DemolitionTarget").textContent = demolishing
      ? `Previewing removal of ${buildingLabel(demolitionPreview.assetId)} from this proposal.`
      : "";
    get("Undo").disabled = !snapshot.canUndo;
    get("Redo").disabled = !snapshot.canRedo;
    get("Reset").disabled = cursor === 0 && !preview && !constructionPreview && !demolishing;
    get("Compare").disabled = constructing || demolishing || (cursor === 0 && !preview && !comparing);
    get("Compare").textContent = comparing ? "Show proposal" : "Show baseline";
    get("Compare").setAttribute("aria-pressed", String(comparing));

    if (!keepInput) {
      get("History").replaceChildren(...commands.map((command, index) => {
        const entry = document.createElement("li");
        const name = buildingLabel(command.assetId);
        if (command.type === "construct-building") {
          entry.textContent = `${name} · constructed · ${command.geometry.widthM} × ${command.geometry.lengthM} m · ${heightLabel(command.geometry.heightM)}`;
        } else if (command.type === "demolish-building") {
          entry.textContent = `${name} · demolished`;
        } else {
          entry.textContent = `${name} · ${heightLabel(command.previousHeightM)} → ${heightLabel(command.proposedHeightM)}`;
        }
        const id = document.createElement("code");
        id.textContent = ` · ${command.id}`;
        entry.append(id);
        if (index >= cursor) entry.className = "future-undone";
        return entry;
      }));
    }

    status.textContent = message || (comparing ? "Showing the original city"
      : preview ? `Live preview · ${heightLabel(preview.heightM)}`
        : cursor ? `Proposal · ${cursor} committed ${cursor === 1 ? "edit" : "edits"}`
          : constructing ? "" : "Select a building or start construction.");
    scene.setVisualBuildingEdit({
      selectedId: constructing ? null : asset?.id, heights: comparing ? {} : committedHeights,
      preview: comparing ? null : preview, proposedBuildings: comparing ? [] : proposedBuildings,
      removedBuildingIds: comparing ? [] : removedBuildingIds,
      demolitionPreview: comparing ? null : demolitionPreview,
      constructionPreview: constructionPreview ? { ...constructionPreview, valid: true } : invalidPlacement,
      placementActive: constructing && !busy,
    });
  }

  function finishConstruction() {
    constructing = false;
    invalidPlacement = null;
    constructionError = "";
  }

  function validatePlacement() {
    if (!constructing || busy) return;
    history.cancelPreview();
    invalidPlacement = null;
    constructionError = "";
    if (constructionInputs.eastM.value && constructionInputs.northM.value) {
      const candidate = Object.fromEntries(Object.entries(constructionInputs).map(([key, input]) => [key, input.valueAsNumber]));
      try {
        invalidPlacement = { ...normalizeConstructionGeometry(candidate), valid: false };
        history.previewConstruction(candidate);
      } catch (error) {
        constructionError = error.message;
      }
    }
    render({ keepInput: true });
  }

  function placeConstruction(point) {
    if (!constructing || busy) return;
    constructionInputs.eastM.value = String(Math.round(point.eastM * 100) / 100);
    constructionInputs.northM.value = String(Math.round(point.northM * 100) / 100);
    validatePlacement();
  }

  function selectBuilding(id) {
    if (panel.hidden || busy || constructing || snapshot.demolitionPreview) return;
    selectedId = visibleBuildings().some((asset) => asset.id === id) ? id : null;
    history.cancelPreview();
    render();
  }

  function act(action, message) {
    if (busy) return;
    try {
      action();
      finishConstruction();
      comparing = false;
      render({ message });
    } catch (error) {
      render({ message: error.message });
    }
  }

  async function withWorkspaceLock(action) {
    if (busy) return;
    busy = true;
    get("Workspace").disabled = true;
    try {
      await action();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      get("Workspace").disabled = false;
      busy = false;
    }
  }

  function load(action, message) {
    return withWorkspaceLock(async () => {
      const text = await action();
      if (!text) throw new Error("No locally saved visual edits were found.");
      await history.importArtifact(text);
      finishConstruction();
      comparing = false;
      render({ message });
    });
  }

  function store(action, message) {
    return withWorkspaceLock(async () => {
      await action(await history.exportArtifact());
      status.textContent = message;
    });
  }

  function cancelConstruction() {
    history.cancelPreview();
    finishConstruction();
    render({ message: "Construction preview cancelled." });
    get("Construct").focus();
  }

  get("Construct").addEventListener("click", () => {
    if (constructing) {
      cancelConstruction();
      return;
    }
    comparing = false;
    history.cancelPreview();
    constructing = true;
    for (const [key, input] of Object.entries(constructionInputs)) input.value = constructionDefaults[key];
    render();
    constructionInputs.eastM.focus();
  });
  for (const input of Object.values(constructionInputs)) input.addEventListener("input", validatePlacement);
  get("CancelBuild").addEventListener("click", cancelConstruction);
  get("Build").addEventListener("click", () => {
    act(() => { selectedId = history.commitPreview().assetId; }, "Construction committed to this branch.");
    if (!constructing) assetPicker.focus();
  });
  get("Demolish").addEventListener("click", () => {
    if (busy || comparing || !selectedId) return;
    act(() => history.previewDemolition(selectedId));
    if (snapshot.demolitionPreview) get("CommitDemolition").focus();
  });
  get("CommitDemolition").addEventListener("click", () => {
    if (busy || !snapshot.demolitionPreview) return;
    const name = buildingLabel(snapshot.demolitionPreview.assetId);
    act(() => history.commitPreview(), `${name} removed from this branch.`);
    if (!snapshot.demolitionPreview) assetPicker.focus();
  });
  get("CancelDemolition").addEventListener("click", () => {
    act(() => history.cancelPreview(), "Demolition preview cancelled.");
    get("Demolish").focus();
  });

  assetPicker.addEventListener("change", () => selectBuilding(assetPicker.value));
  branchPicker.addEventListener("change", () => act(() => history.switchBranch(branchPicker.value), "Branch opened."));
  heightInput.addEventListener("input", () => {
    if (busy || !selectedId) return;
    comparing = false;
    let message;
    try {
      history.previewHeight(selectedId, heightInput.valueAsNumber);
    } catch (error) {
      history.cancelPreview();
      message = error.message;
    }
    render({ keepInput: true, message });
  });

  get("Commit").addEventListener("click", () => act(() => history.commitPreview(), "Height committed to this branch."));
  get("Cancel").addEventListener("click", () => act(() => history.cancelPreview(), "Preview cancelled."));
  get("Undo").addEventListener("click", () => act(() => history.undo(), "Edit undone."));
  get("Redo").addEventListener("click", () => act(() => history.redo(), "Edit reapplied."));
  get("Reset").addEventListener("click", () => act(() => history.reset(), "Branch reset to the original geometry."));
  get("Compare").addEventListener("click", () => {
    comparing = !comparing;
    render();
  });

  get("Fork").addEventListener("click", () => act(() => {
    const field = get("BranchName");
    const name = field.value.trim() || `Alternative ${snapshot.branches.length}`;
    history.fork(name);
    field.value = "";
  }, "Independent branch created."));
  get("Save").addEventListener("click", () => store(
    (text) => localStorage.setItem(LOCAL_EDIT_KEY, text), "Visual edits saved in this browser.",
  ));
  get("Restore").addEventListener("click", () => load(
    () => localStorage.getItem(LOCAL_EDIT_KEY), "Saved visual edits restored.",
  ));
  get("Export").addEventListener("click", () => store(
    (text) => downloadText(`urban-visual-edits-v${JSON.parse(text).version}.json`, text), "Visual edit file exported.",
  ));
  get("Import").addEventListener("click", () => get("File").click());
  get("File").addEventListener("change", (event) => {
    const [file] = event.target.files;
    event.target.value = "";
    if (file) load(() => {
      if (file.size > VISUAL_EDIT_LIMITS.maxArtifactChars * 4) throw new Error("The visual edit file is too large.");
      return file.text();
    }, "Imported visual edits replayed.");
  });

  return {
    selectBuilding,
    placeConstruction,
    async captureProposalBookmarkReference() {
      const current = snapshot;
      if (panel.hidden || busy || comparing || constructing || current.cursor === 0
          || current.preview || current.constructionPreview || current.demolitionPreview) return null;
      const { fingerprint, activeBranchId } = JSON.parse(await history.exportArtifact());
      if (panel.hidden || busy || comparing || constructing || snapshot !== current) return null;
      return { workspaceSha256: fingerprint, branchId: activeBranchId };
    },
    setVisible(visible) {
      const wasVisible = !panel.hidden;
      panel.hidden = !visible;
      if (visible && !wasVisible) render();
      if (wasVisible && !visible) {
        history.cancelPreview();
        finishConstruction();
        comparing = false;
        render();
      }
    },
  };
}
