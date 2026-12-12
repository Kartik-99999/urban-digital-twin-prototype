import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "benchmarks" / "anuga"))
from compare_obstruction_refinements import numerical_comparison, refinement_sensitivity, verify_physical_frames


def frame(*, rain=12, storage=12, wet_area=10, inside_area=0, probe_depth=0.02, residual=0):
    return {
        "timeSeconds": 1800,
        "rainfallAppliedM3": rain,
        "fractionalStepIntegralM3": rain,
        "storageM3": storage,
        "centroidStorageM3": storage,
        "boundaryNetInflowM3": 0,
        "infiltrationM3": 0,
        "drainageCaptureM3": 0,
        "maximumDepthM": 0.035,
        "minimumRawDepthM": 0,
        "commonMaximumDepthM": 0.035,
        "commonInundatedAreaM2": wet_area,
        "newlyActiveInundatedAreaM2": inside_area,
        "probeDepthsM": {"probe": probe_depth},
        "residualM3": residual,
    }


class RefinementComparisonTests(unittest.TestCase):
    def test_routes_common_support_and_newly_active_area_to_separate_quantities(self):
        original = {"frames": [frame()]}
        proposal = {"frames": [frame(wet_area=8, inside_area=4, probe_depth=0.01)]}
        change = numerical_comparison(original, proposal, ["probe"], 0.001)["proposalMinusOriginal"]
        self.assertEqual(change["finalStorageM3"], 0)
        self.assertEqual(change["finalCommonInundatedAreaM2"], -2)
        self.assertEqual(change["finalNewlyActiveInundatedAreaM2"], 4)
        self.assertAlmostEqual(change["finalProbeDepthM:probe"], -0.01)

    def test_rejects_an_unmatched_hyetograph_or_non_closing_pair(self):
        original = {"frames": [frame()]}
        with self.assertRaisesRegex(ValueError, "forcing differed"):
            numerical_comparison(original, {"frames": [frame(rain=11)]}, ["probe"], 0.001)
        with self.assertRaisesRegex(ValueError, "mass residual"):
            numerical_comparison(original, {"frames": [frame(residual=0.05)]}, ["probe"], 0.001)

    def test_sensitivity_preserves_a_widening_difference(self):
        comparisons = [
            {"comparison": {"proposalMinusOriginal": {"widening": widening, "narrowing": narrowing}}}
            for widening, narrowing in [(2, 2), (3, 4), (5, 5)]
        ]
        sensitivity = refinement_sensitivity(comparisons)
        self.assertFalse(sensitivity["widening"]["differencesNarrowed"])
        self.assertTrue(sensitivity["narrowing"]["differencesNarrowed"])

    def test_frame_verifier_anchors_forcing_and_area_to_the_experiment(self):
        verification = {"expectedRainVolumeM3": 12, "volumeToleranceM3": 0.001,
                        "minimumRawDepthM": -1e-9, "exteriorProbes": [{"id": "probe"}]}
        dry = {**frame(rain=0, storage=0, wet_area=0, probe_depth=0), "timeSeconds": 0,
               "maximumDepthM": 0, "commonMaximumDepthM": 0}
        verify_physical_frames([dry, frame()], verification, 2592, 0)
        with self.assertRaisesRegex(ValueError, "Cumulative rainfall"):
            verify_physical_frames([dry, frame(rain=10, storage=10)], verification, 2592, 0)
        with self.assertRaisesRegex(ValueError, "declared comparison support"):
            verify_physical_frames([dry, frame(inside_area=1)], verification, 2592, 0)
