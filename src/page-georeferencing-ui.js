import { fitPageAffineGeoreference } from "./page-georeferencing.js";

export const PAGE_RASTER_LIMITS = Object.freeze({
  fileBytes: 40 * 1024 * 1024,
  pixels: 25_000_000,
  dimension: 20_000,
  previewDimension: 2_200,
});
const MAX_CONTROL_POINTS = 256;

const acceptedRasterTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
const pageBoxes = new Set(["media-box", "crop-box", "trim-box", "bleed-box", "art-box"]);

function finiteInput(input, label) {
  if (!input.value.trim()) throw new TypeError(`${label} is required.`);
  const value = Number(input.value);
  if (!Number.isFinite(value)) throw new TypeError(`${label} must be a finite number.`);
  return value;
}

function requiredText(input, label) {
  const value = input.value.trim();
  if (!value) throw new TypeError(`${label} is required.`);
  return value;
}

export function canvasPointerToPixel({ clientX, clientY, rect, widthPx, heightPx }) {
  if (!rect || !Number.isFinite(rect.left) || !Number.isFinite(rect.top) ||
      !Number.isFinite(rect.width) || !Number.isFinite(rect.height) || rect.width <= 0 || rect.height <= 0) {
    throw new TypeError("Canvas bounds must have a finite, positive size.");
  }
  if (!Number.isFinite(widthPx) || !Number.isInteger(widthPx) || widthPx < 1 ||
      !Number.isFinite(heightPx) || !Number.isInteger(heightPx) || heightPx < 1) {
    throw new TypeError("Source raster dimensions must be positive integers.");
  }
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) throw new TypeError("Pointer coordinates must be finite.");
  const offsetX = clientX - rect.left;
  const offsetY = clientY - rect.top;
  if (offsetX < 0 || offsetX > rect.width || offsetY < 0 || offsetY > rect.height) return null;
  return {
    x: Math.min(widthPx, Math.max(0, offsetX / rect.width * widthPx)),
    y: Math.min(heightPx, Math.max(0, offsetY / rect.height * heightPx)),
  };
}

function element(root, id) {
  const node = root.querySelector(`#${id}`);
  if (!node) throw new Error(`Page georeferencing UI is missing #${id}.`);
  return node;
}

