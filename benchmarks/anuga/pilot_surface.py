"""Run ANUGA's 2D shallow-water solver on an exported synthetic pilot case.

The case file (benchmarks/anuga/pilot-cases/*.json) is produced from the browser
model by scripts/export-pilot-solver-cases.mjs. Every input is synthetic: this run
replaces the browser's coarse routing approximation with a verified surface solver
for the same inputs. It is not a calibrated flood model of any real place.

Usage:
  python pilot_surface.py CASE.json OUTPUT.json [--refinement R] [--result RESULT.json]

R subdivides each 8 m input cell into R x R squares of four triangles. The bed,
roughness and infiltration stay piecewise constant on the original 8 m cells at
every R, so changing R refines only the numerical discretisation.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import platform
import sys
import time
from contextlib import redirect_stdout
from importlib.metadata import version

REQUIRED_ANUGA = "4.2.0"
VELOCITY_OUTPUT_DEPTH_M = 1e-3
DEPTH_SCALE_M = 1e-5
VELOCITY_SCALE_MPS = 1e-4
VOLUME_TOLERANCE_M3 = 1e-3


def load_case(path):
    with open(path, "rb") as handle:
        raw = handle.read()
    case = json.loads(raw)
    if case.get("format") != "urban-pilot-solver-case" or case.get("version") != 1:
        raise ValueError("Unsupported case format")
    return case, "sha256:" + hashlib.sha256(raw).hexdigest()


def build_domain(case, refinement):
    import anuga
    import numpy as np

    grid = case["grid"]
    rows, cols, size = grid["rows"], grid["columns"], grid["cellSizeM"]
    if grid["rowOrder"] != "south-to-north":
        raise ValueError("Only south-to-north case grids are supported")
    domain = anuga.rectangular_cross_domain(
        cols * refinement, rows * refinement,
        len1=cols * size, len2=rows * size,
        origin=(grid["originEastM"], grid["originNorthM"]),
    )
    domain.set_store(False)
    centroids = domain.get_centroid_coordinates(absolute=True)
    col = np.floor((centroids[:, 0] - grid["originEastM"]) / size).astype(int)
    row = np.floor((centroids[:, 1] - grid["originNorthM"]) / size).astype(int)
    if col.min() < 0 or row.min() < 0 or col.max() >= cols or row.max() >= rows:
        raise ValueError("Mesh centroid outside the case grid")
    cell_of_triangle = row * cols + col
    elevation = np.asarray(grid["elevationM"], dtype=float)
    manning = np.asarray(grid["manningN"], dtype=float)
    domain.set_quantity("elevation", elevation[cell_of_triangle], location="centroids")
    domain.set_quantity("friction", manning[cell_of_triangle], location="centroids")
    reflective = anuga.Reflective_boundary(domain)
    domain.set_boundary(dict.fromkeys(("left", "right", "top", "bottom"), reflective))
    return domain, cell_of_triangle


def cell_fields(domain, cell_of_triangle, cell_count, cell_area):
    import numpy as np

    stage = domain.quantities["stage"].centroid_values
    bed = domain.quantities["elevation"].centroid_values
    depth = np.maximum(stage - bed, 0.0)
    area = domain.areas
    volume = np.bincount(cell_of_triangle, weights=depth * area, minlength=cell_count)
    qx = np.bincount(cell_of_triangle, weights=domain.quantities["xmomentum"].centroid_values * area, minlength=cell_count)
    qy = np.bincount(cell_of_triangle, weights=domain.quantities["ymomentum"].centroid_values * area, minlength=cell_count)
    mean_depth = volume / cell_area
    wet = mean_depth >= VELOCITY_OUTPUT_DEPTH_M
    with np.errstate(divide="ignore", invalid="ignore"):
        u = np.where(wet, qx / np.where(wet, volume, 1.0), 0.0)
        v = np.where(wet, qy / np.where(wet, volume, 1.0), 0.0)
    return mean_depth, u, v


def lake_at_rest(case, refinement, seconds=120.0):
    """Well-balancing check on the stepped pilot bed, including wet/dry edges."""
    import numpy as np

    domain, _ = build_domain(case, refinement)
    bed = domain.quantities["elevation"].centroid_values
    level = float(np.percentile(bed, 40))
    domain.set_quantity("stage", np.maximum(bed, level), location="centroids")
    initial_volume = float(domain.get_water_volume())
    for _ in domain.evolve(yieldstep=seconds, finaltime=seconds):
        pass
    stage = domain.quantities["stage"].centroid_values
    depth = stage - bed
    wet = depth > 1e-6
    speed = np.hypot(domain.quantities["xmomentum"].centroid_values,
                     domain.quantities["ymomentum"].centroid_values) / np.where(wet, depth, 1.0)
    result = {
        "restLevelM": level,
        "wetTriangleFraction": float(wet.mean()),
        "durationSeconds": seconds,
        "maxStageDeviationM": float(np.max(np.abs(stage[wet] - level))) if wet.any() else 0.0,
        "maxSpeedMps": float(np.max(speed[wet])) if wet.any() else 0.0,
        "volumeChangeM3": float(domain.get_water_volume()) - initial_volume,
    }
    result["passed"] = (result["maxStageDeviationM"] <= 1e-8 and result["maxSpeedMps"] <= 1e-6
                        and abs(result["volumeChangeM3"]) <= 1e-9)
    return result


def run(case, refinement):
    import anuga
    import numpy as np

    solver_version = version("anuga")
    if solver_version != REQUIRED_ANUGA:
        raise ValueError(f"This runner requires ANUGA {REQUIRED_ANUGA}, found {solver_version}")

    grid = case["grid"]
    size = grid["cellSizeM"]
    cell_count = grid["rows"] * grid["columns"]
    cell_area = size * size
    domain, cell_of_triangle = build_domain(case, refinement)
    domain.set_quantity("stage", expression="elevation")
    domain_area = float(domain.areas.sum())

    intervals = case["rainfall"]["intervals"]

    def rain_rate_mps(t):
        for item in intervals:
            if item["startSeconds"] <= t < item["endSeconds"]:
                return item["rateMmHr"] / 1000.0 / 3600.0
        return 0.0

    rain = anuga.Rate_operator(domain, rate=rain_rate_mps, label="rainfall")
    infiltration_rates = np.asarray(grid["infiltrationMmHr"], dtype=float)[cell_of_triangle]
    infiltration = []
    for rate_mm_hr in sorted(set(infiltration_rates.tolist())):
        indices = np.flatnonzero(infiltration_rates == rate_mm_hr)
        infiltration.append({
            "rateMmHr": rate_mm_hr,
            "areaM2": float(domain.areas[indices].sum()),
            "operator": anuga.Rate_operator(domain, rate=-rate_mm_hr / 1000.0 / 3600.0, indices=indices,
                                            label=f"infiltration-{rate_mm_hr}"),
        })

    inlets_by_cell = {}
    for inlet in case["inlets"]:
        inlets_by_cell.setdefault(inlet["cellIndex"], []).append(inlet)
    sinks = []
    for cell_index, members in sorted(inlets_by_cell.items()):
        capacity = sum(member["capacityM3s"] for member in members)
        if capacity <= 0:
            continue
        r, c = divmod(cell_index, grid["columns"])
        x0 = grid["originEastM"] + c * size
        y0 = grid["originNorthM"] + r * size
        polygon = [[x0, y0], [x0 + size, y0], [x0 + size, y0 + size], [x0, y0 + size]]
        operator = anuga.Inlet_operator(domain, region=polygon, Q=-capacity, label=f"inlet-cell-{cell_index}")
        sinks.append({"cellIndex": cell_index, "inletIds": [m["id"] for m in members],
                      "capacityM3s": capacity, "operator": operator})

    final_time = case["output"]["finalTimeSeconds"]
    step = case["output"]["intervalSeconds"]
    frames, ledger = [], []
    peak_depth = np.zeros(cell_count)
    min_raw_depth = float("inf")
    started = time.perf_counter()
    internal_steps = 0
    for t in domain.evolve(yieldstep=step, finaltime=final_time):
        # Inspect ANUGA's own stage - bed before cell_fields clamps it for output.
        raw = domain.quantities["stage"].centroid_values - domain.quantities["elevation"].centroid_values
        min_raw_depth = min(min_raw_depth, float(raw.min()))
        depth, u, v = cell_fields(domain, cell_of_triangle, cell_count, cell_area)
        if not (np.isfinite(depth).all() and np.isfinite(u).all() and np.isfinite(v).all()):
            raise ValueError(f"Non-finite solver state at {t} s")
        peak_depth = np.maximum(peak_depth, depth)
        frames.append({"timeSeconds": float(t), "depth": depth, "u": u, "v": v})
        rain_m3 = float(rain.cumulative_influx)
        infil_m3 = float(sum(item["operator"].cumulative_influx for item in infiltration))
        inlet_m3 = float(sum(sink["operator"].get_total_applied_volume() for sink in sinks))
        boundary_m3 = float(domain.get_boundary_flux_integral())
        storage_m3 = float(domain.get_water_volume())
        ledger.append({
            "timeSeconds": float(t),
            "rainfallAppliedM3": rain_m3,
            "infiltrationM3": -infil_m3,
            "inletCaptureM3": -inlet_m3,
            "boundaryNetInflowM3": boundary_m3,
            "storageM3": storage_m3,
            "fractionalStepIntegralM3": float(domain.get_fractional_step_volume_integral()),
            "residualM3": storage_m3 - (rain_m3 + infil_m3 + inlet_m3 + boundary_m3),
            "maxCellDepthM": float(depth.max()),
            "maxCellSpeedMps": float(np.hypot(u, v).max()),
        })
        internal_steps = domain.number_of_steps
    elapsed = time.perf_counter() - started

    expected_rain = case["rainfall"]["totalMm"] / 1000.0 * domain_area
    expected_times = [float(t) for t in range(0, int(final_time) + 1, int(step))]
    last = ledger[-1]
    capacity_ok = all(
        sink["operator"].get_total_applied_volume() >= -sink["capacityM3s"] * final_time - 1e-9 for sink in sinks)
    infiltration_ok = all(
        -item["operator"].cumulative_influx <= item["rateMmHr"] / 1000.0 / 3600.0 * item["areaM2"] * final_time + 1e-6
        for item in infiltration)
    checks = {
        "sampledEveryOutputTime": [f["timeSeconds"] for f in frames] == expected_times,
        "appliedRainMatchesForcing": abs(last["rainfallAppliedM3"] - expected_rain) <= VOLUME_TOLERANCE_M3,
        "closedBoundary": max(abs(item["boundaryNetInflowM3"]) for item in ledger) <= VOLUME_TOLERANCE_M3,
        "volumeLedgerCloses": max(abs(item["residualM3"]) for item in ledger) <= VOLUME_TOLERANCE_M3,
        "operatorsMatchSolverIntegral": max(
            abs(item["fractionalStepIntegralM3"] - (item["rainfallAppliedM3"] - item["infiltrationM3"] - item["inletCaptureM3"]))
            for item in ledger) <= VOLUME_TOLERANCE_M3,
        "inletsWithinCapacity": capacity_ok,
        "infiltrationWithinCapacity": infiltration_ok,
        "nonNegativeSolverDepths": min_raw_depth >= -1e-9,
    }
    return {
        "solver": "ANUGA", "solverVersion": solver_version, "flowAlgorithm": domain.get_flow_algorithm(),
        "pythonVersion": platform.python_version(), "numpyVersion": np.__version__,
        "platform": platform.platform(), "parallelProcesses": anuga.numprocs,
        "refinement": refinement, "triangles": int(len(domain.areas)), "domainAreaM2": domain_area,
        "internalSteps": int(internal_steps), "wallClockSeconds": elapsed, "minimumRawCentroidDepthM": min_raw_depth,
        "expectedRainfallVolumeM3": expected_rain,
        "inletSinks": [{k: s[k] for k in ("cellIndex", "inletIds", "capacityM3s")}
                       | {"capturedM3": -float(s["operator"].get_total_applied_volume())} for s in sinks],
        "infiltrationClasses": [{"rateMmHr": i["rateMmHr"], "areaM2": i["areaM2"],
                                 "infiltratedM3": -float(i["operator"].cumulative_influx)} for i in infiltration],
        "ledger": ledger, "checks": checks, "passed": all(checks.values()),
        "_frames": frames, "_peakDepth": peak_depth,
    }


def quantize(values, scale):
    return [int(round(float(x) / scale)) for x in values]


def compact_result(case, case_hash, report):
    frames = report.pop("_frames")
    peak = report.pop("_peakDepth")
    return {
        "format": "urban-external-solver-result",
        "version": 1,
        "caseId": case["caseId"],
        "caseFileSha256": case_hash,
        "solverCaseKey": case["solverCaseKey"],
        "gridFingerprint": case["grid"]["gridFingerprint"],
        "solver": {k: report[k] for k in ("solver", "solverVersion", "flowAlgorithm", "pythonVersion", "numpyVersion",
                                          "platform", "refinement", "triangles", "internalSteps")},
        "aggregation": {
            "lattice": "the case's 8 m input cells",
            "waterDepth": "area-weighted mean of triangle centroid depths in each cell (cell water volume / cell area)",
            "velocity": "momentum-weighted mean (cell momentum / cell water volume); zero where mean depth < "
                        f"{VELOCITY_OUTPUT_DEPTH_M} m",
            "velocityOutputDepthThresholdM": VELOCITY_OUTPUT_DEPTH_M,
        },
        "encoding": {
            "waterDepthM": {"type": "integer-quantized", "scale": DEPTH_SCALE_M},
            "velocityEastMps": {"type": "integer-quantized", "scale": VELOCITY_SCALE_MPS},
            "velocityNorthMps": {"type": "integer-quantized", "scale": VELOCITY_SCALE_MPS},
            "maximumQuantizationErrorM": DEPTH_SCALE_M / 2,
        },
        "accounting": {
            "expectedRainfallVolumeM3": report["expectedRainfallVolumeM3"],
            "ledger": [{k: v for k, v in item.items()} for item in report["ledger"]],
            "inletSinks": report["inletSinks"],
            "infiltrationClasses": report["infiltrationClasses"],
        },
        "checks": report["checks"],
        "passed": report["passed"],
        "frames": [{
            "timeSeconds": f["timeSeconds"],
            "waterDepthM": quantize(f["depth"], DEPTH_SCALE_M),
            "velocityEastMps": quantize(f["u"], VELOCITY_SCALE_MPS),
            "velocityNorthMps": quantize(f["v"], VELOCITY_SCALE_MPS),
        } for f in frames],
        "peakDepthM": quantize(peak, DEPTH_SCALE_M),
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("case")
    parser.add_argument("output")
    parser.add_argument("--refinement", type=int, default=1)
    parser.add_argument("--result", help="also write the compact browser result")
    parser.add_argument("--fields", help="write full-precision cell fields for refinement comparison")
    args = parser.parse_args()
    if args.refinement < 1 or args.refinement > 8:
        raise SystemExit("refinement must be between 1 and 8")
    case, case_hash = load_case(args.case)
    with redirect_stdout(sys.stderr):
        report = run(case, args.refinement)
        report["lakeAtRest"] = lake_at_rest(case, args.refinement)
    report["passed"] = report["passed"] and report["lakeAtRest"]["passed"]
    report.update({"caseId": case["caseId"], "caseFileSha256": case_hash, "solverCaseKey": case["solverCaseKey"]})
    if args.fields:
        with open(args.fields, "w") as handle:
            json.dump({"caseId": case["caseId"], "refinement": args.refinement,
                       "frames": [{"timeSeconds": f["timeSeconds"], "waterDepthM": f["depth"].tolist(),
                                   "velocityEastMps": f["u"].tolist(), "velocityNorthMps": f["v"].tolist()}
                                  for f in report["_frames"]],
                       "peakDepthM": report["_peakDepth"].tolist()}, handle, allow_nan=False)
    if args.result:
        result = compact_result(case, case_hash, report)
        result["lakeAtRest"] = report["lakeAtRest"]
        result["passed"] = report["passed"]
        with open(args.result, "w") as handle:
            json.dump(result, handle, separators=(",", ":"), allow_nan=False)
            handle.write("\n")
    report.pop("_frames", None)
    report.pop("_peakDepth", None)
    with open(args.output, "w") as handle:
        json.dump(report, handle, indent=1, allow_nan=False)
        handle.write("\n")
    summary = {k: report[k] for k in ("caseId", "refinement", "triangles", "internalSteps", "wallClockSeconds", "passed")}
    summary["final"] = report["ledger"][-1]
    summary["checks"] = report["checks"]
    summary["lakeAtRest"] = report["lakeAtRest"]
    print(json.dumps(summary, indent=1))
    sys.exit(0 if report["passed"] else 1)


if __name__ == "__main__":
    main()
