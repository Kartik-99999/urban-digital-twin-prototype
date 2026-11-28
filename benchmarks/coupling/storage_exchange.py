"""Record synchronised ANUGA / SWMM states for the idealised storage exchange."""

import argparse
import hashlib
import json
import platform
import re
from importlib.metadata import distribution, version
from pathlib import Path

import anuga
from anuga_drainage import Coupler, SwmmBackend
from pyswmm import Nodes, Simulation


DURATION_S = 20
TEMPLATE = Path(__file__).with_name("storage.inp.template")


def record_case(directory, surface_depth, tank_depth, stride):
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / "storage.inp"
    path.write_text(TEMPLATE.read_text().format(initial_depth=tank_depth))
    domain = anuga.rectangular_cross_domain(4, 4, len1=4.0, len2=4.0)
    domain.set_store(False)
    domain.set_quantity("elevation", 0.0)
    domain.set_quantity("stage", surface_depth)
    domain.set_quantity("friction", 0.03)
    wall = anuga.Reflective_boundary(domain)
    domain.set_boundary({side: wall for side in domain.get_boundary_tags()})
    footprint = anuga.Region(domain, indices=list(range(len(domain.areas))))
    inlet = anuga.Inlet_operator(domain, footprint, Q=0.0, zero_velocity=True)
    samples = []
    requested = 0.0

    with Simulation(str(path)) as sim:
        sim.start()
        tank = Nodes(sim)["TANK"]
        backend = SwmmBackend(sim, junctions=[tank])
        coupling = Coupler([inlet], beds=[0], weir_lengths=[0.1], manhole_areas=[0.05],
                           backend=backend, cw=0.67, co=0.67, g=9.81,
                           time_average=0, clamp=True)
        engine_version = sim.engine_version
        for t in domain.evolve(yieldstep=stride, finaltime=DURATION_S):
            # Both solvers have now completed the preceding interval. SWMM's
            # accepted flux was assigned to ANUGA before its evolve advanced.
            samples.append({
                "surfaceTimeS": float(t),
                "networkTimeS": (sim.current_time - sim.start_time).total_seconds(),
                "surfaceStorageM3": float(domain.get_water_volume()),
                "networkStorageM3": float(backend.pipe_volume()),
                "surfaceHeadM": float(inlet.inlet.get_average_stage()),
                "networkHeadM": float(tank.head),
                "cumulativeRequestedM3": requested,
                "cumulativeNetworkGainAtInletM3": float(backend.coupling_inflow_volume()),
                "cumulativeSurfaceGainAtInletM3": float(inlet.get_total_applied_volume()),
                "cumulativeOutfallM3": float(backend.outfall_volume()),
                "cumulativeSurfaceBoundaryM3": float(domain.get_boundary_flux_integral()),
            })
            if t < DURATION_S:
                step = coupling.step(stride)
                requested += float(step.Q_in[0]) * stride

    native_report = path.with_suffix(".rpt").read_text()
    match = re.search(r"Continuity Error \(%\)\s*\.+\s*([-\d.]+)", native_report)
    if not match:
        raise ValueError("Missing SWMM routing continuity report")
    return {
        "initialSurfaceDepthM": surface_depth, "initialTankDepthM": tank_depth,
        "strideS": stride, "engineVersion": str(engine_version),
        "inputSha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        "nativeRoutingContinuityErrorPercent": float(match[1]),
        "nativeReportWarnings": [line.strip() for line in native_report.splitlines()
                                 if re.match(r"\s*WARNING\s+\d+", line)],
        "samples": samples,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    output = parser.parse_args().output.resolve()
    cases = {}
    for regime, surface, tank in (("dry", 0, 0), ("capture", 0.4, 0.1), ("return", 0.1, 0.4)):
        for stride in ((1,) if regime == "dry" else (1, 2)):
            name = f"{regime}-{stride}s"
            cases[name] = record_case(output / name, surface, tank, stride)
    source = json.loads(distribution("anuga-drainage").read_text("direct_url.json"))
    raw = {
        "upstreamCommit": source["vcs_info"]["commit_id"],
        "fixtureVersion": "storage-orifice/1",
        "python": platform.python_version(), "platform": platform.platform(),
        "packages": {pkg: version(pkg) for pkg in
                     ("anuga", "pyswmm", "swmm-toolkit", "anuga-drainage", "numpy", "pandas")},
        "cases": cases,
    }
    (output / "samples.json").write_text(json.dumps(raw, indent=2, allow_nan=False) + "\n")


if __name__ == "__main__":
    main()
