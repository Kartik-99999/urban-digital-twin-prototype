"""Defensive and lifecycle tests for the local service without a solver install."""
from pathlib import Path
import io
import json
from threading import Event
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from services.solver.case_validation import (
    BASE_CASE_PATH, CaseError, MAX_REQUEST_BYTES, PilotCaseValidator, ROOT, canonical_json, sha256,
)
from services.solver.jobs import Cache, Jobs, PilotRunner, QueueFull, SolveFailed, verify_result
from services.solver.server import DEFAULT_ORIGIN, Handler, loopback_origin

BASE_BYTES = BASE_CASE_PATH.read_bytes()
BASE_RESULT = ROOT / "data/solver-results/anuga-pilot" / BASE_CASE_PATH.name
HOST = "127.0.0.1:8787"


def new_case(mutator=None):
    case = json.loads(BASE_BYTES)
    if mutator:
        mutator(case)
    return case


def rehash(case):
    key_data = {**case["keyInputs"], "keyVersion": "urban-solver-case-key-1"}
    case["solverCaseKey"] = sha256(canonical_json(key_data).encode())


def encode(value):
    return json.dumps(value, ensure_ascii=False).encode("utf-8")


def rainfall_total(case, total):
    case["keyInputs"]["rainfall"]["total_mm"] = total
    case["rainfall"]["totalMm"] = total
    for interval in case["rainfall"]["intervals"]:
        interval["depthMm"] = total / 6
        interval["rateMmHr"] = total / 3
    rehash(case)


class CaseValidationTests(unittest.TestCase):
    def setUp(self):
        self.validator = PilotCaseValidator()

    def test_existing_cases_rehash_independently(self):
        for case_path in sorted(BASE_CASE_PATH.parent.glob("*.json")):
            with self.subTest(case=case_path.stem):
                raw = case_path.read_bytes()
                request = json.loads(raw)
                validated = self.validator.validate(raw)
                self.assertEqual(request["solverCaseKey"], validated["solverCaseKey"])
                self.assertEqual(validated["caseId"], "live-" + request["solverCaseKey"][7:])
                result = ROOT / "data/solver-results/anuga-pilot" / case_path.name
                verify_result(result.read_bytes(), request, raw)

    def test_new_rainfall_key_tracks_forcing_and_ignores_lineage(self):
        case = new_case(lambda case: rainfall_total(case, 120))
        result = self.validator.validate(encode(case))
        self.assertNotEqual(result["solverCaseKey"], new_case()["solverCaseKey"])
        self.assertEqual(result["rainfall"]["totalMm"], 120)
        case.update(caseId="renamed-case", title="Renamed scenario", parentCaseId="earlier-case")
        self.assertEqual(self.validator.validate(encode(case)), result)

    def test_duplicated_physics_are_checked_against_trusted_inputs(self):
        mutations = (
            lambda case: case["grid"]["elevationM"].__setitem__(0, 10),
            lambda case: case["keyInputs"]["grid"].__setitem__("cell_size_m", 4),
            lambda case: case["rainfall"]["intervals"][0].__setitem__("rateMmHr", 55),
            lambda case: case["keyInputs"]["rainfall"]["hyetograph_interval_weights"].__setitem__(0, 2),
            lambda case: case["inlets"][0].__setitem__("cellIndex", 133),
            lambda case: case["inlets"][0].__setitem__("capacityM3s", 0.01),
            lambda case: case["output"].__setitem__("finalTimeSeconds", 300),
            lambda case: case["keyInputs"]["drainage"]["inlets"][0]["local_position_m"].__setitem__("north", -95),
            lambda case: case["inlets"].__setitem__(1, case["inlets"][0].copy()),
        )
        for mutation in mutations:
            with self.subTest(mutation=mutation):
                case = new_case(mutation)
                rehash(case)
                with self.assertRaises(CaseError):
                    self.validator.validate(encode(case))

    def test_missing_unknown_duplicate_and_unbounded_members_are_rejected(self):
        records = (
            b'{"format":"a","format":"b"}',
            b'{"value":NaN}',
            b'{}',
            BASE_BYTES + b"x" * MAX_REQUEST_BYTES,
            encode(new_case(lambda case: case.__setitem__("version", True))),
            encode(new_case(lambda case: case.__setitem__("solverCaseKey", "sha256:" + "1" * 64))),
            encode(new_case(lambda case: case.__setitem__("solverFlags", []))),
            encode(new_case(lambda case: rainfall_total(case, 501))),
        )
        for record in records:
            with self.subTest(data=record[:55]):
                with self.assertRaises(CaseError):
                    self.validator.validate(record)

    def test_nonuniform_rain_requires_time_alignment(self):
        case = new_case()
        rain = case["keyInputs"]["rainfall"]
        rain.update(temporal_pattern="earlyBurst", hyetograph_interval_weights=[3, 2.2, 1.5, 0.9, 0.55, 0.35],
                    duration_hours=0.25)
        rehash(case)
        with self.assertRaisesRegex(CaseError, "multiple of 30 minutes"):
            self.validator.validate(encode(case))

    def test_canonical_numbers_match_browser_notation(self):
        self.assertEqual(canonical_json([1.0, -0.0, 1e-7, 1e-6, 13.075, 1e20, 1e21]),
                         "[1,0,1e-7,0.000001,13.075,100000000000000000000,1e+21]")


