# Engineering checks

The Engineering checks workflow runs for pull requests, pushes to main and manual dispatches. The jobs read repository contents with a read-only token. They exercise synthetic fixtures. The browser and analytical jobs retain their output for 14 days.

| Job | What it checks |
| --- | --- |
| Node regression | Runs the repository's `npm test` on 18.20.8, 22.22.0 and 24.11.1. Node 18 needs `NODE_OPTIONS=--experimental-global-webcrypto` for the browser-compatible SHA-256 implementation. |
| Verification | Checks tracked JavaScript, Python and shell syntax, runs ShellCheck, discovers Python regression tests, compiles every Draft 2020-12 schema and validates actual baseline and branched exports. The analytical artifact records the result, error stream, commit and Node version. |
| Browser | Uses the separate `e2e` lockfile, a pinned Cesium package and Playwright Chromium. Journey screenshots and measurements are uploaded from `e2e/test-results`. |
| Scientific (pilot) | `scientific.yml` job `pilot-surface` installs the hashed ANUGA lock, recomputes each catalogued pilot case on Linux and compares it with the committed browser result (5 mm per cell, 1 m³ storage and capture). |
| Document intake | Generates a synthetic PDF on macOS 15 and exercises PDFKit extraction, source fingerprints, authorization and output protection. The existing smoke script reports a specific Vision model-cache permission failure as an OCR skip. |

To reproduce the verification job from the repository root on Linux, install Node 22.22.0, Python 3.12 and ShellCheck, then run:

```sh
bash ci/check-syntax.sh
python3 -m unittest discover -s tests -p 'test_*.py'
npm ci --prefix ci --ignore-scripts
npm test --prefix ci
npm test
npm run --silent benchmark > analytical.json
```

The schema validator registers contracts by their declared identifiers and resolves references from this local registry. It exercises the application's export and graph producers. The benchmark JSON carries each scientific check's acceptance conditions and limitations. Hosted execution status is available on the repository's Actions tab after GitHub schedules a run.
