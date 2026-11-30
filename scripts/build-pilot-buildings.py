"""Capture the OSM building footprints of the pilot window, or rebuild the exact pinned versions.

Footprints are kept whole: a building crossing the window edge is not clipped,
because cutting an outline would invent geometry. Heights are copied only from
explicit numeric `height` tags; no height is estimated from `building:levels`.
"""
import argparse
import json
from pathlib import Path
import re

import sys

# Isolated mode (python -I) leaves the script directory off sys.path.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from osm_pilot import BBOX, MAP_URL, digest, parse_xml, read_map_capture, serialize, versioned_objects

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data/chennai-buildings"
LAYER_FILE = "pantheon-buildings.geojson"
LOCK_FILE = "osm-versions.json"
METRES = re.compile(r"^[0-9]+(\.[0-9]+)?$")
LEVELS = re.compile(r"^[0-9]+$")


def selected(tags):
    building = tags.get("building")
    if not building or building == "no":
        return False
    if tags.get("location", "surface") not in {"surface", "overground"} or tags.get("layer", "0").lstrip("+") not in {"0", "1"}:
        return False
    return "construction" not in tags and tags.get("building") != "construction"


def build(ways, nodes):
    features, way_versions, node_versions = [], {}, {}
    for way_id in sorted(ways, key=int):
        way = ways[way_id]
        tags = {tag.attrib["k"]: tag.attrib["v"] for tag in way.findall("tag")}
        if not selected(tags):
            continue
        refs = [n.attrib["ref"] for n in way.findall("nd")]
        if len(refs) < 4 or refs[0] != refs[-1]:
            continue  # only closed rings describe a footprint
        ring = [[round(float(nodes[r].attrib["lon"]), 7), round(float(nodes[r].attrib["lat"]), 7)] for r in refs]
        way_versions[way_id] = int(way.attrib["version"])
        node_versions.update((r, int(nodes[r].attrib["version"])) for r in refs)
        properties = {"osm_way": int(way_id), "osm_version": way_versions[way_id], "building": tags["building"]}
        if tags.get("name"):
            properties["name"] = tags["name"]
        if METRES.match(tags.get("height", "")):
            properties["height"] = tags["height"]
        if LEVELS.match(tags.get("building:levels", "")):
            properties["building_levels_tag"] = int(tags["building:levels"])
        features.append({"type": "Feature", "id": f"way/{way_id}", "properties": properties,
                         "geometry": {"type": "Polygon", "coordinates": [ring]}})
    if not features:
        raise ValueError("No eligible building footprint intersected the pilot")
    collection = {"type": "FeatureCollection", "contentClass": "geographic-reference-only",
                  "attribution": "© OpenStreetMap contributors",
                  "license": "https://opendatacommons.org/licenses/odbl/1-0/", "features": features}
    return serialize(collection), way_versions, node_versions


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--capture", action="store_true", help="query the current pilot bounding box once")
    mode.add_argument("--input-map", type=Path, help="use an existing map API XML response for capture")
    mode.add_argument("--replay", action="store_true", help="request the object versions recorded in the lock")
    parser.add_argument("--lock", type=Path, default=DATA / LOCK_FILE)
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--retrieved-at", help="UTC acquisition timestamp required for a previously downloaded map")
    args = parser.parse_args()
    if args.replay:
        lock = json.loads(args.lock.read_bytes())
        if lock["bbox"] != list(BBOX) or lock["source"] != MAP_URL:
            raise ValueError("Lock belongs to another study extent")
        ways = versioned_objects("way", lock["ways"])
        nodes = versioned_objects("node", lock["nodes"])
        layer, way_pins, node_pins = build(ways, nodes)
        if digest(layer) != lock["layerSha256"] or (way_pins, node_pins) != (lock["ways"], lock["nodes"]):
            raise ValueError("Reconstructed layer differs from the pinned extract")
    else:
        data, retrieved = read_map_capture(args)
        xml = parse_xml(data)
        ways = {x.attrib["id"]: x for x in xml.findall("way")}
        nodes = {x.attrib["id"]: x for x in xml.findall("node")}
        layer, way_pins, node_pins = build(ways, nodes)
        lock = {"format": "chennai-osm-buildings/1", "source": MAP_URL, "bbox": BBOX, "retrievedAt": retrieved,
                "mapResponseSha256": digest(data), "layerSha256": digest(layer), "ways": way_pins, "nodes": node_pins}
    args.output_dir.mkdir(parents=True, exist_ok=True)
    (args.output_dir / LAYER_FILE).write_bytes(layer)
    if not args.replay:
        (args.output_dir / LOCK_FILE).write_text(json.dumps(lock, indent=2) + "\n", encoding="utf-8")
    print(f"{len(lock['ways'])} building footprints from {len(lock['nodes'])} pinned nodes; SHA-256 {digest(layer)}")


if __name__ == "__main__":
    main()
