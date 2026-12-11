"""Validate the browser's v1 pilot case before it reaches ANUGA."""

from __future__ import annotations

from decimal import Decimal
import hashlib
import json
import math
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[2]
BASE_CASE_PATH = ROOT / "benchmarks/anuga/pilot-cases/baseline-150mm-3h-uniform.json"
KEY = re.compile(r"sha256:[a-f0-9]{64}")
IDENTIFIER = re.compile(r"[a-z0-9][a-z0-9-]{0,79}")
OUTPUT_INTERVAL = 300
MAX_DURATION_SECONDS = 12 * 3600
MAX_RAIN_MM = 500
MAX_EXTRA_INLETS = 32
MAX_REQUEST_BYTES = 128 * 1024
GRID_ARRAYS = ("elevationM", "infiltrationMmHr", "manningN")
PATTERN_WEIGHTS = {
    "uniform": [1, 1, 1, 1, 1, 1],
    "earlyBurst": [3, 2.2, 1.5, 0.9, 0.55, 0.35],
    "midEventPeak": [0.45, 0.9, 1.65, 2.1, 1.35, 0.55],
    "lateBurst": [0.35, 0.55, 0.9, 1.5, 2.2, 3],
}


class CaseError(ValueError):
    """The request is outside the supported synthetic pilot contract."""


def checked(condition, message):
    if not condition:
        raise CaseError(message)


def sha256(raw):
    return "sha256:" + hashlib.sha256(raw).hexdigest()


def json_object(raw):
    def pairs_to_dict(pairs):
        result = {}
        for name, value in pairs:
            checked(name not in result, "JSON contains a repeated member.")
            result[name] = value
        return result

    def reject_constant(_):
        raise CaseError("JSON numbers must be finite.")

    try:
        value = json.loads(raw.decode("utf-8"), object_pairs_hook=pairs_to_dict, parse_constant=reject_constant)
    except (UnicodeError, ValueError, RecursionError) as error:
        if isinstance(error, CaseError):
            raise
        raise CaseError("Expected a valid UTF-8 JSON object.") from error
    checked(type(value) is dict, "Expected a JSON object.")
    return value


def canonical_json(value):
    """Match the sorted-key JSON serialization in src/scenario.js."""
    if type(value) is dict:
        fields = (canonical_json(key) + ":" + canonical_json(value[key]) for key in sorted(value))
        return "{" + ",".join(fields) + "}"
    if type(value) is list:
        return "[" + ",".join(map(canonical_json, value)) + "]"
    if type(value) is float:
        checked(math.isfinite(value), "JSON numbers must be finite.")
        if value == 0:
            return "0"
        mantissa, _, exponent = repr(value).partition("e")
        mantissa = mantissa.removesuffix(".0")
        if exponent:
            if 1e-6 <= abs(value) < 1e21:
                return format(Decimal(repr(value)), "f")
            return f"{mantissa}e{int(exponent):+}"
        return mantissa
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def same_json(value, expected):
    if type(expected) is dict:
        return type(value) is dict and value.keys() == expected.keys() and all(
            same_json(value[name], reference) for name, reference in expected.items()
        )
    if type(expected) is list:
        return type(value) is list and len(value) == len(expected) and all(
            same_json(item, reference) for item, reference in zip(value, expected)
        )
    if type(expected) in (int, float):
        return type(value) in (int, float) and value == expected
    return type(value) is type(expected) and value == expected


def exact_keys(value, keys, label):
    checked(type(value) is dict and value.keys() == set(keys), f"{label} has unexpected fields.")


def is_number(value, minimum, maximum):
    # Bound the number before math.isfinite converts a potentially huge JSON integer.
    return type(value) in (int, float) and minimum <= value <= maximum and math.isfinite(value)


def close_number(value, expected, tolerance=1e-9):
    return is_number(value, expected - tolerance, expected + tolerance)


def check_metadata(case, reference):
    for name in ("caseId", "parentCaseId"):
        value = case[name]
        if name == "parentCaseId" and value is None:
            continue
        checked(isinstance(value, str) and IDENTIFIER.fullmatch(value), f"{name} is invalid.")
    title = case["title"]
    checked(isinstance(title, str) and 1 <= len(title) <= 160 and title.isprintable(), "Case title is invalid.")
    checked(same_json(case["provenance"], reference["provenance"]), "Unsupported pilot provenance.")
    checked(case["boundary"] == reference["boundary"], "Unsupported boundary condition.")
    changes = case["scenarioChanges"]
    checked(type(changes) is list and len(changes) <= 2, "Unsupported scenario changes.")
    types = set()
    for change in changes:
        checked(type(change) is dict, "Invalid scenario change.")
        kind = change.get("type")
        checked(kind in ("add_virtual_drains", "block_synthetic_inlets") and kind not in types,
                "Unsupported or repeated scenario change.")
        fields = {"type", "count", "provenance_status"}
        if kind == "block_synthetic_inlets" and "blockage_fraction" in change:
            fields.add("blockage_fraction")
            checked(is_number(change["blockage_fraction"], 0, 1) and change["blockage_fraction"] > 0,
                    "Invalid inlet blockage fraction.")
        exact_keys(change, fields, "Scenario change")
        checked(type(change["count"]) is int and 1 <= change["count"] <= 64 and
                change["provenance_status"] == "synthetic", "Invalid synthetic scenario change.")
        types.add(kind)


