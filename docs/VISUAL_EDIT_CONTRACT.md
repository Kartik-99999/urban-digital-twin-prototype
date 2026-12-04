# Visual building edit workspace v1

Open **Future** (key **5**) to select a synthetic building on the map or
from the keyboard-accessible list. Height changes preview immediately.
**Commit height** records an edit. **Cancel preview** restores the
committed height. **Undo**, **Redo**, **Reset to baseline**, **Fork branch**
and the branch picker operate on the independent proposal. **Show baseline**
compares the original geometry at the same camera position.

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
redo suffix. The renderer receives only a height map and optional preview.

## Local save and portable exchange

`Save locally` writes one explicit checkpoint to browser storage for this
origin. `Restore local` validates and replays that checkpoint before
replacing the working workspace. Other branches and their redo positions
are part of the same checkpoint. `Export edits` and `Import edits` use the
same exchange format. Editing previews, camera state, and simulation
results are outside the exported workspace.

The JSON object has exactly `format`, `version`, `baselineFingerprint`,
`activeBranchId`, `branches`, and `fingerprint`. The format tag is
`urban-digital-twin-visual-edits`, version **1**. The separate baseline
digest includes the eligible synthetic asset registry, coordinate frame, anchor
and study extent. A canonical SHA‑256 covers the remaining payload.
The digest detects mismatches and corruption. It carries no author
authentication.

Limits are eight branches, forty commands per branch, forty-eight
characters per branch name, and 256 Ki characters per artifact.
Unsupported versions or changed baseline digests are rejected atomically.
Migration for a future schema must explicitly convert both lineage and
replay semantics. Rainfall and drainage continue to use their existing
version-1 scenario bundles and IndexedDB history.

## Scientific boundary

Future hides the numerical timeline and shows that proposal impacts are
unevaluated. Water, excavation and street collision use the original
synthetic geometry. The paired ANUGA regression checks the same run,
frame, and exact cell probe before and after a visual edit. OSM/Overture
reference data and the sourced Copernicus relief are independent. The
existing result contract and physics-only case keys remain the interface
to Astra.

Supporting a future physical intervention requires a versioned geometry
adapter and explicit model approval. Compute a new physics identity for
changed inputs, reject stale outputs and verify the new run before showing
consequences for the proposal.
