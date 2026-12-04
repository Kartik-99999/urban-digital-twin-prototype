const MATCH_LABELS = {
  confident: "Confident association",
  ambiguous: "Ambiguous association",
  unmatched: "No accepted source match",
  conflicting: "Conflicting source records",
};

export function initializeBuildingInspector(dialog, openButton) {
  const selector = dialog.querySelector("#buildingInspectorFeature");
  const details = dialog.querySelector("#buildingInspectorDetails");
  let records = new Map();

  function render(record) {
    const { featureId, footprintSource, heightM, baseHeightM, heightSource, levels, levelsSource, status, matchMethod, overtureFeatureId } = record;
    const sourceLink = document.createElement("a");
    sourceLink.textContent = `${footprintSource.provider} · ${featureId} · v${footprintSource.version}`;
    sourceLink.href = `https://www.openstreetmap.org/${featureId}/history`;
    sourceLink.target = "_blank";
    sourceLink.rel = "noreferrer";
    const rows = [
      ["Footprint source", sourceLink],
      ["Footprint snapshot", `${footprintSource.sourceDate} · ${footprintSource.crs} · ${footprintSource.license}`],
      ["Positional accuracy", "Unknown"],
      ["Height", heightM === null ? "Unknown · shown as a flat footprint" : `${heightM} m above ground · source-reported`],
      ["Association", [MATCH_LABELS[status], matchMethod?.replaceAll("-", " ")].filter(Boolean).join(" · ")],
    ];
    if (overtureFeatureId) rows.push(["Overture candidate", overtureFeatureId]);
    if (levels !== null) {
      rows.push(["Reported floors", String(levels)]);
      if (levelsSource) rows.push(["Floor count source", `${levelsSource.provider} · ${levelsSource.featureId}`]);
    }
    if (heightSource) {
      if (baseHeightM > 0) rows.push(["Base", `${baseHeightM} m above ground`]);
      rows.push(
        ["Height source", `${heightSource.provider} · ${heightSource.dataset} · ${heightSource.featureId}`],
        ["Source date and rights", `${heightSource.sourceDate ?? "Date unknown"} · ${heightSource.crs} · ${heightSource.license}`],
        ["Height definition", heightSource.interpretation === "above-ground-top" ? "Top above ground" : "Vertical span from base to top"],
        ["Extraction", heightSource.extractionMethod],
        ["Measurement method", heightSource.measurementMethod ?? "Unknown"],
        ["Height uncertainty", heightSource.heightUncertaintyM == null ? "Unknown" : `${heightSource.heightUncertaintyM} m`],
        ["Roof geometry", "Simplified extrusion"],
      );
    }
    details.replaceChildren();
    for (const [label, value] of rows) {
      const term = document.createElement("dt");
      const description = document.createElement("dd");
      term.textContent = label;
      description.append(value);
      details.append(term, description);
    }
  }

  function show(featureId) {
    const record = records.get(featureId);
    if (!record) return;
    selector.value = featureId;
    render(record);
    if (!dialog.open) dialog.showModal();
  }

  openButton.addEventListener("click", () => show(selector.value));
  selector.addEventListener("change", () => render(records.get(selector.value)));

  return {
    show,
    setRecords(nextRecords) {
      const previousId = selector.value;
      records = nextRecords;
      openButton.hidden = records.size === 0;
      selector.replaceChildren();
      for (const { featureId, name, heightM } of records.values()) {
        const label = name ? `${name} · ${featureId}` : featureId;
        selector.add(new Option(heightM === null ? label : `${label} · ${heightM} m`, featureId));
      }
      if (records.has(previousId)) selector.value = previousId;
      if (dialog.open) {
        if (records.size) render(records.get(selector.value));
        else dialog.close();
      }
    },
  };
}
