"""Run and verify the two timesteps of the synthetic EPA SWMM 5.2.4 fixture."""

import argparse
import hashlib
import json
import math
import re
import subprocess
import sys
from pathlib import Path


def continuity_rows(report, title, units):
    head = re.search(rf"^\s*{title}[ \t]+(.+)$", report, re.MULTILINE)
    if not head or head[1].split() != units.split():
        raise ValueError(f"Missing {title} or unexpected units; expected {units}")
    # Each continuity table ends at the next blank line.
    table = re.split(r"\n[ \t]*\n", report[head.end():].strip(), maxsplit=1)[0]
    rows = {}
    for line in table.splitlines():
        match = re.fullmatch(r"\s*(.+?)\s*[.]{2,}\s+(.+?)\s*", line)
        if match:
            name, values = match.groups()
            numbers = tuple(float(value) for value in values.split())
            expected_columns = 1 if name == "Continuity Error (%)" else 2
            if len(numbers) != expected_columns or not all(map(math.isfinite, numbers)):
                raise ValueError(f"Invalid values in {title} / {name}")
            if name in rows:
                raise ValueError(f"Duplicate {title} / {name}")
            rows[name] = numbers
    return rows


def inspect_report(content, refined=False):
    errors = re.findall(r"^\s*(ERROR\s+\d+[^\n]*)", content, re.MULTILINE)
    if errors:
        raise ValueError("; ".join(errors))
    if "VERSION 5.2 (Build 5.2.4)" not in content:
        raise ValueError("Fixture requires SWMM 5.2.4 report")
    surface = continuity_rows(content, "Runoff Quantity Continuity", "hectare-m mm")
    network = continuity_rows(content, "Flow Routing Continuity", "hectare-m 10^6 ltr")

    # For this 1 ha fixture, 1 mm = 10 m³. The printed 10^6 L column resolves 1 m³.
    def surface_m3(name):
        return round(surface[name][1] * 10, 3)

    def network_m3(name):
        return round(network[name][1] * 1000, 3)

    runoff_error = surface["Continuity Error (%)"][0]
    routing_error = network["Continuity Error (%)"][0]
    runoff_limit, routing_limit = (1, 1) if refined else (2, 1)
    warnings = re.findall(r"^\s*(WARNING\s+\d+[^\n]*)", content, re.MULTILINE)
    precipitation, runoff = surface_m3("Total Precipitation"), surface_m3("Surface Runoff")
    infiltration, final_surface = surface_m3("Infiltration Loss"), surface_m3("Final Storage")
    wet_in, discharge = network_m3("Wet Weather Inflow"), network_m3("External Outflow")
    final_network, flooding = network_m3("Final Stored Volume"), network_m3("Flooding Loss")
    checks = {
        "grossRainfallMatches150M3": precipitation == 150.0,
        "imperviousSurfaceHasZeroInfiltration": infiltration == 0.0,
        "positiveRunoffAndDischarge": runoff > 0 and wet_in > 0 and discharge > 0,
        "nonnegativeStorage": final_surface >= 0 and final_network >= 0,
        "runoffContinuityWithinLimit": abs(runoff_error) <= runoff_limit,
        "routingContinuityWithinLimit": abs(routing_error) <= routing_limit,
        "allStepsConverged": "Convergence obtained at all time steps." in content,
        "noEngineWarnings": not warnings,
    }
    return {
        "benchmark": "swmm-single-impervious-hectare",
        "solverVersion": "5.2.4", "case": "refined-timestep" if refined else "original-timestep",
        "expectedGrossRainM3": 150.0, "observedRainM3": precipitation, "runoffM3": runoff,
        "infiltrationM3": infiltration, "evaporationM3": surface_m3("Evaporation Loss"),
        "finalSurfaceStorageM3": final_surface, "networkWetWeatherInflowM3": wet_in,
        "networkOutflowM3": discharge, "initialNetworkStorageM3": network_m3("Initial Stored Volume"),
        "finalNetworkStorageM3": final_network, "networkFloodingM3": flooding,
        "runoffContinuityErrorPct": runoff_error, "routingContinuityErrorPct": routing_error,
        "fixtureContinuityLimitsPct": {"runoff": runoff_limit, "routing": routing_limit},
        "reportVolumeResolutionM3": {"surface": 0.01, "network": 1},
        "warnings": warnings, "checks": checks, "passed": all(checks.values()),
        "scope": "Single synthetic runoff-to-network case. Thresholds guard fixture regressions only.",
    }


def run_cases(engine, directory):
    data = Path(__file__).with_name("single_subcatchment.inp").read_text()
    refined = data
    for option, old, new in (("WET_STEP", "00:05:00", "00:01:00"), ("ROUTING_STEP", "00:00:30", "00:00:05")):
        pattern = rf"^{option}\s+{old}$"
        refined, count = re.subn(pattern, f"{option}         {new}", refined, flags=re.MULTILINE)
        if count != 1:
            raise ValueError(f"Unexpected original {option} in baseline fixture")
    passed = True
    for name, source in (("original", data), ("refined", refined)):
        inp = directory / f"{name}.inp"
        inp.write_text(source)
        rpt, out = inp.with_suffix(".rpt"), inp.with_suffix(".out")
        with inp.with_suffix(".log").open("w") as log:
            subprocess.run([engine, str(inp), str(rpt), str(out)], stdout=log, stderr=subprocess.STDOUT, check=True)
        result = inspect_report(rpt.read_text(), refined=name == "refined")
        result["inputSha256"] = hashlib.sha256(inp.read_bytes()).hexdigest()
        result["binaryOutputBytes"] = out.stat().st_size
        if not result["binaryOutputBytes"]:
            raise ValueError(f"Empty SWMM time-series output {out}")
        inp.with_suffix(".json").write_text(json.dumps(result, indent=2, allow_nan=False) + "\n")
        print(f"{name}: rainfall {result['observedRainM3']} m³, runoff {result['runoffM3']} m³, "
              f"continuity {result['runoffContinuityErrorPct']}% / {result['routingContinuityErrorPct']}%, "
              f"passed={result['passed']}")
        passed &= result["passed"]
    return passed


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("executable")
    parser.add_argument("output", type=Path, help="Empty output directory")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    if any(args.output.iterdir()):
        parser.error(f"Output directory must be empty: {args.output}")
    sys.exit(0 if run_cases(args.executable, args.output.resolve()) else 1)
