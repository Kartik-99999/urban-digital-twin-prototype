"""Offline topology and provenance checks for building evidence reconciliation."""

import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from reconcile_building_heights import (
    measure_overlap, polygon_in_metres, reconcile, reported_levels, reported_metres, to_local_metres,
)


def ring(x, y, width=10, depth=10):
    return [
        [80.265 + east * 0.00001, 13.075 + north * 0.00001]
        for east, north in ((x, y), (x + width, y), (x + width, y + depth),
                            (x, y + depth), (x, y))
    ]


def polygon(x, y, width=10, depth=10):
    return {"type": "Polygon", "coordinates": [ring(x, y, width, depth)]}


def target(feature_id, geometry, *, levels=None):
    return {"type": "Feature", "id": feature_id, "geometry": geometry,
            "properties": {"building_levels_tag": levels}}


def candidate(feature_id, geometry, *, osm_id=None, value=None, levels=None, base=0,
              role="building", interpretation="above-ground-top"):
    provider = "OpenStreetMap" if feature_id.startswith("way/") else "Overture Maps Foundation"
    source = {
        "provider": provider, "dataset": "Test fixture", "featureId": feature_id, "version": 1,
        "sourceDate": "2026-11-01", "license": "ODbL-1.0", "crs": "OGC:CRS84",
        "positionalAccuracyM": None,
    }
    height_source = {
        **source, "extractionMethod": "explicit-test-height", "heightUnits": "m",
        "measurementMethod": None, "interpretation": interpretation, "heightUncertaintyM": None,
    } if value is not None else None
    return {
        "id": feature_id, "osmId": osm_id, "role": role, "geometry": geometry, "source": source,
        "heightSource": height_source, "heightValue": value, "baseValue": base, "levels": levels,
    }


def associate(targets, *, osm=(), overture=()):
    footprints = {"type": "FeatureCollection", "features": targets}
    return reconcile(footprints, {"osm": {"features": osm}, "overture": {"features": overture}})


