"""Capture a bounded OSM street extract, or rebuild the exact pinned object versions."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
from urllib.request import Request, urlopen
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data/chennai-streets"
BBOX = (80.2638, 13.0738, 80.2662, 13.0762)  # west, south, east, north
API = "https://api.openstreetmap.org/api/0.6/"
MAP_URL = API + "map?bbox=" + ",".join(map(str, BBOX))
ROADS = {"primary", "secondary", "tertiary", "residential", "living_street",
         "unclassified", "primary_link", "secondary_link", "tertiary_link"}
MAX_BYTES = 4_000_000
LAYER_FILE = "pantheon-roads.geojson"
LOCK_FILE = "osm-versions.json"


def fetch(url):
    req = Request(url, headers={"User-Agent": "urban-digital-twin-prototype/0.1 (bounded OSM pilot extract)"})
    with urlopen(req, timeout=30) as response:
        data = response.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("OSM response exceeds this pilot's 4 MB limit")
    return data


def digest(data):
    return hashlib.sha256(data).hexdigest()


def serialize(data):
    return (json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n").encode()


def selected(tags):
    if tags.get("highway") not in ROADS:
        return False
    if any(tags.get(k, "no") != "no" for k in ("area", "bridge", "covered", "tunnel", "indoor", "construction")):
        return False
    if tags.get("location", "surface") != "surface" or tags.get("layer", "0") != "0":
        return False
    access_keys = ("access", "vehicle", "motor_vehicle", "motorcar")
    return all(key + ":conditional" not in tags and tags.get(key, "yes") in {"yes", "designated", "permissive"}
               for key in access_keys)


def clip(a, b):
    # Liang–Barsky interval on the original segment. A point touch has no road length.
    left, bottom, right, top = BBOX
    enter, leave = 0.0, 1.0
    for start, finish, low, high in zip(a, b, (left, bottom), (right, top)):
        delta = finish - start
        if delta == 0:
            if not low <= start <= high:
                return None
            continue
        limits = sorted(((low - start) / delta, (high - start) / delta))
        enter, leave = max(enter, limits[0]), min(leave, limits[1])
        if enter >= leave:
            return None
    endpoints = [[round(start + t * (end - start), 7) for start, end in zip(a, b)] for t in (enter, leave)]
    return endpoints if endpoints[0] != endpoints[1] else None


def build(ways, nodes):
    features, way_versions, node_versions = [], {}, {}
    for way_id in sorted(ways, key=int):
        way = ways[way_id]
        tags = {tag.attrib["k"]: tag.attrib["v"] for tag in way.findall("tag")}
        if not selected(tags):
            continue
        refs = [n.attrib["ref"] for n in way.findall("nd")]
        line = [(float(nodes[r].attrib["lon"]), float(nodes[r].attrib["lat"])) for r in refs]
        parts = []
        previous_index = None
        for index, (a, b) in enumerate(zip(line, line[1:])):
            segment = clip(a, b)
            if segment:
                if previous_index == index - 1 and parts and parts[-1][-1] == segment[0]:
                    parts[-1].append(segment[1])
                else:
                    parts.append(segment)
                previous_index = index
        if not parts:
            continue
        way_versions[way_id] = int(way.attrib["version"])
        node_versions.update((r, int(nodes[r].attrib["version"])) for r in refs)
        geometry = ({"type": "LineString", "coordinates": parts[0]} if len(parts) == 1 else
                    {"type": "MultiLineString", "coordinates": parts})
        properties = {"osm_way": int(way_id), "osm_version": way_versions[way_id], "highway": tags["highway"]}
        if tags.get("name"):
            properties["name"] = tags["name"]
        features.append({"type": "Feature", "id": f"way/{way_id}", "properties": properties, "geometry": geometry})
    if not features:
        raise ValueError("No eligible street geometry intersected the pilot")
    collection = {"type": "FeatureCollection", "contentClass": "geographic-reference-only",
                  "attribution": "© OpenStreetMap contributors",
                  "license": "https://opendatacommons.org/licenses/odbl/1-0/", "features": features}
    return serialize(collection), way_versions, node_versions


def versioned_objects(kind, pins):
    objects = {}
    items = list(pins.items())
    for i in range(0, len(items), 50):
        group = items[i:i + 50]
        ids = ",".join(f"{key}v{version}" for key, version in group)
        xml = ET.fromstring(fetch(f"{API}{kind}s?{kind}s={ids}"))
        for obj in xml.findall(kind):
            objects[obj.attrib["id"]] = obj
    if {k: int(obj.attrib["version"]) for k, obj in objects.items()} != pins:
        raise ValueError(f"OSM did not return the exact pinned {kind} versions")
    return objects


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
        if args.input_map:
            if not args.retrieved_at or args.input_map.stat().st_size > MAX_BYTES:
                raise ValueError("Local map capture requires its acquisition time and at most 4 MB")
            data = args.input_map.read_bytes()
            retrieved = args.retrieved_at
        else:
            data = fetch(MAP_URL)
            retrieved = datetime.now(timezone.utc).isoformat(timespec="seconds")
        xml = ET.fromstring(data)
        bounds = xml.find("bounds")
        if bounds is None or tuple(float(bounds.attrib[k]) for k in ("minlon", "minlat", "maxlon", "maxlat")) != BBOX:
            raise ValueError("The input must be an OSM map response for the exact pilot bounds")
        ways = {x.attrib["id"]: x for x in xml.findall("way")}
        nodes = {x.attrib["id"]: x for x in xml.findall("node")}
        layer, way_pins, node_pins = build(ways, nodes)
        lock = {"format": "chennai-osm-roads/1", "source": MAP_URL, "bbox": BBOX, "retrievedAt": retrieved,
                "mapResponseSha256": digest(data), "layerSha256": digest(layer), "ways": way_pins, "nodes": node_pins}
    args.output_dir.mkdir(parents=True, exist_ok=True)
    (args.output_dir / LAYER_FILE).write_bytes(layer)
    if not args.replay:
        (args.output_dir / LOCK_FILE).write_text(json.dumps(lock, indent=2) + "\n", encoding="utf-8")
    print(f"{len(lock['ways'])} road ways from {len(lock['nodes'])} pinned nodes; SHA-256 {digest(layer)}")


if __name__ == "__main__":
    main()
