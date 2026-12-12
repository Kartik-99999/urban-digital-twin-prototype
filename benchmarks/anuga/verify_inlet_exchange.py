"""Reproduce the isolated fixed-footprint inlet protocol and its evidence."""

from __future__ import annotations

import argparse
from contextlib import redirect_stdout
from dataclasses import asdict, replace
from hashlib import sha256
from importlib.metadata import version
import json
from math import fsum, isclose, log2, sqrt
from platform import platform, python_version
import sys
from time import perf_counter

from .fixed_footprint_inlet import FreeInlet, Rectangle, transfer, triangle_support


BASE_COLS, BASE_ROWS = 8, 6
BASIN_AREA_M2 = BASE_COLS * BASE_ROWS
REFINEMENTS = (1, 2, 4)
SUPPORT = Rectangle(3.17, 4.59, 2.11, 3.36)
INLET = FreeInlet(0.45, 0.015, 0.012, 0.37, 0.67, 9.81)
TANK_SECONDS = 120
TANK_STEPS_SECONDS = (2, 1, 0.5)
REQUIRED_ANUGA = "4.2.0"
SPATIAL_SECONDS = 40
SPATIAL_OUTPUT_SECONDS = 2
SPATIAL_STEPS_SECONDS = (0.05, 0.025)
SUPPORT_TOLERANCE = 1e-10
TANK_LEDGER_TOLERANCE = 1e-10
TANK_ANALYTICAL_TOLERANCE = 0.006
SPATIAL_LEDGER_TOLERANCE = 1e-8
SPATIAL_DEPTH_TOLERANCE = 1e-12
SPATIAL_STEP_TOLERANCE = 0.002
SIGNAL_FLOOR_M3 = 1e-9


def fingerprint(value):
    canonical = json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return "sha256:" + sha256(canonical.encode()).hexdigest()


def cross_triangles(refinement):
    for y in range(BASE_ROWS * refinement):
        for x in range(BASE_COLS * refinement):
            west, south, east, north = x / refinement, y / refinement, (x + 1) / refinement, (y + 1) / refinement
            ring = ((west, south), (east, south), (east, north), (west, north))
            middle = ((west + east) * 0.5, (south + north) * 0.5)
            for a, b in zip(ring, ring[1:] + ring[:1]):
                yield (middle, a, b)


def observed_order(coarse_difference, fine_difference, floor=SIGNAL_FLOOR_M3):
    if min(abs(coarse_difference), abs(fine_difference)) <= floor:
        return None
    return log2(abs(coarse_difference) / abs(fine_difference))


def represented_affine_depth(east, north):
    return 0.012 + 0.004 * east + 0.003 * north


