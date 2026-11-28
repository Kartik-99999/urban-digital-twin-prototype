"""Regression tests for reading EPA's rounded, unit-labelled continuity report."""
import unittest
from pathlib import Path

from benchmarks.swmm.report import inspect_report


SNAPSHOT = Path(__file__).resolve().parents[1] / "benchmarks/reports/2026-11-28-external/swmm-original.rpt"


class SwmmReportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw = SNAPSHOT.read_text()

    def test_reported_input_runoff_and_storage_are_distinct(self):
        result = inspect_report(self.raw)
        self.assertTrue(result["passed"])
        self.assertEqual(result["observedRainM3"], 150.0)
        self.assertEqual(result["runoffM3"], 142.2)
        self.assertEqual(result["finalNetworkStorageM3"], 2.0)

    def test_runtime_error_with_exit_zero_is_fatal(self):
        with self.assertRaisesRegex(ValueError, "ERROR 205"):
            inspect_report(self.raw + "\n  ERROR 205: invalid keyword")

    def test_unknown_units_and_missing_rows_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "unexpected units"):
            inspect_report(self.raw.replace("10^6 ltr", "10^6 gal"))
        with self.assertRaises(KeyError):
            inspect_report(self.raw.replace("Surface Runoff", "Missing quantity"))

    def test_qualitatively_wrong_or_nonfinite_values_fail(self):
        self.assertFalse(inspect_report(self.raw.replace("-1.540", "-2.100"))["passed"])
        self.assertFalse(inspect_report(self.raw.replace("15.000", "13.000"))["passed"])
        self.assertFalse(inspect_report(self.raw + "\n  WARNING 01: sample warning")["passed"])
        with self.assertRaisesRegex(ValueError, "Invalid values"):
            inspect_report(self.raw.replace("14.220", "nan"))
