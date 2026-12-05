import assert from "node:assert/strict";
import test from "node:test";
import { STUDY } from "../src/model.js";
import {
  CONSTRUCTION_GEOMETRY_LIMITS,
  constructionFootprint,
  normalizeConstructionGeometry,
  validateConstructionGeometry,
} from "../src/visual-construction-geometry.js";

const candidate = (overrides = {}) => ({
  eastM: 0,
  northM: 0,
  widthM: 4,
  lengthM: 8,
  rotationDeg: 0,
  heightM: 12,
  ...overrides,
});

const baseline = (overrides = {}) => ({
  id: "synthetic-building-0",
  x: 20,
  y: 0,
  widthM: 4,
  lengthM: 8,
  heightM: 12,
  ...overrides,
});

test("construction corners follow the synthetic footprint axes and rotate counterclockwise", () => {
  const location = candidate({ eastM: 10, northM: -8 });
  assert.deepEqual(constructionFootprint(location), [[8, -12], [12, -12], [12, -4], [8, -4]]);

  const rotated = constructionFootprint({ ...location, rotationDeg: 90 });
  const rounded = rotated.map(corner => corner.map(value => Math.round(value)));
  assert.deepEqual(rounded, [[14, -10], [14, -6], [6, -6], [6, -10]]);
});

test("validation accepts domain edge contact and checks complete rotated footprints", () => {
  const boundary = STUDY.extentM / 2;
  assert.equal(CONSTRUCTION_GEOMETRY_LIMITS.halfExtentM, boundary);
  const edge = candidate({ eastM: boundary - 2, northM: -boundary + 4 });
  assert.deepEqual(validateConstructionGeometry(edge), edge);
  assert.throws(() => validateConstructionGeometry({ ...edge, rotationDeg: 0.01 }), /study domain/i);
  assert.throws(() => validateConstructionGeometry({ ...edge, eastM: edge.eastM + 0.01 }), /study domain/i);
  assert.deepEqual(validateConstructionGeometry(candidate({ widthM: STUDY.extentM, lengthM: STUDY.extentM })),
    candidate({ widthM: STUDY.extentM, lengthM: STUDY.extentM }));
});

test("normalization permits an out-of-domain preview and detaches canonical centimetre fields", () => {
  const outside = candidate({ eastM: 128.01, northM: -0, lengthM: 1.1, rotationDeg: 359.99 });
  const normalized = normalizeConstructionGeometry(outside);
  assert.notEqual(normalized, outside);
  assert.equal(Object.isFrozen(normalized), true);
  assert.equal(Object.is(normalized.northM, -0), false);
  assert.equal(constructionFootprint(normalized).length, 4);
  assert.throws(() => validateConstructionGeometry(normalized), /study domain/i);

  for (const heightM of [CONSTRUCTION_GEOMETRY_LIMITS.minimumHeightM, CONSTRUCTION_GEOMETRY_LIMITS.maximumHeightM]) {
    assert.equal(normalizeConstructionGeometry(candidate({ heightM })).heightM, heightM);
  }
});

test("geometry rejects unsupported ranges and noncanonical numbers without coercion", () => {
  for (const input of [
    [], null, {}, candidate({ eastM: NaN }), candidate({ northM: Infinity }),
    candidate({ northM: 1000.01 }), candidate({ northM: "0" }),
    candidate({ eastM: 0.001 }), candidate({ eastM: 1e300 }),
    candidate({ widthM: -1 }), candidate({ widthM: 0 }), candidate({ widthM: 256.01 }),
    candidate({ lengthM: 2.031 }), candidate({ lengthM: 0.001 }),
    candidate({ rotationDeg: -0.01 }), candidate({ rotationDeg: 360 }),
    candidate({ rotationDeg: 90.005 }),
    candidate({ heightM: 3.99 }), candidate({ heightM: 60.01 }), candidate({ heightM: 4.001 }),
  ]) {
    assert.throws(() => normalizeConstructionGeometry(input), TypeError);
  }
});

test("contact with a baseline footprint is allowed within one micrometre on a separating axis", () => {
  assert.doesNotThrow(() => validateConstructionGeometry(candidate(), [baseline({ x: 4 })]));
  assert.doesNotThrow(() => validateConstructionGeometry(candidate(), [baseline({ x: 3.9999995 })]));
  assert.throws(() => validateConstructionGeometry(candidate(), [baseline({ x: 3.999998 })]), /synthetic-building-0/);
  assert.throws(() => validateConstructionGeometry(candidate({ rotationDeg: 90 }), [baseline({ x: 5.99 })]),
    /synthetic-building-0/);
});

test("SAT rejects genuine crossings and accepts separated rotated rectangles with overlapping bounds", () => {
  const diagonal = candidate({ widthM: 12, lengthM: 2, rotationDeg: 45 });
  const other = { id: "construction-2", ...candidate({ eastM: 4, northM: -4 }) };
  assert.doesNotThrow(() => validateConstructionGeometry(diagonal, [other]));
  assert.doesNotThrow(() => validateConstructionGeometry(other, [{ ...diagonal, id: "construction-1" }]));

  const crossing = { id: "construction-2", ...diagonal, rotationDeg: 135 };
  assert.throws(() => validateConstructionGeometry(diagonal, [baseline(), crossing]), /construction-2/);
});

test("malformed occupied geometry cannot bypass placement checks", () => {
  for (const occupied of [
    null, [undefined], [baseline({ id: "" })], [baseline({ widthM: Infinity })],
    [baseline({ x: Number.MAX_VALUE })], [baseline({ widthM: Number.MIN_VALUE })],
    [{ id: "bad-proposal", ...candidate({ rotationDeg: 400 }) }],
  ]) {
    assert.throws(() => validateConstructionGeometry(candidate(), occupied), TypeError);
  }
});
