import math
import unittest
from dataclasses import replace

from benchmarks.anuga.fixed_footprint_inlet import Rectangle, transfer, triangle_support
from benchmarks.anuga.verify_inlet_exchange import (
    INLET, REFINEMENTS, SUPPORT, cross_triangles, observed_order, paired_capture_resolution, verify_reduced,
)


class FixedFootprintInletTests(unittest.TestCase):
    def test_decreasing_mesh_changes_do_not_hide_larger_temporal_changes(self):
        result = paired_capture_resolution([1.0, 1.02, 1.03], [0.97, 0.99, 1.0])
        self.assertAlmostEqual(result["ordinaryObservedOrder"], 1.0)
        self.assertAlmostEqual(result["finerObservedOrder"], 1.0)
        self.assertFalse(result["timestepSensitivityBelowMeshDifferences"])

    def test_cut_cell_geometry_has_independently_known_triangular_areas(self):
        mesh = (((0, 0), (2, 0), (2, 2)), ((0, 0), (2, 2), (0, 2)))
        overlaps = triangle_support(mesh, Rectangle(0.25, 1.25, 0.50, 1.50))
        self.assertEqual([patch.triangle_area_m2 for patch in overlaps], [2, 2])
        self.assertEqual([patch.support_area_m2 for patch in overlaps], [0.28125, 0.71875])
        with self.assertRaisesRegex(ValueError, "does not recover"):
            triangle_support(mesh[:1], Rectangle(0.25, 1.25, 0.50, 1.50))

    def test_three_meshes_represent_the_same_physical_support(self):
        for refinement in REFINEMENTS:
            with self.subTest(refinement=refinement):
                overlaps = triangle_support(cross_triangles(refinement), SUPPORT)
                self.assertAlmostEqual(math.fsum(p.support_area_m2 for p in overlaps), 1.775, places=11)
                self.assertTrue(all(0 < p.support_area_m2 <= p.triangle_area_m2 for p in overlaps))

    def test_low_head_weir_high_head_orifice_and_rate_limit(self):
        candidate = replace(INLET, capacity_m3s=0.08)
        velocity_scale = math.sqrt(2 * 9.81)
        self.assertAlmostEqual(candidate.discharge(0.025), 0.37 * 0.45 * velocity_scale * 0.025 ** 1.5, places=14)
        self.assertAlmostEqual(candidate.discharge(0.12), 0.67 * 0.015 * velocity_scale * math.sqrt(0.12), places=14)
        self.assertEqual(INLET.discharge(0.15), 0.012)
        self.assertEqual(INLET.discharge(0), 0)
        self.assertEqual(replace(INLET, capacity_m3s=0).discharge(0.15), 0)
        transition = candidate.orifice_coefficient * candidate.opening_area_m2 / (
            candidate.weir_coefficient * candidate.weir_length_m
        )
        self.assertAlmostEqual(candidate.discharge(transition - 1e-10),
                               candidate.discharge(transition + 1e-10), places=10)

    def test_withdrawal_never_uses_the_area_outside_the_support(self):
        mesh = (((0, 0), (2, 0), (2, 2)), ((0, 0), (2, 2), (0, 2)))
        overlap = triangle_support(mesh, Rectangle(0.25, 1.25, 0.50, 1.50))
        initial_depths = (0.18, 0.04)
        state = transfer(INLET, overlap, initial_depths, 1000)
        support_volume = 0.28125 * 0.18 + 0.71875 * 0.04
        self.assertAlmostEqual(state.available_m3, support_volume, places=14)
        self.assertAlmostEqual(state.captured_m3, support_volume, places=14)
        self.assertAlmostEqual(sum(state.remaining_depths_m) * 2 + state.captured_m3,
                               sum(initial_depths) * 2, places=14)
        expected_depths = (0.18 * (1 - 0.28125 / 2), 0.04 * (1 - 0.71875 / 2))
        for actual, expected in zip(state.remaining_depths_m, expected_depths):
            self.assertAlmostEqual(actual, expected, places=14)

    def test_invalid_geometry_and_transfer_fail_instead_of_inventing_water(self):
        with self.assertRaisesRegex(ValueError, "positive dimensions"):
            Rectangle(1, 1, 0, 1)
        with self.assertRaisesRegex(ValueError, "positive"):
            replace(INLET, gravity_m_s2=0)
        with self.assertRaisesRegex(ValueError, "finite"):
            INLET.discharge(float("inf"))
        with self.assertRaisesRegex(ValueError, "Triangle area"):
            triangle_support([((0, 0), (0, 1), (0, 2))], SUPPORT)
        overlap = triangle_support(cross_triangles(1), SUPPORT)
        with self.assertRaisesRegex(ValueError, "timestep"):
            transfer(INLET, overlap, [0] * len(overlap), 0)
        with self.assertRaisesRegex(ValueError, "nonnegative"):
            transfer(INLET, overlap, [-1] * len(overlap), 10)
        with self.assertRaisesRegex(ValueError, "must match"):
            transfer(INLET, overlap, [0], 10)

    def test_observed_order_keeps_small_and_nonconvergent_signals_distinct(self):
        self.assertIsNone(observed_order(0.1, 1e-10))
        self.assertEqual(observed_order(-0.125, 0.25), -1)
        self.assertEqual(observed_order(1.0, 0.25), 2)

    def test_prescribed_tanks_reproduce_known_solution_and_mass_ledger(self):
        result = verify_reduced()
        self.assertTrue(result["passed"], result["checks"])
        for case in result["tank"].values():
            self.assertEqual(tuple(row["stepSeconds"] for row in case["runs"]), (2, 1, 0.5))
            self.assertGreater(case["runs"][0]["captureAbsoluteErrorM3"], case["runs"][-1]["captureAbsoluteErrorM3"])
            self.assertLess(case["runs"][-1]["maxAbsResidualM3"], 1e-10)


if __name__ == "__main__":
    unittest.main()
