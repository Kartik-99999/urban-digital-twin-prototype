"""Local HTTP bridge from the trusted pilot browser origin to the ANUGA runner.

Launch with the repository's pinned ANUGA interpreter:
    python -m services.solver.server
"""

from __future__ import annotations

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import signal
import sys
from threading import BoundedSemaphore

from .case_validation import CaseError, MAX_REQUEST_BYTES, PilotCaseValidator
from .jobs import Cache, Jobs, PilotRunner, QueueFull

LOOPBACK = "127.0.0.1"
DEFAULT_PORT = 8787
DEFAULT_ORIGIN = "http://127.0.0.1:4173"
OPT_IN_HEADER = "X-Urban-Twin-Solver"
CASE_PATH = re.compile(r"/cases/(sha256:[a-f0-9]{64})(/result)?")
ORIGIN_PATTERN = re.compile(r"http://(?:127\.0\.0\.1|localhost)(?::[1-9][0-9]{0,4})?")


class Handler(BaseHTTPRequestHandler):
    server_version = "UrbanPilotSolver/1"
    sys_version = ""

    def allowed_origin(self):
        return self.headers.get_all("Origin") == [self.server.origin]

    def authorize(self):
        if (self.headers.get_all("Host") != [self.server.authorized_host] or not self.allowed_origin()
                or self.headers.get_all(OPT_IN_HEADER) != ["1"]):
            self.reply(403, {"message": "Request origin, host or solver opt-in is not allowed."})
            return False
        return True

    def write_headers(self, status, *, length=0, content_type="application/json", preflight=False):
        self.send_response(status)
        self.send_header("Content-Length", str(length))
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Vary", "Origin")
        if self.allowed_origin():
            self.send_header("Access-Control-Allow-Origin", self.server.origin)
        if preflight:
            self.send_header("Access-Control-Allow-Methods", "GET, POST")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, " + OPT_IN_HEADER)
            if self.headers.get("Access-Control-Request-Private-Network") == "true":
                self.send_header("Access-Control-Allow-Private-Network", "true")
        self.end_headers()

    def reply(self, status, message):
        body = json.dumps(message, ensure_ascii=True, allow_nan=False, separators=(",", ":")).encode("utf-8")
        self.write_headers(status, length=len(body))
        self.wfile.write(body)

    def log_request(self, code="-", size="-"):
        # Browser polling would otherwise fill stderr with case identifiers.
        pass

    def do_OPTIONS(self):
        if self.headers.get_all("Host") != [self.server.authorized_host] or not self.allowed_origin():
            self.reply(403, {"message": "Request origin or host is not allowed."})
            return
        method = self.headers.get_all("Access-Control-Request-Method")
        requested = self.headers.get_all("Access-Control-Request-Headers") or []
        headers = {name.strip().lower() for value in requested for name in value.split(",")}
        allowed_path = (method == ["POST"] and self.path == "/cases") or (
            method == ["GET"] and CASE_PATH.fullmatch(self.path)
        )
        allowed_headers = headers <= {"content-type", OPT_IN_HEADER.lower()} and OPT_IN_HEADER.lower() in headers
        if not allowed_path or not allowed_headers:
            self.reply(403, {"message": "Solver preflight is not allowed."})
            return
        self.write_headers(204, preflight=True)

    def do_POST(self):
        if not self.authorize():
            return
        if self.path != "/cases":
            self.reply(404, {"message": "Unknown solver endpoint."})
            return
        lengths = self.headers.get_all("Content-Length") or []
        if self.headers.get_all("Transfer-Encoding") or len(lengths) != 1 or not re.fullmatch(r"[0-9]{1,9}", lengths[0]):
            self.reply(400, {"message": "Provide one exact Content-Length."})
            return
        length = int(lengths[0])
        if not 0 < length <= MAX_REQUEST_BYTES:
            self.reply(413, {"message": "Case exceeds the request size limit."})
            return
        types = self.headers.get_all("Content-Type") or []
        if len(types) != 1 or types[0].strip().lower() not in ("application/json", "application/json; charset=utf-8"):
            self.reply(415, {"message": "Provide application/json with UTF-8 case data."})
            return
        try:
            raw = self.rfile.read(length)
            if len(raw) != length:
                self.reply(400, {"message": "Request body ended before its declared length."})
                return
            case = self.server.validator.validate(raw)
            state = self.server.jobs.submit(case)
        except CaseError as error:
            self.reply(422, {"message": str(error)})
            return
        except QueueFull:
            self.reply(429, {"message": "The local solver queue is full. Try again after a calculation finishes."})
            return
        self.reply(200 if state["status"] == "complete" else 202, state)

    def do_GET(self):
        if not self.authorize():
            return
        match = CASE_PATH.fullmatch(self.path)
        if not match:
            self.reply(404, {"message": "Unknown solver endpoint."})
            return
        key, result = match.groups()
        if result:
            cached = self.server.jobs.cache.read(key)
            if cached is None:
                self.reply(404, {"message": "No verified result is available."})
                return
            _, payload = cached
            self.write_headers(200, length=len(payload))
            self.wfile.write(payload)
            return
        state = self.server.jobs.status(key)
        if state is None:
            self.reply(404, {"message": "Solver case was not found."})
            return
        self.reply(200, state)


class SolverHTTPServer(ThreadingHTTPServer):
    request_queue_size = 8

    def __init__(self, port, origin, validator, jobs):
        self.origin = origin
        self.validator = validator
        self.jobs = jobs
        self.slots = BoundedSemaphore(4)
        super().__init__((LOOPBACK, port), Handler)
        self.authorized_host = f"{LOOPBACK}:{self.server_port}"

    def get_request(self):
        connection, address = super().get_request()
        connection.settimeout(5)
        return connection, address

    def process_request(self, request, address):
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, address)
        except BaseException:
            self.slots.release()
            raise

    def process_request_thread(self, request, address):
        try:
            super().process_request_thread(request, address)
        finally:
            self.slots.release()


def loopback_origin(value):
    if not ORIGIN_PATTERN.fullmatch(value) or (value.count(":") == 2 and int(value.rsplit(":", 1)[1]) > 65535):
        raise argparse.ArgumentTypeError("Use an exact HTTP loopback origin without a path.")
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--origin", type=loopback_origin, default=DEFAULT_ORIGIN)
    parser.add_argument("--cache-dir", type=Path, default=Path.home() / ".cache/urban-twin-solver")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("port must be between 1 and 65535")
    validator = PilotCaseValidator()
    jobs = Jobs(Cache(args.cache_dir), PilotRunner())
    try:
        with SolverHTTPServer(args.port, args.origin, validator, jobs) as server:
            print(f"ANUGA service listening on http://{server.authorized_host} for {args.origin}.", flush=True)

            def stop(_signal, _frame):
                raise KeyboardInterrupt

            signal.signal(signal.SIGTERM, stop)
            server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        jobs.close()


if __name__ == "__main__":
    sys.exit(main())
