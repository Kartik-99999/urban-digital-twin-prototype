import test from "node:test";
import assert from "node:assert/strict";
import { createWgs84EnuFrame, WGS84_LOCAL_FRAME_ID } from "../src/geodesy.js";

const frame = createWgs84EnuFrame({ longitudeDeg: 80.265, latitudeDeg: 13.075 });

test("WGS 84 ENU frame anchors to zero and preserves local east/north on the ellipsoid", () => {
  assert.equal(frame.id, WGS84_LOCAL_FRAME_ID);
  assert.deepEqual(frame.geographicToEnu(80.265, 13.075), { eastM: 0, northM: 0, upM: 0 });

  for (const [eastM, northM] of [[135, 0], [0, -112], [83, 74], [-120, -64]]) {
    const geographic = frame.groundToGeographic(eastM, northM);
    const local = frame.geographicToEnu(geographic.longitudeDeg, geographic.latitudeDeg);
    assert.ok(Math.abs(local.eastM - eastM) < 1e-7);
    assert.ok(Math.abs(local.northM - northM) < 1e-7);
    assert.ok(Math.abs(geographic.ellipsoidHeightM) < 1e-7);
  }
});

test("WGS 84 geodetic and full ENU conversions round-trip altitude at another latitude", () => {
  const northernFrame = createWgs84EnuFrame({ longitudeDeg: -112.3, latitudeDeg: 67.8, ellipsoidHeightM: 142 });
  const geographic = northernFrame.enuToGeographic(18_500, -22_000, 860);
  const local = northernFrame.geographicToEnu(
    geographic.longitudeDeg,
    geographic.latitudeDeg,
    geographic.ellipsoidHeightM,
  );
  assert.ok(Math.abs(local.eastM - 18_500) < 1e-7);
  assert.ok(Math.abs(local.northM + 22_000) < 1e-7);
  assert.ok(Math.abs(local.upM - 860) < 1e-7);
});

test("WGS 84 ENU frame rejects invalid geographic and out-of-scope local coordinates", () => {
  assert.throws(() => createWgs84EnuFrame({ longitudeDeg: 181, latitudeDeg: 0 }), /outside WGS 84 bounds/);
  assert.throws(() => frame.geographicToEnu(0, Number.NaN), /Latitude must be a finite number/);
  assert.throws(() => frame.groundToGeographic(1_000_001, 0), /limited to positions/);
});
