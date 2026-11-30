# Codex: start here

Do not re-audit the repository and do not write another roadmap. `AGENTS.md` has the rules, `docs/HANDOVER.md` the verified state, and `docs/BACKLOG.md` the queue. Start implementing.

## Step 0 (about half a day): close P0 findings FIX-1 to FIX-10

They are small, verified and listed with files and acceptance criteria in `docs/BACKLOG.md`. Do them as separate commits on one branch, each with its regression test shown red first.

## Milestone 1: on-demand ANUGA for any scenario the user edits

Today only three precomputed cases have ANUGA results, so any other rainfall or drainage edit falls back to the screening model. Live solving is the gate for every later goal (coupling, editing, real terrain), and every piece it needs already exists and is tested.

### Build
1. **Service** (`services/solver/server.py`, Python standard library only):
   - `POST /cases` takes a case JSON in exactly the format `scripts/export-pilot-solver-cases.mjs` writes. Validate it, recompute `solverCaseKey`, and reject it on a mismatch.
   - Run `benchmarks/anuga/pilot_surface.py <case> <report> --refinement 2 --result <result>` in a worker with a timeout and one job at a time.
   - `GET /cases/<key>` returns status, progress and the result bytes with their SHA-256.
   - Bind to 127.0.0.1 only. Keep a cache directory outside git, keyed by `solverCaseKey`.
2. **Case export in the browser**: factor the case construction used by `src/pilot-solver-cases.js` into a function that turns any current run manifest and grid into a case, sharing code rather than duplicating it.
3. **Browser client** (`src/solver-results.js`, `src/app.js` `matchSolverResults`): when no catalogue entry matches and a solver service is configured (`?solver=http://127.0.0.1:8787`), submit the case, show progress in `#reportSolver`, then verify the returned bytes with `parseVerifiedSolverPayload` against an entry built from the service's SHA-256 and size. Use the same `createSolverRenderResult` and `createSolverRunRecord`. Label these results "ANUGA 2D · computed on demand" and catalogued ones "precomputed".
4. **No service configured**: behaviour is unchanged (screening fallback with the no-match message).

### Acceptance
- A 120 mm storm, which matches no catalogued case, yields an ANUGA result in the app, with ledger closure and all eight checks shown.
- Re-running the same inputs uses the cache, with no second solve.
- A tampered or mismatched result is refused exactly as catalogued results are.
- Every label names the producer and "on demand" vs "precomputed".

### Tests
- Python unit tests for case validation, key mismatch refusal and the cache.
- `node:test` for the case builder: parity with `buildPilotSolverCases` on the three catalogued cases (identical bytes).
- A Playwright journey with a stub service (`page.route`) for submit → progress → verified result, plus a tampered-response refusal.
- One manual end-to-end run with real ANUGA, recorded in `docs/research/DEVELOPMENT_PROGRESS.md` with timings.

### Then
Do SIM-2 (a mesh-independent inlet law, so capture converges), then CPL-1 (pilot SWMM network), as `docs/BACKLOG.md` orders them. In parallel, and only after the owner approves the Google key, GEO-2 and REN-1 for the visual quality bar.
