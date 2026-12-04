"""Conservative footprint and reported-height reconciliation for the Chennai pilot."""

from collections import Counter, defaultdict
from dataclasses import dataclass
from math import cos, hypot, radians, sin, sqrt
import re

from shapely.geometry import MultiPolygon, Polygon
from shapely.errors import GEOSException
from shapely.strtree import STRtree


# WGS 84 geodetic -> geocentric -> east/north at the existing pilot anchor.
# The projected plane is used only for comparing footprints, never for elevation.
ANCHOR_LON = 80.265
ANCHOR_LAT = 13.075
SEMI_MAJOR_M = 6_378_137
ECCENTRICITY_SQUARED = 6.6943799901413165e-3
METRIC_TAG = re.compile(r"[0-9]+(?:\.[0-9]+)?(?: m)?", re.ASCII)
INTEGER_TAG = re.compile(r"[0-9]+", re.ASCII)
MAX_REVIEW_HEIGHT_M = 1000
HEIGHT_INTERPRETATIONS = {"above-ground-top", "vertical-span"}
HEIGHT_SOURCE_FIELDS = ("provider", "dataset", "featureId", "license", "crs", "extractionMethod")


def ecef(lon_rad, lat_rad):
    prime_vertical = SEMI_MAJOR_M / sqrt(1 - ECCENTRICITY_SQUARED * sin(lat_rad)**2)
    return (
        prime_vertical * cos(lat_rad) * cos(lon_rad),
        prime_vertical * cos(lat_rad) * sin(lon_rad),
        prime_vertical * (1 - ECCENTRICITY_SQUARED) * sin(lat_rad),
    )


LON_RAD, LAT_RAD = radians(ANCHOR_LON), radians(ANCHOR_LAT)
ORIGIN_ECEF = ecef(LON_RAD, LAT_RAD)


def to_local_metres(lon, lat):
    """Project a CRS84 longitude/latitude pair onto the local WGS 84 tangent plane."""
    if (not all(type(value) in (int, float) and -180 <= value <= 180 for value in (lon, lat))
            or abs(lon - ANCHOR_LON) > 0.1 or abs(lat - ANCHOR_LAT) > 0.1):
        raise ValueError("Expected finite CRS84 coordinates in the Chennai pilot region")
    x, y, z = (value - origin for value, origin in zip(ecef(radians(lon), radians(lat)), ORIGIN_ECEF))
    east = -sin(LON_RAD) * x + cos(LON_RAD) * y
    north = -sin(LAT_RAD) * (cos(LON_RAD) * x + sin(LON_RAD) * y) + cos(LAT_RAD) * z
    return east, north


def polygon_in_metres(geometry):
    """Reject invalid topology rather than repair a source geometry silently."""
    coordinates = geometry["coordinates"]
    kind = geometry["type"]
    if kind not in ("Polygon", "MultiPolygon"):
        raise ValueError(f"Expected Polygon or MultiPolygon, got {kind}")
    rings = [coordinates] if kind == "Polygon" else coordinates
    polygons = []
    for holes_and_shell in rings:
        parts = []
        for ring in holes_and_shell:
            if len(ring) < 4 or ring[0] != ring[-1]:
                raise ValueError("Expected a closed polygon ring")
            parts.append([to_local_metres(*point) for point in ring])
        if not parts:
            raise ValueError("Polygon has no exterior ring")
        polygons.append(Polygon(parts[0], parts[1:]))
    shape = polygons[0] if kind == "Polygon" and polygons else MultiPolygon(polygons)
    if not shape.is_valid or shape.is_empty or shape.area < 1:
        raise ValueError("Footprint is empty, invalid, or smaller than 1 m²")
    return shape


def reported_metres(value, *, allow_zero=False):
    """Parse a unitless metre value or an explicit ' m' suffix. Reject guessed units."""
    if isinstance(value, str) and METRIC_TAG.fullmatch(value):
        value = float(value.removesuffix(" m"))
    if (type(value) not in (int, float) or not 0 <= value <= MAX_REVIEW_HEIGHT_M
            or (value == 0 and not allow_zero)):
        return None
    return value


