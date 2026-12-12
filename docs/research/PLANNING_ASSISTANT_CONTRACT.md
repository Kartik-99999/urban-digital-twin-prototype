# Planning assistant interface

The planning panel runs a deterministic local interpreter. The browser turns a
supported command into a draft using [the version 1 contract](../schemas/planning-intent.schema.json).
The application validates and resolves each draft, and a separate confirmation
authorizes the exact reviewed experiment. Each experiment uses the original
synthetic inlet network as its baseline.

## Commands

- Choose a total rainfall in millimetres, duration in minutes or hours and a
  pattern of uniform, early burst, mid-event peak or late burst.
- Compare one to three alternatives separated by “or”. Add one synthetic inlet
  using local east and north in metres and nominal capacity in m³/s, or reduce
  a supported synthetic inlet group by 50% or 100%.
- The command “Simulate 120 mm of rainfall over three hours and compare
  alternative drainage locations” asks for the missing pattern and
  alternatives. The example button explicitly fills a complete command.
- For the verified precomputed path, use “Simulate 150 mm of uniform rainfall
  over three hours and compare blocking central-crossing.” The baseline and
  blocked alternative match the committed ANUGA catalogue.
- For a new computation, run the existing opt-in loopback solver and open the
  app with the documented solver query parameter. The planning panel uses the
  same local-only origin and byte-verification protocol as the rainfall panel.

## Review and execution

Application code rejects unknown or out-of-bounds inputs, resolves the named
synthetic inlet group, shows the actual resolved inlet coordinates and
capacities with the affected cells and case identities, and asks for approval.
The confirmation is single-use and bound to the exact immutable review and
baseline identity. A command edit, closure before results, or stale baseline
invalidates the browser's authorization. The application retains authority
over the solver endpoint and the serialized cases.

One baseline and up to three alternatives execute sequentially. Cases with
equivalent cell-level inlet capacities are rejected during review. The browser
observation window is twenty minutes. The solver service applies its existing
queue, cache, execution and request limits. Stopping observation can leave
submitted solver work running. Approved cases use a matching verified
catalogue result first, then the explicitly configured loopback service.
An unavailable case retains a reason. Only verified, compatible results yield
comparison metrics.

## Results

The report shows producer, source, run and case IDs, result digest, reporting
threshold, saved frame times and deterministic metrics. Depth at the fixed
local probe E −4 m, N −76 m comes from the final saved frame. The Pareto
comparison minimizes final storage, area at the reporting threshold and
depth at the fixed probe across the reviewed set at the tested refinement.
The export retains review inputs, result references and digests, model
settings, verification checks, provenance and comparison rows. The water
field preview uses the existing renderer and temporary map state.

The experiment uses synthetic geometry and uncalibrated inputs. Building
proposals remain visual-only. The live service uses cell capacity sinks at
refinement 2. The existing mesh-sensitivity finding remains relevant to
inlet capture and the scope of the Pareto comparison. The planning release
uses a local deterministic interpreter without a configured external provider.
