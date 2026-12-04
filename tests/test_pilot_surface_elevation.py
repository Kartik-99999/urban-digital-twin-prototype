"""Offline checks for the pinned Copernicus surface-context crop."""

import hashlib
import importlib.util
import json
from pathlib import Path
import struct
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "pilot_surface_elevation", ROOT / "scripts" / "check-pilot-surface-elevation.py"
)
SURFACE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SURFACE)

GRID_TAGS = {
    33550: (1 / 3600, 1 / 3600, 0),
    33922: (0, 0, 0, 80, 14, 0),
    34735: (1, 1, 0, 2, 1025, 0, 1, 2, 2048, 0, 1, 4326),
}


class PilotSurfaceElevationTest(unittest.TestCase):
    def test_point_centres_have_native_north_to_south_coordinates(self):
        bounds, (longitude, latitude, step_east, step_north) = SURFACE.point_crop(
            GRID_TAGS, "F", (3600, 3600)
        )
        self.assertEqual(bounds, (950, 3326, 959, 3335))
        self.assertAlmostEqual(longitude, 80 + 950 / 3600)
        self.assertAlmostEqual(latitude, 14 - 3326 / 3600)
        self.assertEqual((step_east, step_north), (1 / 3600, -1 / 3600))
        west, south, east, north = SURFACE.PILOT_BOUNDS
        self.assertLess(longitude - step_east, west)
        self.assertGreater(latitude - step_north, north)
        self.assertGreaterEqual(longitude, west)
        self.assertLessEqual(latitude, north)
        self.assertLessEqual(longitude + 8 * step_east, east)
        self.assertGreaterEqual(latitude + 8 * step_north, south)
        self.assertGreater(longitude + 9 * step_east, east)
        self.assertLess(latitude + 9 * step_north, south)

    def test_incompatible_geotiff_metadata_is_refused(self):
        for altered in (
            {34735: (1, 1, 0, 2, 1025, 0, 1, 1, 2048, 0, 1, 4326)},
            {34735: (1, 1, 0, 2, 1025, 0, 1, 2, 2048, 0, 1, 3857)},
            {33550: (0, 1 / 3600, 0)},
            {33922: (0, 0, 0, 14, 80, 0)},
            {34264: (1,)},
        ):
            with self.subTest(altered=altered), self.assertRaises(ValueError):
                SURFACE.point_crop({**GRID_TAGS, **altered}, "F", (3600, 3600))
        with self.assertRaises(ValueError):
            SURFACE.point_crop(GRID_TAGS, "I", (3600, 3600))

    def test_nodata_tag_and_nonfinite_samples_become_null(self):
        sample = struct.unpack("<f", struct.pack("<f", -3.4e38))[0]
        values = [0.0, sample, float("inf"), float("nan"), -4.5]
        self.assertEqual(SURFACE.decode_samples(values, "-3.4e38\0"), [0.0, None, None, None, -4.5])
        self.assertEqual(SURFACE.decode_samples([0.0, -1.0], None), [0.0, -1.0])
        with self.assertRaisesRegex(ValueError, "GDAL_NODATA"):
            SURFACE.decode_samples([1], "unparseable")

    def test_source_is_locked_before_image_decoding(self):
        with tempfile.TemporaryDirectory() as directory:
            wrong_source = Path(directory) / "unverified.tif"
            wrong_source.write_bytes(b"not the pinned source")
            with self.assertRaisesRegex(ValueError, "pinned"):
                SURFACE.inspect_pilot_tile(wrong_source)

    def test_shipped_crop_preserves_exact_samples_and_provenance(self):
        payload = (ROOT / "data" / "chennai-surface" / "pantheon-glo30.json").read_bytes()
        self.assertEqual(hashlib.sha256(payload).hexdigest(),
                         "c1e69f5dbc2548376790a72bd7cee682a6ffe655b68f7e2989dd7b24beececeb")
        data = json.loads(payload)
        self.assertEqual(data["sourceSha256"], SURFACE.PILOT_TILE_SHA256)
        self.assertEqual(data["pixelBounds"], [950, 3326, 959, 3335])
        self.assertEqual((data["firstLongitude"], data["firstLatitude"]), (80 + 950 / 3600, 14 - 3326 / 3600))
        self.assertEqual((data["horizontalCrs"], data["verticalDatum"]), ("EPSG:4326", "EGM2008"))
        self.assertEqual((data["columns"], data["rows"], data["finiteCells"]), (9, 9, 81))
        self.assertTrue(data["visualOnly"])
        self.assertEqual(data["attribution"], SURFACE.ATTRIBUTION)
        self.assertEqual(data["liabilityNotice"], SURFACE.LIABILITY_NOTICE)
        heights = data["heightsM"]
        self.assertEqual(len(heights), 81)
        self.assertEqual(min(heights), data["referenceHeightM"])
        self.assertEqual([min(heights), max(heights)], data["nativeSurfaceRangeM"])
        fingerprint = hashlib.sha256(struct.pack("<81f", *heights)).hexdigest()
        self.assertEqual(fingerprint, SURFACE.PILOT_CROP_SHA256)
        self.assertEqual(fingerprint, data["cropFloat32LittleEndianSha256"])


if __name__ == "__main__":
    unittest.main()
