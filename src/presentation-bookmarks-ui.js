import {
  applyBookmarkCamera,
  captureBookmarkCamera,
  createPresentationBookmark,
  exportPresentationBookmarks,
  parsePresentationBookmarks,
  PRESENTATION_BOOKMARK_LIMITS,
  resolvePresentationBookmarkRun,
} from "./presentation-bookmarks.js";
import { isVerifiedSolverRunRecord } from "./solver-results.js";

const STORAGE_KEY = "urban-presentation-bookmarks-v1";
const AERIAL_REQUIRED = "Aerial camera capture and restore require the 3D view.";
const PROPOSAL_REQUIRED = "Show a committed alternative in Future mode before using its bookmark.";
const THRESHOLD_NOTE = "The road threshold is saved with the viewpoint. Road analyses use their own settings.";

export function initializePresentationBookmarks(dialog, {
  openButton, openDialog, downloadText, readView, getProposal, showMode, showFrame, requestRender,
}) {
  const get = (id) => dialog.querySelector(`#bookmark${id}`);
  const form = get("Form");
  const fields = get("Fields");
  const label = get("Label");
  const kind = get("Kind");
  const threshold = get("Threshold");
  const status = get("Status");
  const list = get("List");
  const importButton = get("Import");
  const exportButton = get("Export");
  const filePicker = get("File");
  const kinds = new Map(Array.from(kind.options, (option) => [option.value, option.textContent]));
  let bookmarks = [];
  let persistenceMessage = "";
  let busy = false;

  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved !== null) bookmarks = parsePresentationBookmarks(saved).bookmarks;
  } catch {
    persistenceMessage = "Saved browser bookmarks could not be read.";
  }

  function updateThreshold() {
    const required = kind.value === "road-exposure";
    get("ThresholdField").hidden = !required;
    threshold.required = required;
    threshold.disabled = !required;
  }

  function synchronizeControls() {
    const hasCamera = Boolean(readView().camera);
    const full = bookmarks.length === PRESENTATION_BOOKMARK_LIMITS.maxEntries;
    fields.disabled = busy || !hasCamera || full;
    importButton.disabled = busy || full;
    exportButton.disabled = busy || bookmarks.length === 0;
    list.querySelectorAll("button").forEach((button) => {
      button.disabled = busy || (button.dataset.action === "restore" && !hasCamera);
    });
  }

  function entryDetails(context) {
    const name = kinds.get(context.kind);
    if (context.kind === "original-city") return name;
    if (context.kind === "alternative-proposal") return `${name} · ${context.branchId}`;
    const frame = `${name} · ${context.frameTimeSeconds / 60} min`;
    return context.kind === "road-exposure" ? `${frame} · threshold ${context.thresholdM} m` : frame;
  }

  function render() {
    const rows = bookmarks.map(({ id, label, context }) => {
      const row = document.createElement("li");
      row.className = "history-item";
      const copy = document.createElement("div");
      copy.className = "history-copy";
      const name = document.createElement("b");
      const details = document.createElement("small");
      name.textContent = label;
      details.textContent = entryDetails(context);
      copy.append(name, details);
      row.append(copy);
      for (const [action, caption, className] of [["restore", "Restore", "history-load"], ["remove", "Remove", "history-delete"]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = className;
        button.dataset.action = action;
        button.dataset.id = id;
        button.setAttribute("aria-label", `${caption} ${label}`);
        button.textContent = caption;
        row.append(button);
      }
      return row;
    });
    if (!rows.length) {
      const empty = document.createElement("li");
      empty.className = "history-empty";
      empty.textContent = "No saved viewpoints.";
      rows.push(empty);
    }
    list.replaceChildren(...rows);
    synchronizeControls();
  }

  function announce(message = "") {
    const notes = [message, persistenceMessage];
    if (!readView().camera) notes.push(AERIAL_REQUIRED);
    else if (bookmarks.length === PRESENTATION_BOOKMARK_LIMITS.maxEntries) notes.push("Twelve viewpoints saved. Remove an entry to make room.");
    status.textContent = notes.filter(Boolean).join(" ");
  }

  function replaceBookmarks(next, message) {
    const serialized = exportPresentationBookmarks(next);
    bookmarks = next;
    try {
      localStorage.setItem(STORAGE_KEY, serialized);
      persistenceMessage = "";
    } catch {
      persistenceMessage = "Browser storage is unavailable. Export JSON to keep these viewpoints.";
    }
    render();
    announce(message);
  }

  async function captureContext(contextKind) {
    const view = readView();
    if (contextKind === "original-city") {
      if (view.mode !== "surface") throw new Error("Open Surface mode to save an original city viewpoint.");
      return { kind: contextKind };
    }
    if (contextKind === "alternative-proposal") {
      const proposal = await getProposal();
      if (!proposal) throw new Error(PROPOSAL_REQUIRED);
      return { kind: contextKind, ...proposal };
    }
    if (view.mode !== "rainfall" || !isVerifiedSolverRunRecord(view.record)) {
      throw new Error("Show a verified solver result in Water mode to save this viewpoint.");
    }
    const context = {
      kind: contextKind,
      runId: view.record.manifest.runId,
      resultSha256: view.record.renderResult.provenance.resultSha256,
      frameTimeSeconds: view.record.renderResult.frames[view.frameIndex]?.timeSeconds,
    };
    if (contextKind === "drainage-intervention" && !view.record.manifest.parentRunId) {
      throw new Error("Show a verified drainage intervention paired with its baseline.");
    }
    if (contextKind === "road-exposure") context.thresholdM = threshold.valueAsNumber;
    return context;
  }

  async function restore(bookmark) {
    if (!readView().camera) throw new Error(AERIAL_REQUIRED);
    const { context } = bookmark;
    if (context.kind === "original-city") showMode("surface");
    else if (context.kind === "alternative-proposal") {
      const proposal = await getProposal();
      if (!dialog.open) return;
      if (!proposal || proposal.branchId !== context.branchId || proposal.workspaceSha256 !== context.workspaceSha256) {
        throw new Error("Open the saved proposal workspace and branch in Future mode to restore this view.");
      }
    } else {
      const { record } = readView();
      const resolved = resolvePresentationBookmarkRun(bookmark, record);
      if (resolved.status !== "available") throw new Error(resolved.reason);
      showMode("rainfall");
      showFrame(resolved.frameIndex);
    }
    if (!applyBookmarkCamera(readView().camera, window.Cesium, bookmark)) throw new Error(AERIAL_REQUIRED);
    requestRender();
    dialog.close();
  }

  async function task(operation, returnFocus) {
    if (busy) return;
    busy = true;
    synchronizeControls();
    try {
      await operation();
    } catch (error) {
      announce(error instanceof Error ? error.message : "The bookmark operation failed.");
    } finally {
      busy = false;
      synchronizeControls();
      if (dialog.open) {
        const focusTarget = returnFocus.isConnected && !returnFocus.matches(":disabled") ? returnFocus : get("Close");
        focusTarget.focus();
      }
    }
  }

  openButton.addEventListener("click", () => {
    render();
    announce(kind.value === "road-exposure" ? THRESHOLD_NOTE : "");
    openDialog(dialog);
  });
  get("Close").addEventListener("click", () => dialog.close());
  kind.addEventListener("change", () => {
    updateThreshold();
    announce(kind.value === "road-exposure" ? THRESHOLD_NOTE : "");
  });
  updateThreshold();

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void task(async () => {
      const context = await captureContext(kind.value);
      if (!dialog.open) return;
      const camera = captureBookmarkCamera(readView().camera);
      if (!camera) throw new Error(AERIAL_REQUIRED);
      const bookmark = createPresentationBookmark({ id: crypto.randomUUID(), label: label.value, context, camera });
      replaceBookmarks([...bookmarks, bookmark], "Viewpoint saved.");
      label.value = "";
    }, label);
  });

  list.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-action]");
    const bookmark = bookmarks.find(({ id }) => id === button?.dataset.id);
    if (!bookmark) return;
    if (button.dataset.action === "restore") void task(() => restore(bookmark), button);
    else {
      replaceBookmarks(bookmarks.filter(({ id }) => id !== bookmark.id), "Viewpoint removed.");
      importButton.focus();
    }
  });

  importButton.addEventListener("click", () => filePicker.click());
  filePicker.addEventListener("change", () => {
    const [file] = filePicker.files;
    filePicker.value = "";
    if (!file) return;
    void task(async () => {
      if (file.size > PRESENTATION_BOOKMARK_LIMITS.maxImportBytes) throw new Error("The bookmark file exceeds 48 KiB.");
      const imported = parsePresentationBookmarks(await file.text());
      replaceBookmarks([...bookmarks, ...imported.bookmarks], `${imported.bookmarks.length} viewpoints imported.`);
    }, importButton);
  });
  exportButton.addEventListener("click", () => downloadText("presentation-bookmarks.json", exportPresentationBookmarks(bookmarks)));
}