class FixtureRunner:
    """Only a unit transport fixture adapted from the retained baseline run."""

    def __init__(self):
        self.calls = 0
        self.entered = Event()
        self.release = Event()
        self.error = None
        self.corrupt_result = False

    def run(self, case, raw):
        self.calls += 1
        self.entered.set()
        if not self.release.wait(3):
            raise SolveFailed("Test fixture was not released.")
        if self.error:
            raise self.error
        result = json.loads(BASE_RESULT.read_bytes())
        result.update(caseId=case["caseId"], caseFileSha256=sha256(raw))
        if self.corrupt_result:
            result["checks"]["volumeLedgerCloses"] = False
        return encode(result), 0.25

    def close(self):
        self.release.set()


class JobsTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.cache = Cache(self.folder.name)
        self.runner = FixtureRunner()
        self.jobs = Jobs(self.cache, self.runner)
        self.addCleanup(self.jobs.close)
        self.case = PilotCaseValidator().validate(BASE_BYTES)
        self.key = self.case["solverCaseKey"]

    def wait_for(self, result):
        stop = time.monotonic() + 5
        while time.monotonic() < stop:
            status = self.jobs.status(self.key)
            if status is not None and status["status"] == result:
                return status
            time.sleep(0.01)
        self.fail(f"Case never reached {result}; last status was {status}.")

    def test_running_requests_share_one_job_and_cache_is_verified_on_reuse(self):
        self.assertEqual(self.jobs.submit(self.case)["status"], "queued")
        self.assertTrue(self.runner.entered.wait(3))
        self.assertEqual(self.jobs.submit(self.case)["status"], "running")
        self.assertIsNone(self.cache.read(self.key))
        self.runner.release.set()
        finished = self.wait_for("complete")
        self.assertEqual(finished["source"], "computed")
        metadata, payload = self.cache.read(self.key)
        self.assertEqual(finished["sha256"], sha256(payload))
        self.assertEqual(finished["bytes"], len(payload))
        self.assertEqual(metadata["caseId"], self.case["caseId"])
        self.assertEqual(self.jobs.submit(self.case)["source"], "cache")
        self.assertEqual(self.runner.calls, 1)

        cache_file = self.cache.entry(self.key)
        cache_file.write_bytes(cache_file.read_bytes()[:-1] + b"X")
        self.assertIsNone(self.cache.read(self.key))
        self.assertEqual(self.jobs.status(self.key)["status"], "failed")
        self.assertEqual(self.jobs.submit(self.case)["status"], "queued")
        self.wait_for("complete")
        self.assertEqual(self.runner.calls, 2)

    def test_bounded_waiting_queue(self):
        self.jobs.submit(self.case)
        self.assertTrue(self.runner.entered.wait(3))
        validator = PilotCaseValidator()
        for rainfall in (110, 115):
            case = new_case(lambda value: rainfall_total(value, rainfall))
            self.assertEqual(self.jobs.submit(validator.validate(encode(case)))["status"], "queued")
        extra = new_case(lambda value: rainfall_total(value, 120))
        with self.assertRaises(QueueFull):
            self.jobs.submit(validator.validate(encode(extra)))

    def test_failed_check_and_failed_worker_can_retry_without_cached_success(self):
        self.runner.release.set()
        self.runner.error = SolveFailed("ANUGA exceeded its execution timeout.")
        self.jobs.submit(self.case)
        self.assertIn("timeout", self.wait_for("failed")["message"])
        self.assertIsNone(self.cache.read(self.key))
        self.runner.error = None
        self.runner.corrupt_result = True
        self.jobs.submit(self.case)
        self.wait_for("failed")
        self.assertIsNone(self.cache.read(self.key))
        self.runner.corrupt_result = False
        self.jobs.submit(self.case)
        self.wait_for("complete")
        self.assertEqual(self.runner.calls, 3)

    def test_local_cache_symlink_is_not_read(self):
        other = Path(self.folder.name) / "other"
        other.write_bytes(b"not a solver cache")
        self.cache.entry(self.key).symlink_to(other)
        self.assertIsNone(self.cache.read(self.key))
        self.assertEqual(other.read_bytes(), b"not a solver cache")

    def test_false_ledger_is_rejected_even_with_all_checks_true(self):
        request = new_case()
        result = json.loads(BASE_RESULT.read_bytes())
        result["accounting"]["ledger"][-1]["storageM3"] += 2
        with self.assertRaisesRegex(CaseError, "Solver ledger totals disagree"):
            verify_result(encode(result), request, BASE_BYTES)

    def test_intermediate_rain_must_match_the_case_even_when_ledger_closes(self):
        result = json.loads(BASE_RESULT.read_bytes())
        row = result["accounting"]["ledger"][1]
        row["rainfallAppliedM3"] += 2
        row["infiltrationM3"] += 2
        with self.assertRaisesRegex(CaseError, "Applied rain does not match"):
            verify_result(encode(result), new_case(), BASE_BYTES)

    def test_quantized_frames_must_agree_with_ledger_storage(self):
        result = json.loads(BASE_RESULT.read_bytes())
        result["frames"][0]["waterDepthM"][0] = 100000
        result["peakDepthM"][0] = max(frame["waterDepthM"][0] for frame in result["frames"])
        with self.assertRaisesRegex(CaseError, "Depth field storage disagrees"):
            verify_result(encode(result), new_case(), BASE_BYTES)

    def test_explicit_offline_mesh_does_not_change_the_service_default(self):
        result = json.loads(BASE_RESULT.read_bytes())
        result["solver"].update(refinement=4, triangles=65536)
        with self.assertRaisesRegex(CaseError, "Solver version or mesh does not match"):
            verify_result(encode(result), new_case(), BASE_BYTES)
        verify_result(encode(result), new_case(), BASE_BYTES, expected_refinement=4)
        result["accounting"]["ledger"][-1]["storageM3"] += 1
        with self.assertRaisesRegex(CaseError, "Solver ledger totals disagree"):
            verify_result(encode(result), new_case(), BASE_BYTES, expected_refinement=4)


