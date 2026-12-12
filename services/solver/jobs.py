"""Bounded ANUGA execution and a private, byte-verified result cache."""

from __future__ import annotations

from collections import Counter
import logging
from math import fsum, hypot
import os
from pathlib import Path
from queue import Empty, Queue
import signal
import stat
import subprocess
import sys
import tempfile
from threading import Event, Lock, Thread
import time

from .case_validation import CaseError, KEY, ROOT, canonical_json, checked, exact_keys, is_number, json_object, sha256

MAX_RESULT_BYTES = 4_000_000
MAX_WAITING = 2
MAX_RECORDS = 48
MAX_CACHE_ENTRIES = 16
RUNNER = ROOT / "benchmarks/anuga/pilot_surface.py"
RUNNER_VERSION = "anuga-4.2.0-pilot-r2-v1"
SOLVE_TIMEOUT_SECONDS = 900
LOGGER = logging.getLogger(__name__)
CHECKS = {
    "sampledEveryOutputTime", "appliedRainMatchesForcing", "closedBoundary", "volumeLedgerCloses",
    "operatorsMatchSolverIntegral", "inletsWithinCapacity", "infiltrationWithinCapacity", "nonNegativeSolverDepths",
}


class QueueFull(Exception):
    """All available waiting slots are occupied."""


class SolveFailed(Exception):
    """The calculation did not produce a verified result."""


def read_limited(file, limit):
    with file.open("rb") as stream:
        data = stream.read(limit + 1)
    if not data or len(data) > limit:
        raise SolveFailed("Solver output is missing or exceeds its size limit.")
    return data


def verify_operator_totals(accounting, case, final):
    sinks = {}
    for inlet in case["inlets"]:
        cell = sinks.setdefault(inlet["cellIndex"], {"ids": [], "capacity": 0})
        cell["ids"].append(inlet["id"])
        cell["capacity"] += inlet["capacityM3s"]
    active = {index: sink for index, sink in sinks.items() if sink["capacity"] > 0}
    recorded = accounting["inletSinks"]
    seconds = case["output"]["finalTimeSeconds"]
    checked(type(recorded) is list and len(recorded) == len(active), "Solver inlet sink count does not match.")
    captured = 0
    for index, sink in zip(sorted(active), recorded):
        exact_keys(sink, ("cellIndex", "inletIds", "capacityM3s", "capturedM3"), "Solver inlet sink")
        expected = active[index]
        capacity = expected["capacity"]
        checked(type(sink["cellIndex"]) is int and sink["cellIndex"] == index and sink["inletIds"] == expected["ids"]
                and is_number(sink["capacityM3s"], capacity - 1e-9, capacity + 1e-9)
                and is_number(sink["capturedM3"], -1e-9, capacity * seconds + 1e-6),
                "Solver inlet sink does not match its case or capacity.")
        captured += sink["capturedM3"]
    checked(abs(captured - final["inletCaptureM3"]) <= 1e-6, "Solver inlet sink volumes disagree with the ledger.")
    grid = case["grid"]
    classes = Counter(grid["infiltrationMmHr"])
    recorded = accounting["infiltrationClasses"]
    checked(type(recorded) is list and len(recorded) == len(classes), "Solver infiltration class count does not match.")
    infiltrated = 0
    for rate, item in zip(sorted(classes), recorded):
        exact_keys(item, ("rateMmHr", "areaM2", "infiltratedM3"), "Solver infiltration class")
        area = classes[rate] * grid["cellSizeM"] ** 2
        checked(is_number(item["rateMmHr"], rate, rate) and is_number(item["areaM2"], area - 1e-9, area + 1e-9)
                and is_number(item["infiltratedM3"], -1e-9, rate / 1000 / 3600 * area * seconds + 1e-6),
                "Solver infiltration class does not match its case or capacity.")
        infiltrated += item["infiltratedM3"]
    checked(abs(infiltrated - final["infiltrationM3"]) <= 1e-6, "Solver infiltration volumes disagree with the ledger.")


