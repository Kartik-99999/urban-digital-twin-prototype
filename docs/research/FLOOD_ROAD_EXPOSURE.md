# Bounded flood-to-road exposure

The pilot overlays a saved, verified synthetic ANUGA depth field on the
bundled Chennai road centreline extract. The source is © OpenStreetMap
contributors under the Open Database License 1.0. Each result retains the
source digest, licence, way identifiers and versions. [Source notice](../../data/chennai-streets/NOTICE.md)

The calculation converts the pinned CRS84 lines into the existing WGS 84
local ENU frame and clips each source segment to the solver's 256 m
square. It splits the clipped line at grid boundaries, samples the mean
depth of each crossed 8 m cell at an interior point, and records each
sample's line length. Coincident grid crossings within 10⁻¹² of the line
parameter count once. A line that touches a cell only at a point supplies
no sample there. On a grid line, the existing field sampler determines
which cell supplies the value. Outside portions remain unevaluated.

Two supplied segments connect when they share an exact source vertex.
The extract does not carry full OSM node topology or restrictions.
Matching vertices define this illustration's undirected graph. Distinct
cut points and geometric crossings without a shared supplied vertex stay
separate. Dijkstra's algorithm compares the shortest geometric route
within the modelled graph before and after excluding any segment that
crosses a cell whose depth is strictly above the declared threshold.
Stable node and edge ordering settles exact ties. Unknown endpoints and
known vertices outside modelled coverage return distinct states.

## Reproduced example

The baseline catalogue storm applied synthetic 150 mm uniform rainfall
over three hours. At saved frame 36 and an illustrative 0.20 m threshold,
the extract yielded 85 fully covered segments, 10 partly covered segments
and seven segments outside the model. Three modelled segments were
excluded. About 1,425.42 m of centreline was evaluated, with 48.15 m outside
modelled coverage.

From the clipped endpoint `b:way/1177893279:2:start` to
`v:80.2649227,13.0745248`, the baseline geometric route measured
286.824 m. The threshold-constrained route measured 344.751 m.
The separate endpoint `v:80.2644322,13.074555` was reachable in the
baseline graph but disconnected after exclusion. The depth source is the
catalogue's verified ANUGA 4.2.0 refinement-2 baseline, result digest
`sha256:9ce7f222848ac8c9681be53f974fecfa103bad4ccacd3d44e56d3f68d196e3fa`.
[Committed catalogue](../../data/solver-results/anuga-pilot/catalog.json)

These are geometric distances and connectivity in a bounded illustration.
The overlay cannot establish real road closures, safe travel, travel times,
or vehicle behaviour. Road geometry remains separate from solver inputs.

```sh
node --test tests/flood-road-exposure.test.mjs
```

The scenario summary exposes the comparison after the ANUGA producer is
selected and verified. Choose a saved frame and an exclusion threshold,
build the bounded road graph, and select the two supported points. The
report displays source attribution, elapsed model time, result fingerprint,
coverage counts and geometric distances. The diagram shows the original
and depth-filtered paths with excluded covered edges. Changing the source
run, frame or threshold clears the previous comparison.
