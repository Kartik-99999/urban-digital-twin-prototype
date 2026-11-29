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


if __name__ == "__main__":
    unittest.main()