class ProcessTests(unittest.TestCase):
    def test_timeout_kills_and_reaps_a_real_subprocess(self):
        with tempfile.TemporaryDirectory() as name:
            script = Path(name) / "wait.py"
            script.write_text("import time\ntime.sleep(30)\n")
            runner = PilotRunner(timeout=0.05)
            started = time.monotonic()
            try:
                with patch("services.solver.jobs.RUNNER", script), self.assertRaisesRegex(SolveFailed, "timeout"):
                    runner.run({}, b"{}")
                self.assertIsNone(runner.process)
                self.assertLess(time.monotonic() - started, 5)
            finally:
                runner.close()

    def test_nonzero_subprocess_does_not_produce_success(self):
        with tempfile.TemporaryDirectory() as name:
            script = Path(name) / "fail.py"
            script.write_text("raise SystemExit(2)\n")
            runner = PilotRunner(timeout=5)
            try:
                with patch("services.solver.jobs.RUNNER", script), self.assertRaisesRegex(SolveFailed, "failed"):
                    runner.run({}, b"{}")
            finally:
                runner.close()


class HandlerTests(unittest.TestCase):
    def request(self, method, path, *, origin=DEFAULT_ORIGIN, host=HOST, opt_in=True, body=b"", extra=()):
        headers = [("Host", host), ("Origin", origin)]
        if opt_in:
            headers.append(("X-Urban-Twin-Solver", "1"))
        if method == "POST":
            headers.extend((("Content-Length", str(len(body))), ("Content-Type", "application/json")))
        headers.extend(extra)
        raw_headers = "\r\n".join([f"{method} {path} HTTP/1.1", *(f"{key}: {value}" for key, value in headers), "", ""])
        handler = Handler.__new__(Handler)
        handler.rfile = io.BytesIO(raw_headers.encode("ascii") + body)
        handler.wfile = io.BytesIO()
        handler.requestline = ""
        handler.server = SimpleNamespace(origin=DEFAULT_ORIGIN, authorized_host=HOST, validator=PilotCaseValidator(),
                                        jobs=SimpleNamespace(submit=lambda case: {"status": "queued", "solverCaseKey": case["solverCaseKey"]}))
        handler.handle_one_request()
        response_headers, response_body = handler.wfile.getvalue().split(b"\r\n\r\n", 1)
        status = int(response_headers.split(b" ", 2)[1])
        return status, response_headers, response_body

    def test_authorized_submission_and_preflight(self):
        status, headers, body = self.request("POST", "/cases", body=BASE_BYTES)
        self.assertEqual(status, 202)
        self.assertEqual(json.loads(body)["status"], "queued")
        self.assertIn(("Access-Control-Allow-Origin: " + DEFAULT_ORIGIN).encode(), headers)
        status, headers, _ = self.request("OPTIONS", "/cases", opt_in=False, extra=(
            ("Access-Control-Request-Method", "POST"),
            ("Access-Control-Request-Headers", "content-type,x-urban-twin-solver"),
        ))
        self.assertEqual(status, 204)
        self.assertIn(b"Access-Control-Allow-Headers: Content-Type, X-Urban-Twin-Solver", headers)

    def test_origin_host_and_opt_in_are_enforced(self):
        for overrides in ({"origin": "http://localhost:4174"}, {"host": "127.0.0.1:4173"}, {"opt_in": False}):
            with self.subTest(overrides=overrides):
                self.assertEqual(self.request("POST", "/cases", body=BASE_BYTES, **overrides)[0], 403)
        self.assertEqual(loopback_origin("http://localhost:4179"), "http://localhost:4179")

    def test_http_size_and_schema_controls(self):
        self.assertEqual(self.request("POST", "/cases", body=b"x" * (MAX_REQUEST_BYTES + 1))[0], 413)
        self.assertEqual(self.request("POST", "/cases", body=b"{}")[0], 422)
        self.assertEqual(self.request("POST", "/unsupported", body=BASE_BYTES)[0], 404)
        self.assertEqual(self.request("POST", "/cases", body=BASE_BYTES, extra=(("Content-Length", "5"),))[0], 400)


if __name__ == "__main__":
    unittest.main()
