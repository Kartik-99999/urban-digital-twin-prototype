"""Measure synchronized ANUGA and SWMM states for a bounded synthetic network."""

from __future__ import annotations

import argparse
import hashlib
import json
import platform
import re
from dataclasses import asdict, dataclass
from importlib.metadata import distribution, version
from pathlib import Path


DURATION_SECONDS = 40
TEMPLATE = Path(__file__).with_name("network.inp.template")
CAPTURE_M3S = 0.008
FORCING_M3S = 0.055
PINNED_UPSTREAM = "df786253eccdc678e888e333cb9447fadd7b529c"
PINNED_PACKAGES = {"anuga": "4.2.0", "pyswmm": "2.2.0", "swmm-toolkit": "0.17.0"}
ROUTING_OPTIONS = {
    "standard": "",
    "small-junction": "MIN_SURFAREA 0.05\nHEAD_TOLERANCE 0.00005\nMAX_TRIALS 30",
}


@dataclass(frozen=True)
class Fixture:
    surface_depth_m: float
    chamber_depth_m: float
    external_inflow_m3s: float
    stride_seconds: int
    routing_step_seconds: float = 0.05
    blocked: bool = False
    routing_profile: str = "standard"


FIXTURES = {
    "dry-1s": Fixture(0, 0, 0, 1),
    "capture-1s": Fixture(0.20, 0.08, 0, 1, 0.025, routing_profile="small-junction"),
    "capture-2s": Fixture(0.20, 0.08, 0, 2, 0.025, routing_profile="small-junction"),
    "capture-finer-routing": Fixture(0.20, 0.08, 0, 1, 0.0125, routing_profile="small-junction"),
    "blocked-1s": Fixture(0.20, 0.08, 0, 1, 0.025, blocked=True, routing_profile="small-junction"),
    "surcharge-1s": Fixture(0.05, 0.65, FORCING_M3S, 1),
    "surcharge-2s": Fixture(0.05, 0.65, FORCING_M3S, 2),
    "surcharge-finer-routing": Fixture(0.05, 0.65, FORCING_M3S, 1, routing_step_seconds=0.025),
}


def raw_digest(contents):
    return "sha256:" + hashlib.sha256(contents).hexdigest()


def sample(sim, domain, inlet, backend, chamber, junction, outfall, feed, outlet, elapsed, requested):
    j_stats = junction.statistics
    return {
        "surfaceTimeS": float(elapsed),
        "networkTimeS": (sim.current_time - sim.start_time).total_seconds(),
        "surfaceStorageM3": float(domain.get_water_volume()),
        "networkStorageM3": float(backend.pipe_volume()),
        "chamberStorageM3": float(chamber.volume),
        "junctionStorageM3": float(junction.volume),
        "linkStorageM3": float(backend.link_volume()),
        "surfaceHeadM": float(inlet.inlet.get_average_stage()),
        "chamberHeadM": float(chamber.head),
        "junctionHeadM": float(junction.head),
        "feedFlowM3s": float(feed.flow),
        "outletFlowM3s": float(outlet.flow),
        "outfallFlowM3s": float(outfall.total_inflow),
        "cumulativeRequestedM3": requested,
        "cumulativeNetworkGainAtInletM3": float(backend.coupling_inflow_volume()),
        "cumulativeSurfaceGainAtInletM3": float(inlet.get_total_applied_volume()),
        "cumulativeExternalNetworkInflowM3": float(j_stats["lateral_infow_vol"]),
        "cumulativeJunctionFloodingM3": float(j_stats["flooding_volume"]),
        "junctionSurchargeDuration": float(j_stats["surcharge_duration"]),
        "cumulativeOutfallM3": float(outfall.cumulative_inflow),
        "cumulativeSurfaceBoundaryM3": float(domain.get_boundary_flux_integral()),
    }


