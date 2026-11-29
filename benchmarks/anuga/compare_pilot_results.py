"""Compare a fresh pilot_surface.py result with the committed browser result.

Usage: python compare_pilot_results.py COMMITTED.json FRESH.json

The committed files were computed on macOS arm64 (CPython 3.14). CI recomputes
them on Linux x86_64 with the hashed CPython 3.12 lock, so bitwise equality is
not expected. Tolerances, fixed before the first hosted run:
  * every decoded cell depth within 5 mm in every frame,
  * final storage and total inlet capture within 1 m3,
  * the fresh run passes all of its own solver checks.
"""

from __future__ import annotations

import json
import sys

DEPTH_TOLERANCE_M = 0.005
VOLUME_TOLERANCE_M3 = 1.0


def main():
    committed_path, fresh_path = sys.argv[1:3]
    with open(committed_path) as handle:
        committed = json.load(handle)
    with open(fresh_path) as handle:
        fresh = json.load(handle)
    same_case = (committed["caseId"] == fresh["caseId"] and committed["caseFileSha256"] == fresh["caseFileSha256"]
                 and committed["solver"]["refinement"] == fresh["solver"]["refinement"])
    depth_scale = committed["encoding"]["waterDepthM"]["scale"]
    speed_scale = committed["encoding"]["velocityEastMps"]["scale"]
    max_depth = max_speed = 0.0
    for a, b in zip(committed["frames"], fresh["frames"]):
        max_depth = max(max_depth, max(abs(x - y) for x, y in zip(a["waterDepthM"], b["waterDepthM"])) * depth_scale)
        for key in ("velocityEastMps", "velocityNorthMps"):
            max_speed = max(max_speed, max(abs(x - y) for x, y in zip(a[key], b[key])) * speed_scale)
    last_a = committed["accounting"]["ledger"][-1]
    last_b = fresh["accounting"]["ledger"][-1]
    checks = {
        "sameCaseAndRefinement": same_case,
        "sameFrameCount": len(committed["frames"]) == len(fresh["frames"]),
        "freshRunPassed": fresh["passed"] is True,
        "depthsWithinTolerance": max_depth <= DEPTH_TOLERANCE_M,
        "storageWithinTolerance": abs(last_a["storageM3"] - last_b["storageM3"]) <= VOLUME_TOLERANCE_M3,
        "captureWithinTolerance": abs(last_a["inletCaptureM3"] - last_b["inletCaptureM3"]) <= VOLUME_TOLERANCE_M3,
    }
    report = {
        "caseId": committed["caseId"],
        "committedPlatform": committed["solver"]["platform"],
        "freshPlatform": fresh["solver"]["platform"],
        "committedPython": committed["solver"]["pythonVersion"],
        "freshPython": fresh["solver"]["pythonVersion"],
        "maxCellDepthDifferenceM": max_depth,
        "maxVelocityComponentDifferenceMps": max_speed,
        "finalStorageDifferenceM3": last_b["storageM3"] - last_a["storageM3"],
        "inletCaptureDifferenceM3": last_b["inletCaptureM3"] - last_a["inletCaptureM3"],
        "tolerances": {"depthM": DEPTH_TOLERANCE_M, "volumeM3": VOLUME_TOLERANCE_M3},
        "checks": checks,
        "passed": all(checks.values()),
    }
    print(json.dumps(report, indent=1))
    sys.exit(0 if report["passed"] else 1)


if __name__ == "__main__":
    main()