def check_grid(grid, reference):
    exact_keys(grid, reference, "Case grid")
    static = {name: value for name, value in grid.items() if name not in GRID_ARRAYS}
    expected = {name: value for name, value in reference.items() if name not in GRID_ARRAYS}
    checked(same_json(static, expected), "The synthetic pilot grid identity does not match.")
    for field in GRID_ARRAYS:
        values, trusted = grid[field], reference[field]
        checked(type(values) is list and len(values) == len(trusted), f"Invalid pilot grid array {field}.")
        checked(all(close_number(value, pinned) for value, pinned in zip(values, trusted)),
                f"Case grid array {field} differs from the pinned pilot terrain.")


def check_rainfall(rainfall, key, reference):
    exact_keys(key, reference, "Rainfall key inputs")
    fixed = ("spatial_distribution", "temporal_distribution", "provenance_status")
    checked(all(key[field] == reference[field] for field in fixed), "Unsupported rainfall provenance or distribution.")
    pattern = key["temporal_pattern"]
    checked(isinstance(pattern, str) and pattern in PATTERN_WEIGHTS, "Unsupported rainfall pattern.")
    weights = PATTERN_WEIGHTS[pattern]
    checked(same_json(key["hyetograph_interval_weights"], weights), "Rainfall pattern and weights disagree.")
    total, hours = key["total_mm"], key["duration_hours"]
    checked(is_number(total, 0, MAX_RAIN_MM) and is_number(hours, 0.25, MAX_DURATION_SECONDS / 3600),
            "Supported storms have 0–500 mm of rain and last 0.25–12 hours.")
    seconds = round(hours * 3600)
    checked(close_number(hours * 3600, seconds, tolerance=1e-8) and seconds % OUTPUT_INTERVAL == 0,
            "Storm duration must align with the five-minute solver outputs.")
    checked(pattern == "uniform" or seconds % (len(weights) * OUTPUT_INTERVAL) == 0,
            "Nonuniform rainfall duration must be a multiple of 30 minutes.")

    exact_keys(rainfall, ("totalMm", "durationSeconds", "spatialDistribution", "intervals"), "Case rainfall")
    checked(rainfall["spatialDistribution"] == "uniform" and same_json(rainfall["totalMm"], total) and
            close_number(rainfall["durationSeconds"], seconds, tolerance=1e-8),
            "Case rainfall does not match its hashed inputs.")
    submitted = rainfall["intervals"]
    checked(type(submitted) is list and len(submitted) == len(weights), "Expected six rainfall intervals.")
    interval_seconds = seconds / len(weights)
    total_weight = sum(weights)
    intervals = []
    for index, (weight, item) in enumerate(zip(weights, submitted)):
        depth = total * weight / total_weight
        expected = {
            "startSeconds": index * interval_seconds,
            "endSeconds": (index + 1) * interval_seconds,
            "depthMm": depth,
            "rateMmHr": depth / (interval_seconds / 3600),
        }
        exact_keys(item, expected, "Rainfall interval")
        checked(all(close_number(item[name], value, tolerance=1e-8) for name, value in expected.items()),
                "A rainfall interval does not match its hashed inputs.")
        intervals.append(expected)
    return {"totalMm": total, "durationSeconds": seconds, "spatialDistribution": "uniform", "intervals": intervals}


