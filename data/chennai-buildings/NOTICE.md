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

## Building evidence sidecar

The captured evidence dated 3 December 2026 combines the OpenStreetMap Map API 0.6 with the Overture Maps Foundation Buildings release `2026-11-18.0`. The exact-window Overture records identify OpenStreetMap contributors (51 records), Google Open Buildings (43 records), and Microsoft Global ML Building Footprints (8 records) as the original geometry inputs. OpenStreetMap and Microsoft's input are available under ODbL 1.0. Google Open Buildings is attributed under CC BY 4.0 for this release. The Overture Buildings database and the combined pilot evidence are distributed under ODbL 1.0. Google's open dataset enters through Overture's licensed release and is separate from the Google Maps Platform. [Overture Buildings attributions](https://docs.overturemaps.org/attribution/#buildings) · [Google Open Buildings](https://sites.research.google/gr/open-buildings/) · [Microsoft Global ML Building Footprints](https://github.com/microsoft/GlobalMLBuildingFootprints)

Of the 51 pinned target outlines, all have confident footprint associations and all have unknown metric heights. Two OSM floor counts carry their own source records. The wider extent also produced zero reported OSM or Overture metric heights. The sidecar and source extract preserve provider identifiers and acquisition metadata. Spatial matching uses a local WGS 84 tangent plane and overlap thresholds. An association result establishes candidate identity and provides no survey verification.

Replay with Python and the pinned geometry library:

```sh
python3 -m pip install -r scripts/requirements-geography.txt
python3 -I scripts/build-pilot-building-evidence.py --replay --output-dir /tmp/chennai-height-replay
cmp data/chennai-buildings/pantheon-building-evidence.json /tmp/chennai-height-replay/pantheon-building-evidence.json
```

For a new, separately reviewable capture, install `overturemaps==2.1.1` on Python 3.11+ and substitute `--capture` with a fresh output directory. The bounded OSM query is live and can change. The Overture release remains pinned. Replay uses the distributed source extract and performs no network requests.
