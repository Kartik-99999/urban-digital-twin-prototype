"""Verify matched ANUGA reports and describe the sensitivity of physical deltas."""

import json
from math import isclose, isfinite
from pathlib import Path
import sys

from obstruction_experiment import case_fingerprint, fingerprint, load_candidate, solver_case_key

CASE_CHECKS = {
    "lakeAtRest", "sampledEveryOutputTime", "initialStorageIsDry", "appliedRainMatchesForcing",
    "closedBoundary", "volumeLedgerCloses", "operatorIntegralMatchesRain", "centroidIntegralMatchesStorage",
    "nonNegativeSolverDepths", "internalTimestepsPositive",
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify_physical_frames(frames, verification, common_area, newly_active_area):
    duration = frames[-1]["timeSeconds"]
    tolerance = verification["volumeToleranceM3"]
    expected_rain = verification["expectedRainVolumeM3"]
    minimum_depth = verification["minimumRawDepthM"]
    probe_ids = {entry["id"] for entry in verification["exteriorProbes"]}
    for row in frames:
        when = row["timeSeconds"]
        rain = row["rainfallAppliedM3"]
        storage = row["storageM3"]
        boundary = row["boundaryNetInflowM3"]
        require(abs(rain - expected_rain * when / duration) <= tolerance, "Cumulative rainfall differs from the fixture")
        require(row["infiltrationM3"] == row["drainageCaptureM3"] == 0, "Unexpected removal in the closed fixture")
        require(storage >= 0 and abs(boundary) <= tolerance
                and abs(rain - row["fractionalStepIntegralM3"]) <= tolerance
                and abs(storage - row["centroidStorageM3"]) <= tolerance
                and abs(row["residualM3"]) <= tolerance
                and abs(row["residualM3"] - (storage - rain - boundary)) <= 1e-7,
                "Frame quantities do not close the water ledger")
        require(row["minimumRawDepthM"] >= minimum_depth
                and minimum_depth <= row["commonMaximumDepthM"] <= row["maximumDepthM"],
                "Solver depth exceeded the declared bounds")
        require(0 <= row["commonInundatedAreaM2"] <= common_area + 1e-6
                and 0 <= row["newlyActiveInundatedAreaM2"] <= newly_active_area + 1e-6,
                "Inundation exceeds the declared comparison support")
        require(set(row["probeDepthsM"]) == probe_ids and all(isfinite(depth) and depth >= minimum_depth
                for depth in row["probeDepthsM"].values()), "Missing or invalid depths at declared exterior probes")
    initial = frames[0]
    require(initial["storageM3"] == initial["maximumDepthM"] == 0, "The run did not start dry")


def read_report(path, candidate, candidate_digest, area):
    report = json.loads(path.read_bytes())
    report_identity = {key: value for key, value in report.items() if key != "reportFingerprint"}
    require(report.get("reportFingerprint") == fingerprint(report_identity), f"{path.name}: report digest mismatch")
    require(report.get("format") == "urban-anuga-obstruction-report" and report.get("version") == 1,
            f"{path.name}: unsupported report format")
    require(report.get("candidateSha256") == candidate_digest and report.get("maximumTriangleAreaM2") == area,
            f"{path.name}: mismatched experiment or maximum triangle area")
    require(all(report[key] == candidate[key] for key in ("sourceClassification", "lineage", "intervention")),
            f"{path.name}: provenance does not match the experiment")
    require(report.get("passed") is True and set(report["cases"]) == {"original", "proposal"},
            f"{path.name}: expected a verified pair of cases")
    runtime = report["runtime"]
    require(runtime["solver"] == "ANUGA" and runtime["solverVersion"] == "4.2.0"
            and runtime["parallelProcesses"] == 1 and runtime["ompThreadsRequested"] == "1",
            f"{path.name}: runtime differs from the pinned configuration")
    for name, result in report["cases"].items():
        expected = candidate["cases"][name]
        physical_key = expected["physicsFingerprint"]
        case_key = solver_case_key(physical_key, area)
        require(result["resultFingerprint"] == case_fingerprint(result),
                f"{path.name}: {name} result digest mismatch")
        require(result["passed"] is True and result["physicsFingerprint"] == physical_key
                and result["solverCaseKey"] == case_key, f"{path.name}: {name} physical identity mismatch")
        checks = result["checks"]
        require(result["lakeAtRest"]["passed"] is True and checks.keys() == CASE_CHECKS
                and all(value is True for value in checks.values()),
                f"{path.name}: {name} solver checks did not pass")
        numerics = expected["inputs"]["numerics"]
        require(result["numerics"]["flowAlgorithm"] == numerics["flowAlgorithm"],
                f"{path.name}: {name} used a different flow algorithm")
        mesh = result["mesh"]
        require(type(mesh["triangleCount"]) is int and mesh["triangleCount"] > 0
                and abs(mesh["areaM2"] - expected["expectedActiveAreaM2"]) <= 1e-6
                and 0 < mesh["maximumRealizedTriangleAreaM2"] <= area + 1e-6
                and abs(mesh["rainAreaM2"] - candidate["verification"]["expectedRainAreaM2"]) <= 1e-6,
                f"{path.name}: {name} mesh is inconsistent with the pinned experiment")
        interval = numerics["outputIntervalSeconds"]
        times = list(range(0, numerics["finalTimeSeconds"] + 1, interval))
        require([frame["timeSeconds"] for frame in result["frames"]] == times,
                f"{path.name}: {name} time coverage differs from the candidate")
        common_area = candidate["cases"]["original"]["expectedActiveAreaM2"]
        verify_physical_frames(result["frames"], candidate["verification"], common_area,
                               expected["expectedActiveAreaM2"] - common_area)
    return report


def numerical_comparison(original, proposal, probe_ids, volume_tolerance):
    """Use full-domain storage and common-support inundation on matched frames."""
    paired = {}
    conservation = {}
    for label, result in (("original", original), ("proposal", proposal)):
        frames = result["frames"]
        last = frames[-1]
        paired[label] = {
            "finalStorageM3": last["storageM3"],
            "maximumDepthM": max(frame["maximumDepthM"] for frame in frames),
            "maximumCommonDepthM": max(frame["commonMaximumDepthM"] for frame in frames),
            "finalCommonInundatedAreaM2": last["commonInundatedAreaM2"],
            "peakCommonInundatedAreaM2": max(frame["commonInundatedAreaM2"] for frame in frames),
            "finalNewlyActiveInundatedAreaM2": last["newlyActiveInundatedAreaM2"],
        }
        for probe_id in probe_ids:
            paired[label][f"finalProbeDepthM:{probe_id}"] = max(0, last["probeDepthsM"][probe_id])
        for value in paired[label].values():
            require(isfinite(value) and value >= 0, "Invalid input metric for comparison")
        conservation[label] = {
            "maximumAbsoluteResidualM3": max(abs(frame["residualM3"]) for frame in frames),
            "finalRainfallM3": last["rainfallAppliedM3"],
            "finalResidualM3": last["residualM3"],
        }
        require(conservation[label]["maximumAbsoluteResidualM3"] <= volume_tolerance,
                f"{label} mass residual exceeded the declared tolerance")
    require(all(isclose(a["rainfallAppliedM3"], b["rainfallAppliedM3"], rel_tol=0, abs_tol=volume_tolerance)
                for a, b in zip(original["frames"], proposal["frames"])), "Rainfall forcing differed between cases")
    return {
        **paired,
        "proposalMinusOriginal": {name: paired["proposal"][name] - base for name, base in paired["original"].items()},
        "conservation": conservation,
    }


def refinement_sensitivity(comparisons):
    coarse, middle, fine = [entry["comparison"]["proposalMinusOriginal"] for entry in comparisons]
    return {
        field: {
            "coarseToMiddleChange": abs(middle[field] - coarse[field]),
            "middleToFineChange": abs(value - middle[field]),
            "differencesNarrowed": abs(value - middle[field]) < abs(middle[field] - coarse[field]),
        }
        for field, value in fine.items()
    }


def compare(evidence):
    candidate, candidate_digest = load_candidate(evidence / "candidate.json")
    settings = candidate["cases"]["original"]["inputs"]["numerics"]
    verification = candidate["verification"]
    probes = [entry["id"] for entry in verification["exteriorProbes"]]
    sizes = settings["maximumTriangleAreasM2"]
    reports = [read_report(evidence / f"refinement-{area:g}.json", candidate, candidate_digest, area) for area in sizes]
    repeated = read_report(evidence / "repeated-coarse.json", candidate, candidate_digest, sizes[0])
    for name, result in repeated["cases"].items():
        require(result["resultFingerprint"] == reports[0]["cases"][name]["resultFingerprint"],
                f"The repeated coarse {name} result changed")
    comparisons = []
    case_keys = set()
    for report in reports:
        original, proposal = [report["cases"][name] for name in ("original", "proposal")]
        case_keys.update((original["solverCaseKey"], proposal["solverCaseKey"]))
        comparisons.append({
            "maximumTriangleAreaM2": report["maximumTriangleAreaM2"],
            "cases": {
                name: {key: result[key] for key in ("mesh", "solverCaseKey", "resultFingerprint", "wallClockSeconds")}
                for name, result in report["cases"].items()
            },
            "comparison": numerical_comparison(original, proposal, probes, verification["volumeToleranceM3"]),
        })
    require(len(case_keys) == 2 * len(sizes), "Each physical case and refinement must have a distinct identity")
    comparison = {
        "format": "urban-anuga-obstruction-comparison",
        "version": 1,
        "candidateSha256": candidate_digest,
        "sourceClassification": candidate["sourceClassification"],
        "outputDurationSeconds": settings["finalTimeSeconds"],
        "inundationThresholdM": verification["inundationThresholdM"],
        "drainageCapture": "outside the experiment",
        "passed": True,
        "coarseRepeatMatches": True,
        "refinements": comparisons,
        "sensitivityOfPairedDeltas": refinement_sensitivity(comparisons),
    }
    return {**comparison, "comparisonFingerprint": fingerprint(comparison)}


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: compare_obstruction_refinements.py EVIDENCE_DIRECTORY")
    print(json.dumps(compare(Path(sys.argv[1])), allow_nan=False, indent=2))
