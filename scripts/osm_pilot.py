"""Shared access to the pinned OpenStreetMap window used by the Chennai pilot layers."""
import hashlib
import json
from urllib.request import Request, urlopen
import xml.etree.ElementTree as ET
from xml.parsers import expat

BBOX = (80.2638, 13.0738, 80.2662, 13.0762)  # west, south, east, north
API = "https://api.openstreetmap.org/api/0.6/"
MAP_URL = API + "map?bbox=" + ",".join(map(str, BBOX))
MAX_BYTES = 4_000_000
USER_AGENT = "urban-digital-twin-prototype/0.1 (bounded OSM pilot extract)"


def fetch(url):
    req = Request(url, headers={"User-Agent": USER_AGENT})
    with urlopen(req, timeout=30) as response:
        data = response.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("OSM response exceeds this pilot's 4 MB limit")
    return data


def _refuse_declaration(*_):
    raise ValueError("OSM responses must not declare a DOCTYPE or entities")


def parse_xml(data):
    """Parse an OSM API response. OSM never sends a DOCTYPE, so refuse one as the parser sees it.

    A byte search misses declarations in UTF-16 or UTF-32 documents, so a first expat pass
    stops at the DOCTYPE itself, before any entity can be declared or expanded.
    """
    probe = expat.ParserCreate()
    probe.StartDoctypeDeclHandler = _refuse_declaration
    probe.EntityDeclHandler = _refuse_declaration
    probe.Parse(data, True)
    return ET.fromstring(data)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def serialize(data):
    return (json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n").encode()


def versioned_objects(kind, pins):
    """Fetch exactly the pinned versions of OSM ways or nodes, 50 per request."""
    objects = {}
    items = list(pins.items())
    for i in range(0, len(items), 50):
        group = items[i:i + 50]
        ids = ",".join(f"{key}v{version}" for key, version in group)
        xml = parse_xml(fetch(f"{API}{kind}s?{kind}s={ids}"))
        for obj in xml.findall(kind):
            objects[obj.attrib["id"]] = obj
    if {k: int(obj.attrib["version"]) for k, obj in objects.items()} != pins:
        raise ValueError(f"OSM did not return the exact pinned {kind} versions")
    return objects


def read_map_capture(args):
    """Return (bytes, retrievedAt) for a live or previously downloaded map response of the pilot window."""
    from datetime import datetime, timezone
    if args.input_map:
        if not args.retrieved_at or args.input_map.stat().st_size > MAX_BYTES:
            raise ValueError("Local map capture requires its acquisition time and at most 4 MB")
        data, retrieved = args.input_map.read_bytes(), args.retrieved_at
    else:
        data, retrieved = fetch(MAP_URL), datetime.now(timezone.utc).isoformat(timespec="seconds")
    bounds = parse_xml(data).find("bounds")
    if bounds is None or tuple(float(bounds.attrib[k]) for k in ("minlon", "minlat", "maxlon", "maxlat")) != BBOX:
        raise ValueError("The input must be an OSM map response for the exact pilot bounds")
    return data, retrieved
