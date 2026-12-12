import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from benchmarks.anuga import obstruction_experiment as experiment


ROOT = Path(__file__).resolve().parents[1]


class ObstructionExperimentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fixture = subprocess.check_output(
            ["node", "scripts/prepare-anuga-obstruction-experiment.mjs", "--asset", "synthetic-building-14", "--fixture"],
            cwd=ROOT,
        )

    def read_fixture(self, raw):
        with tempfile.TemporaryDirectory() as temporary:
            candidate = Path(temporary) / "candidate.json"
            candidate.write_bytes(raw)
            return experiment.load_candidate(candidate)

    def test_known_adapter_pair_and_distinct_case_identity(self):
        document, digest = self.read_fixture(self.fixture)
        self.assertEqual(digest, experiment.digest_bytes(self.fixture))
        cases = document["cases"]
        keys = {experiment.solver_case_key(case["physicsFingerprint"], area)
                for case in cases.values() for area in (4, 1, 0.25)}
        self.assertEqual(len(keys), 6)
        self.assertEqual(experiment.solver_case_key(cases["original"]["physicsFingerprint"], 4.0),
                         experiment.solver_case_key(cases["original"]["physicsFingerprint"], 4))
        with self.assertRaisesRegex(ValueError, "Unknown triangle refinement"):
            experiment.solver_case_key(cases["original"]["physicsFingerprint"], True)

    def test_rejects_rehashed_forcing_and_changed_verification(self):
        edited = json.loads(self.fixture)
        original = edited["cases"]["original"]
        original["inputs"]["rainfall"]["intensityMmHr"] = 90
        original["physicsFingerprint"] = experiment.fingerprint(original["inputs"])
        with self.assertRaisesRegex(ValueError, "physical inputs differ"):
            self.read_fixture(json.dumps(edited).encode())

        edited = json.loads(self.fixture)
        edited["verification"]["volumeToleranceM3"] = 1
        with self.assertRaisesRegex(ValueError, "comparison protocol differs"):
            self.read_fixture(json.dumps(edited).encode())
        with self.assertRaisesRegex(ValueError, "size limit"):
            self.read_fixture(self.fixture + b" " * experiment.MAX_CANDIDATE_BYTES)

    def test_result_digest_ignores_durations_but_detects_changed_metrics(self):
        report = {"frames": [{"storageM3": 1.0}], "wallClockSeconds": 0.3,
                  "rainfallWallClockSeconds": 0.1}
        digest = experiment.case_fingerprint(report)
        report["resultFingerprint"] = digest
        report["wallClockSeconds"] = 0.6
        report["rainfallWallClockSeconds"] = 0.2
        self.assertEqual(experiment.case_fingerprint(report), digest)
        report["frames"][0]["storageM3"] = 1.5
        self.assertNotEqual(experiment.case_fingerprint(report), digest)

    def test_axis_aligned_mesh_path_must_have_exact_coverage(self):
        path = [((0, 3), (4, 3))]
        self.assertEqual(experiment.path_coverage([((4, 3), (2, 3)), ((0, 3), (2, 3))], path), 4)
        for partial in ([((0, 3), (1, 3)), ((2, 3), (4, 3))],
                        [((0, 3), (3, 3)), ((2, 3), (4, 3))],
                        [((0, 2), (4, 2))], []):
            with self.assertRaises(ValueError):
                experiment.path_coverage(partial, path)

    def test_triangle_footprint_intersection_detects_straddling(self):
        bounds = (0, 0, 1, 1)
        self.assertAlmostEqual(experiment.clipped_area([(-1, 0), (1, 0), (-1, 2)], bounds), 0.5)
        self.assertAlmostEqual(experiment.clipped_area([(-1, 0), (1, 0), (1, 2)], bounds), 1.0)
        self.assertEqual(experiment.clipped_area([(-1, 0), (0, 0), (0, 1)], bounds), 0.0)
        self.assertEqual(experiment.clipped_area([(2, 2), (3, 3), (2, 3)], bounds), 0.0)

    def test_failed_mesh_preserves_phase_and_never_publishes_success(self):
        document, _ = self.read_fixture(self.fixture)
        with patch.object(experiment, "build_domain", side_effect=ValueError("invalid mesh")):
            case = experiment.run_case(document["cases"]["original"], 4, document["verification"], None, None)
        self.assertFalse(case["passed"])
        self.assertEqual(case["frames"], [])
        self.assertEqual(case["error"], {"phase": "realize-lake-mesh", "type": "ValueError", "message": "invalid mesh"})
        self.assertEqual(case["resultFingerprint"], experiment.case_fingerprint(case))


if __name__ == "__main__":
    unittest.main()
