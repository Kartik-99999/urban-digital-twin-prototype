import copy
import json
import pathlib
import subprocess
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "benchmarks" / "anuga" / "compare_pilot_results.py"
COMMITTED = ROOT / "data" / "solver-results" / "anuga-pilot" / "baseline-150mm-3h-uniform.json"


class ComparePilotResultsTest(unittest.TestCase):
    def run_with(self, mutate):
        committed = json.loads(COMMITTED.read_text())
        fresh = copy.deepcopy(committed)
        mutate(fresh)
        with tempfile.TemporaryDirectory() as directory:
            path = pathlib.Path(directory) / "fresh.json"
            path.write_text(json.dumps(fresh))
            done = subprocess.run([sys.executable, str(SCRIPT), str(COMMITTED), str(path)], capture_output=True, text=True)
        return done.returncode, json.loads(done.stdout)

    def test_identical_result_passes(self):
        code, report = self.run_with(lambda fresh: None)
        self.assertEqual(code, 0)
        self.assertTrue(report["passed"])

    def test_depth_drift_fails(self):
        def mutate(fresh):
            fresh["frames"][10]["waterDepthM"][300] += 1000  # 1 cm at 1e-5 m per unit
        code, report = self.run_with(mutate)
        self.assertEqual(code, 1)
        self.assertFalse(report["checks"]["depthsWithinTolerance"])

    def test_velocity_drift_fails(self):
        def mutate(fresh):
            fresh["frames"][10]["velocityNorthMps"][300] += 1000  # 0.1 m/s at 1e-4 m/s per unit
        code, report = self.run_with(mutate)
        self.assertEqual(code, 1)
        self.assertFalse(report["checks"]["velocitiesWithinTolerance"])

    def test_truncated_cells_fail_instead_of_comparing_a_prefix(self):
        def mutate(fresh):
            fresh["frames"][5]["velocityEastMps"].pop()
        code, report = self.run_with(mutate)
        self.assertEqual(code, 1)
        self.assertFalse(report["checks"]["sameFramesAndCells"])


    def assert_gate_fails(self, mutate, gate, also=()):
        code, report = self.run_with(mutate)
        self.assertEqual(code, 1, gate)
        self.assertFalse(report["checks"][gate], gate)
        self.assertEqual(sorted(name for name, ok in report["checks"].items() if not ok), sorted([gate, *also]))

    def test_storage_drift_fails(self):
        self.assert_gate_fails(lambda f: f["accounting"]["ledger"][-1].__setitem__("storageM3", f["accounting"]["ledger"][-1]["storageM3"] + 2), "storageWithinTolerance")

    def test_capture_drift_fails(self):
        self.assert_gate_fails(lambda f: f["accounting"]["ledger"][-1].__setitem__("inletCaptureM3", f["accounting"]["ledger"][-1]["inletCaptureM3"] + 2), "captureWithinTolerance")

    def test_failed_fresh_run_fails(self):
        self.assert_gate_fails(lambda f: f.__setitem__("passed", False), "freshRunPassed")

    def test_different_case_fails(self):
        self.assert_gate_fails(lambda f: f.__setitem__("caseId", "another-case"), "sameCaseAndRefinement")

    def test_different_encoding_fails(self):
        # Values in a different encoding cannot be compared, so the field gates fail with it.
        self.assert_gate_fails(lambda f: f["encoding"]["waterDepthM"].__setitem__("scale", 1e-4), "sameEncoding",
                               also=("depthsWithinTolerance", "velocitiesWithinTolerance"))

if __name__ == "__main__":
    unittest.main()
