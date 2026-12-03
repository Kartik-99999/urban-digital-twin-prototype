import { test, expect } from "@playwright/test";
import { openScene } from "./runtime.mjs";

test("Cesium extrudes only reported heights and keeps analytical picks separate", async ({ page }) => {
  const errors = await openScene(page, "cesium");
  const geometry = await page.evaluate(async () => {
    const [{ MapScene }, { parseGeoJsonImport, attestGeoJsonImportForSession }] = await Promise.all([
      import("/src/map-scene.js"),
      import("/src/geospatial-import.js"),
    ]);
    // Capture the running scene through a real control. The additional geometry
    // is a synthetic test fixture and never enters the bundled Chennai data.
    let scene;
    const setMassing = MapScene.prototype.setSyntheticMassingVisible;
    try {
      MapScene.prototype.setSyntheticMassingVisible = function (visible) {
        scene = this;
        return setMassing.call(this, visible);
      };
      document.querySelector("#massingToggle").click();
    } finally {
      MapScene.prototype.setSyntheticMassingVisible = setMassing;
    }
    const events = { buildings: [], cuts: [], water: [] };
    scene.onBuildingInspect = (provenance) => events.buildings.push(provenance?.featureId ?? null);
    scene.onPick = (local) => events.cuts.push(local);
    scene.onFieldInspect = (sample) => events.water.push(sample);
    const ring = (lon, lat) => [
      [lon, lat], [lon + 0.00009, lat], [lon + 0.00009, lat + 0.00009],
      [lon, lat + 0.00009], [lon, lat],
    ];
    const features = [
      {
        type: "Feature", id: "fixture-multipart", properties: {},
        geometry: {
          type: "MultiPolygon",
          coordinates: [[ring(80.26473, 13.0748)], [ring(80.26493, 13.0748)]],
        },
      },
      {
        type: "Feature", id: "fixture-unknown", properties: { visual_top_height_m: 99 },
        geometry: { type: "Polygon", coordinates: [ring(80.26513, 13.07545)] },
      },
    ];
    const file = JSON.stringify({ type: "FeatureCollection", features });
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(file));
    const hex = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const parsed = parseGeoJsonImport(file, {
      layerName: "Synthetic renderer test fixture",
      sourceName: "Synthetic renderer test fixture",
      license: "Test fixture",
      attribution: "Synthetic renderer test fixture",
      assetCategory: "buildings",
      sourceContentSha256: `sha256:${hex}`,
    });
    const reviewed = attestGeoJsonImportForSession(parsed, { authorized: true });
    await scene.addGeoJsonLayer(reviewed, {
      buildingProvenanceById: new Map([
        ["fixture-multipart", { featureId: "fixture-multipart", baseHeightM: 3, heightM: 12 }],
        ["fixture-unknown", { featureId: "fixture-unknown", levels: 6, heightM: null }],
      ]),
    });
    window.geographicalFixture = { scene, events };
    scene.viewer.camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(80.265, 13.075, 280),
      orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
    });
    scene.viewer.scene.requestRender();
    return scene.importedLayers.at(-1).dataSources.filter((source) => source.show)
      .flatMap((source) => source.entities.values.map((entity) => ({
        featureId: entity.properties.urban_pilot_feature_id.getValue(),
        base: entity.polygon.height?.getValue() ?? null,
        top: entity.polygon.extrudedHeight?.getValue() ?? null,
      })));
  });
  expect(geometry).toEqual([
    { featureId: "fixture-multipart", base: 3, top: 12 },
    { featureId: "fixture-multipart", base: 3, top: 12 },
    { featureId: "fixture-unknown", base: null, top: null },
  ]);

  const reportedRoof = [80.264775, 13.074845, 12];
  const secondRoof = [80.264975, 13.074845, 12];
  const flatFootprint = [80.265175, 13.075495, 0];
  const pick = (position) => page.evaluate((coordinates) => {
    const { scene, events } = window.geographicalFixture;
    const position = Cesium.SceneTransforms.worldToWindowCoordinates(
      scene.viewer.scene, Cesium.Cartesian3.fromDegrees(...coordinates),
    );
    scene.pickHandler.getInputAction(Cesium.ScreenSpaceEventType.LEFT_CLICK)({ position });
    return events;
  }, position);

  await expect.poll(async () => (await pick(reportedRoof)).buildings.at(-1)).toBe("fixture-multipart");
  const subsequentClick = await pick(reportedRoof);
  expect(subsequentClick.buildings.slice(-2)).toEqual(["fixture-multipart", "fixture-multipart"]);
  await expect.poll(async () => (await pick(flatFootprint)).buildings.at(-1)).toBe("fixture-unknown");
  await expect.poll(async () => (await pick(secondRoof)).buildings.at(-1)).toBe("fixture-multipart");

  const visibleInRainfall = await page.evaluate(async () => {
    const { scene } = window.geographicalFixture;
    const [{ runRainfallScenario }, { createSyntheticRenderResult }] = await Promise.all([
      import("/src/scenario.js"), import("/src/simulation-result.js"),
    ]);
    const { output, manifest } = await runRainfallScenario({
      scenarioName: "Synthetic renderer test rainfall",
      rainfallMm: 10,
      durationHours: 0.25,
      cells: scene.grid,
      drains: scene.drains,
    });
    scene.setMode("rainfall");
    scene.setSimulationResult(createSyntheticRenderResult(output, manifest, { cells: scene.grid }));
    return scene.importedLayers.at(-1).dataSources.filter((source) => source.show)
      .flatMap((source) => source.entities.values).map((entity) => entity.polygon.extrudedHeight === undefined);
  });
  expect(visibleInRainfall).toEqual([true, true, true]);
  const fieldPick = await pick(flatFootprint);
  expect(fieldPick.buildings.at(-1)).toBeNull();
  expect(fieldPick.water.at(-1)).toMatchObject({ inBounds: true });
  const waterCount = fieldPick.water.length;
  await page.evaluate(() => window.geographicalFixture.scene.armPick());
  const cutPick = await pick(flatFootprint);
  expect(cutPick.cuts).toHaveLength(1);
  expect(cutPick.water).toHaveLength(waterCount);
  expect(cutPick.buildings.at(-1)).toBeNull();
  expect(errors).toEqual([]);
});
