import { VISUAL_EDIT_LIMITS, VisualEditHistory } from "./visual-edit-history.js";

const LOCAL_EDIT_KEY = "urban-visual-edit-workspace-v1";

function heightLabel(heightM) {
  return `${Number(heightM.toFixed(3))} m`;
}

function buildingLabel(asset) {
  const number = Number(asset.id.slice("synthetic-building-".length)) + 1;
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

  heightInput.min = String(VISUAL_EDIT_LIMITS.minimumHeightM);
  heightInput.max = String(VISUAL_EDIT_LIMITS.maximumHeightM);
  get("BranchName").maxLength = VISUAL_EDIT_LIMITS.maxBranchNameChars;
  assetPicker.append(new Option("Choose or select on the map", ""));
  for (const asset of snapshot.baseline) {
    assetPicker.append(new Option(buildingLabel(asset), asset.id));
  }

  function render({ keepInput = false, message = "" } = {}) {
    snapshot = history.snapshot();
    const { branches, activeBranchId, committedHeights, preview, commands, cursor } = snapshot;
    const asset = snapshot.baseline.find((item) => item.id === selectedId);
    const heightM = asset ? (committedHeights[asset.id] ?? asset.heightM) : null;
    const proposedHeightM = preview?.assetId === selectedId ? preview.heightM : heightM;
    const branchLabels = branches.map(({ id, name }) => (
      branches.some((branch) => branch.id !== id && branch.name === name) ? `${name} · ${id}` : name
    ));
    if (branchPicker.options.length !== branches.length
        || branches.some((branch, index) => branchPicker.options[index].value !== branch.id
          || branchPicker.options[index].text !== branchLabels[index])) {
      branchPicker.replaceChildren(...branches.map(({ id }, index) => new Option(branchLabels[index], id)));
    }
    branchPicker.value = activeBranchId;
    assetPicker.value = selectedId ?? "";
    get("Identity").textContent = asset
      ? `${asset.id} · ${activeBranchId} · ${asset.widthM} × ${asset.lengthM} m footprint`
      : activeBranchId;
    get("Inspector").hidden = !asset;
    if (asset) {
      get("Original").textContent = heightLabel(asset.heightM);
      get("Committed").textContent = heightLabel(heightM);
      const delta = proposedHeightM - asset.heightM;
      get("Delta").textContent = `${delta > 0 ? "+" : ""}${heightLabel(delta)}`;
      if (!keepInput) heightInput.value = String(proposedHeightM);
    }
    const invalidInput = keepInput && Boolean(message);
    heightInput.setAttribute("aria-invalid", String(invalidInput));
    get("Commit").disabled = !preview;
    get("Cancel").disabled = !preview && !invalidInput;
    get("Undo").disabled = !snapshot.canUndo;
    get("Redo").disabled = !snapshot.canRedo;
    get("Reset").disabled = cursor === 0 && !preview;
    get("Compare").disabled = cursor === 0 && !preview && !comparing;
    get("Compare").textContent = comparing ? "Show proposal" : "Show baseline";
    get("Compare").setAttribute("aria-pressed", String(comparing));

    if (!keepInput) {
      get("History").replaceChildren(...commands.map((command, index) => {
        const entry = document.createElement("li");
        const target = snapshot.baseline.find((item) => item.id === command.assetId);
        entry.textContent = `${buildingLabel(target)} · ${heightLabel(command.previousHeightM)} → ${heightLabel(command.proposedHeightM)}`;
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
          : "Choose a building to begin a height proposal.");
    if (!panel.hidden) {
      scene.setVisualBuildingEdit({ selectedId, heights: comparing ? {} : committedHeights,
        preview: comparing ? null : preview });
    }
  }

  function selectBuilding(id) {
    if (panel.hidden || busy) return;
    selectedId = snapshot.baseline.some((asset) => asset.id === id) ? id : null;
    history.cancelPreview();
    render();
  }

  function act(action, message) {
    if (busy) return;
    try {
      action();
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
    (text) => downloadText("urban-visual-edits-v1.json", text), "Visual edit file exported.",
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
    setVisible(visible) {
      const wasVisible = !panel.hidden;
      panel.hidden = !visible;
      if (visible && !wasVisible) render();
      if (wasVisible && !visible) {
        history.cancelPreview();
        comparing = false;
      }
    },
  };
}