def verify_result(payload_bytes, case, case_bytes, *, expected_refinement=2):
    """Check the scientific runner's identity, timed frames and accounting before caching."""
    checked(type(expected_refinement) is int and expected_refinement in (1, 2, 4),
            "Unsupported result verification mesh.")
    payload = json_object(payload_bytes)
    fields = {
        "format", "version", "caseId", "caseFileSha256", "solverCaseKey", "gridFingerprint", "solver",
        "aggregation", "encoding", "accounting", "checks", "passed", "frames", "peakDepthM", "lakeAtRest",
    }
    exact_keys(payload, fields, "Solver result")
    checked(payload["format"] == "urban-external-solver-result" and type(payload["version"]) is int and payload["version"] == 1 and
            payload["caseId"] == case["caseId"] and payload["caseFileSha256"] == sha256(case_bytes) and
            payload["solverCaseKey"] == case["solverCaseKey"] and
            payload["gridFingerprint"] == case["grid"]["gridFingerprint"], "Solver result identity does not match.")
    solver, checks, lake = payload["solver"], payload["checks"], payload["lakeAtRest"]
    checked(type(solver) is dict and solver.get("solver") == "ANUGA" and solver.get("solverVersion") == "4.2.0" and
            solver.get("flowAlgorithm") == "DE0" and type(solver.get("refinement")) is int
            and solver["refinement"] == expected_refinement and type(solver.get("triangles")) is int
            and solver["triangles"] == 4096 * expected_refinement ** 2, "Solver version or mesh does not match.")
    exact_keys(checks, CHECKS, "Solver checks")
    checked(payload["passed"] is True and all(result is True for result in checks.values()) and
            type(lake) is dict and lake.get("passed") is True, "Solver checks did not pass.")
    columns, rows = case["grid"]["columns"], case["grid"]["rows"]
    count = rows * columns
    output = case["output"]
    times = range(0, output["finalTimeSeconds"] + 1, output["intervalSeconds"])
    frame_fields = {"waterDepthM": 1e-5, "velocityEastMps": 1e-4, "velocityNorthMps": 1e-4}
    encoding = payload["encoding"]
    exact_keys(encoding, {*frame_fields, "maximumQuantizationErrorM"}, "Solver encoding")
    checked(is_number(encoding["maximumQuantizationErrorM"], 5e-6, 5e-6), "Unexpected depth quantization error.")
    for name, scale in frame_fields.items():
        exact_keys(encoding[name], ("type", "scale"), "Solver component encoding")
        checked(encoding[name]["type"] == "integer-quantized" and encoding[name]["scale"] == scale,
                "Unexpected solver encoding scale.")
    frames = payload["frames"]
    checked(type(frames) is list and len(frames) == len(times), "Solver returned the wrong frame count.")
    for when, frame in zip(times, frames):
        exact_keys(frame, {*frame_fields, "timeSeconds"}, "Solver frame")
        checked(is_number(frame["timeSeconds"], when, when), "Solver frame time does not match.")
        for name in frame_fields:
            values = frame[name]
            minimum = 0 if name == "waterDepthM" else -(2**31)
            checked(type(values) is list and len(values) == count and
                    all(type(value) is int and minimum <= value < 2**31 for value in values),
                    "Malformed quantized solver field.")
    peak = payload["peakDepthM"]
    checked(type(peak) is list and len(peak) == count and
            all(type(value) is int and 0 <= value < 2**31 for value in peak), "Malformed peak depth field.")
    expected_peak = [max(sample) for sample in zip(*(frame["waterDepthM"] for frame in frames))]
    checked(peak == expected_peak, "Peak depth does not match the sampled frames.")
    accounting = payload["accounting"]
    exact_keys(accounting, ("expectedRainfallVolumeM3", "ledger", "inletSinks", "infiltrationClasses"), "Solver accounting")
    ledger = accounting["ledger"]
    cell_area = case["grid"]["cellSizeM"] ** 2
    domain_area = count * cell_area
    expected_rain = case["rainfall"]["totalMm"] / 1000 * domain_area
    intervals = case["rainfall"]["intervals"]
    depth_scale = frame_fields["waterDepthM"]
    velocity_scale = frame_fields["velocityEastMps"]
    storage_tolerance = domain_area * depth_scale / 2 + 1e-6
    checked(is_number(accounting["expectedRainfallVolumeM3"], expected_rain - 1e-3, expected_rain + 1e-3),
            "Declared rainfall volume does not match the case.")
    checked(type(ledger) is list and len(ledger) == len(times), "Solver ledger and frame count differ.")
    for when, frame, row in zip(times, frames, ledger):
        exact_keys(row, {"timeSeconds", "rainfallAppliedM3", "infiltrationM3", "inletCaptureM3", "storageM3",
                         "boundaryNetInflowM3", "fractionalStepIntegralM3", "residualM3", "maxCellDepthM",
                         "maxCellSpeedMps"}, "Solver ledger row")
        checked(is_number(row["timeSeconds"], when, when), "Solver ledger time does not match.")
        fields = ("rainfallAppliedM3", "infiltrationM3", "inletCaptureM3", "storageM3")
        checked(all(is_number(row[name], -1e-9, expected_rain + 1e-3) for name in fields),
                "Solver ledger contains an out-of-range volume.")
        checked(is_number(row["boundaryNetInflowM3"], -1e-3, 1e-3) and
                is_number(row["residualM3"], -1e-3, 1e-3), "Solver ledger did not close.")
        net = row["rainfallAppliedM3"] - row["infiltrationM3"] - row["inletCaptureM3"]
        recomputed = row["storageM3"] - net - row["boundaryNetInflowM3"]
        checked(abs(recomputed) <= 1e-3 and abs(recomputed - row["residualM3"]) <= 1e-7 and
                is_number(row["fractionalStepIntegralM3"], net - 1e-3, net + 1e-3),
                "Solver ledger totals disagree.")
        rain = domain_area / 3_600_000 * fsum(
            step["rateMmHr"] * max(0, min(when, step["endSeconds"]) - step["startSeconds"]) for step in intervals
        )
        checked(abs(row["rainfallAppliedM3"] - rain) <= 1e-3, "Applied rain does not match the case forcing at this time.")
        depths = frame["waterDepthM"]
        decoded_storage = sum(depths) * depth_scale * cell_area
        checked(abs(row["storageM3"] - decoded_storage) <= storage_tolerance,
                "Depth field storage disagrees with the solver ledger.")
        maximum_depth = max(depths) * depth_scale
        maximum_speed = velocity_scale * max(map(hypot, frame["velocityEastMps"], frame["velocityNorthMps"]))
        depth_error = depth_scale / 2 + 1e-12
        speed_error = hypot(velocity_scale / 2, velocity_scale / 2) + 1e-12
        checked(is_number(row["maxCellDepthM"], max(0, maximum_depth - depth_error), maximum_depth + depth_error)
                and is_number(row["maxCellSpeedMps"], max(0, maximum_speed - speed_error), maximum_speed + speed_error),
                "Solver frame maxima disagree with the ledger.")
    verify_operator_totals(accounting, case, ledger[-1])


