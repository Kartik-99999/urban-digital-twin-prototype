import test from "node:test";
import assert from "node:assert/strict";
import { STUDY, SYNTHETIC_ROAD_CORRIDORS } from "../src/model.js";
import {
  BASE_PLAYBACK_INTERVAL_MS,
  PLAYBACK_SPEED_OPTIONS,
  STREETSCAPE_PROVENANCE,
  computeSurfaceWetness,
  createSyntheticStreetscape,
  playbackIntervalMs,
  sampleDecorativeVehiclePoses,
} from "../src/pilot-streetscape.js";

test("createSyntheticStreetscape builds sidewalks, junctions, clear props, and explicit decorative provenance", () => {
  const buildings = [
    { x: -112, y: -111, widthM: 18, lengthM: 16, heightM: 12 },
    { x: 10, y: -70, widthM: 20, lengthM: 18, heightM: 18 },
  ];
  const streetscape = createSyntheticStreetscape({
    corridors: SYNTHETIC_ROAD_CORRIDORS,
    buildings,
    extentM: STUDY.extentM,
  });

  assert.equal(streetscape.provenance.status, "synthetic-decorative");
  assert.equal(streetscape.provenance.simulationExcluded, true);
  assert.equal(streetscape.carriageways.length, SYNTHETIC_ROAD_CORRIDORS.length);
  assert.equal(streetscape.sidewalks.length, SYNTHETIC_ROAD_CORRIDORS.length);
  assert.equal(streetscape.intersections.length, 2);
  assert.ok(streetscape.crosswalks.length >= 20);
  assert.ok(streetscape.trees.length > 0);
  assert.ok(streetscape.streetlights.length > 0);
  assert.equal(streetscape.vehicles.length, SYNTHETIC_ROAD_CORRIDORS.length * 2);

  for (const prop of [...streetscape.trees, ...streetscape.streetlights]) {
    assert.equal(prop.provenance.status, STREETSCAPE_PROVENANCE.status);
    assert.ok(Math.abs(prop.x) <= STUDY.extentM / 2);
    assert.ok(Math.abs(prop.y) <= STUDY.extentM / 2);
    for (const bldg of buildings) {
      assert.ok(
        Math.abs(prop.x - bldg.x) > bldg.widthM / 2 || Math.abs(prop.y - bldg.y) > bldg.lengthM / 2,
        `Prop ${prop.id} should stay outside building footprint`,
      );
    }
  }
});

test("sampleDecorativeVehiclePoses stays bounded along corridors and advance across elapsed time", () => {
  const streetscape = createSyntheticStreetscape({ corridors: SYNTHETIC_ROAD_CORRIDORS });
  const t0 = sampleDecorativeVehiclePoses(streetscape, 0);
  const t5 = sampleDecorativeVehiclePoses(streetscape, 5);
  assert.equal(t0.length, streetscape.vehicles.length);
  assert.equal(t5.length, t0.length);
  for (let index = 0; index < t0.length; index += 1) {
    assert.notDeepEqual([t0[index].x, t0[index].y], [t5[index].x, t5[index].y]);
    assert.ok(Math.abs(t5[index].x) <= STUDY.extentM / 2 + 4);
    assert.ok(Math.abs(t5[index].y) <= STUDY.extentM / 2 + 4);
  }
  assert.deepEqual(sampleDecorativeVehiclePoses(streetscape, -1), []);
});

test("computeSurfaceWetness and playbackIntervalMs follow inputs without altering scientific fields", () => {
  const dry = computeSurfaceWetness({ rainfallIntensityMmHr: 0, mode: "surface" });
  const wet = computeSurfaceWetness({
    rainfallIntensityMmHr: 60,
    mode: "rainfall",
    frameIndex: 0,
    result: { frames: [{ waterDepthM: [0, 0.14] }] },
  });
  assert.equal(dry.wetness, 0);
  assert.equal(dry.sheenAlpha, 0);
  assert.equal(wet.wetness, 1);
  assert.ok(wet.sheenAlpha > 0);
  assert.notEqual(wet.roadAsphaltHex, dry.roadAsphaltHex);

  assert.deepEqual(PLAYBACK_SPEED_OPTIONS, [0.5, 1, 2, 4]);
  assert.equal(playbackIntervalMs(1), BASE_PLAYBACK_INTERVAL_MS);
  assert.equal(playbackIntervalMs(2), BASE_PLAYBACK_INTERVAL_MS / 2);
  assert.equal(playbackIntervalMs(0.5), BASE_PLAYBACK_INTERVAL_MS * 2);
  assert.throws(() => playbackIntervalMs(0), /positive/);
});

test("isolated standing water does not drive an area-wide pavement film", () => {
  const scene = { frameIndex: 0, mode: "rainfall", result: { frames: [{ waterDepthM: [0, 0.8, 0] }] } };
  assert.equal(computeSurfaceWetness(scene).wetness, 0);
  const light = computeSurfaceWetness({ ...scene, rainfallIntensityMmHr: 14 });
  const heavy = computeSurfaceWetness({ ...scene, rainfallIntensityMmHr: 44 });
  assert.ok(light.wetness > 0 && heavy.wetness > light.wetness);
  assert.notEqual(heavy.sidewalkHex, light.sidewalkHex);
});

test("MapScene integrates streetscape geometry, presentation-only surface wetness, and traffic ticks", async () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevResizeObserver = globalThis.ResizeObserver;
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
    devicePixelRatio: 1,
    matchMedia: () => ({ matches: true }),
  };
  globalThis.document = {
    addEventListener() {},
    removeEventListener() {},
    hidden: false,
  };
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };

  try {
    const { MapScene } = await import("../src/map-scene.js");
    const noopContext = new Proxy({}, { get: () => () => {} });
    const scene = new MapScene({
      container: { clientWidth: 0, clientHeight: 0, style: {} },
      canvas: { hidden: true, clientWidth: 0, clientHeight: 0, getContext: () => noopContext, addEventListener() {} },
      errorBanner: { hidden: true, textContent: "" },
      grid: [],
      onPick: () => {},
    });

    assert.ok(scene.streetscape.carriageways.length === SYNTHETIC_ROAD_CORRIDORS.length);
    const wet = scene.setSurfaceWetness({ rainfallIntensityMmHr: 45 });
    assert.equal(wet.wetness, 1);
    const initialElapsed = scene.decorativeElapsedSec;
    scene.stepDecorativeTraffic(1.5);
    assert.equal(scene.decorativeElapsedSec, initialElapsed + 1.5);
    scene.destroy();
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.ResizeObserver = prevResizeObserver;
  }
});
