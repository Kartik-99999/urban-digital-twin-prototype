# Visual building edit workspaces

Open **Future** (key **5**) to select a synthetic building on the map or
from the keyboard-accessible list. Height changes preview immediately.
**Commit height** records an edit. **Cancel preview** restores the
committed height. **Undo**, **Redo**, **Reset to baseline**, **Fork branch**
and the branch picker operate on the independent proposal. **Show baseline**
compares the original geometry at the same camera position.

**Construct building** accepts a ground click in Cesium or canvas, or precise
local coordinates. Set the width, length, counterclockwise rotation and height.
The preview distinguishes accepted geometry from bounded invalid placement.
Commit selects the new building for inspection and height editing. Cancel,
undo, redo, branch switches and comparison update the displayed geometry
directly. Construction geometry appears in Future. Street exploration uses
the original presentation colliders.

Select an active synthetic or proposed building and choose **Preview demolition**.
The target solid disappears and a coral outline marks its former volume.
**Cancel demolition** restores the applied proposal. **Commit demolition**
removes the asset from both the map and the building picker on that branch.
**Undo** restores its asset ID, footprint, rotation and then-committed height.
**Redo** reapplies the removal. **Show baseline** displays the immutable
original at the same camera position. Future cancels an open preview on exit.

## Construction geometry

The rectangular construction payload has exactly `eastM`, `northM`,
`widthM`, `lengthM`, `rotationDeg` and `heightM`. Positions are offsets in
metres from the pilot WGS 84 ENU anchor at 80.265° E, 13.075° N. The floor lies
at local Up = 0. At 0°, width runs east and length runs north. Positive rotation
is counterclockwise about Up. Metre fields use centimetres and rotation uses
centidegrees from 0 to 359.99°. Height is 4–60 m and footprint dimensions are
0.01–256 m. Every rotated corner must lie inside the ±128 m study square.

Placement tests all candidate and occupied rectangle axes against active
synthetic buildings and proposals at the current replay position. A committed
demolition frees its footprint for replacement construction. Edge and
corner contact are accepted, with a 1 µm numerical tolerance for both
intersection and containment. Overlap errors identify the conflicting asset.
The mapped geographical context and roads are reference layers outside these
building-footprint checks. The checks establish geometric placement only.
Municipal permission, regulatory compliance and structural safety are outside
the scope of the editor.

## Immutable baseline and replay

`VisualEditHistory` detaches and freezes the original synthetic
footprints, including their local WGS 84 ENU coordinates and dimensions.
The eligible registry uses `synthetic-building-<zero-based index>`.
Height proposals keep the rectangular footprint and site location.
They accept 4–60 metres, rounded to centimetres. Baseline footprints must
be finite and inside the synthetic study boundary.

The active branch has a command array and applied cursor. Undo/redo
move the cursor. Reset rewinds the current branch while retaining its redo
history. A new edit on a rewound branch replaces its unapplied suffix.
A fork copies the applied prefix and records the parent branch and fork
head. Subsequent source and fork mutations are independent. Cancel, mode
exit and camera comparison affect presentation only.

Each accepted `set-building-height` command records schema version,
branch-scoped command ID, asset ID, expected previous height, new height,
`classification: "synthetic"` and `modelImpact: "visual-only"`. Replay
checks the expected previous height. Imports also check command identity
and inherited lineage, including ancestors' fork cutoffs and each branch's
redo suffix. Construction records a schema-2 `construct-building` command with the
same branch-scoped ID structure, a derived `proposed-building-<branch>-<sequence>`
asset ID, the canonical geometry, `classification: "proposed"` and
`modelImpact: "visual-only"`. Height changes on an existing proposal use
schema 2 and the proposed classification. The renderer receives proposals,
height overrides and the bounded draft separately from the original assets.
Undo removes a construction from the applied prefix. Redo restores the same
identifier and dimensions. Each command is checked against the state at its
original position, including in redo tails.

A schema-3 `demolish-building` command has exactly `id`, `schemaVersion`,
`type`, `assetId`, `previousGeometry`, `classification` and `modelImpact`.
The ID follows the existing branch sequence. Classification is `synthetic`
for an original and `proposed` for a construction. Model impact is
`visual-only`. `previousGeometry` has the six construction geometry fields.
For an original, it records the baseline ENU footprint with 0° rotation and
the height at that command position. For a proposal, it records the
construction footprint and rotation with the height at that position. Replay
requires an active target and exact geometry agreement before removal. Undo
replays the earlier prefix, including any height edit applied before removal.

## Local save and portable exchange

`Save locally` writes one explicit checkpoint to browser storage for this
origin. `Restore local` validates and replays that checkpoint before
replacing the working workspace. Other branches and their redo positions
are part of the same checkpoint. `Export edits` and `Import edits` use the
same exchange format. Editing previews, camera state, and simulation
results are outside the exported workspace.

The JSON object has exactly `format`, `version`, `baselineFingerprint`,
`activeBranchId`, `branches`, and `fingerprint`. The format tag is
`urban-digital-twin-visual-edits`. Version **1** keeps its exact height-only
schema and remains importable and exportable. The format upgrades to version
**2** when any branch contains a construction or proposed-building height
command, including an unapplied command. It upgrades to version **3** when
demolition appears anywhere in a retained branch history. Export uses the
highest schema version actually present. Legacy commands retain their
original IDs and schemas 1 or 2 in mixed workspaces. Import validates each
artifact in its declared version and restores the same branch cursors and
lineage. No conversion of legacy commands or baseline fingerprint is needed.
The separate baseline
digest includes the eligible synthetic asset registry, coordinate frame, anchor
and study extent. A canonical SHA‑256 covers the remaining payload.
The digest detects mismatches and corruption. It carries no author
authentication.

Limits are eight branches, forty commands per branch, forty-eight
characters per branch name, and 256 Ki characters per artifact.
Unsupported versions or changed baseline digests are rejected atomically.
Rainfall and drainage continue to use their existing
version-1 scenario bundles and IndexedDB history.

## Scientific boundary

Future hides the numerical timeline and shows that proposal impacts are
unevaluated. Water, excavation and street collision use the original
synthetic geometry. The paired ANUGA regression checks the same run,
frame, and exact cell probe before and after a visual edit. OSM/Overture
reference data and the sourced Copernicus relief are independent. The
existing result contract and physics-only case keys remain the interface
to Astra.

A future physical intervention needs an approved, versioned adapter. Its inputs
must identify the baseline, applied branch head, source classification and local
footprints. Its outputs must declare the validated obstruction class, any justified
permeability and land-cover changes, the CRS/datum and the solver mesh or grid
transformation. Hash approved physical inputs, source versions and adapter version
into the physics identity. Invalidate incompatible results, run the appropriate
solver and follow the existing simulation result contract before displaying
proposal consequences. The current visual workspace supplies no adapter output.