def well_mixed_tank(mode, inlet, overlaps, step_seconds):
    initial_depth = 0.025 if mode == "weir" else 0.12
    if mode == "weir":
        coefficient = inlet.weir_coefficient * inlet.weir_length_m * sqrt(2 * inlet.gravity_m_s2)
        exact_depth = (initial_depth ** -0.5 + coefficient * TANK_SECONDS / (2 * BASIN_AREA_M2)) ** -2
    else:
        coefficient = inlet.orifice_coefficient * inlet.opening_area_m2 * sqrt(2 * inlet.gravity_m_s2)
        exact_depth = (sqrt(initial_depth) - coefficient * TANK_SECONDS / (2 * BASIN_AREA_M2)) ** 2
    crossover = inlet.orifice_coefficient * inlet.opening_area_m2 / (inlet.weir_coefficient * inlet.weir_length_m)
    if mode == "weir" and initial_depth >= crossover or mode == "orifice" and exact_depth <= crossover:
        raise ValueError("Analytical fixture crossed the prescribed regime")
    if inlet.discharge(initial_depth) >= inlet.capacity_m3s:
        raise ValueError("Analytical fixture activated the capacity cap")

    initial_storage = BASIN_AREA_M2 * initial_depth
    unaffected_area = BASIN_AREA_M2 - fsum(p.triangle_area_m2 for p in overlaps)
    storage = initial_storage
    captured_steps = []
    max_residual = 0.0
    bounded = True
    for _ in range(round(TANK_SECONDS / step_seconds)):
        depth = storage / BASIN_AREA_M2
        exchange = transfer(inlet, overlaps, [depth] * len(overlaps), step_seconds)
        captured_steps.append(exchange.captured_m3)
        storage = fsum([unaffected_area * depth, *[
            patch.triangle_area_m2 * z for patch, z in zip(overlaps, exchange.remaining_depths_m)
        ]])
        max_residual = max(max_residual, abs(storage + fsum(captured_steps) - initial_storage))
        bounded &= (0 <= exchange.captured_m3 <= min(exchange.available_m3, inlet.capacity_m3s * step_seconds)
                    + TANK_LEDGER_TOLERANCE and min(exchange.remaining_depths_m) >= 0)
    expected_capture = initial_storage - BASIN_AREA_M2 * exact_depth
    captured = fsum(captured_steps)
    return {
        "regime": mode,
        "stepSeconds": step_seconds,
        "initialStorageM3": initial_storage,
        "finalStorageM3": storage,
        "expectedCaptureM3": expected_capture,
        "captureM3": captured,
        "captureAbsoluteErrorM3": abs(captured - expected_capture),
        "maxAbsResidualM3": max_residual,
        "bounded": bounded,
    }


def verify_reduced():
    refined = []
    expected_depth = represented_affine_depth(
        (SUPPORT.east_m + SUPPORT.west_m) / 2, (SUPPORT.north_m + SUPPORT.south_m) / 2,
    )
    for refinement in REFINEMENTS:
        mesh = tuple(cross_triangles(refinement))
        overlaps = triangle_support(mesh, SUPPORT)
        depths = []
        for patch in overlaps:
            east, north = zip(*mesh[patch.triangle_index])
            depths.append(represented_affine_depth(fsum(east) / 3, fsum(north) / 3))
        exchange = transfer(INLET, overlaps, depths, 0.5)
        refined.append({
            "refinement": refinement, "triangles": len(mesh),
            "overlappingTriangles": len(overlaps),
            "supportAreaM2": fsum(p.support_area_m2 for p in overlaps),
            "supportDepthM": exchange.mean_support_depth_m,
            "supportDepthErrorM": exchange.mean_support_depth_m - expected_depth,
            "dischargeM3s": exchange.requested_discharge_m3s,
            "dischargeErrorM3s": exchange.requested_discharge_m3s - INLET.discharge(expected_depth),
        })

    tank_inlet = replace(INLET, capacity_m3s=0.08)
    tank = {}
    for mode in ("weir", "orifice"):
        runs = [well_mixed_tank(mode, tank_inlet, overlaps, seconds) for seconds in TANK_STEPS_SECONDS]
        errors = [result["captureAbsoluteErrorM3"] for result in runs]
        orders = [observed_order(a, b) for a, b in zip(errors, errors[1:])]
        tank[mode] = {"runs": runs, "observedOrders": orders}

    dry = transfer(INLET, overlaps, [0.0] * len(overlaps), 2.0)
    blocked = transfer(replace(INLET, capacity_m3s=0), overlaps, [0.12] * len(overlaps), 2.0)
    availability = transfer(INLET, overlaps, [0.12] * len(overlaps), 100.0)
    checks = {
        "exactSupportArea": all(abs(result["supportAreaM2"] - SUPPORT.area_m2) <= SUPPORT_TOLERANCE
                                for result in refined),
        "analyticalTank": all(case["runs"][-1]["captureAbsoluteErrorM3"] <= TANK_ANALYTICAL_TOLERANCE
                              and all(order is not None and 0.9 <= order <= 1.1 for order in case["observedOrders"])
                              for case in tank.values()),
        "conservativeBoundedTank": all(result["maxAbsResidualM3"] <= TANK_LEDGER_TOLERANCE and result["bounded"]
                                       for case in tank.values() for result in case["runs"]),
        "dryAndBlocked": dry.captured_m3 == blocked.captured_m3 == 0,
        "suppliedVolumeLimit": isclose(availability.captured_m3, availability.available_m3,
                                       abs_tol=TANK_LEDGER_TOLERANCE, rel_tol=0),
    }
    return {
        "method": "closed well-mixed storage and manufactured affine depth",
        "refinedHeadSampling": refined,
        "headSamplingObservedOrders": [
            observed_order(a["dischargeErrorM3s"], b["dischargeErrorM3s"], floor=1e-12)
            for a, b in zip(refined, refined[1:])
        ],
        "analyticSupportDepthM": expected_depth,
        "analyticDischargeM3s": INLET.discharge(expected_depth),
        "tank": tank,
        "checks": checks,
        "passed": all(checks.values()),
    }


