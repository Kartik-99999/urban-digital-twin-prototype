# SIM-2 fixed-footprint inlet experiment

This offline experiment tests a synthetic inlet discharge law and a conservative
mesh adapter. Keep the existing pilot capacity sinks and result catalogue as
the application producer. A verified single-inlet fixture is a prerequisite
for a separate pilot study and an independent review of promotion.

## Equation and assumptions

The surface bed and physical aperture are fixed. This experiment drains one
synthetic flat depression to a free receiver. Its forcing, height and
dimensions are engineering test inputs. They describe no surveyed Chennai
inlet or receiving pipe. A submerged receiver, backwater and surcharge require
a separate coupled boundary condition. The present producer uses neither
real pipe geometry nor a calibrated receiver head.

At support-averaged depth d in metres, the candidate applies the lower of the
weir capacity Cw L sqrt(2g) d^(3/2), the orifice capacity Co A sqrt(2g d),
and one total inlet capacity in m³/s. This continuous minimum is a declared
transition rule for this experiment. It does not model changing submergence,
velocity interception or blockage beyond a supplied capacity cap. The
equation forms follow HEC-22 section 7.3.1. Coefficients are dimensionless,
L is metres, A is square metres and g is m/s². Both branches therefore give
m³/s. The separate bidirectional helper in src/inlet-exchange.js continues to
handle explicit network heads for equation-level tests.
[HEC-22 fourth edition, chapter 7](https://www.fhwa.dot.gov/engineering/hydraulics/pubs/hif24006.pdf#page=137)

The wetted control support is the same axis-aligned rectangle at every
refinement. Its area is distinct from the physical opening area. Intersect
every contributing triangle with that rectangle and use intersection area
to integrate the piecewise-constant depths. Clip the volume request by the
water actually represented within the support. Allocate the accepted volume
in proportion to overlap wet volumes and remove that volume as a centroid
sink on each contributing triangle. The triangle's withdrawal is supported
by its overlap water, so neither the source adapter nor a capacity limit can
make a triangle negative. The remaining momentum scales with depth to retain
centroid velocity during removal. The spatial discretization of the surface
flow and the representation of the support head still affect numerical
results even though the physical support and inlet capacity are fixed.
[ANUGA fractional-step operators](https://anuga.readthedocs.io/en/stable/setup_anuga_script/operators.html)

## Protocol and tolerances

These thresholds and cases are declared before running the fixture.

| Property | Declared setting |
| --- | --- |
| Domain | Flat 8 × 6 m rectangle with all reflective edges |
| Control support | East 3.17–4.59 m and north 2.11–3.36 m, area 1.775 m² |
| Physical aperture | 0.45 m control length, 0.015 m² opening and capacity 0.012 m³/s |
| Synthetic coefficients | Cw = 0.37, Co = 0.67 and g = 9.81 m/s² |
| Mesh sequence | 8 × 6 Cartesian base cells split into four triangles, factors 1, 2 and 4 |
| Exact geometry check | Recovered support area within 1e-10 m² at every refinement |
| Well-mixed checks | Uniform initial depths 0.025 and 0.12 m, duration 120 s, capacity 0.08 m³/s to isolate each analytical branch |
| Timestep sequence | 2, 1 and 0.5 s for the reduced well-mixed checks. Paired 0.05 and 0.025 s caps at each ANUGA refinement |
| Analytical agreement | Each finest-step capture within 0.006 m³ of its closed-form value, and errors halve to first order between 0.9 and 1.1 |
| Well-mixed ledger tolerance | Maximum absolute residual 1e-10 m³ and zero overdraw |
| Manufactured head check | Positive affine depth on the fixed support. Report flux error versus analytic average at all three meshes and observed order where meaningful |
| Spatial flow check | ANUGA 4.2.0 DE0, 40 s, 2 s output, no rain or infiltration, Manning n = 0.03, smooth positive initial depth specified in the case |
| Spatial controls | Dry depth and blocked capacity cases at refinement 2 |
| Spatial ledger tolerance | Maximum absolute residual, closed-boundary flux and operator-ledger disagreement each at most 1e-8 m³ |
| Spatial state tolerance | Depth ≥ −1e-12 m, all depth and momentum values finite, each transfer bounded by available volume and capacity |
| Spatial timestep sensitivity | Absolute final-capture difference at most 0.002 m³ between the two configured caps, both demonstrably active |
| Spatial refinement evidence | Report absolute capture and storage differences. An observed positive order requires strictly decreasing differences above 1e-9 m³ |
| Repeat | Repeat the target spatial refinement-2 case and compare its recorded result fingerprint |

The well-mixed tank is a reduced storage equation. It instantaneously
redistributes water after each step. For the weir branch its exact depth
satisfies h(t)^(-1/2) = h(0)^(-1/2) + Cw L sqrt(2g) t/(2 S), where S is
reservoir area. The orifice branch instead satisfies sqrt(h(t)) =
sqrt(h(0)) − Co A sqrt(2g) t/(2 S) while wet. The respective depth ranges
keep the forced branch and the cap inactive throughout both controls.
The independent manufactured head check integrates an affine field exactly on
the same rectangle. It measures the discretization of the represented head,
without evolving surface flow.

The spatial check answers a different question. The inlet interacts with
locally evolving shallow-water depth and the numerical support in ANUGA.
Retain decreasing, flat or increasing changes as measured. A positive
three-mesh order would apply to this isolated experiment only. The established
pilot result remains mesh-sensitive, with its earlier inlet-capture
order of approximately −1.04.
[Prior pilot study](../../benchmarks/reports/anuga-pilot-refinement-2026-11-29.json)

## Reproduce

The reduced verification runs with the Python standard library:

    python3 -m benchmarks.anuga.verify_inlet_exchange

Use the existing hashed Linux x86_64 CPython 3.12 solver lock for spatial
verification:

    python -m benchmarks.anuga.verify_inlet_exchange --anuga

The report holds analytical metrics, case settings, geometry, checks and
result fingerprints. The optional ANUGA sweep includes the three spatial
refinements, the timestep comparison, dry and blocked cases, and
a refinement-2 repeat. A missing ANUGA installation cannot satisfy those
gates. The published pilot model and result files retain their established
inputs, producer and case identities.

## Paired timestep follow-up

The first hosted study measured a larger capture change under half the
timestep cap at refinement 2 than either of its successive mesh changes.
The follow-up holds the physical case and original tolerances fixed and
repeats both previously declared caps at every mesh. The report gives both
sequences of mesh changes and each same-mesh timestep change. It tests
whether the temporal changes are smaller than the smallest measured mesh
change. This diagnostic concerns resolution sensitivity within this fixture.
Even when it holds, pilot-scale model convergence remains a separate question.
