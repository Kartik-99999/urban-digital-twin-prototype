"""Verify ANUGA rainfall and water storage on a closed, flat synthetic hectare."""

from __future__ import annotations

import json
import math
import platform
import sys
from contextlib import redirect_stdout
from importlib.metadata import version


def run():
    import anuga
    import numpy as np

    solver_version = version("anuga")
    if solver_version != "4.2.0":
        raise ValueError(f"This fixture requires ANUGA 4.2.0, found {solver_version}")

    area_m2 = 100.0 ** 2
    rainfall_mm_hr = 10.0
    duration_seconds = 3600.0
    yield_seconds = 60.0
    volume_rate = rainfall_mm_hr * area_m2 / 1000 / 3600
    tolerance_m3 = 0.001
    domain = anuga.rectangular_cross_domain(10, 10, len1=100.0, len2=100.0)
    domain.set_name("flat_uniform_rain_accounting")
    domain.set_store(False)
    domain.set_quantity("elevation", 0.0)
    domain.set_quantity("friction", 0.03)
    domain.set_quantity("stage", expression="elevation")
    reflective = anuga.Reflective_boundary(domain)
    domain.set_boundary(dict.fromkeys(("left", "right", "top", "bottom"), reflective))
    anuga.Rate_operator.rainfall(domain, rate=rainfall_mm_hr)

    elapsed = []
    max_storage_error = max_forcing_error = max_boundary_flux = max_depth_error = 0.0
    for t in domain.evolve(yieldstep=yield_seconds, finaltime=duration_seconds):
        elapsed.append(float(t))
        volume = float(domain.get_water_volume())
        applied = float(domain.get_fractional_step_volume_integral())
        boundary = float(domain.get_boundary_flux_integral())
        depth = domain.quantities["stage"].centroid_values - domain.quantities["elevation"].centroid_values
        if not (all(map(math.isfinite, (volume, applied, boundary))) and np.isfinite(depth).all()):
            raise ValueError(f"Non-finite solver state at {t} s")
        max_storage_error = max(max_storage_error, abs(volume - volume_rate * t))
        max_forcing_error = max(max_forcing_error, abs(applied - volume_rate * t))
        max_boundary_flux = max(max_boundary_flux, abs(boundary))
        max_depth_error = max(max_depth_error, float(np.max(np.abs(depth - volume_rate * t / area_m2))))

    checks = {
        "sampledEntireHour": elapsed == list(range(0, 3601, 60)),
        "storageTracksRain": max_storage_error <= tolerance_m3,
        "appliedRainTracksForcing": max_forcing_error <= tolerance_m3,
        "closedBoundary": max_boundary_flux <= tolerance_m3,
        "uniformCentroidDepth": max_depth_error <= tolerance_m3 / area_m2,
    }
    return {
        "benchmark": "anuga-flat-uniform-rain-accounting",
        "solver": "ANUGA", "solverVersion": solver_version, "pythonVersion": platform.python_version(),
        "platform": platform.platform(), "parallelProcesses": anuga.numprocs,
        "domain": {"shape": [10, 10], "triangles": len(depth), "areaM2": area_m2},
        "forcing": {"rainfallMmHr": rainfall_mm_hr, "durationSeconds": duration_seconds, "totalRainfallMm": 10},
        "boundary": "reflective on all edges", "infiltration": "no infiltration operator configured",
        "sampleCount": len(elapsed), "sampleIntervalSeconds": yield_seconds,
        "expectedRainVolumeM3": volume_rate * duration_seconds,
        "observedAppliedRainVolumeM3": applied, "observedWaterVolumeM3": volume,
        "observedNetBoundaryVolumeM3": boundary, "errorM3": volume - volume_rate * duration_seconds,
        "maxSampledStorageErrorM3": max_storage_error, "maxCentroidDepthErrorM": max_depth_error,
        "toleranceM3": tolerance_m3, "checks": checks, "passed": all(checks.values()),
        "scope": "Flat closed-domain source-term and storage checks. Infiltration, drainage and field accuracy are outside this case.",
    }


if __name__ == "__main__":
    # ANUGA prints import diagnostics to stdout. Keep JSON parseable and retain diagnostics on stderr.
    with redirect_stdout(sys.stderr):
        report = run()
    print(json.dumps(report, indent=2, allow_nan=False))
    sys.exit(0 if report["passed"] else 1)