def run_case(directory, fixture):
    import anuga
    from anuga_drainage import Coupler, SwmmBackend
    from pyswmm import Links, Nodes, Simulation

    directory.mkdir(parents=True, exist_ok=True)
    path = directory / "network.inp"
    path.write_text(TEMPLATE.read_text(encoding="utf-8").format(
        initial_chamber_depth=fixture.chamber_depth_m, routing_step=fixture.routing_step_seconds,
        routing_options=ROUTING_OPTIONS[fixture.routing_profile],
    ), encoding="utf-8")

    domain = anuga.rectangular_cross_domain(4, 4, len1=4.0, len2=4.0)
    domain.set_store(False)
    domain.set_flow_algorithm("DE0")
    domain.set_quantity("elevation", 0.0)
    domain.set_quantity("stage", fixture.surface_depth_m)
    domain.set_quantity("friction", 0.03)
    wall = anuga.Reflective_boundary(domain)
    domain.set_boundary({side: wall for side in domain.get_boundary_tags()})
    footprint = anuga.Region(domain, indices=list(range(len(domain.areas))))
    inlet = anuga.Inlet_operator(domain, footprint, Q=0.0, zero_velocity=True)
    samples = []
    requested = 0.0

    with Simulation(str(path)) as sim:
        sim.start()
        nodes, links = Nodes(sim), Links(sim)
        chamber, junction, outfall = nodes["INLET"], nodes["J"], nodes["OUT"]
        feed, outlet = links["FEED"], links["OUTLET"]
        backend = SwmmBackend(sim, junctions=[chamber], links=[feed, outlet], outfalls=[outfall])
        coupler = Coupler([inlet], beds=[0],
                          weir_lengths=[0 if fixture.blocked else 0.1],
                          manhole_areas=[0 if fixture.blocked else 0.05],
                          capture=[lambda _depth, _approach: CAPTURE_M3S],
                          backend=backend, cw=0.67, co=0.67, g=9.81, time_average=0, clamp=True)
        engine = sim.engine_version
        junction.generated_inflow(fixture.external_inflow_m3s)
        for t in domain.evolve(yieldstep=fixture.stride_seconds, finaltime=DURATION_SECONDS):
            samples.append(sample(sim, domain, inlet, backend, chamber, junction, outfall, feed, outlet, t, requested))
            if t < DURATION_SECONDS:
                step = coupler.step(fixture.stride_seconds)
                requested += float(step.Q_in[0]) * fixture.stride_seconds

    report = path.with_suffix(".rpt").read_text(encoding="utf-8")
    continuity = re.search(r"Flow Routing Continuity.*?Continuity Error \(%\)\s*\.+\s*([-\d.]+)",
                           report, re.DOTALL)
    if not continuity:
        raise ValueError("Missing SWMM routing continuity report")
    return {
        "inputSha256": raw_digest(path.read_bytes()), "fixture": asdict(fixture),
        "engineVersion": str(engine), "samples": samples,
        "nativeRoutingContinuityErrorPercent": float(continuity[1]),
        "nativeReportWarnings": [line.strip() for line in report.splitlines()
                                 if re.match(r"\s*WARNING\s+\d+", line)],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    output = parser.parse_args().output.resolve()
    source = json.loads(distribution("anuga-drainage").read_text("direct_url.json"))
    upstream = source["vcs_info"]["commit_id"]
    pkg = {name: version(name) for name in (*PINNED_PACKAGES, "anuga-drainage", "numpy", "pandas")}
    if upstream != PINNED_UPSTREAM or any(pkg[name] != wanted for name, wanted in PINNED_PACKAGES.items()):
        raise ValueError("The network experiment requires the reviewed coupling runtime")

    document = {
        "fixtureVersion": "surface-pipe-junction-outfall/2",
        "upstreamCommit": upstream,
        "python": platform.python_version(), "platform": platform.platform(), "packages": pkg,
        "durationSeconds": DURATION_SECONDS, "captureCapacityM3s": CAPTURE_M3S,
        "cases": {name: run_case(output / name, f) for name, f in FIXTURES.items()},
    }
    (output / "samples.json").write_text(json.dumps(document, indent=2, allow_nan=False) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
