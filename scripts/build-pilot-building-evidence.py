"""Capture and reconcile versioned building evidence without altering the pinned footprints.

Offline replay: pip install -r scripts/requirements-geography.txt
Live acquisition also requires overturemaps==2.1.1 on Python 3.11+.
"""

import argparse
from collections import Counter
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import sys
import warnings

sys.path.insert(0, str(Path(__file__).resolve().parent))
from osm_pilot import API, BBOX, digest, fetch, parse_xml, serialize
from reconcile_building_heights import reconcile


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data/chennai-buildings"
FOOTPRINT = DATA / "pantheon-buildings.geojson"
CAPTURE_FILE = "pantheon-building-source-extract.json"
EVIDENCE_FILE = "pantheon-building-evidence.json"
WIDER_BBOX = (80.26039, 13.07048, 80.26961, 13.07952)
OVERTURE_RELEASE = "2026-11-18.0"
ODBL = "ODbL-1.0"
CRS = "OGC:CRS84"
OSM_RECORD_ID = re.compile(r"w([1-9][0-9]*)@[1-9][0-9]*", re.ASCII)
BUILDING_FIELDS = (
    "height", "min_height", "building:levels", "building:min_level", "roof:shape",
    "roof:height", "building:material", "roof:material", "source:height",
)


def get_tags(obj):
    return {tag.attrib["k"]: tag.attrib["v"] for tag in obj.findall("tag")}


def building_role(tags):
    if tags.get("building:part") not in (None, "", "no"):
        return "building-part"
    return "building" if tags.get("building") not in (None, "", "no") else None


def fetch_osm(box, *, include_footprints):
    url = API + "map?bbox=" + ",".join(map(str, box))
    payload = fetch(url)
    root = parse_xml(payload)
    bounds = root.find("bounds")
    if bounds is None or tuple(float(bounds.attrib[v]) for v in ("minlon", "minlat", "maxlon", "maxlat")) != box:
        raise ValueError("OSM returned a different extent than requested")
    nodes = {node.attrib["id"]: node.attrib for node in root.findall("node")} if include_footprints else {}
    records = []
    counts = Counter()
    for kind in ("way", "relation"):
        for obj in root.findall(kind):
            tags = get_tags(obj)
            role = building_role(tags)
            if not role:
                continue
            counts[role] += 1
            counts[f"{role}:{kind}"] += 1
            for field in ("height", "min_height", "building:levels"):
                if field in tags:
                    counts[f"{role}:{field}"] += 1
            if not include_footprints or kind != "way":
                continue
            refs = [nd.attrib["ref"] for nd in obj.findall("nd")]
            if len(refs) < 4 or refs[0] != refs[-1]:
                continue
            geometry = {"type": "Polygon", "coordinates": [
                [[float(nodes[ref]["lon"]), float(nodes[ref]["lat"])] for ref in refs],
            ]}
            feature_id = f"{kind}/{obj.attrib['id']}"
            source = {
                "provider": "OpenStreetMap",
                "dataset": "OpenStreetMap API 0.6",
                "featureId": feature_id,
                "version": int(obj.attrib["version"]),
                "sourceDate": obj.attrib.get("timestamp"),
                "license": ODBL,
                "crs": CRS,
                "positionalAccuracyM": None,
            }
            height_method = tags.get("source:height")
            inferred = height_method and any(word in height_method.lower() for word in ("estimat", "infer", "model"))
            is_surface = tags.get("location", "surface") in ("surface", "overground")
            layer = tags.get("layer", "0").lstrip("+")
            if (not is_surface or layer not in ("0", "1") or tags.get("building") == "construction"
                    or "construction" in tags):
                role = "excluded"
            height_source = None
            if "height" in tags and not inferred and ("building:min_level" not in tags or "min_height" in tags):
                height_source = {
                    **source, "extractionMethod": "height-tag",
                    "measurementMethod": height_method, "interpretation": "above-ground-top",
                    "heightUnits": "m", "heightUncertaintyM": None,
                }
            records.append({
                "id": feature_id, "osmId": feature_id, "role": role, "geometry": geometry,
                "source": source, "heightValue": tags.get("height"),
                "baseValue": tags.get("min_height", 0), "levels": tags.get("building:levels"),
                "heightSource": height_source,
                "tags": {name: tags[name] for name in BUILDING_FIELDS if name in tags},
            })
    return {
        "url": url, "bbox": box, "counts": dict(counts), "responseSha256": digest(payload),
        **({"features": sorted(records, key=lambda record: record["id"])} if include_footprints else {}),
    }