def reported_levels(value):
    if isinstance(value, str) and INTEGER_TAG.fullmatch(value) and len(value) <= 4:
        value = int(value)
    return value if type(value) is int and value > 0 else None


@dataclass(frozen=True)
class Overlap:
    iou: float
    target_fraction: float
    source_fraction: float
    centroid_distance_m: float

    def supports_stable_identity(self):
        return (self.iou >= 0.65 and min(self.target_fraction, self.source_fraction) >= 0.75
                and self.centroid_distance_m <= 12)

    def supports_spatial_identity(self):
        return (self.iou >= 0.75 and min(self.target_fraction, self.source_fraction) >= 0.85
                and self.centroid_distance_m <= 8)

    def audit(self):
        return {
            "iou": round(self.iou, 4),
            "targetFraction": round(self.target_fraction, 4),
            "sourceFraction": round(self.source_fraction, 4),
            "centroidDistanceM": round(self.centroid_distance_m, 3),
        }


def measure_overlap(target, source):
    intersection_area = target.intersection(source).area
    return Overlap(
        intersection_area / (target.area + source.area - intersection_area),
        intersection_area / target.area,
        intersection_area / source.area,
        hypot(target.centroid.x - source.centroid.x, target.centroid.y - source.centroid.y),
    )


def result(status, reason, *, record=None, method=None, overlap=None):
    return {
        "status": status,
        "reason": reason,
        "featureId": record["id"] if record else None,
        "method": method,
        "overlap": overlap.audit() if overlap else None,
    }


def match_provider(targets, records, *, allow_spatial):
    """Match each target independently with an additional one-source-to-one-target check."""
    buildings = [record for record in records if record["role"] == "building"]
    occurrences = Counter(record["id"] for record in buildings)
    direct = defaultdict(list)
    indexed, shapes = [], []
    for record in buildings:
        if record.get("osmId"):
            direct[record["osmId"]].append(record)
        try:
            shape = polygon_in_metres(record["geometry"])
        except (KeyError, IndexError, TypeError, ValueError, GEOSException):
            continue
        indexed.append(record)
        shapes.append(shape)
    tree = STRtree(shapes)

    matches, chosen = {}, {}
    claims = defaultdict(list)
    for target_id, target in targets.items():
        candidates = direct[target_id]
        if len(candidates) > 1 or (candidates and occurrences[candidates[0]["id"]] > 1):
            matches[target_id] = result("conflicting", "duplicate-identity-record")
            continue

        if candidates:
            record = candidates[0]
            method = "stable-osm-way-id"
            try:
                overlap = measure_overlap(target, polygon_in_metres(record["geometry"]))
            except (KeyError, IndexError, TypeError, ValueError, GEOSException):
                matches[target_id] = result("conflicting", "invalid-source-geometry", record=record, method=method)
                continue
            if not overlap.supports_stable_identity():
                matches[target_id] = result("conflicting", "stable-id-geometry-mismatch", record=record,
                                            method=method, overlap=overlap)
                continue
        elif allow_spatial:
            method = "unique-footprint-overlap"
            ranked = []
            for index in tree.query(target):
                candidate = indexed[index]
                # Never match across differing explicit OSM identities.
                if candidate.get("osmId"):
                    continue
                overlap = measure_overlap(target, shapes[index])
                if min(overlap.target_fraction, overlap.source_fraction) >= 0.55:
                    ranked.append((overlap, candidate))
            ranked.sort(key=lambda item: (-item[0].iou, item[1]["id"]))
            if not ranked or not ranked[0][0].supports_spatial_identity():
                reason = "overlap-below-threshold" if ranked else "no-candidate"
                matches[target_id] = result("unmatched", reason)
                continue
            overlap, record = ranked[0]
            if occurrences[record["id"]] > 1:
                matches[target_id] = result("conflicting", "duplicate-source-id", record=record,
                                            method=method, overlap=overlap)
                continue
            near_ties = [item for item in ranked[1:] if overlap.iou - item[0].iou < 0.10]
            if near_ties:
                claims[record["id"]].append(target_id)
                for contender, candidate in near_ties:
                    if contender.supports_spatial_identity():
                        claims[candidate["id"]].append(target_id)
                matches[target_id] = result("ambiguous", "near-tied-footprints", record=record,
                                            method=method, overlap=overlap)
                continue
        else:
            matches[target_id] = result("unmatched", "no-candidate")
            continue

        matches[target_id] = result("confident", "validated-footprint", record=record, method=method, overlap=overlap)
        chosen[target_id] = record
        claims[record["id"]].append(target_id)

    for target_ids in claims.values():
        if len(target_ids) > 1:
            for target_id in target_ids:
                chosen.pop(target_id, None)
                matches[target_id].update(status="ambiguous", reason="source-matches-multiple-footprints")
    return matches, chosen