class Cache:
    def __init__(self, path):
        self.path = Path(path).expanduser().absolute() / RUNNER_VERSION
        if self.path.resolve().is_relative_to(ROOT):
            raise ValueError("Choose a solver cache outside the repository.")
        self.path.mkdir(mode=0o700, parents=True, exist_ok=True)
        details = self.path.lstat()
        if not stat.S_ISDIR(details.st_mode) or details.st_uid != os.getuid() or details.st_mode & 0o077:
            raise ValueError("Solver cache must be a private directory owned by this user.")

    def entry(self, key):
        if not KEY.fullmatch(key):
            raise ValueError("Invalid cache key.")
        return self.path / (key.removeprefix("sha256:") + ".result")

    def read(self, key):
        path = self.entry(key)
        try:
            # O_NONBLOCK avoids waiting if a local cache entry was replaced by a FIFO.
            descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
            with os.fdopen(descriptor, "rb") as stream:
                if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
                    return None
                header = stream.readline(1025)
                if len(header) > 1024 or not header.endswith(b"\n"):
                    return None
                metadata = json_object(header)
                exact_keys(metadata, ("solverCaseKey", "caseId", "sha256", "bytes", "wallSeconds"), "Cache metadata")
                payload = stream.read(MAX_RESULT_BYTES + 1)
            if (not 0 < len(payload) <= MAX_RESULT_BYTES or metadata.get("bytes") != len(payload)
                    or metadata.get("solverCaseKey") != key or metadata.get("sha256") != sha256(payload)
                    or metadata.get("caseId") != "live-" + key.removeprefix("sha256:")
                    or not is_number(metadata.get("wallSeconds"), 0, SOLVE_TIMEOUT_SECONDS + 20)):
                return None
            return metadata, payload
        except (CaseError, OSError):
            return None

    def write(self, case, payload, elapsed):
        key = case["solverCaseKey"]
        metadata = {"solverCaseKey": key, "caseId": case["caseId"], "sha256": sha256(payload),
                    "bytes": len(payload), "wallSeconds": elapsed}
        temp = None
        try:
            with tempfile.NamedTemporaryFile(dir=self.path, prefix=".write-", delete=False) as stream:
                temp = Path(stream.name)
                stream.write(canonical_json(metadata).encode("utf-8") + b"\n")
                stream.write(payload)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temp, self.entry(key))
        finally:
            if temp is not None:
                temp.unlink(missing_ok=True)
        entries = []
        for entry in self.path.glob("*.result"):
            if KEY.fullmatch("sha256:" + entry.stem):
                try:
                    entries.append((entry.lstat().st_mtime_ns, entry))
                except FileNotFoundError:
                    continue
        for _, entry in sorted(entries, reverse=True)[MAX_CACHE_ENTRIES:]:
            try:
                entry.unlink(missing_ok=True)
            except OSError:
                continue
        return metadata


