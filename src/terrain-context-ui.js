import { createSurfaceMesh, loadPilotSurface } from "./pilot-surface-context.js";

export function initializeTerrainContext(scene, panel, onChange) {
  const get = (id) => panel.querySelector(`#${id}`);
  const source = get("terrainSource");
  const sourceDetails = get("terrainSourceDetails");
  const status = get("terrainStatus");
  const sample = get("terrainSample");
  let pending;
  let mesh;

  function showStatus(message) {
    status.hidden = !message;
    status.textContent = message;
  }

  function showSample() {
    const index = Number(sample.value);
    const point = mesh.samples[index];
    const coordinates = `${point.lat.toFixed(6)}°, ${point.lon.toFixed(6)}°`;
    get("terrainSampleReadout").textContent = point.heightM === null
      ? `No source value at ${coordinates}.`
      : `${point.heightM.toFixed(2)} m EGM2008 · +${point.relativeHeightM.toFixed(2)} m relative relief · ${coordinates}`;
    scene.selectSurfaceSample(index);
  }

  sample.addEventListener("change", showSample);
  source.addEventListener("change", async () => {
    showStatus("");
    if (source.value === "analytical") {
      sourceDetails.hidden = true;
      scene.selectTerrainContext(null);
      onChange();
      return;
    }
    try {
      if (!mesh) {
        showStatus("Verifying the local Copernicus sample…");
        pending ??= loadPilotSurface();
        const dataset = await pending;
        if (!mesh) {
          mesh = createSurfaceMesh(dataset);
          const centerIndex = Math.floor(dataset.rows / 2) * dataset.columns + Math.floor(dataset.columns / 2);
          sample.replaceChildren(...mesh.samples.map(({ row, column }, index) => (
            new Option(`Row ${row + 1} · column ${column + 1}`, String(index), false, index === centerIndex)
          )));
          get("terrainRange").textContent =
            `${dataset.referenceHeightM.toFixed(2)}–${mesh.maximum.toFixed(2)} m EGM2008 · \u0394 from crop minimum`;
          get("terrainAttribution").textContent = dataset.attribution;
          get("terrainLiability").textContent = dataset.liabilityNotice;
          get("terrainDataset").textContent =
            `${dataset.tileId} · EPSG:4326 / EGM2008 · Source SHA-256 ${dataset.sourceSha256}`;
          get("terrainLicense").href = dataset.licenseUrl;
        }
      }
      if (panel.hidden || source.value !== "copernicus") return;
      showStatus("");
      scene.selectTerrainContext(mesh);
      sourceDetails.hidden = false;
      showSample();
      onChange();
    } catch (error) {
      pending = undefined;
      mesh = undefined;
      source.value = "analytical";
      sourceDetails.hidden = true;
      scene.selectTerrainContext(null);
      showStatus(`Source unavailable. ${error.message}`);
      onChange();
    }
  });

  return {
    setVisible(visible) {
      panel.hidden = !visible;
      if (!visible && !mesh && pending) {
        source.value = "analytical";
        showStatus("");
      }
    },
  };
}
