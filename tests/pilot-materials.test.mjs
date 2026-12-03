import { test } from "node:test";
import assert from "node:assert/strict";
import { createNeighborhoodArchitecture } from "../src/neighborhood-architecture.js";
import { buildSurfaceMesh, createStreetscapeSurfaces } from "../src/materials/pilot-surfaces.js";

test("synthetic building faces identify plaster, concrete roofs, glazing and shutters", () => {
  const buildings = [{ x: 17, y: -9, widthM: 20, lengthM: 16, heightM: 12 }];
  const architecture = createNeighborhoodArchitecture(buildings);
  const faces = architecture.flatMap(({ faces }) => faces);
  const finishes = new Set(faces.map(({ finish }) => finish));
  for (const finish of ["plaster", "concrete", "glass", "metal", "fabric", "utility"]) {
    assert.ok(finishes.has(finish), `missing ${finish} finish`);
  }
  const { widthM, lengthM, heightM } = buildings[0];
  const shellRoof = architecture[0].faces[4];
  assert.equal(shellRoof.finish, "concrete");
  assert.deepEqual(shellRoof.normal, [0, 0, 1]);
  assert.ok(shellRoof.vertices.every(([, , z]) => z === heightM));
  assert.equal(shellRoof.vertices[1][0] - shellRoof.vertices[0][0], widthM);
  assert.equal(shellRoof.vertices[2][1] - shellRoof.vertices[1][1], lengthM);
});

test("road and sidewalk finishes batch the original ribbons in metre coordinates below the water grid", () => {
  const polygon = [[0, 0], [0, 40], [6, 40], [6, 0]];
  const streetscape = { carriageways: [{ polygon }], sidewalks: [{ polygon }] };
  const faces = createStreetscapeSurfaces(streetscape);
  assert.deepEqual(faces.map(({ finish }) => finish), ["pavement", "asphalt"]);
  assert.ok(faces[0].vertices[0][2] < faces[1].vertices[0][2]);
  assert.ok(faces[1].vertices[0][2] < 0.08);
  const mesh = buildSurfaceMesh(faces);
  assert.deepEqual(mesh.metres, [...polygon.flat(), ...polygon.flat()]);
  assert.deepEqual(mesh.indices, [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  assert.deepEqual(mesh.normals, Array(8).fill([0, 0, 1]).flat());
  assert.ok(mesh.properties.every(Number.isFinite));
  assert.notDeepEqual(mesh.properties.slice(0, 4), mesh.properties.slice(16, 20));
});

test("façade texture coordinates advance horizontally and track height above the ground", () => {
  const vertices = [[16, 12, 0], [16, 16, 0], [16, 16, 3], [16, 12, 3]];
  const mesh = buildSurfaceMesh([{ vertices, normal: [1, 0, 0], color: "#ad9e87", finish: "plaster" }]);
  assert.deepEqual(mesh.metres, [12, 0, 16, 0, 16, 3, 12, 3]);
  assert.deepEqual(mesh.colors, Array(4).fill([173, 158, 135]).flat());
});