export function initializePageGeoreferencingUI({ root, getSourceContext, hashBytes, downloadText }) {
  const rasterInput = element(root, "pageGeoreferenceRaster");
  const canvas = element(root, "pageGeoreferenceCanvas");
  const rasterStatus = element(root, "pageGeoreferenceRasterStatus");
  const status = element(root, "pageGeoreferenceStatus");
  const controlList = element(root, "pageGeoreferenceControlList");
  const addButton = element(root, "addPageGeoreferenceControl");
  const exportButton = element(root, "exportPageGeoreference");
  const attestation = element(root, "pageGeoreferenceAttestation");
  const controls = {
    crs: element(root, "pageGeoreferenceCrs"),
    units: element(root, "pageGeoreferenceUnits"),
    axis1: element(root, "pageGeoreferenceAxis1"),
    axis2: element(root, "pageGeoreferenceAxis2"),
    engine: element(root, "pageGeoreferenceEngine"),
    engineVersion: element(root, "pageGeoreferenceEngineVersion"),
    pageBox: element(root, "pageGeoreferencePageBox"),
    dpi: element(root, "pageGeoreferenceDpi"),
    rotation: element(root, "pageGeoreferenceRotation"),
    reference: element(root, "pageGeoreferenceReference"),
    pixelX: element(root, "pageGeoreferencePixelX"),
    pixelY: element(root, "pageGeoreferencePixelY"),
    coordinateX: element(root, "pageGeoreferenceCoordinateX"),
    coordinateY: element(root, "pageGeoreferenceCoordinateY"),
  };

  let sourceContext = null;
  let imageState = null;
  let controlPoints = [];
  let operation = 0;
  let controlSequence = 0;
  rasterInput.disabled = true;
  addButton.disabled = true;

  function resetImageAndPoints(message = "Select the raster for the current PDF page.") {
    operation += 1;
    imageState?.bitmap.close?.();
    imageState = null;
    controlPoints = [];
    controlSequence = 0;
    rasterInput.value = "";
    canvas.width = 0;
    canvas.height = 0;
    canvas.hidden = true;
    rasterStatus.textContent = "No page raster selected";
    controls.reference.value = "";
    controls.pixelX.value = "";
    controls.pixelY.value = "";
    controls.coordinateX.value = "";
    controls.coordinateY.value = "";
    attestation.checked = false;
    controlList.replaceChildren();
    addButton.disabled = true;
    exportButton.disabled = true;
    status.textContent = message;
  }

  function updateAxisLabels() {
    element(root, "pageGeoreferenceAxis1Label").textContent = controls.axis1.value.trim() || "Axis 1";
    element(root, "pageGeoreferenceAxis2Label").textContent = controls.axis2.value.trim() || "Axis 2";
  }

  function updateExportEnabled() {
    const hasMinimumPoints = controlPoints.length >= 3;
    exportButton.disabled = !sourceContext || !imageState || !hasMinimumPoints || !attestation.checked;
  }

  function renderControlPoints() {
    controlList.replaceChildren();
    for (const [index, point] of controlPoints.entries()) {
      const row = root.ownerDocument.createElement("div");
      row.className = "page-georeference-control-item";
      const detail = root.ownerDocument.createElement("span");
      detail.textContent = `${index + 1}. ${point.reference} · px ${point.pixel.x.toFixed(2)}, ${point.pixel.y.toFixed(2)} → ${point.coordinate.x}, ${point.coordinate.y}`;
      const remove = root.ownerDocument.createElement("button");
      remove.type = "button";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", `Remove control point ${point.reference}`);
      remove.addEventListener("click", () => {
        controlPoints = controlPoints.filter((candidate) => candidate.id !== point.id);
        renderControlPoints();
        updateExportEnabled();
      });
      row.append(detail, remove);
      controlList.append(row);
    }
    addButton.disabled = !sourceContext || !imageState;
    updateExportEnabled();
  }

  async function loadRaster(file) {
    const request = ++operation;
    imageState?.bitmap.close?.();
    imageState = null;
    controlPoints = [];
    controlList.replaceChildren();
    attestation.checked = false;
    canvas.hidden = true;
    exportButton.disabled = true;
    if (!sourceContext) {
      rasterInput.value = "";
      status.textContent = "Open and fingerprint-match a source PDF before selecting a page raster.";
      return;
    }
    if (!file) {
      canvas.width = 0;
      canvas.height = 0;
      rasterStatus.textContent = "No page raster selected";
      status.textContent = "Select the raster for the current PDF page.";
      return;
    }
    canvas.width = 0;
    canvas.height = 0;
    rasterStatus.textContent = "Loading local raster…";
    let pendingBitmap = null;
    try {
      if (file.size < 1 || file.size > PAGE_RASTER_LIMITS.fileBytes) {
        throw new RangeError("Page raster must be smaller than 40 MB.");
      }
      if (!acceptedRasterTypes.has(file.type)) throw new TypeError("Choose a PNG, JPEG, or WebP raster with a recognized image MIME type.");
      if (typeof createImageBitmap !== "function") throw new Error("This browser does not support safe local raster previews.");
      status.textContent = "Reading and fingerprinting the raster locally…";
      const bytes = await file.arrayBuffer();
      pendingBitmap = await createImageBitmap(file);
      const bitmap = pendingBitmap;
      if (request !== operation) {
        bitmap.close?.();
        pendingBitmap = null;
        return;
      }
      if (bitmap.width > PAGE_RASTER_LIMITS.dimension || bitmap.height > PAGE_RASTER_LIMITS.dimension ||
          bitmap.width * bitmap.height > PAGE_RASTER_LIMITS.pixels) {
        bitmap.close?.();
        pendingBitmap = null;
        throw new RangeError("Raster exceeds the safety limit of 20,000 pixels per side or 25 megapixels.");
      }
      const rasterSha256 = await hashBytes(bytes);
      if (request !== operation) {
        bitmap.close?.();
        pendingBitmap = null;
        return;
      }
      const scale = Math.min(1, PAGE_RASTER_LIMITS.previewDimension / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) {
        bitmap.close?.();
        pendingBitmap = null;
        throw new Error("Could not create a local canvas preview for this raster.");
      }
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      imageState = {
        bitmap,
        widthPx: bitmap.width,
        heightPx: bitmap.height,
        sha256: rasterSha256,
      };
      pendingBitmap = null;
      canvas.hidden = false;
      rasterStatus.textContent = `${bitmap.width} × ${bitmap.height} px · sha256 ${rasterSha256.slice(-12)}`;
      status.textContent = `Raster loaded for PDF page ${sourceContext.pageNumber}. Confirm it matches the page before export.`;
      renderControlPoints();
    } catch (error) {
      pendingBitmap?.close?.();
      if (request !== operation) return;
      rasterInput.value = "";
      rasterStatus.textContent = "No page raster selected";
      canvas.hidden = true;
      status.textContent = error instanceof Error ? error.message : "Could not load the page raster.";
    }
  }

  function addControlPoint() {
    if (!imageState) return;
    try {
      if (controlPoints.length >= MAX_CONTROL_POINTS) throw new RangeError(`A candidate can contain at most ${MAX_CONTROL_POINTS} control points.`);
      const reference = requiredText(controls.reference, "Control point reference");
      const pixelX = finiteInput(controls.pixelX, "Pixel x");
      const pixelY = finiteInput(controls.pixelY, "Pixel y");
      const coordinateX = finiteInput(controls.coordinateX, controls.axis1.value.trim() || "Axis 1");
      const coordinateY = finiteInput(controls.coordinateY, controls.axis2.value.trim() || "Axis 2");
      if (pixelX < 0 || pixelX > imageState.widthPx || pixelY < 0 || pixelY > imageState.heightPx) {
        throw new RangeError("Pixel coordinates must be within the selected raster bounds.");
      }
      if (controlPoints.some((point) => point.reference === reference)) {
        throw new TypeError("Each control point reference must be unique.");
      }
      controlPoints.push({
        id: `control-${++controlSequence}`,
        reference,
        pixel: { x: pixelX, y: pixelY },
        coordinate: { x: coordinateX, y: coordinateY },
      });
      controls.reference.value = "";
      controls.coordinateX.value = "";
      controls.coordinateY.value = "";
      renderControlPoints();
      status.textContent = `${controlPoints.length} control point${controlPoints.length === 1 ? "" : "s"} recorded. At least three non-collinear points are required.`;
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Could not add this control point.";
    }
  }

  function exportCandidate() {
    if (!sourceContext || !imageState || !attestation.checked) return;
    try {
      const engine = requiredText(controls.engine, "Rasterization engine");
      const engineVersion = requiredText(controls.engineVersion, "Rasterization engine version");
      if (!pageBoxes.has(controls.pageBox.value)) throw new TypeError("Choose a supported PDF page box.");
      const pageNumber = sourceContext.pageNumber;
      const candidate = fitPageAffineGeoreference({
        sourcePage: {
          pageNumber,
          widthPx: imageState.widthPx,
          heightPx: imageState.heightPx,
          sourcePdfSha256: sourceContext.sourcePdfSha256,
          pageRasterSha256: imageState.sha256,
          rasterization: {
            engine,
            engineVersion,
            pageBox: controls.pageBox.value,
            dpi: finiteInput(controls.dpi, "Render DPI"),
            rotationDegrees: Number(controls.rotation.value),
          },
        },
        targetReference: {
          kind: "projected",
          horizontalCrs: requiredText(controls.crs, "Projected CRS identifier"),
          units: controls.units.value,
          axisOrder: [requiredText(controls.axis1, "First coordinate axis"), requiredText(controls.axis2, "Second coordinate axis")],
        },
        controlPoints,
        authorizationAttestation: {
          rasterMatchesPdf: true,
          localGeoreferencingAuthorized: true,
          recordedAt: new Date().toISOString(),
        },
      });
      downloadText(
        `urban-page-georeference-p${pageNumber}-${imageState.sha256.slice(-8)}.json`,
        JSON.stringify(candidate, null, 2),
      );
      status.textContent = "Candidate exported locally. Fit residuals are diagnostics only; independently verify the CRS, page match, control points, and source rights before use.";
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Could not fit or export the georeference candidate.";
    }
  }

  canvas.addEventListener("click", (event) => {
    if (!imageState) return;
    try {
      const pixel = canvasPointerToPixel({
        clientX: event.clientX,
        clientY: event.clientY,
        rect: (() => {
          const bounds = canvas.getBoundingClientRect();
          const style = root.ownerDocument.defaultView.getComputedStyle(canvas);
          const left = Number.parseFloat(style.borderLeftWidth) || 0;
          const right = Number.parseFloat(style.borderRightWidth) || 0;
          const top = Number.parseFloat(style.borderTopWidth) || 0;
          const bottom = Number.parseFloat(style.borderBottomWidth) || 0;
          return {
            left: bounds.left + left,
            top: bounds.top + top,
            width: bounds.width - left - right,
            height: bounds.height - top - bottom,
          };
        })(),
        widthPx: imageState.widthPx,
        heightPx: imageState.heightPx,
      });
      if (pixel) {
        controls.pixelX.value = pixel.x.toFixed(2);
        controls.pixelY.value = pixel.y.toFixed(2);
      }
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Could not map this pointer to a raster pixel.";
    }
  });
  canvas.addEventListener("keydown", (event) => {
    if ((event.key === "Enter" || event.key === " ") && imageState) {
      event.preventDefault();
      status.textContent = "Click the raster to set pixel coordinates, or enter pixel x and y manually.";
    }
  });
  rasterInput.addEventListener("change", () => loadRaster(rasterInput.files?.[0] || null));
  addButton.addEventListener("click", addControlPoint);
  exportButton.addEventListener("click", exportCandidate);
  attestation.addEventListener("change", updateExportEnabled);
  for (const input of [controls.crs, controls.units, controls.axis1, controls.axis2, controls.engine, controls.engineVersion,
    controls.pageBox, controls.dpi, controls.rotation]) {
    input.addEventListener("input", updateExportEnabled);
    input.addEventListener("change", updateExportEnabled);
  }
  controls.axis1.addEventListener("input", updateAxisLabels);
  controls.axis2.addEventListener("input", updateAxisLabels);

  return {
    updatePageContext(context) {
      const next = context && Number.isInteger(context.pageNumber) && context.pageNumber > 0 &&
        typeof context.sourcePdfSha256 === "string"
        ? { pageNumber: context.pageNumber, sourcePdfSha256: context.sourcePdfSha256 }
        : null;
      if (sourceContext?.pageNumber === next?.pageNumber && sourceContext?.sourcePdfSha256 === next?.sourcePdfSha256) return;
      sourceContext = next;
      resetImageAndPoints(next
        ? `Select a raster rendered from fingerprint-matched PDF page ${next.pageNumber}.`
        : "Open and fingerprint-match a source PDF to enable page georeferencing.");
      addButton.disabled = true;
      rasterInput.disabled = !sourceContext;
    },
    reset() {
      sourceContext = null;
      resetImageAndPoints("Open and fingerprint-match a source PDF to enable page georeferencing.");
      addButton.disabled = true;
      rasterInput.disabled = true;
    },
  };
}
