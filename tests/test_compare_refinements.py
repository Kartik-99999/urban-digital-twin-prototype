import importlib.util
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("compare_refinements", ROOT / "benchmarks" / "anuga" / "compare_refinements.py")
compare_refinements = importlib.util.module_from_spec(spec)
spec.loader.exec_module(compare_refinements)


def successive(refinements, l1, capture):
    return [{"from": a, "to": b, "finalDepthL1VolumeM3": e, "inletCaptureChangeM3": c}
            for (a, b), e, c in zip(zip(refinements, refinements[1:]), l1, capture)]


class ObservedOrderTest(unittest.TestCase):
    def test_order_uses_the_actual_refinement_ratio(self):
        # Errors falling ninefold over a threefold refinement are second order, not log2(9).
        observed = compare_refinements.observed_order(successive([1, 3, 9], [9.0, 1.0], [-9.0, -1.0]))
        self.assertAlmostEqual(observed["finalDepthL1"], 2.0)
        self.assertAlmostEqual(observed["inletCapture"], 2.0)

    def test_committed_doubling_study_is_unchanged(self):
        observed = compare_refinements.observed_order(successive([1, 2, 4], [8.0, 2.0], [-4.0, -1.0]))
        self.assertAlmostEqual(observed["finalDepthL1"], 2.0)

    def test_unequal_ratios_report_no_order(self):
        observed = compare_refinements.observed_order(successive([1, 2, 3], [8.0, 2.0], [-4.0, -1.0]))
        self.assertIsNone(observed["finalDepthL1"])
        self.assertIsNone(observed["inletCapture"])


if __name__ == "__main__":
    unittest.main()
