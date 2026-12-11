"""Run the reviewed synthetic building-obstruction pair at one refinement."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import platform
import re
import sys
import time
from contextlib import redirect_stdout
from importlib.metadata import version
from pathlib import Path


SOLVER_VERSION = "4.2.0"
REFINEMENTS_M2 = (4, 1, 0.25)
OUTER_TAG = "experiment-boundary"
HOLE_TAG = "experiment-obstruction"
COORDINATE_TOLERANCE_M = 1e-8
AREA_TOLERANCE_M2 = 1e-6
MAX_CANDIDATE_BYTES = 64 * 1024
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")

# Reviewed adapter v1 permits one physical pair and one comparison protocol.
# Their pins exclude even rehashed edits to numerical settings or gates.
REVIEWED_PHYSICS = {
    "original": "sha256:cc463b03aba41d21e6f286ea31648e6ac2d6de9f2306b5ee1e623bec59d23e2a",
    "proposal": "sha256:3aed08373594daa8a0912b1ddc504bf2528dfc9dbd389b4a2598233167443259",
}
REVIEWED_VERIFICATION = "sha256:e11b228085c489328f8420f3e1d20d3dd4172c828785acbc1cf69125c3af8c19"


def digest_bytes(data):
    return "sha256:" + hashlib.sha256(data).hexdigest()


def fingerprint(value):
    canonical = json.dumps(value, sort_keys=True, separators=(",", ":"),
                           ensure_ascii=False, allow_nan=False)
    return digest_bytes(canonical.encode("utf-8"))


def case_fingerprint(case):
    return fingerprint({key: value for key, value in case.items()
                        if key not in ("resultFingerprint", "wallClockSeconds", "rainfallWallClockSeconds")})


def require(condition, message):
    if not condition:
        raise ValueError(message)


def normalized_area(area):
    require(type(area) in (int, float) and area in REFINEMENTS_M2, "Unknown triangle refinement.")
    return next(value for value in REFINEMENTS_M2 if value == area)


def solver_case_key(physical_fingerprint, area):
    return fingerprint({"physicsFingerprint": physical_fingerprint, "maximumTriangleAreaM2": normalized_area(area)})


def exact_keys(value, keys):
    return isinstance(value, dict) and value.keys() == set(keys.split())


def load_candidate(path):
    with path.open("rb") as handle:
        raw = handle.read(MAX_CANDIDATE_BYTES + 1)
    require(len(raw) <= MAX_CANDIDATE_BYTES, "Candidate exceeds the experiment size limit.")
    candidate = json.loads(raw)
    require(exact_keys(candidate, "format version sourceClassification lineage intervention verification cases")
            and candidate["format"] == "urban-anuga-obstruction-experiment"
            and type(candidate["version"]) is int and candidate["version"] == 1
            and candidate["sourceClassification"] == "synthetic-experiment",
            "Unsupported obstruction candidate format.")

    cases = candidate["cases"]
    require(exact_keys(cases, "original proposal"), "The two reviewed geometries are required.")
    for role, expected_area in (("original", 2592), ("proposal", 2880)):
        case = cases[role]
        require(exact_keys(case, "inputs physicsFingerprint expectedActiveAreaM2"),
                f"Malformed {role} physical case.")
        require(case["physicsFingerprint"] == fingerprint(case["inputs"]) == REVIEWED_PHYSICS[role]
                and case["expectedActiveAreaM2"] == expected_area,
                f"The {role} physical inputs differ from the reviewed experiment.")
    require(fingerprint(candidate["verification"]) == REVIEWED_VERIFICATION,
            "The comparison protocol differs from the reviewed experiment.")

    expected = {
        "type": "demolish-building",
        "assetId": "synthetic-building-14",
        "originalFootprintM": cases["original"]["inputs"]["reflectiveHolesM"][0],
        "modifiedFootprintM": None,
    }
    require(candidate["intervention"] == expected, "A demolition of the reviewed original is required.")
    lineage = candidate["lineage"]
    require(exact_keys(lineage, "baselineFingerprint workspaceFingerprint appliedProposalFingerprint activeBranchId "
                                "forkedFrom appliedHeadCommandId appliedCommandCount")
            and all(isinstance(lineage[key], str) and DIGEST.fullmatch(lineage[key])
                    for key in ("baselineFingerprint", "workspaceFingerprint", "appliedProposalFingerprint"))
            and type(lineage["appliedCommandCount"]) is int and lineage["appliedCommandCount"] == 1,
            "Malformed applied proposal lineage.")
    return candidate, digest_bytes(raw)


def ring_segments(ring):
    return list(zip(ring, ring[1:] + ring[:1]))


def path_coverage(domain_segments, expected_segments):
    """Check a tagged or internal mesh path for exact coverage without gaps."""
    intervals = [[] for _ in expected_segments]
    eps = COORDINATE_TOLERANCE_M
    for start, end in domain_segments:
        for index, (reference_start, reference_end) in enumerate(expected_segments):
            axis = 0 if reference_start[1] == reference_end[1] else 1
            other = 1 - axis
            constant = reference_start[other]
            ref_lo, ref_hi = sorted((reference_start[axis], reference_end[axis]))
            lo, hi = sorted((start[axis], end[axis]))
            if (abs(start[other] - constant) <= eps and abs(end[other] - constant) <= eps
                    and ref_lo - eps <= lo < hi <= ref_hi + eps):
                intervals[index].append((lo, hi))
                break
        else:
            raise ValueError("Mesh segment lies outside its declared path.")

    length = 0.0
    for (start, end), subdivisions in zip(expected_segments, intervals):
        axis = 0 if start[1] == end[1] else 1
        lo, hi = sorted((start[axis], end[axis]))
        cursor = lo
        for left, right in sorted(subdivisions):
            require(abs(left - cursor) <= eps, "Mesh path has a gap or overlapping edges.")
            cursor = right
        require(abs(cursor - hi) <= eps, "Mesh path does not cover its declared extent.")
        length += float(hi - lo)
    return length


def clipped_area(triangle, bounds):
    """Measure intersection of a triangle with the axis-aligned footprint."""
    polygon = list(triangle)
    west, south, east, north = bounds
    for axis, boundary, direction in ((0, west, 1), (0, east, -1), (1, south, 1), (1, north, -1)):
        if not polygon:
            return 0.0
        clipped = []
        previous = polygon[-1]
        prior_inside = direction * (previous[axis] - boundary) >= 0
        for point in polygon:
            inside = direction * (point[axis] - boundary) >= 0
            if inside != prior_inside:
                fraction = (boundary - previous[axis]) / (point[axis] - previous[axis])
                clipped.append(tuple(previous[i] + fraction * (point[i] - previous[i]) for i in range(2)))
            if inside:
                clipped.append(point)
            previous, prior_inside = point, inside
        polygon = clipped
    return abs(sum(start[0] * end[1] - start[1] * end[0]
                   for start, end in ring_segments(polygon))) / 2


def edge_segment(vertices, cell, edge):
    # ANUGA numbers each edge by the vertex opposite it.
    return vertices[cell, (edge + 1) % 3], vertices[cell, (edge + 2) % 3]


def interface_segments(domain, vertices, mask, np):
    neighbours = domain.neighbours
    cells, edges = np.nonzero(neighbours > np.arange(len(mask))[:, None])
    opposite = neighbours[cells, edges]
    transition = mask[cells] != mask[opposite]
    return [edge_segment(vertices, cell, edge) for cell, edge in zip(cells[transition], edges[transition])]


def build_domain(case, maximum_area, verification, anuga, np):
    inputs = case["inputs"]
    bounds = inputs["outerBoundaryRingM"]
    holes = inputs["reflectiveHolesM"]
    footprint, = inputs["commonSupportExclusionsM"]
    rain_southwest, rain_southeast, *_ = inputs["rainfall"]["supportRingM"]
    rain_line = [rain_southwest, rain_southeast]
    breaklines = [rain_line] if holes else [rain_line, [*footprint, footprint[0]]]
    domain = anuga.create_domain_from_regions(
        bounds,
        {OUTER_TAG: list(range(len(bounds)))},
        maximum_triangle_area=maximum_area,
        minimum_triangle_angle=inputs["numerics"]["minimumTriangleAngleDeg"],
        breaklines=breaklines,
        interior_holes=holes,
        hole_tags=[{HOLE_TAG: list(range(len(polygon)))} for polygon in holes],
        use_cache=False,
    )
    domain.set_store(False)
    domain.set_flow_algorithm(inputs["numerics"]["flowAlgorithm"])
    tags = {OUTER_TAG, HOLE_TAG} if holes else {OUTER_TAG}
    require(set(domain.get_boundary_tags()) == tags, "Mesh does not contain exactly the declared boundary tags.")
    reflective = anuga.Reflective_boundary(domain)
    domain.set_boundary(dict.fromkeys(tags, reflective))
    require(len(domain.boundary_objects) == len(domain.boundary)
            and all(boundary is reflective for _, boundary in domain.boundary_objects),
            "One or more physical edges are not reflective.")

    vertices = domain.get_vertex_coordinates(absolute=True).reshape(-1, 3, 2)
    centroids = domain.get_centroid_coordinates(absolute=True)
    areas = domain.areas
    low, high = vertices.min(axis=1), vertices.max(axis=1)
    eps = COORDINATE_TOLERANCE_M
    require(np.isfinite(vertices).all() and np.isfinite(centroids).all() and np.isfinite(areas).all()
            and (areas > 0).all(), "Mesh has invalid vertices, centroids, or areas.")
    require((low >= np.min(bounds, axis=0) - eps).all() and (high <= np.max(bounds, axis=0) + eps).all(),
            "Mesh extends past the closed outer boundary.")
    require(float(areas.max()) <= maximum_area + AREA_TOLERANCE_M2
            and abs(float(areas.sum()) - case["expectedActiveAreaM2"]) <= AREA_TOLERANCE_M2,
            "Mesh area or maximum triangle area differs from the reviewed case.")

    by_tag = {tag: [] for tag in tags}
    for (cell, edge), tag in domain.boundary.items():
        by_tag[tag].append(edge_segment(vertices, cell, edge))
    outer_perimeter = path_coverage(by_tag[OUTER_TAG], ring_segments(bounds))
    hole_perimeter = path_coverage(by_tag[HOLE_TAG], ring_segments(footprint)) if holes else 0

    cut_y = rain_southwest[1]
    rain_mask = centroids[:, 1] > cut_y
    require(not np.any((low[:, 1] < cut_y - eps) & (high[:, 1] > cut_y + eps)),
            "A mesh triangle straddles the rain-support boundary.")
    rain_area = float(areas[rain_mask].sum())
    require(abs(rain_area - verification["expectedRainAreaM2"]) <= AREA_TOLERANCE_M2,
            "Realized rainfall support area differs from the analytic forcing area.")
    rain_seam = path_coverage(interface_segments(domain, vertices, rain_mask, np), [tuple(rain_line)])

    west, south = footprint[0]
    east, north = footprint[2]
    possible = (low[:, 0] < east) & (high[:, 0] > west) & (low[:, 1] < north) & (high[:, 1] > south)
    intersections = np.zeros(len(areas))
    for index in np.flatnonzero(possible):
        intersections[index] = clipped_area(vertices[index], (west, south, east, north))
    newly_active = ((centroids[:, 0] > west) & (centroids[:, 0] < east)
                    & (centroids[:, 1] > south) & (centroids[:, 1] < north))
    expected_intersections = np.where(newly_active, areas, 0)
    require(float(np.sum(np.abs(intersections - expected_intersections))) <= AREA_TOLERANCE_M2,
            "A mesh triangle straddles the original footprint boundary.")
    opened_area = float(areas[newly_active].sum())
    expected_opened_area = 0 if holes else (east - west) * (north - south)
    require(abs(opened_area - expected_opened_area) <= AREA_TOLERANCE_M2
            and abs(float(intersections.sum()) - expected_opened_area) <= AREA_TOLERANCE_M2
            and not np.any(rain_mask & newly_active),
            "The active footprint area or common forcing support differs from the reviewed case.")
    common = ~newly_active
    open_perimeter = 0 if holes else path_coverage(
        interface_segments(domain, vertices, newly_active, np), ring_segments(footprint))

    # Ordered corner bytes capture the realized geometry and report ordering.
    mesh = {
        "meshFingerprint": digest_bytes(vertices.astype("<f8", copy=False).tobytes()),
        "triangleCount": int(len(areas)),
        "areaM2": float(areas.sum()),
        "minimumTriangleAreaM2": float(areas.min()),
        "maximumRealizedTriangleAreaM2": float(areas.max()),
        "outerReflectivePerimeterM": outer_perimeter,
        "holeReflectivePerimeterM": hole_perimeter,
        "openFootprintPerimeterM": open_perimeter,
        "rainSeamLengthM": rain_seam,
        "rainAreaM2": rain_area,
        "commonAreaM2": float(areas[common].sum()),
        "newlyActiveAreaM2": opened_area,
    }
    return domain, mesh, centroids, rain_mask, common


def raw_quantities(domain, np):
    quantities = domain.quantities
    stage = quantities["stage"].centroid_values
    depth = stage - quantities["elevation"].centroid_values
    east = quantities["xmomentum"].centroid_values
    north = quantities["ymomentum"].centroid_values
    require(all(np.isfinite(values).all() for values in (stage, depth, east, north)),
            "Solver produced non-finite stage, depth, or momentum.")
    return stage, depth, east, north


def lake_at_rest(domain, inputs, verification, np):
    lake = verification["lakeAtRest"]
    depth_m, duration = lake["initialDepthM"], lake["durationSeconds"]
    domain.set_quantity("elevation", 0)
    domain.set_quantity("stage", depth_m)
    domain.set_quantity("friction", inputs["manningN"])
    times = []
    maximum_errors = {"stageM": 0.0, "speedMps": 0.0, "storageM3": 0.0, "boundaryFluxM3": 0.0}
    expected_volume = depth_m * float(domain.areas.sum())
    for sample in domain.evolve(yieldstep=duration, finaltime=duration):
        times.append(float(sample))
        stage, depth, east, north = raw_quantities(domain, np)
        require(float(depth.min()) > 0, "The flat lake-at-rest mesh contains a dry cell.")
        errors = {
            "stageM": float(np.max(np.abs(stage - depth_m))),
            "speedMps": float(np.max(np.hypot(east, north) / depth)),
            "storageM3": abs(float(domain.get_water_volume()) - expected_volume),
            "boundaryFluxM3": abs(float(domain.get_boundary_flux_integral())),
        }
        require(all(map(math.isfinite, errors.values())), "Lake-at-rest ledger is non-finite.")
        maximum_errors = {key: max(maximum_errors[key], value) for key, value in errors.items()}
    volume_tolerance = verification["volumeToleranceM3"]
    passed = (times == [0.0, duration]
              and maximum_errors["stageM"] <= lake["stageToleranceM"]
              and maximum_errors["speedMps"] <= lake["speedToleranceMps"]
              and maximum_errors["storageM3"] <= volume_tolerance
              and maximum_errors["boundaryFluxM3"] <= volume_tolerance)
    return {"expectedStorageM3": expected_volume, "timesSeconds": times, "maximumErrors": maximum_errors,
            "passed": passed}


def rainfall_run(domain, centroids, rain_mask, common, inputs, verification, anuga, np, frames):
    bed = inputs["bed"]
    east0, north0 = bed["referencePointM"]
    elevation = (bed["referenceElevationM"] + bed["eastSlope"] * (centroids[:, 0] - east0)
                 + bed["northSlope"] * (centroids[:, 1] - north0))
    initial = inputs["initial"]
    domain.set_quantity("elevation", elevation, location="centroids")
    domain.set_quantity("stage", elevation + initial["depthM"], location="centroids")
    domain.set_quantity("xmomentum", initial["eastMomentumM2s"], location="centroids")
    domain.set_quantity("ymomentum", initial["northMomentumM2s"], location="centroids")
    domain.set_quantity("friction", inputs["manningN"])
    initial_storage = float(domain.get_water_volume())
    rate_per_second = inputs["rainfall"]["intensityMmHr"] / 3_600_000
    rain = anuga.Rate_operator(domain, rate=rate_per_second, indices=np.flatnonzero(rain_mask), label="synthetic rain")
    probes = {probe["id"]: domain.get_triangle_containing_point(probe["pointM"])
              for probe in verification["exteriorProbes"]}
    require(all(common[cell] for cell in probes.values()), "A fixed exterior probe left common support.")
    settings = inputs["numerics"]
    duration = settings["finalTimeSeconds"]
    step = settings["outputIntervalSeconds"]
    steps = 0
    min_steps, max_steps = [], []
    areas = domain.areas
    expected_volume_rate = rate_per_second * verification["expectedRainAreaM2"]
    threshold = verification["inundationThresholdM"]
    started = time.perf_counter()
    for t in domain.evolve(yieldstep=step, finaltime=duration):
        _, depth, _, _ = raw_quantities(domain, np)
        storage = float(domain.get_water_volume())
        rainfall = float(rain.cumulative_influx)
        integral = float(domain.get_fractional_step_volume_integral())
        boundary = float(domain.get_boundary_flux_integral())
        require(all(map(math.isfinite, (storage, rainfall, integral, boundary))), "Rainfall ledger is non-finite.")
        wetted = depth >= threshold
        frames.append({
            "timeSeconds": float(t),
            "storageM3": storage,
            "centroidStorageM3": float(np.dot(depth, areas)),
            "rainfallAppliedM3": rainfall,
            "expectedRainfallM3": float(t) * expected_volume_rate,
            "boundaryNetInflowM3": boundary,
            "fractionalStepIntegralM3": integral,
            "infiltrationM3": 0,
            "drainageCaptureM3": 0,
            "residualM3": storage - initial_storage - rainfall - boundary,
            "minimumRawDepthM": float(depth.min()),
            "maximumDepthM": float(depth.max()),
            "commonMaximumDepthM": float(depth[common].max()),
            "commonInundatedAreaM2": float(areas[wetted & common].sum()),
            "newlyActiveInundatedAreaM2": float(areas[wetted & ~common].sum()),
            "probeDepthsM": {probe: float(depth[index]) for probe, index in probes.items()},
        })
        if t > 0:
            # ANUGA resets these counters after each yield.
            steps += int(domain.number_of_steps)
            min_steps.append(float(domain.recorded_min_timestep))
            max_steps.append(float(domain.recorded_max_timestep))
    elapsed = time.perf_counter() - started
    numerics = {
        "flowAlgorithm": domain.get_flow_algorithm(),
        "timeSteppingMethod": domain.get_timestepping_method(),
        "courantNumber": float(domain.get_CFL()),
        "outputIntervalSeconds": step,
        "internalSteps": steps,
        "minInternalStepSeconds": min(min_steps, default=0),
        "maxInternalStepSeconds": max(max_steps, default=0),
        "initialStorageM3": initial_storage,
    }
    return numerics, elapsed


def rainfall_checks(frames, numerics, inputs, verification):
    settings = inputs["numerics"]
    tolerance = verification["volumeToleranceM3"]
    return {
        "sampledEveryOutputTime": [f["timeSeconds"] for f in frames]
        == list(range(0, settings["finalTimeSeconds"] + 1, settings["outputIntervalSeconds"])),
        "initialStorageIsDry": abs(numerics["initialStorageM3"]) <= tolerance,
        "appliedRainMatchesForcing": all(abs(f["rainfallAppliedM3"] - f["expectedRainfallM3"]) <= tolerance for f in frames),
        "closedBoundary": all(abs(f["boundaryNetInflowM3"]) <= tolerance for f in frames),
        "volumeLedgerCloses": all(abs(f["residualM3"]) <= tolerance for f in frames),
        "operatorIntegralMatchesRain": all(abs(f["fractionalStepIntegralM3"] - f["rainfallAppliedM3"]) <= tolerance for f in frames),
        "centroidIntegralMatchesStorage": all(abs(f["centroidStorageM3"] - f["storageM3"]) <= tolerance for f in frames),
        "nonNegativeSolverDepths": all(f["minimumRawDepthM"] >= verification["minimumRawDepthM"] for f in frames),
        "internalTimestepsPositive": (numerics["internalSteps"] > 0
                                      and math.isfinite(numerics["maxInternalStepSeconds"])
                                      and 0 < numerics["minInternalStepSeconds"] <= numerics["maxInternalStepSeconds"]),
    }


def run_case(case, area, verification, anuga, np):
    started = time.perf_counter()
    result = {
        "physicsFingerprint": case["physicsFingerprint"],
        "solverCaseKey": solver_case_key(case["physicsFingerprint"], area),
        "mesh": None,
        "lakeAtRest": None,
        "frames": [],
        "numerics": None,
        "checks": {},
        "passed": False,
        "rainfallWallClockSeconds": None,
    }
    phase = "realize-lake-mesh"
    try:
        domain, mesh, *_ = build_domain(case, area, verification, anuga, np)
        result["mesh"] = mesh
        phase = "lake-at-rest"
        result["lakeAtRest"] = lake_at_rest(domain, case["inputs"], verification, np)
        result["checks"]["lakeAtRest"] = result["lakeAtRest"]["passed"]
        if result["lakeAtRest"]["passed"]:
            phase = "realize-rain-mesh"
            domain, realized, centroids, rain_mask, common = build_domain(case, area, verification, anuga, np)
            require(mesh == realized, "The fresh rainfall mesh differs from the lake-at-rest mesh.")
            phase = "rainfall"
            numerics, elapsed = rainfall_run(domain, centroids, rain_mask, common, case["inputs"],
                                               verification, anuga, np, result["frames"])
            result["numerics"] = numerics
            result["rainfallWallClockSeconds"] = elapsed
            result["checks"].update(rainfall_checks(result["frames"], numerics, case["inputs"], verification))
            result["passed"] = all(result["checks"].values())
    except Exception as error:
        # Preserve the last valid frames and available mesh evidence on failure.
        result["error"] = {"phase": phase, "type": type(error).__name__, "message": str(error)}
    result["wallClockSeconds"] = time.perf_counter() - started
    result["resultFingerprint"] = case_fingerprint(result)
    return result


def run(candidate, candidate_sha, area):
    import anuga
    import numpy as np

    actual_version = version("anuga")
    require(actual_version == SOLVER_VERSION and anuga.numprocs == 1,
            "The experiment requires a single ANUGA 4.2.0 process.")
    cases = {role: run_case(case, area, candidate["verification"], anuga, np)
             for role, case in candidate["cases"].items()}
    report = {
        "format": "urban-anuga-obstruction-report",
        "version": 1,
        "sourceClassification": "synthetic-experiment",
        "candidateSha256": candidate_sha,
        "lineage": candidate["lineage"],
        "intervention": candidate["intervention"],
        "maximumTriangleAreaM2": area,
        "runtime": {
            "solver": "ANUGA",
            "solverVersion": actual_version,
            "parallelProcesses": anuga.numprocs,
            "ompThreadsRequested": os.environ.get("OMP_NUM_THREADS"),
            "pythonVersion": platform.python_version(),
            "numpyVersion": np.__version__,
            "platform": platform.platform(),
        },
        "cases": cases,
        "passed": all(case["passed"] for case in cases.values()),
    }
    report["reportFingerprint"] = fingerprint(report)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("candidate", type=Path)
    parser.add_argument("report", type=Path)
    parser.add_argument("--maximum-triangle-area", type=float, choices=REFINEMENTS_M2, required=True)
    args = parser.parse_args()
    area = normalized_area(args.maximum_triangle_area)
    try:
        candidate, candidate_sha = load_candidate(args.candidate)
        with redirect_stdout(sys.stderr):
            report = run(candidate, candidate_sha, area)
        args.report.write_text(json.dumps(report, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    except (OSError, ValueError, ImportError) as error:
        print(error, file=sys.stderr)
        return 1
    for role, case in report["cases"].items():
        error = case.get("error")
        failed_checks = [key for key, ok in case["checks"].items() if not ok]
        status = "passed" if case["passed"] else (error or failed_checks)
        print(f"{role} {area} m²: {status}", file=sys.stderr)
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