class HeightMatchingTests(unittest.TestCase):
    def test_height_and_floor_parsing_are_independent(self):
        for bad in (None, True, "1e2", "1,5", "2ft", "NaN", "²", "0", "-8", float("inf"), 10**400):
            with self.subTest(bad=bad):
                self.assertIsNone(reported_metres(bad))
        self.assertEqual(reported_metres("12.7 m"), 12.7)
        self.assertEqual(reported_metres(16), 16)
        self.assertEqual(reported_metres(0, allow_zero=True), 0)
        self.assertEqual(reported_levels("3"), 3)
        self.assertIsNone(reported_levels("3.5"))

    def test_transform_has_correct_axis_and_metric_scale(self):
        self.assertEqual(to_local_metres(80.265, 13.075), (0, 0))
        east, cross = to_local_metres(80.266, 13.075)
        self.assertGreater(east, 108)
        self.assertLess(east, 109)
        self.assertAlmostEqual(cross, 0, places=2)
        cross, north = to_local_metres(80.265, 13.076)
        self.assertAlmostEqual(cross, 0, places=5)
        self.assertGreater(north, 110)
        self.assertLess(north, 111)
        with self.assertRaises(ValueError):
            to_local_metres(13.075, 80.265)

    def test_adjacent_building_does_not_inherit_height(self):
        west, east = polygon(0, 0), polygon(10, 0)
        records = associate([target("way/1", west), target("way/2", east)],
                            overture=[candidate("only-east", east, value=21)])
        self.assertEqual(records["way/2"]["heightM"], 21)
        self.assertEqual(records["way/2"]["matchMethod"], "unique-footprint-overlap")
        self.assertIsNone(records["way/1"]["heightM"])
        self.assertEqual(records["way/1"]["status"], "unmatched")

    def test_stable_identity_retains_explicit_metres_and_provenance(self):
        footprint = polygon(0, 0)
        record = associate([target("way/1", footprint)],
                           osm=[candidate("way/1", footprint, osm_id="way/1", value="19.6 m")])["way/1"]
        self.assertEqual(record["heightM"], 19.6)
        self.assertEqual(record["baseHeightM"], 0)
        self.assertEqual(record["matchMethod"], "stable-osm-way-id")
        self.assertEqual(record["heightSource"]["featureId"], "way/1")
        self.assertEqual(record["heightSource"]["license"], "ODbL-1.0")
        self.assertIsNone(record["heightSource"]["heightUncertaintyM"])

    def test_floor_count_only_keeps_height_unknown(self):
        footprint = polygon(0, 0)
        record = associate([target("way/1", footprint)],
                           osm=[candidate("way/1", footprint, osm_id="way/1", levels=4)])["way/1"]
        self.assertEqual(record["levels"], 4)
        self.assertIsNone(record["heightM"])
        self.assertIsNone(record["heightSource"])
        self.assertEqual(record["status"], "confident")

    def test_multipolygon_holes_count_in_overlap(self):
        shell = ring(0, 0)
        courtyard = ring(2, 2, 6, 6)
        second = ring(14, 0, 3, 4)
        multipolygon = {"type": "MultiPolygon", "coordinates": [[shell, courtyard], [second]]}
        solid = {"type": "Polygon", "coordinates": [shell]}
        overlap = measure_overlap(polygon_in_metres(solid), polygon_in_metres(multipolygon))
        self.assertGreater(overlap.iou, 0.55)
        self.assertLess(overlap.iou, 0.60)
        records = associate([target("way/1", solid)], overture=[candidate("with-courtyard", multipolygon, value=9)])
        self.assertIsNone(records["way/1"]["heightM"])

    def test_near_ties_are_ambiguous(self):
        footprint = polygon(0, 0)
        records = associate([target("way/1", footprint)],
                            overture=[candidate("one", footprint, value=10),
                                      candidate("two", polygon(0.3, 0), value=14)])
        self.assertEqual(records["way/1"]["status"], "ambiguous")
        self.assertIsNone(records["way/1"]["heightM"])

    def test_source_cannot_populate_multiple_targets(self):
        footprint = polygon(0, 0)
        records = associate([target("way/1", footprint), target("way/2", footprint)],
                            overture=[candidate("one", footprint, value=10)])
        self.assertTrue(all(record["status"] == "ambiguous" and record["heightM"] is None
                            for record in records.values()))

    def test_duplicate_source_and_displaced_id_are_conflicts(self):
        footprint = polygon(0, 0)
        known = target("way/1", footprint)
        duplicate = candidate("same-id", footprint, value=10)
        distinct_same_id = candidate("same-id", polygon(15, 0), value=20)
        record = associate([known], overture=[duplicate, distinct_same_id])["way/1"]
        self.assertEqual(record["status"], "conflicting")
        moved = candidate("moved", polygon(15, 0), osm_id="way/1", value=20)
        record = associate([known], overture=[moved])["way/1"]
        self.assertEqual(record["matchEvidence"]["overture"]["reason"], "stable-id-geometry-mismatch")
        self.assertIsNone(record["heightM"])

    def test_wrong_stable_identity_is_not_a_spatial_fallback(self):
        footprint = polygon(0, 0)
        records = associate([target("way/1", footprint)],
                            overture=[candidate("different", footprint, osm_id="way/2", value=15)])
        self.assertEqual(records["way/1"]["status"], "unmatched")
        self.assertIsNone(records["way/1"]["heightM"])

    def test_invalid_geometry_and_building_parts_do_not_supply_height(self):
        footprint = polygon(0, 0)
        base = footprint["coordinates"][0]
        bow_tie = {"type": "Polygon", "coordinates": [[base[i] for i in (0, 2, 1, 3, 0)]]}
        with self.assertRaises(ValueError):
            polygon_in_metres(bow_tie)
        record = associate([target("way/1", footprint)],
                           osm=[candidate("way/1", bow_tie, osm_id="way/1", value=8)],
                           overture=[candidate("part", footprint, role="building-part", value=22)])["way/1"]
        self.assertEqual(record["status"], "conflicting")
        self.assertEqual(record["matchEvidence"]["osm"]["reason"], "invalid-source-geometry")
        self.assertEqual(record["matchEvidence"]["overture"]["status"], "unmatched")
        self.assertIsNone(record["heightM"])

    def test_unvalidated_height_metadata_cannot_activate_extrusion(self):
        footprint = polygon(0, 0)
        known = target("way/1", footprint)
        for field, invalid in (("interpretation", "unknown"), ("license", ""), ("heightUnits", "ft")):
            with self.subTest(field=field):
                record = candidate("way/1", footprint, osm_id="way/1", value=20)
                record["heightSource"][field] = invalid
                self.assertIsNone(associate([known], osm=[record])["way/1"]["heightM"])

    def test_vertical_span_and_conflicting_sources(self):
        footprint = polygon(0, 0)
        overture = candidate("span", footprint, osm_id="way/1", base=2, value=12, interpretation="vertical-span")
        record = associate([target("way/1", footprint)], overture=[overture])["way/1"]
        self.assertEqual(record["heightM"], 14)
        self.assertEqual(record["baseHeightM"], 2)
        self.assertEqual(record["heightSource"]["interpretation"], "vertical-span")
        record = associate([target("way/1", footprint)], overture=[overture],
                           osm=[candidate("way/1", footprint, osm_id="way/1", value=10)])["way/1"]
        self.assertEqual(record["status"], "conflicting")
        self.assertIsNone(record["heightM"])


class EvidenceReplayTests(unittest.TestCase):
    def test_checked_in_extract_replays_without_network_or_invented_heights(self):
        data = ROOT / "data/chennai-buildings"
        with tempfile.TemporaryDirectory() as dest:
            result = subprocess.run([sys.executable, "-I", str(ROOT / "scripts/build-pilot-building-evidence.py"),
                                     "--replay", "--output-dir", dest], check=True, capture_output=True)
            generated = (Path(dest) / "pantheon-building-evidence.json").read_bytes()
        self.assertEqual((data / "pantheon-building-evidence.json").read_bytes(), generated)
        report = json.loads(generated)
        self.assertEqual(report["footprintSha256"], hashlib.sha256((data / "pantheon-buildings.geojson").read_bytes()).hexdigest())
        self.assertEqual(report["sourceExtractSha256"],
                         hashlib.sha256((data / "pantheon-building-source-extract.json").read_bytes()).hexdigest())
        self.assertEqual(len(report["records"]), 51)
        self.assertTrue(all(record["heightM"] is None for record in report["records"].values()))
        self.assertEqual(sum(record["levels"] is not None for record in report["records"].values()), 2)
        self.assertIn(b"51 footprints, 0 reported heights", result.stdout)


if __name__ == "__main__":
    unittest.main()