def source_height(record):
    source = record.get("heightSource")
    value = reported_metres(record.get("heightValue"))
    base = reported_metres(record.get("baseValue", 0), allow_zero=True)
    if value is None or base is None or not isinstance(source, dict):
        return None
    if not all(isinstance(source.get(field), str) and source[field].strip() for field in HEIGHT_SOURCE_FIELDS):
        return None
    interpretation = source.get("interpretation")
    if source.get("heightUnits") != "m" or interpretation not in HEIGHT_INTERPRETATIONS:
        return None
    top = value if interpretation == "above-ground-top" else value + base
    return (top, base, source) if top > base and top <= MAX_REVIEW_HEIGHT_M else None


def combine_records(target_id, pinned_levels, osm_match, overture_match, osm, overture):
    footprint_matches = (osm_match, overture_match)
    statuses = {match["status"] for match in footprint_matches}
    status = next(value for value in ("conflicting", "ambiguous", "confident", "unmatched") if value in statuses)
    heights = [(source_height(record), match) for record, match in zip((osm, overture), footprint_matches) if record]
    heights = [(height, match) for height, match in heights if height]
    if len(heights) == 2:
        (first, _), (second, _) = heights
        if abs(first[0] - second[0]) > 0.10 or abs(first[1] - second[1]) > 0.10:
            status = "conflicting"
            # Keep both reported values in the local capture for review.
    evidence = next(iter(heights), None) if status == "confident" else None
    height, base, source = evidence[0] if evidence else (None, None, None)
    match_method = evidence[1]["method"] if evidence else (
        next((match["method"] for match in footprint_matches if match["status"] == "confident"), None)
        if status == "confident" else None
    )
    levels = None
    levels_source = None
    for record in (osm, overture):
        if record and reported_levels(record.get("levels")) is not None:
            levels = reported_levels(record["levels"])
            levels_source = record["source"]
            break
    if levels is None and reported_levels(pinned_levels) is not None:
        levels = reported_levels(pinned_levels)
        levels_source = {"provider": "OpenStreetMap", "featureId": target_id,
                         "dataset": "Pinned Chennai footprint snapshot",
                         "license": "ODbL-1.0", "crs": "OGC:CRS84"}

    return {
        "status": status,
        "heightM": height,
        "baseHeightM": base,
        "heightSource": source,
        "levels": levels,
        "levelsSource": levels_source,
        "matchMethod": match_method,
        "matchEvidence": {"osm": osm_match, "overture": overture_match},
    }


def reconcile(footprints, sources):
    targets, props = {}, {}
    for feature in footprints["features"]:
        target_id = feature["id"]
        if target_id in targets:
            raise ValueError(f"Duplicate pinned footprint {target_id}")
        targets[target_id] = polygon_in_metres(feature["geometry"])
        props[target_id] = feature["properties"]

    osm_matches, osm = match_provider(targets, sources["osm"]["features"], allow_spatial=False)
    ov_matches, overture = match_provider(targets, sources["overture"]["features"], allow_spatial=True)
    return {
        target_id: combine_records(target_id, props[target_id].get("building_levels_tag"),
                                   osm_matches[target_id], ov_matches[target_id],
                                   osm.get(target_id), overture.get(target_id))
        for target_id in targets
    }
