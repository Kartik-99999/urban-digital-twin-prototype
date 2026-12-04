import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  createSurfaceMesh,
  loadPilotSurface,
  PILOT_SURFACE_URL,
  validatePilotSurface,
} from "../src/pilot-surface-context.js";

const bytes = await readFile(PILOT_SURFACE_URL);
const source = JSON.parse(bytes);

test("Chennai surface is byte-pinned and replays the licensed native crop", async () => {
  const surface = await loadPilotSurface(async (url) => {
    assert.equal(url.href, PILOT_SURFACE_URL.href);
    return new Response(bytes);
  });
  assert.equal(surface.verticalDatum, "EGM2008");
  assert.equal(surface.visualOnly, true);
  await assert.rejects(loadPilotSurface(async () => new Response(bytes.toString() + " ")), /fingerprint/);
  await assert.rejects(loadPilotSurface(async () => new Response("", { status: 404 })), /HTTP 404/);
});

test("Chennai surface accepts only the declared coordinate frame, datum and provenance", () => {
  for (const field of ["verticalDatum", "horizontalCrs", "registration", "sourceSha256", "longitudeStepDegrees"]) {
    assert.throws(() => validatePilotSurface({ ...source, [field]: undefined }), /source, raster registration or vertical datum/);
  }
  assert.throws(() => validatePilotSurface({ ...source, firstLongitude: 80 }), /outside/);
  assert.throws(() => validatePilotSurface({ ...source, referenceHeightM: 0 }), /relative reference/);
  assert.throws(() => validatePilotSurface({ ...source, heightsM: [1] }), /row-major/);
  assert.throws(() => validatePilotSurface({ ...source, liabilityNotice: "" }), /provenance/);
});

test("native samples preserve north-to-south order and use a relative display origin", () => {
  const mesh = createSurfaceMesh(validatePilotSurface(source));
  assert.equal(mesh.samples.length, 81);
  assert.equal(mesh.triangles.length, 128);
  assert.equal(mesh.samples[0].heightM, source.heightsM[0]);
  assert.equal(mesh.samples[0].lon, source.firstLongitude);
  assert.ok(mesh.samples[9].lat < mesh.samples[0].lat);
  assert.ok(mesh.samples[1].lon > mesh.samples[0].lon);
  const lowest = mesh.samples.find(({ heightM }) => heightM === source.referenceHeightM);
  assert.equal(lowest.relativeHeightM, 0);
  assert.equal(lowest.displayHeightM, 1.25);
  assert.ok(Math.abs(mesh.samples[0].displayHeightM - (source.heightsM[0] - source.referenceHeightM + 1.25)) < 1e-9);
  assert.notEqual(mesh.samples[0].displayHeightM, mesh.samples[0].heightM);
});

test("missing samples stay unmeasured and open a gap in the triangles", () => {
  const heightsM = [...source.heightsM];
  heightsM[40] = null;
  const mesh = createSurfaceMesh(validatePilotSurface({ ...source, heightsM }));
  assert.equal(mesh.samples[40].heightM, null);
  assert.equal(mesh.samples[40].displayHeightM, null);
  assert.equal(mesh.triangles.length, 120);
  assert.equal(mesh.triangles.some((triangle) => triangle.includes(40)), false);
});