def run_anuga(anuga, np, refinement, cap_seconds, control=None):
    started = perf_counter()
    domain = anuga.rectangular_cross_domain(
        BASE_COLS * refinement, BASE_ROWS * refinement, len1=float(BASE_COLS), len2=float(BASE_ROWS),
    )
    domain.set_store(False)
    domain.set_flow_algorithm("DE0")
    domain.set_evolve_max_timestep(cap_seconds)
    domain.set_quantity("elevation", 0.0)
    domain.set_quantity("friction", 0.03)
    east, north = domain.get_centroid_coordinates(absolute=True).T
    initial_depth = 0.0 if control == "dry" else 0.025 + 0.085 * np.exp(-((east - 3.8)**2 + (north - 2.7)**2) / 6)
    domain.set_quantity("stage", initial_depth, location="centroids")
    reflective = anuga.Reflective_boundary(domain)
    domain.set_boundary(dict.fromkeys(("left", "right", "top", "bottom"), reflective))
    raw = domain.get_vertex_coordinates(absolute=True).reshape(-1, 3, 2)
    overlaps = triangle_support(raw, SUPPORT)
    inlet = replace(INLET, capacity_m3s=0) if control == "blocked" else INLET
    footprint = np.array([patch.triangle_index for patch in overlaps])
    areas = domain.areas[footprint]
    if not np.allclose(areas, [p.triangle_area_m2 for p in overlaps], atol=SUPPORT_TOLERANCE, rtol=0):
        raise ValueError("Adapter and ANUGA triangle areas differ")

    class FootprintSink(anuga.Operator):
        """Withdraw available water and preserve local centroid velocity."""

        def __init__(self):
            super().__init__(domain, label="fixed-support-candidate-inlet")
            self.captured_m3 = 0.0
            self.max_step_seconds = 0.0
            self.steps = 0
            self.bounded = True

        def __call__(self):
            dt = self.domain.get_timestep()
            quantities = self.domain.quantities
            actual = quantities["stage"].centroid_values
            local = actual[footprint]
            if np.min(local) < -SPATIAL_DEPTH_TOLERANCE:
                raise ValueError("Negative depth encountered before exchange")
            exchange = transfer(inlet, overlaps, np.maximum(local, 0), dt)
            # Retain a below-zero value for the solver to account for at small
            # numerical roundoff. Otherwise report the exact ANUGA volume delta.
            remaining = np.where(local >= 0, exchange.remaining_depths_m, local)
            withdrawn = float(np.dot(local - remaining, areas))
            velocity_factor = np.divide(remaining, local, out=np.zeros_like(local), where=local > 0)
            actual[footprint] = remaining
            quantities["xmomentum"].centroid_values[footprint] *= velocity_factor
            quantities["ymomentum"].centroid_values[footprint] *= velocity_factor
            self.domain.fractional_step_volume_integral -= withdrawn
            self.captured_m3 += withdrawn
            self.max_step_seconds = max(dt, self.max_step_seconds)
            self.steps += 1
            self.bounded &= 0 <= withdrawn <= min(exchange.available_m3, inlet.capacity_m3s * dt) + TANK_LEDGER_TOLERANCE

    sink = FootprintSink()
    initial = float(domain.get_water_volume())
    ledger = []
    min_depth = float("inf")
    finite = True
    max_boundary = max_residual = max_operator_residual = 0.0
    for elapsed in domain.evolve(yieldstep=SPATIAL_OUTPUT_SECONDS, finaltime=SPATIAL_SECONDS):
        quantities = domain.quantities
        storage = float(domain.get_water_volume())
        boundary = float(domain.get_boundary_flux_integral())
        operator = float(domain.get_fractional_step_volume_integral())
        min_depth = min(min_depth, float(np.min(quantities["stage"].centroid_values)))
        finite &= bool(np.isfinite((storage, boundary, operator)).all()) and all(
            np.isfinite(quantities[key].centroid_values).all() for key in ("stage", "xmomentum", "ymomentum")
        )
        residual = storage - initial + sink.captured_m3 - boundary
        max_boundary = max(max_boundary, abs(boundary))
        max_residual = max(max_residual, abs(residual))
        max_operator_residual = max(max_operator_residual, abs(operator + sink.captured_m3))
        ledger.append({
            "timeSeconds": float(elapsed), "storageM3": storage,
            "captureM3": sink.captured_m3, "boundaryNetInflowM3": boundary, "residualM3": residual,
        })
    checks = {
        "supportArea": abs(fsum(x.support_area_m2 for x in overlaps) - SUPPORT.area_m2) <= SUPPORT_TOLERANCE,
        "massClosed": max(max_boundary, max_residual, max_operator_residual) <= SPATIAL_LEDGER_TOLERANCE,
        "finiteNonnegativeDepth": finite and min_depth >= -SPATIAL_DEPTH_TOLERANCE,
        "boundedTransfers": sink.bounded and sink.steps > 0,
        "sampledEntireRun": [x["timeSeconds"] for x in ledger] == list(range(0, SPATIAL_SECONDS + 1, SPATIAL_OUTPUT_SECONDS)),
        "expectedCapture": sink.captured_m3 > 0 if control is None else sink.captured_m3 == 0,
    }
    case = {"refinement": refinement, "maxTimestepSeconds": cap_seconds, "control": control,
            "initialDepth": "zero" if control == "dry" else "0.025 + 0.085 exp(-((x-3.8)^2 + (y-2.7)^2)/6)",
            "basinSizeM": [BASE_COLS, BASE_ROWS], "flowAlgorithm": domain.get_flow_algorithm(),
            "durationSeconds": SPATIAL_SECONDS, "manningN": 0.03,
            "physicalInlet": asdict(inlet), "support": asdict(SUPPORT), "solverVersion": REQUIRED_ANUGA}
    result = {
        "case": case, "caseFingerprint": fingerprint(case),
        "triangles": len(raw), "overlappingTriangles": len(overlaps),
        "supportAreaM2": fsum(x.support_area_m2 for x in overlaps),
        "realizedMaxTimestepSeconds": sink.max_step_seconds, "steps": sink.steps,
        "initialStorageM3": initial, "finalStorageM3": ledger[-1]["storageM3"],
        "finalCaptureM3": sink.captured_m3, "maxAbsResidualM3": max_residual,
        "minimumRawDepthM": min_depth, "ledger": ledger, "checks": checks, "passed": all(checks.values()),
    }
    return {**result, "resultFingerprint": fingerprint(result), "wallSeconds": perf_counter() - started}


