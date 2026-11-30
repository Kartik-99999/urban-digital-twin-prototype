"""Compare pilot_surface.py runs of one case at successive mesh refinements.

Usage:
  python compare_refinements.py OUTPUT.json R1_REPORT R1_FIELDS R2_REPORT R2_FIELDS [...]

Each REPORT/FIELDS pair comes from `pilot_surface.py --refinement R --fields FIELDS`.
All runs share the same piecewise-constant 8 m inputs, so differences measure the
discretisation only. Acceptance, fixed before execution: the final-frame L1 volume
difference between successive refinements must decrease. The observed order is
reported without a pass threshold; three meshes do not prove asymptotic convergence.
"""

from __future__ import annotations

import json
import math
import sys

CELL_AREA_M2 = 64.0


def load(path):
    with open(path) as handle:
        return json.load(handle)


def diff(a, b):
    l1 = sum(abs(x - y) for x, y in zip(a, b)) * CELL_AREA_M2
    return l1, max(abs(x - y) for x, y in zip(a, b))


def order(e_coarse, e_fine, ratio):
    if e_coarse <= 0 or e_fine <= 0:
        return None
    return math.log(e_coarse / e_fine) / math.log(ratio)


def observed_order(successive):
    """Observed order from the last three meshes, using their actual refinement ratio.

    Mesh spacing scales as 1/refinement. The two-difference estimate needs one constant
    ratio, so unequal ratios (for example 1, 2, 3) report no order instead of a wrong one.
    """
    previous, last = successive[-2], successive[-1]
    ratio = previous["to"] / previous["from"]
    if abs(last["to"] / last["from"] - ratio) > 1e-9:
        return {"finalDepthL1": None, "inletCapture": None, "basis": "refinement ratios differ; order not computed"}
    return {
        "finalDepthL1": order(previous["finalDepthL1VolumeM3"], last["finalDepthL1VolumeM3"], ratio),
        "inletCapture": order(abs(previous["inletCaptureChangeM3"]), abs(last["inletCaptureChangeM3"]), ratio),
        "basis": f"log ratio of successive differences over log refinement ratio {ratio:g} across the last three meshes; indicative only",
    }


def main():
    out, *pairs = sys.argv[1:]
    if len(pairs) < 6 or len(pairs) % 2:
        raise SystemExit(__doc__)
    runs = []
    for report_path, fields_path in zip(pairs[::2], pairs[1::2]):
        report, fields = load(report_path), load(fields_path)
        if report["refinement"] != fields["refinement"] or report["caseId"] != fields["caseId"]:
            raise SystemExit(f"{report_path} and {fields_path} describe different runs")
        runs.append((report, fields))
    runs.sort(key=lambda item: item[0]["refinement"])
    if len({r["caseId"] for r, _ in runs}) != 1 or len({r["caseFileSha256"] for r, _ in runs}) != 1:
        raise SystemExit("All runs must use the identical case file")

    metrics = []
    for report, fields in runs:
        last = report["ledger"][-1]
        metrics.append({
            "refinement": report["refinement"], "triangles": report["triangles"],
            "internalSteps": report["internalSteps"], "wallClockSeconds": report["wallClockSeconds"],
            "passed": report["passed"], "lakeAtRestPassed": report["lakeAtRest"]["passed"],
            "inletCaptureM3": last["inletCaptureM3"], "infiltrationM3": last["infiltrationM3"],
            "finalStorageM3": last["storageM3"], "residualM3": last["residualM3"],
            "peakCellDepthM": max(fields["peakDepthM"]),
            "finalMaxCellDepthM": max(fields["frames"][-1]["waterDepthM"]),
            "maxCellSpeedMps": max(item["maxCellSpeedMps"] for item in report["ledger"]),
        })

    successive = []
    for (ra, fa), (rb, fb) in zip(runs, runs[1:]):
        final_l1, final_max = diff(fa["frames"][-1]["waterDepthM"], fb["frames"][-1]["waterDepthM"])
        peak_l1, peak_max = diff(fa["peakDepthM"], fb["peakDepthM"])
        frame_l1 = [diff(x["waterDepthM"], y["waterDepthM"])[0] for x, y in zip(fa["frames"], fb["frames"])]
        successive.append({
            "from": ra["refinement"], "to": rb["refinement"],
            "finalDepthL1VolumeM3": final_l1, "finalDepthMaxCellM": final_max,
            "peakDepthL1VolumeM3": peak_l1, "peakDepthMaxCellM": peak_max,
            "maxFrameDepthL1VolumeM3": max(frame_l1),
            "inletCaptureChangeM3": rb["ledger"][-1]["inletCaptureM3"] - ra["ledger"][-1]["inletCaptureM3"],
            "finalStorageChangeM3": rb["ledger"][-1]["storageM3"] - ra["ledger"][-1]["storageM3"],
        })
    l1 = [item["finalDepthL1VolumeM3"] for item in successive]
    observed = None
    if len(successive) >= 2:
        observed = observed_order(successive)
    checks = {
        "allRunsPassed": all(m["passed"] and m["lakeAtRestPassed"] for m in metrics),
        # Three meshes are the minimum for a trend; fewer cannot pass.
        "successiveFinalL1DifferencesDecrease": len(l1) >= 2 and all(b < a for a, b in zip(l1, l1[1:])),
    }
    report = {
        "benchmark": "anuga-pilot-mesh-refinement",
        "caseId": runs[0][0]["caseId"], "caseFileSha256": runs[0][0]["caseFileSha256"],
        "solver": "ANUGA", "solverVersion": runs[0][0]["solverVersion"], "flowAlgorithm": runs[0][0]["flowAlgorithm"],
        "pythonVersion": runs[0][0]["pythonVersion"], "platform": runs[0][0]["platform"],
        "acceptance": "Successive final-frame L1 depth-volume differences decrease with refinement; every run closes its volume ledger and passes lake-at-rest.",
        "runs": metrics, "successive": successive, "observedOrder": observed,
        "checks": checks, "passed": all(checks.values()),
        "scope": "Discretisation sensitivity for one synthetic case with piecewise-constant 8 m inputs. It is not validation against observations, and cell-scale bed steps are part of the modeled problem.",
    }
    with open(out, "w") as handle:
        json.dump(report, handle, indent=1, allow_nan=False)
        handle.write("\n")
    print(json.dumps({"checks": checks, "successive": successive, "observedOrder": observed}, indent=1))
    sys.exit(0 if report["passed"] else 1)


if __name__ == "__main__":
    main()
