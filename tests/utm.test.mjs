import test from "node:test";
import assert from "node:assert/strict";
import { inverseWgs84Utm } from "../src/utm.js";

test("inverse WGS 84 UTM matches the published QGIS EPSG:32633 example", () => {
  const [longitude, latitude] = inverseWgs84Utm(
    832713.79873844375833869,
    553423.98688333143945783,
    33,
  );
  assert.ok(Math.abs(longitude - 18) < 1e-8);
  assert.ok(Math.abs(latitude - 5) < 1e-8);
});

test("inverse WGS 84 UTM uses the selected zone central meridian and northern area bounds", () => {
  assert.deepEqual(inverseWgs84Utm(500_000, 0, 44), [81, 0]);
  assert.throws(() => inverseWgs84Utm(500_000, 0, 0), /zone must be an integer/);
  assert.throws(() => inverseWgs84Utm(50_000, 0, 44), /supported northern-hemisphere bounds/);
  assert.throws(() => inverseWgs84Utm(500_000, 9_400_000, 44), /outside the northern area/);
  assert.throws(() => inverseWgs84Utm(Number.NaN, 10, 44), /finite numbers/);
});