def overture_record(row, kind, from_wkb, mapping):
    lineage = row.get("sources") or []
    osm_ids = set()
    for item in lineage:
        if item.get("dataset") == "OpenStreetMap" and item.get("property") in (None, "", "geometry", "/geometry"):
            ref = OSM_RECORD_ID.fullmatch(item.get("record_id") or "")
            if ref:
                osm_ids.add(f"way/{ref[1]}")
    source = {
        "provider": "Overture Maps Foundation", "dataset": "Overture Maps Buildings",
        "release": OVERTURE_RELEASE, "featureId": row["id"], "version": row.get("version"),
        "sourceDate": None, "license": ODBL, "crs": CRS, "positionalAccuracyM": None,
    }
    height_lineage = [item for item in lineage if item.get("property") in ("height", "/height")]
    if not height_lineage and len(lineage) == 1 and lineage[0].get("property") in (None, ""):
        height_lineage = lineage
    height_source = None
    if row.get("height") is not None and len(height_lineage) == 1:
        height_origin = height_lineage[0]
        # Explicit OSM source records are supported. Other providers need
        # independent method/rights verification before factual extrusion.
        if (height_origin.get("dataset") == "OpenStreetMap"
                and height_origin.get("record_id") and not (row.get("min_floor") and row.get("min_height") is None)):
            height_source = {
                **source, "sourceDate": height_origin.get("update_time"),
                "extractionMethod": "overture-height-field-with-osm-lineage",
                "measurementMethod": None, "interpretation": "vertical-span",
                "heightUnits": "m", "heightUncertaintyM": None, "originalSource": height_origin,
            }
    role = "building-part" if kind == "building_part" else "building"
    if row.get("is_underground") or len(osm_ids) > 1:
        role = "excluded"
    return {
        "id": row["id"], "osmId": next(iter(osm_ids)) if len(osm_ids) == 1 else None, "role": role,
        "geometry": mapping(from_wkb(row["geometry"])), "source": source,
        "heightValue": row.get("height"), "baseValue": row.get("min_height") or 0,
        "levels": row.get("num_floors"), "heightSource": height_source, "originalSources": lineage,
        "sourceFields": {
            name: row[name] for name in ("building_id", "has_parts", "min_floor", "roof_shape", "roof_height",
                                        "roof_material", "facade_material", "is_underground")
            if row.get(name) is not None
        },
    }


def fetch_overture(box, *, include_footprints):
    from overturemaps.core import StacIndexWarning, record_batch_reader
    from shapely import from_wkb
    from shapely.geometry import mapping

    counts = Counter()
    records = []
    for kind in ("building", "building_part"):
        columns = [
            "id", "version", "height", "min_height", "num_floors", "min_floor", "is_underground",
            "geometry", "sources", "roof_shape", "roof_height", "roof_material", "facade_material",
        ] if include_footprints else ["height", "num_floors"]
        columns.append("building_id" if kind == "building_part" else "has_parts")
        # If the spatial index fails, stop rather than scanning the global feed.
        with warnings.catch_warnings():
            warnings.simplefilter("error", StacIndexWarning)
            reader = record_batch_reader(kind, bbox=box, release=OVERTURE_RELEASE)
        if reader is None:
            continue
        wanted = [column for column in columns if column in reader.schema.names]
        for raw in reader:
            for row in raw.select(wanted).to_pylist():
                counts[kind] += 1
                for name in ("height", "num_floors"):
                    if row.get(name) is not None:
                        counts[f"{kind}:{name}"] += 1
                if include_footprints:
                    records.append(overture_record(row, kind, from_wkb, mapping))
    return {
        "catalog": f"https://stac.overturemaps.org/{OVERTURE_RELEASE}/collections.parquet",
        "release": OVERTURE_RELEASE, "bbox": box, "counts": dict(counts),
        "license": ODBL,
        **({"features": sorted(records, key=lambda record: record["id"])} if include_footprints else {}),
    }


def capture():
    return {
        "schemaVersion": 1, "retrievedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "osm": fetch_osm(BBOX, include_footprints=True),
        "overture": fetch_overture(BBOX, include_footprints=True),
        "coverageAudit": {
            "osm": fetch_osm(WIDER_BBOX, include_footprints=False),
            "overture": fetch_overture(WIDER_BBOX, include_footprints=False),
        },
    }


def evidence_bytes(footprint_path, capture_bytes):
    footprint_bytes = footprint_path.read_bytes()
    data = json.loads(capture_bytes)
    if data["schemaVersion"] != 1 or any(tuple(data[source]["bbox"]) != BBOX for source in ("osm", "overture")):
        raise ValueError("Expected v1 source evidence for the exact Chennai pilot bounds")
    records = reconcile(json.loads(footprint_bytes), data)
    return serialize({
        "schemaVersion": 1, "footprintSha256": digest(footprint_bytes),
        "sourceExtractSha256": digest(capture_bytes), "license": ODBL,
        "retrievedAt": data["retrievedAt"], "records": records,
    })


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    workflow = parser.add_mutually_exclusive_group(required=True)
    workflow.add_argument("--capture", action="store_true", help="query current OSM and the pinned Overture release")
    workflow.add_argument("--replay", action="store_true", help="build from the checked-in source evidence offline")
    parser.add_argument("--source-extract", type=Path, default=DATA / CAPTURE_FILE)
    parser.add_argument("--footprints", type=Path, default=FOOTPRINT)
    parser.add_argument("--output-dir", type=Path, required=True)
    args = parser.parse_args()

    capture_bytes = serialize(capture()) if args.capture else args.source_extract.read_bytes()
    result = evidence_bytes(args.footprints, capture_bytes)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    if args.capture:
        (args.output_dir / CAPTURE_FILE).write_bytes(capture_bytes)
    (args.output_dir / EVIDENCE_FILE).write_bytes(result)
    records = json.loads(result)["records"].values()
    statuses = Counter(record["status"] for record in records)
    print(f"{len(records)} footprints, {sum(record['heightM'] is not None for record in records)} reported heights; "
          f"{dict(statuses)}; SHA-256 {digest(result)}")


if __name__ == "__main__":
    main()
