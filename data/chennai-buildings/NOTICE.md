# Chennai building footprint reference layer

The extracted building database and its OSM object references in this directory are © OpenStreetMap contributors and available under the Open Database License 1.0. Individual database contents are available under the Database Contents License. The editable GeoJSON, version lock, and extraction code are included. Preserve attribution and the applicable license notices when redistributing derived data. [OpenStreetMap copyright](https://www.openstreetmap.org/copyright) · [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/) · [Database Contents License](https://opendatacommons.org/licenses/dbcl/1-0/)

The source is the OpenStreetMap API 0.6 bounding-box response acquired on 29 November 2026 at 11:22:51 UTC for the same working window as the street layer. [Exact API request](https://api.openstreetmap.org/api/0.6/map?bbox=80.2638,13.0738,80.2662,13.0762)

The layer contains 51 closed `building=*` ways as 2D longitude/latitude polygons. Footprints are kept whole, including those that cross the window edge, because clipping an outline would invent geometry. Surface buildings at layer 0 or 1 are kept; features under construction are excluded. Coordinates are rounded to seven decimal places; that precision does not establish survey accuracy. Properties are the way ID and version, the `building` value, a public name where supplied, a numeric `height` tag where present (none at capture) and the raw `building:levels` tag as `building_levels_tag` (two features). Heights are **not** estimated from levels, and the browser does not extrude footprints without an explicit height.

Survey date, completeness and positional accuracy are unknown. OSM coverage is community-mapped: an unmapped building is not evidence that no building exists.

To reconstruct the distributed file from the recorded object versions, run the following from the repository root with Python 3 and network access:

```sh
python3 scripts/build-pilot-buildings.py --replay --output-dir /tmp/chennai-buildings-replay
cmp data/chennai-buildings/pantheon-buildings.geojson /tmp/chennai-buildings-replay/pantheon-buildings.geojson
```

The browser verifies the byte fingerprint before review and records a session-display attestation. After attestation the footprints are visual context and first-person street collision obstacles. Their reference-only declaration excludes them from excavation screening, water exposure and every calculation.
