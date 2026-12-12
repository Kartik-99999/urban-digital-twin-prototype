# Isolated surface and drainage network experiment

This fixture extends the existing closed storage exchange benchmark. It uses a
synthetic 4 × 4 m level ANUGA patch with reflective walls, one exchange opening
and a synthetic SWMM network. The patch has no rainfall, infiltration or
unobserved boundary flux. The network contains an exchange storage chamber, two
conduits, a junction and a flap-gated free outfall. Every elevation, diameter,
length and test forcing below is synthetic.

## Prescribed physical cases

The exchange chamber has a −0.30 m invert, 0.80 m maximum depth and constant
16 m² storage area. The opening lies on the 0.00 m surface bed. Its weir length
is 0.10 m, its effective orifice area is 0.05 m², and both coefficients are
0.67. Positive capture is capped at 0.008 m³/s. Reverse discharge follows the
signed head relation used in the existing verified storage fixture. A blocked
opening has zero effective width and area in both directions.

The feed conduit is 6 m long and 0.12 m in diameter. It connects the exchange
chamber to a junction with −0.45 m invert, 0.22 m maximum depth and 0.05 m
surcharge depth. The outlet conduit is 8 m long and 0.10 m in diameter with a
0.004 m³/s native flow cap. Both use Manning n = 0.02. The terminal outfall
invert is −0.60 m. The inspection junction has zero ponded area. SWMM flooding at
that junction leaves the modeled coupled system as its own measured term.
Flooding at the exchange chamber returns through the existing accepted
exchange path and is not added twice.
[EPA SWMM 5.2 User Manual](https://www.epa.gov/system/files/documents/2022-04/swmm-users-manual-version-5.2.pdf)

| Case | Surface initial depth | Chamber initial depth | External junction inflow | Exchange stride | SWMM routing step |
| --- | --- | --- | --- | --- | --- |
| Dry | 0 m | 0 m | 0 m³/s | 1 s | 0.05 s |
| Capture | 0.20 m | 0.08 m | 0 m³/s | 1 and 2 s | 0.05 s |
| Blocked | 0.20 m | 0.08 m | 0 m³/s | 1 s | 0.05 s |
| Surcharge and overflow | 0.05 m | 0.65 m | 0.055 m³/s | 1 and 2 s | 0.05 s |
| Surcharge routing control | 0.05 m | 0.65 m | 0.055 m³/s | 1 s | 0.025 s |

Each run lasts 40 s from synchronized solver time zero. The supplemental
junction forcing represents a declared boundary input with no external pipe
model. The benchmark does not use the still-isolated fixed-footprint SIM-2
model. ANUGA's existing uniform whole-patch exchange region reproduces the
small storage control geometry. Treat the case as a coupling experiment rather
than a pilot drainage producer.

## Acceptance gates

- Verify the expected dry, captured, blocked and returned exchange directions
  and require an active capture-limit interval in both open capture runs.
- Audit each handoff as equal and opposite within 1e-8 m³. Capture cannot
  exceed the prior available surface water or the inlet cap.
- The dry case retains zero storages and transfers within 1e-8 m³. The
  blocked case retains zero interface transfer while its pipe drains.
- The stress case must show head-driven reverse exchange, positive native
  inspection-junction surcharge duration and measurable overflow. Record
  outfall discharge and both pipe flow series.
- Require synchronous clocks at every sample. Use separate surface, pipe
  network and combined water ledgers. Absolute tolerances are 1e-8 m³ on
  surface accounting and 0.1 m³ on each network and combined balance,
  including individual steps. The latter documents the finite-difference
  pipe model and is not a correction to its native result. Native routing
  continuity error must stay within 2% with no SWMM warnings.
- Compare signed exchange, final storages, cumulative outfall and cumulative
  overflow after refining exchange stride and SWMM routing timestep. Report
  raw differences. The experiment's sensitivity ceiling is 0.12 m³ per metric.
- These checks apply to this topology, controls and duration. They do not
  demonstrate convergence, neighborhood coupling or real-world performance.

The balance uses the application ledger. Outfall volume comes from
SWMM's native cumulative node inflow in CMS units. The adapter reads the
native solver's accepted lateral flow and node flood statistics. Interior
pipe flows are reported separately and do not enter the external balance.
[PySWMM node reference](https://pyswmm.github.io/pyswmm/reference/api/pyswmm.nodes.Node.html)
[Pinned coupling implementation](https://github.com/stoiver/anuga_drainage/tree/df786253eccdc678e888e333cb9447fadd7b529c)

## Reproduce

Use the repository's already pinned coupling requirements in a Linux
CPython 3.12 environment. The command writes each INP, RPT and solver output,
the sampled states and the checked summary to the named directory.

    python benchmarks/coupling/network_exchange.py /tmp/coupled-network
    node benchmarks/coupling/check-network-exchange.mjs /tmp/coupled-network
