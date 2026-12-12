# Camera bookmarks

Open **Camera bookmarks** in the aerial scene controls. Name the current view and choose its context. A bookmark restores its Cesium camera position and orientation. When a bookmark refers to a verified solver result, it also restores the exact saved Water frame.

| Context | Required when saving | Required when restoring |
|---|---|---|
| Original city | Surface mode | Aerial 3D view. Restore opens Surface mode. |
| Alternative proposal | A committed branch displayed in Future, with previews cleared | The same workspace fingerprint and branch already displayed in Future. |
| Drainage intervention | A verified intervention in Water with a recorded baseline reference | The same verified active result and saved frame. |
| Flood observation | A verified solver result displayed in Water | The same verified active result and saved frame. |
| Road exposure | A verified solver result in Water and a declared depth threshold | The same verified active result and saved frame. The threshold travels as reference metadata. Configure a road analysis separately. |

The browser stores up to twelve viewpoints for this site. **Export JSON** makes the collection portable. **Import JSON** adds entries only if the combined collection is valid, fits the limit and has unique identifiers. The 390 px canvas fallback supports the list and JSON exchange. Aerial capture and restore require Cesium 3D.

## Version 1 contract

`urban-presentation-bookmarks` v1 contains `bookmarks`, an array of `urban-presentation-bookmark` v1 records. Each record has a unique `id`, a plain `label` of at most 80 characters, a `context` with a `kind` and the required reference fields, and a `camera`. Import accepts up to 48 KiB of UTF-8 JSON.

| Field | Validation |
|---|---|
| `longitudeDeg`, `latitudeDeg` | WGS 84 degrees. The eye’s projection onto the ellipsoid must be within 2 km of the Chennai pilot anchor. |
| `ellipsoidHeightM` | 130–6,000 m above the WGS 84 ellipsoid. |
| `headingDeg`, `pitchDeg`, `rollDeg` | Finite degrees. Heading 0–360, pitch −90–0 and roll −180–180. Export canonicalizes equivalent endpoints. |
| `workspaceSha256`, `branchId` | Fingerprint of the exported visual workspace and the active branch identity. Both must match. |
| `runId`, `resultSha256`, `frameTimeSeconds` | Existing verified ANUGA run identity, its full result fingerprint and a saved 300-second frame through 12 hours. |
| `thresholdM` | Finite nonnegative road exposure threshold in metres. |

The JSON stores only presentation data and context references. Load result bytes and visual workspaces separately through their usual controls. Saving or restoring a view leaves model inputs and physics case identity intact. Restore uses results already available in the scene.

## Verification

`node --test tests/presentation-bookmarks.test.mjs` covers the five context shapes, malformed poses and envelopes, Cesium orientation arguments and exact result/frame resolution against verified catalogue data. A Node check using the pinned Cesium 1.147 `Camera` also round-tripped all six pose components. `e2e/presentation-bookmarks.spec.mjs` covers keyboard restore, verified frame restoration and JSON exchange at 390 px. In the managed macOS sandbox, the Playwright journeys were discovered, but loopback binding and Chromium startup were denied.

The presentation-only branch passed 309 Node tests and both production
three-case integrity checks before it was published. The verified-result
reference and new bookmark files are kept separate from scenario replay
bundles. Hosted Chromium verification covers the normal entry points.
