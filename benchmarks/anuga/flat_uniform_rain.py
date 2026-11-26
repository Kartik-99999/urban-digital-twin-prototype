"""ANUGA flat-domain rainfall accounting smoke test.

This is a solver interface benchmark, not a flood validation case. It uses a
flat closed domain so rainfall volume has a simple analytical expectation.
"""

from __future__ import annotations

import json
import platform
import sys
from importlib.metadata import PackageNotFoundError, version


def main() -> int:
    try:
        import anuga
    except ImportError as exc:
        print(
            "ANUGA is not installed. Use an isolated Python 3.10–3.14 environment "
            "and install requirements-solver.txt.",
            file=sys.stderr,
        )
        print(f"Import detail: {exc}", file=sys.stderr)
        return 2

    try:
        solver_version = version("anuga")
    except PackageNotFoundError:
        solver_version = getattr(anuga, "__version__", "unknown")
    if solver_version != "4.2.0":
        print(f"This smoke test is pinned to ANUGA 4.2.0; found {solver_version}.", file=sys.stderr)
        return 2

    length_m = 100.0
    width_m = 100.0
    area_m2 = length_m * width_m
    rainfall_mm_hr = 10.0
    duration_seconds = 3600.0
    expected_volume_m3 = rainfall_mm_hr / 1000.0 / 3600.0 * duration_seconds * area_m2
    tolerance_m3 = 0.001

    domain = anuga.rectangular_cross_domain(10, 10, len1=length_m, len2=width_m)
    domain.set_name("flat_uniform_rain_accounting")
    domain.set_store(False)
    domain.set_quantity("elevation", 0.0)
    domain.set_quantity("friction", 0.03)
    domain.set_quantity("stage", expression="elevation")
    reflective = anuga.Reflective_boundary(domain)
    domain.set_boundary({"left": reflective, "right": reflective, "top": reflective, "bottom": reflective})
    rainfall = anuga.Rate_operator.rainfall(domain, rate=rainfall_mm_hr)

    for _time in domain.evolve(yieldstep=60.0, finaltime=duration_seconds):
        pass

    observed_volume_m3 = float(domain.get_water_volume())
    error_m3 = observed_volume_m3 - expected_volume_m3
    report = {
        "benchmark": "anuga-flat-uniform-rain-accounting",
        "solver": "ANUGA",
        "solverVersion": solver_version,
        "pythonVersion": platform.python_version(),
        "platform": platform.platform(),
        "domain": {"shape": [10, 10], "lengthM": length_m, "widthM": width_m, "areaM2": area_m2},
        "forcing": {"rainfallMmHr": rainfall_mm_hr, "durationSeconds": duration_seconds, "totalRainfallMm": rainfall_mm_hr * duration_seconds / 3600.0},
        "boundary": "reflective on all edges; no outflow",
        "expectedRainVolumeM3": expected_volume_m3,
        "observedWaterVolumeM3": observed_volume_m3,
        "errorM3": error_m3,
        "toleranceM3": tolerance_m3,
        "passed": abs(error_m3) <= tolerance_m3,
        "scope": "Flat closed-domain source-term accounting only; does not validate slope flow, infiltration, drainage, or urban flood predictions.",
    }
    print(json.dumps(report, indent=2))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