class PilotRunner:
    def __init__(self, executable=sys.executable, timeout=SOLVE_TIMEOUT_SECONDS):
        self.executable = executable
        self.timeout = timeout
        self.lock = Lock()
        self.process = None
        self.closed = False

    @staticmethod
    def stop_group(process):
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass

    def close(self):
        with self.lock:
            self.closed = True
            if self.process is not None:
                self.stop_group(self.process)

    def run(self, case, raw):
        with tempfile.TemporaryDirectory(prefix="urban-anuga-") as name:
            folder = Path(name)
            case_path, report_path, result_path = (folder / filename for filename in ("case.json", "report.json", "result.json"))
            case_path.write_bytes(raw)
            command = [self.executable, "-I", str(RUNNER), str(case_path), str(report_path),
                       "--refinement", "2", "--result", str(result_path)]
            environment = {"PATH": os.defpath, "HOME": str(folder), "TMPDIR": str(folder),
                           "OMP_NUM_THREADS": "1", "OPENBLAS_NUM_THREADS": "1", "MKL_NUM_THREADS": "1"}
            with self.lock:
                if self.closed:
                    raise SolveFailed("Solver service stopped.")
                process = subprocess.Popen(command, cwd=folder, env=environment, stdin=subprocess.DEVNULL,
                                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                           close_fds=True, start_new_session=True)
                self.process = process
            started = time.monotonic()
            try:
                code = process.wait(timeout=self.timeout)
                if code != 0:
                    raise SolveFailed("ANUGA failed before a result could be verified.")
            except subprocess.TimeoutExpired as error:
                self.stop_group(process)
                process.wait()
                raise SolveFailed("ANUGA exceeded its execution timeout.") from error
            finally:
                with self.lock:
                    self.process = None
            elapsed = time.monotonic() - started
            return read_limited(result_path, MAX_RESULT_BYTES), elapsed


class Jobs:
    def __init__(self, cache, runner):
        self.cache = cache
        self.runner = runner
        self.lock = Lock()
        self.waiting = Queue(maxsize=MAX_WAITING)
        self.records = {}
        self.closed = Event()
        self.worker = Thread(target=self.run_worker, daemon=True)
        self.worker.start()

    def close(self):
        self.closed.set()
        self.runner.close()
        self.worker.join(timeout=5)

    def submit(self, case):
        key = case["solverCaseKey"]
        with self.lock:
            stored = self.cache.read(key)
            if stored:
                return {"status": "complete", "source": "cache", **stored[0]}
            existing = self.records.get(key)
            if existing and existing["status"] in ("queued", "running"):
                return existing.copy()
            if self.waiting.full() or self.closed.is_set():
                raise QueueFull
            record = {"status": "queued", "solverCaseKey": key}
            self.set_record(key, record)
            self.waiting.put_nowait(case)
            return record.copy()

    def set_record(self, key, record):
        self.records.pop(key, None)
        self.records[key] = record
        if len(self.records) > MAX_RECORDS:
            oldest = next(name for name, state in self.records.items() if state["status"] in ("complete", "failed"))
            self.records.pop(oldest)

    def status(self, key):
        with self.lock:
            record = self.records.get(key)
            if record and record["status"] != "complete":
                return record.copy()
            stored = self.cache.read(key)
            if stored:
                return {"status": "complete", "source": "computed" if record else "cache", **stored[0]}
            if record:
                return {"status": "failed", "solverCaseKey": key, "message": "The cached result did not pass integrity verification."}
            return None

    def run_worker(self):
        while not self.closed.is_set():
            try:
                case = self.waiting.get(timeout=0.1)
            except Empty:
                continue
            key = case["solverCaseKey"]
            with self.lock:
                self.set_record(key, {"status": "running", "solverCaseKey": key})
            try:
                raw = canonical_json(case).encode("utf-8") + b"\n"
                result, elapsed = self.runner.run(case, raw)
                if not 0 < len(result) <= MAX_RESULT_BYTES:
                    raise SolveFailed("Solver output is missing or exceeds its size limit.")
                verify_result(result, case, raw)
                self.cache.write(case, result, elapsed)
                record = {"status": "complete", "solverCaseKey": key}
            except SolveFailed as error:
                record = {"status": "failed", "solverCaseKey": key, "message": str(error)}
            except (CaseError, OSError, TypeError, ValueError):
                record = {"status": "failed", "solverCaseKey": key, "message": "Solver output could not be verified or stored."}
            except Exception:
                LOGGER.exception("Unexpected local ANUGA worker failure")
                record = {"status": "failed", "solverCaseKey": key, "message": "Local solver worker failed."}
            with self.lock:
                self.set_record(key, record)
            self.waiting.task_done()
