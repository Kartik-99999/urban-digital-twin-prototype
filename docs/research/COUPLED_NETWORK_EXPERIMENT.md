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
| Capture | 0.20 m | 0.08 m | 0 m³/s | 1 and 2 s | 0.025 s |
| Capture routing control | 0.20 m | 0.08 m | 0 m³/s | 1 s | 0.0125 s |
| Blocked | 0.20 m | 0.08 m | 0 m³/s | 1 s | 0.025 s |
| Surcharge and overflow | 0.05 m | 0.65 m | 0.055 m³/s | 1 and 2 s | 0.05 s |
| Surcharge routing control | 0.05 m | 0.65 m | 0.055 m³/s | 1 s | 0.025 s |

Version 2 uses SWMM's small-junction numerical profile for capture and its
matched blocked control. The profile sets MIN_SURFAREA to 0.05 m²,
HEAD_TOLERANCE to 0.00005 m, and MAX_TRIALS to 30. The native default area
floor, 12.566 ft² or about 1.167 m², contributes to SWMM's head update when
the computed junction surface area is small. That numerical area is absent
from the native storage balance. The revised profile reduces this influence
and tightens each head solve with a smaller routing step. The added
0.0125 s control distinguishes routing-step sensitivity from the coupling
stride. Aperture, bed, flow cap, pipe geometry and physical initial and
boundary conditions are the same as in version 1. Dry and stress controls
retain their existing numerical settings.
[SWMM nodal head update](https://github.com/pyswmm/Stormwater-Management-Model/blob/ebbce382c46876e701a3c47cb73684fdbe005e21/src/solver/dynwave.c)
[SWMM native storage balance](https://github.com/pyswmm/Stormwater-Management-Model/blob/ebbce382c46876e701a3c47cb73684fdbe005e21/src/solver/massbal.c)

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
- The dry case retains zero surface and nodal storage, transfer, outfall,
  and overflow within 1e-8 m³. Verify its separate native link-volume floor
  within the same tolerance at every sample. Independently compute that
  floor from SWMM's initial depth of 0.0001 ft and quadratic interpolation
  of the first three entries of its circular area table for the two
  documented pipes. The native floor remains in the network ledger.
  The blocked case retains zero interface transfer while its pipe drains.
- The stress case must show head-driven reverse exchange, positive native
  inspection-junction surcharge duration and measurable overflow. Independently
  recalculate the requested aperture flow from each preceding pair of heads and
  require measured surface return during reverse requests. Convert native
  surcharge hours to seconds and require each cumulative increment to fit its
  stride. Record outfall discharge and both pipe flow series.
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
[Pinned signed exchange law](https://github.com/stoiver/anuga_drainage/blob/df786253eccdc678e888e333cb9447fadd7b529c/src/anuga_drainage/coupling.py)
[SWMM native surcharge statistics](https://github.com/pyswmm/Stormwater-Management-Model/blob/ebbce382c46876e701a3c47cb73684fdbe005e21/src/solver/stats.c#L842)

## Reproduce

Use the repository's already pinned coupling requirements in a Linux
CPython 3.12 environment. The command writes each INP, RPT and solver output,
the sampled states and the checked summary to the named directory.

    python benchmarks/coupling/network_exchange.py /tmp/coupled-network
    node benchmarks/coupling/check-network-exchange.mjs /tmp/coupled-network


## Version 1 retained failure

The first pinned Linux execution completed both solvers for the seven
prespecified version-1 cases. The verification job failed. The dry control
recorded 5.0000343e-6 m³ of native network storage, zero exchange, zero
surface storage, zero external losses and zero water-balance residual. The
independently derived link regularization volume is 4.9994776e-6 m³, within
5.57e-10 m³ of that observation.
[SWMM dry conduit depth](https://github.com/pyswmm/Stormwater-Management-Model/blob/ebbce382c46876e701a3c47cb73684fdbe005e21/src/solver/flowrout.c)
[SWMM circular-section table](https://github.com/pyswmm/Stormwater-Management-Model/blob/ebbce382c46876e701a3c47cb73684fdbe005e21/src/solver/xsect.dat)

The two capture strides independently reported 3.29% native pipe-routing
continuity error and a −0.0532905 m³ network residual with handoff error at
most 1.7e-16 m³. Switching exchange stride left all measured capture-volume
metrics equal within roundoff. This localizes the detected failure to the
routing calculation within the tested settings. The revised profile tests
the effect of the minimum-area contribution and head-solve resolution.
It does not attribute the entire measured deficit to one setting without
fresh solver evidence. The published acceptance tolerances still apply.
[Version 1 failed job and retained evidence](https://github.com/Kartik-99999/urban-digital-twin-prototype/actions/runs/48967682299/artifacts/16613762760)