def paired_capture_resolution(ordinary, finer):
    differences = lambda values: [b - a for a, b in zip(values, values[1:])]
    ordinary_mesh = differences(ordinary)
    finer_mesh = differences(finer)
    temporal = [small - large for large, small in zip(ordinary, finer)]
    scale = min(map(abs, [*ordinary_mesh, *finer_mesh]))
    return {
        "ordinaryMeshDifferencesM3": ordinary_mesh,
        "finerMeshDifferencesM3": finer_mesh,
        "timestepDifferencesM3": temporal,
        "ordinaryObservedOrder": observed_order(*ordinary_mesh),
        "finerObservedOrder": observed_order(*finer_mesh),
        "timestepSensitivityBelowMeshDifferences": scale > SIGNAL_FLOOR_M3 and max(map(abs, temporal)) < scale,
    }


def verify_anuga():
    import anuga
    import numpy as np

    installed = version("anuga")
    if installed != REQUIRED_ANUGA:
        raise ValueError(f"Spatial protocol requires ANUGA {REQUIRED_ANUGA}, found {installed}")
    if anuga.numprocs != 1:
        raise ValueError("The isolated exchange experiment requires one solver process")
    ordinary, finer = SPATIAL_STEPS_SECONDS
    runs = [run_anuga(anuga, np, refinement, ordinary) for refinement in REFINEMENTS]
    finer_runs = [run_anuga(anuga, np, refinement, finer) for refinement in REFINEMENTS]
    finer_step = finer_runs[1]
    repeat = run_anuga(anuga, np, 2, ordinary)
    controls = [run_anuga(anuga, np, 2, ordinary, name) for name in ("dry", "blocked")]
    capture_changes = [b["finalCaptureM3"] - a["finalCaptureM3"] for a, b in zip(runs, runs[1:])]
    storage_changes = [b["finalStorageM3"] - a["finalStorageM3"] for a, b in zip(runs, runs[1:])]
    timestep_change = finer_step["finalCaptureM3"] - runs[1]["finalCaptureM3"]
    resolution = paired_capture_resolution(
        [run["finalCaptureM3"] for run in runs], [run["finalCaptureM3"] for run in finer_runs],
    )
    checks = {
        "allRunsPassed": all(r["passed"] for r in [*runs, *finer_runs, repeat, *controls]),
        "refinement2Repeat": repeat["resultFingerprint"] == runs[1]["resultFingerprint"],
        "boundedTimestepSensitivity": abs(timestep_change) <= SPATIAL_STEP_TOLERANCE
            and isclose(runs[1]["realizedMaxTimestepSeconds"], ordinary, abs_tol=1e-12, rel_tol=0)
            and isclose(finer_step["realizedMaxTimestepSeconds"], finer, abs_tol=1e-12, rel_tol=0),
        "boundedPairedTimestepSensitivity": max(map(abs, resolution["timestepDifferencesM3"])) <= SPATIAL_STEP_TOLERANCE,
    }
    return {
        "solver": "ANUGA", "solverVersion": installed, "numpyVersion": np.__version__,
        "runs": runs, "finerTimestepRuns": finer_runs, "refinement2FinerStep": finer_step,
        "refinement2Repeat": repeat, "controls": controls, "pairedCaptureResolution": resolution,
        "successiveCaptureChangesM3": capture_changes, "successiveStorageChangesM3": storage_changes,
        "observedCaptureOrder": observed_order(*capture_changes),
        "observedStorageOrder": observed_order(*storage_changes),
        "positiveDecreasingCaptureSignal": abs(capture_changes[0]) > abs(capture_changes[1]) > SIGNAL_FLOOR_M3,
        "refinement2TimestepCaptureChangeM3": timestep_change, "checks": checks, "passed": all(checks.values()),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--anuga", action="store_true", help="Run the separate pinned spatial mesh experiment")
    args = parser.parse_args()

    report = {
        "benchmark": "urban-fixed-footprint-inlet-exchange-v1",
        "pythonVersion": python_version(),
        "platform": platform(),
        "physicalInlet": asdict(INLET),
        "support": asdict(SUPPORT),
        "reducedExperiment": verify_reduced(),
    }
    if args.anuga:
        with redirect_stdout(sys.stderr):
            report["spatialExperiment"] = verify_anuga()
    report["executedChecksPassed"] = report["reducedExperiment"]["passed"] and (
        report["spatialExperiment"]["passed"] if args.anuga else True
    )
    print(json.dumps(report, indent=2, allow_nan=False))
    return 0 if report["executedChecksPassed"] else 1


if __name__ == "__main__":
    sys.exit(main())