def check_drainage(inlets, key, reference, representation):
    exact_keys(key, reference, "Drainage key inputs")
    checked(key["network_model"] == reference["network_model"] and key["provenance_status"] == "synthetic",
            "Only synthetic capacity-sink inlets are supported.")
    baseline = {item["id"]: item for item in reference["inlets"]}
    declared = key["inlets"]
    checked(type(declared) is list and len(baseline) <= len(declared) <= len(baseline) + MAX_EXTRA_INLETS,
            "Expected the baseline inlets and at most 32 virtual inlets.")
    expected = {}
    for inlet in declared:
        exact_keys(inlet, reference["inlets"][0], "Hashed inlet")
        identifier, kind = inlet["id"], inlet["kind"]
        checked(isinstance(identifier, str) and IDENTIFIER.fullmatch(identifier) and identifier not in expected,
                "Invalid or repeated inlet identifier.")
        coordinates = inlet["local_position_m"]
        exact_keys(coordinates, ("east", "north"), "Inlet position")
        east, north = coordinates["east"], coordinates["north"]
        checked(is_number(east, -124, 124) and is_number(north, -124, 124), "Inlet lies outside the pilot bounds.")
        capacity = inlet["capacity_m3_per_s"]
        checked(same_json(inlet["provenance"], reference["inlets"][0]["provenance"]), "Inlet provenance must be synthetic.")
        original = baseline.get(identifier)
        if original:
            nominal = original["capacity_m3_per_s"]
            checked(same_json(coordinates, original["local_position_m"]) and is_number(capacity, 0, nominal),
                    "A baseline inlet may only be derated or blocked in place.")
            if capacity == nominal:
                checked(kind == original["kind"], "A baseline inlet has the wrong obstruction class.")
            else:
                checked(kind in ("blocked synthetic inlet", "derated synthetic inlet"), "A baseline inlet has the wrong obstruction class.")
        else:
            checked(kind == "virtual scenario inlet" and is_number(capacity, 0, 0.1), "Unsupported virtual inlet or capacity.")
        expected[identifier] = {
            "id": identifier,
            "kind": kind,
            "eastM": east,
            "northM": north,
            "cellIndex": math.floor((north + 128) / 8) * 32 + math.floor((east + 128) / 8),
            "capacityM3s": capacity,
            "representation": representation,
        }
    checked(baseline.keys() <= expected.keys(), "The synthetic baseline inlet set is incomplete.")
    checked(list(expected) == sorted(expected), "Hashed inlets must be sorted by identifier.")
    checked(type(inlets) is list and len(inlets) == len(expected), "Case inlets and hashed inlets differ.")
    seen = set()
    for item in inlets:
        checked(type(item) is dict and isinstance(item.get("id"), str), "Malformed case inlet.")
        identifier = item["id"]
        checked(identifier in expected and identifier not in seen and same_json(item, expected[identifier]),
                "A case inlet does not match its hashed inputs.")
        seen.add(identifier)
    return [expected[identifier] for identifier in sorted(expected)]


class PilotCaseValidator:
    def __init__(self):
        self.reference = json_object(BASE_CASE_PATH.read_bytes())

    def validate(self, raw):
        checked(0 < len(raw) <= MAX_REQUEST_BYTES, "Case exceeds the request limit.")
        case = json_object(raw)
        reference = self.reference
        exact_keys(case, reference, "Case")
        checked(case["format"] == reference["format"] and type(case["version"]) is int and case["version"] == 1,
                "Unsupported case format or version.")
        check_metadata(case, reference)
        inputs = case["keyInputs"]
        input_reference = reference["keyInputs"]
        exact_keys(inputs, input_reference, "Solver key inputs")
        checked(type(inputs["outputIntervalSeconds"]) is int and inputs["outputIntervalSeconds"] == OUTPUT_INTERVAL and
                same_json(inputs["grid"], input_reference["grid"]), "Unsupported output interval or grid descriptor.")
        check_grid(case["grid"], reference["grid"])
        rain = check_rainfall(case["rainfall"], inputs["rainfall"], input_reference["rainfall"])
        inlets = check_drainage(case["inlets"], inputs["drainage"], input_reference["drainage"],
                                reference["inlets"][0]["representation"])
        seconds = rain["durationSeconds"]
        output = {"intervalSeconds": OUTPUT_INTERVAL, "finalTimeSeconds": seconds}
        exact_keys(case["output"], output, "Case output")
        checked(same_json(case["output"]["intervalSeconds"], OUTPUT_INTERVAL) and
                close_number(case["output"]["finalTimeSeconds"], seconds, tolerance=1e-8),
                "Case output does not match its hashed inputs.")
        predicted = sha256(canonical_json({**inputs, "keyVersion": "urban-solver-case-key-1"}).encode("utf-8"))
        checked(case["solverCaseKey"] == predicted, "Solver case key does not match the physical inputs.")
        # Serialize trusted, reconstructed physics. Display lineage has no role in cache identity.
        return {
            "format": reference["format"],
            "version": 1,
            "caseId": "live-" + predicted.removeprefix("sha256:"),
            "title": "On-demand synthetic pilot case",
            "parentCaseId": None,
            "scenarioChanges": [],
            "solverCaseKey": predicted,
            "keyInputs": inputs,
            "provenance": reference["provenance"],
            "grid": reference["grid"],
            "rainfall": rain,
            "inlets": inlets,
            "boundary": reference["boundary"],
            "output": output,
        }
