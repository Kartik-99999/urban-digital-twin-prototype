# Chennai street reference layer

The extracted street database and its OSM object references in this directory are © OpenStreetMap contributors and available under the Open Database License 1.0. Individual database contents are available under the Database Contents License. The editable GeoJSON, version lock, and extraction code are included. Preserve attribution and the applicable license notices when redistributing derived data. [OpenStreetMap copyright](https://www.openstreetmap.org/copyright) · [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/) · [Database Contents License](https://opendatacommons.org/licenses/dbcl/1-0/)

The source is the OpenStreetMap API 0.6 bounding-box response acquired on 28 November 2026 at 06:58:11 UTC. It describes community-mapped roads around Pantheon Road and Langs Garden Road in Chennai. Survey date, legal access, completeness and positional accuracy are unknown. The bounding box is the project's working window and carries no administrative or catchment designation. [Source map](https://www.openstreetmap.org/#map=18/13.075/80.265) · [Exact API request](https://api.openstreetmap.org/api/0.6/map?bbox=80.2638,13.0738,80.2662,13.0762)

The layer contains 20 ways as 2D longitude/latitude centerlines. The builder filters road classes and access tags, keeps surface features and clips segments to the working window. The map endpoint selects ways by nodes inside its bounds and may omit crossings with both endpoints outside. Coordinates are rounded to seven decimal places for repeatable encoding. Decimal precision does not establish survey accuracy. Way IDs, version numbers, public road names where supplied and road class are the only feature properties. The source lock records the versions of ways and all referenced nodes, including outside vertices needed to calculate clipping intersections. No raster service is involved.

To reconstruct the distributed file from the recorded object versions, run the following from the repository root with Python 3 and network access.

```sh
python3 scripts/build-pilot-streets.py --replay --output-dir /tmp/chennai-replay
cmp data/chennai-streets/pantheon-roads.geojson /tmp/chennai-replay/pantheon-roads.geojson
```

Replay issues batched requests to OSM's versioned way and node endpoints, then checks the complete output against the SHA-256 in the lock. Pinning node versions matters because a contributor can move a node without changing the way version. If an upstream version becomes unavailable, replay fails. The distributed GeoJSON remains usable offline.

To inspect a future snapshot, run the following into a separate directory. Capture makes one fixed-area map request. An intentional update requires reviewing the features and license, replacing the file and lock together, and updating the loader's fingerprint and acquisition note. The raw API response may contain unrelated OSM features and editor metadata and stays outside the distributable snapshot.

```sh
python3 scripts/build-pilot-streets.py --capture --output-dir /tmp/chennai-candidate
```

The browser verifies the byte fingerprint before review and records the existing session-display attestation. The layer can be shown, searched, hidden and removed. Its reference-only declaration excludes these roads from synthetic water exposure and excavation screening.
