"""Local incident dashboard and approval package API."""

import argparse
import json
import re
import sqlite3
from contextlib import closing
from html import escape
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock
from time import monotonic
from urllib.parse import urlsplit

from investigator import EvidenceReader, Planner, investigate, now_iso


ROOT = Path(__file__).resolve().parent
MAX_REQUEST_BODY = 16_384
PROPOSALS = {
    "schema": [
        "Verify the incoming contract and units, then update the deployed transform's input mapping.",
        "Reporting transform and shipment analytics freshness.",
        "A unit mismatch can silently distort weights. Backfill can introduce duplicates.",
        "Replay a small affected window in staging. Compare normalized weights and counts against the source. "
        "Require no duplicate shipment IDs and two refreshes within the freshness limit.",
        "If parity or freshness checks fail, restore the prior transform revision. Reconcile any rows written "
        "by the rejected revision. The prior revision may still fail with the current source contract.",
    ],
    "throttle": [
        "Review the upstream quota and Retry-After behavior. Propose bounded backoff and reduced concurrency.",
        "Shipment ingestion throughput and downstream reporting freshness.",
        "Aggressive retries can worsen throttling. Lower concurrency can build backlog.",
        "Load-test staging at normal and peak traffic. Verify Retry-After is respected, 429s subside, "
        "and the queue drains without duplicate output.",
        "Restore the previous ingestion settings if backlog or 429s increase. Preserve checkpoints for reconciliation.",
    ],
    "access": [
        "Verify the ingestion service identity and required read permissions with the upstream owner.",
        "Requests from ingestion to the shipment API and the freshness of reporting.",
        "An overly broad permission grant exposes shipment data. A credential rotation can interrupt other clients.",
        "Verify the intended identity can read the required endpoint in staging. Confirm that unauthorized "
        "identities remain denied and ingestion and reporting resume.",
        "Restore the last approved access policy if validation fails. Reconcile ingestion from the last checkpoint.",
    ],
    "upstream": [
        "Check upstream service health and recent changes. Review bounded retries and dependency recovery with its owner.",
        "Shipment API availability, ingestion backlog, and reporting freshness.",
        "Retries can amplify an outage. Replaying accumulated records can create duplicates.",
        "Confirm successful upstream responses in staging and during recovery. Verify the backlog drains "
        "and reporting reaches its freshness limit without duplicate shipment IDs.",
        "Revert new retry settings if upstream errors or backlog increase. Preserve checkpoints for reconciliation.",
    ],
    "connection": [
        "Collect connection diagnostics from the ingestion host and review the affected network path with its owner.",
        "Ingestion requests to the shipment API and the downstream reporting refresh.",
        "A connection change can interrupt other consumers. Faster retries may overload a recovering dependency.",
        "Verify successful connections from the ingestion host, successful jobs, and two fresh reporting cycles.",
        "Restore the previous connection settings if other consumers regress. Preserve the ingestion checkpoint.",
    ],
    "payload": [
        "Validate the response against the published input contract and coordinate a compatible response with the API owner.",
        "Shipment ingestion and the reporting table fed by accepted responses.",
        "Permissive parsing can accept corrupt data. A more restrictive contract can reject valid records.",
        "Exercise normal and malformed responses in staging. Require valid shipment IDs and reconciled row counts.",
        "Restore the previous compatible response format or validator if legitimate shipments are rejected.",
    ],
    "quality": [
        "Verify the producer's weight semantics and quarantine invalid records for review.",
        "Invalid source rows and the freshness of downstream shipment reporting.",
        "Quarantine can undercount shipments. A broad rule can hide valid edge cases.",
        "Replay valid and invalid examples in staging. All valid rows must pass and invalid rows must be visible "
        "in quarantine with reconciled counts.",
        "Restore the previous validation policy if valid rows are blocked. Preserve quarantined rows for replay.",
    ],
    "sql": [
        "Review the deployed SQL and update the unresolved column reference against the storage schema.",
        "The affected transform and its downstream reporting table.",
        "A replacement column may have different semantics and change reporting values.",
        "Run the revised SQL against the staging schema. Compare result shape, totals, and freshness with expected values.",
        "Restore the last compatible transform if checks fail. Reconcile outputs written by an incorrect revision.",
    ],
}
PROPOSAL_FIELDS = ("change", "impact", "risk", "validation", "rollback")
REDACT = (
    re.compile(r"[\w.!#$%&'*+/=?^\x60{|}~-]+@[\w-]+(?:\.[\w-]+)+"),
    re.compile(r"(?i)\b(?:bearer\s+|(?:api[ _-]?key|password|passcode|secret|access[ _-]?token)"
               r"\s*[:=]\s*)[\"']?[^\s,;\"']+"),
    re.compile(r"(?i)\b(?:sk[-_]|gh[pousr]_|xox[baprs]-)[a-z0-9_-]{6,}\b"),
    re.compile(r"(?<![\w])(?:\+?\d[\s().-]*){9,14}\d(?![\w])"),
)


def mask_review(value):
    for pattern in REDACT:
        value = pattern.sub("[redacted]", value)
    return value


def connect(path):
    return closing(sqlite3.connect(path, timeout=4))


def initialize(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with connect(path) as db, db:
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("""
            CREATE TABLE IF NOT EXISTS reviews(
                signal_id INTEGER PRIMARY KEY, payload TEXT NOT NULL,
                state TEXT NOT NULL DEFAULT 'pending', decision TEXT
            )
        """)


def package(report, state="pending", decision=None):
    proposal = PROPOSALS.get(report["cause"])
    if decision:
        decision = {**decision, "reviewer": mask_review(decision["reviewer"]), "note": mask_review(decision["note"])}
    return {
        **report, "proposal": dict(zip(PROPOSAL_FIELDS, proposal)) if proposal else None,
        "review": {"state": state if proposal else "unavailable", "decision": decision},
        "execution": "outside_workflow",
    }


def markdown(report):
    signal = report["signal"]
    lines = [
        f"# Incident dossier {signal['id']}", "", f"**{report['title']}**", "",
        f"Stream: {signal['stream']}", f"Observed: {signal['observed_at']}",
        f"Classification: {report['classification']}", f"Domain: {report['domain']}",
        f"Severity: {report['severity']}", f"Confidence: {report['confidence']}",
        report["confidence_basis"], "",
    ]
    for label, key in (("Causal chain", "causal_chain"), ("Alternative explanations", "alternatives")):
        if report[key]:
            lines += [f"## {label}", *[
                f"- {item['statement']} [{', '.join(item['evidence_ids'])}]"
                for item in report[key]
            ], ""]
    if report["gaps"]:
        lines += ["## Missing evidence", *[f"- {gap}" for gap in report["gaps"]], ""]
    if report["proposal"]:
        lines += ["## Proposed remediation", "", *[
            f"- **{key.title()}** {value}" for key, value in report["proposal"].items()
        ], ""]
    review = report["review"]
    lines += ["## Human review", "", f"State: {review['state']}"]
    if review["decision"]:
        lines += [f"{key.title()}: {escape(val)}" for key, val in review["decision"].items()]
    lines += ["", "Execution is outside this workflow.", "", "## Evidence ledger", ""]
    lines += [f"- {item['id']} | {item['at']} | {item['component']} | {item['locator']} | "
              f"`{json.dumps(item['data'], ensure_ascii=False)}`" for item in report["evidence"]]
    lines += ["", "## Investigation trace", ""]
    lines += [f"- {step['at']} | {step['tool']} | {step['status']} | "
              f"{step['decision']} | {', '.join(step['evidence_ids']) or 'no records'}"
              for step in report["trace"]]
    lines += ["", "## Usage", "", "```json", json.dumps(report["usage"], indent=2), "```", ""]
    return "\n".join(lines)


class RequestError(Exception):
    def __init__(self, status, detail):
        super().__init__(detail)
        self.status = status


def valid_id(value):
    return type(value) is int and 0 < value < 2**63


class IncidentService:
    def __init__(self, evidence_path, review_path, external):
        evidence_path, review_path = Path(evidence_path).resolve(), Path(review_path).resolve()
        if evidence_path == review_path or (
            evidence_path.exists() and review_path.exists() and evidence_path.samefile(review_path)
        ):
            raise ValueError("The evidence source and approval store must be separate files.")
        self.reader = EvidenceReader(evidence_path)
        self.review_path = review_path
        self.external = external
        self.investigation_locks = tuple(Lock() for _ in range(16))
        initialize(review_path)

    def lookup(self, signal_id):
        with connect(self.review_path) as db:
            row = db.execute(
                "SELECT payload, state, decision FROM reviews WHERE signal_id=?", (signal_id,),
            ).fetchone()
        if row is None:
            raise RequestError(404, "Investigation package was not found.")
        return package(json.loads(row[0]), row[1], json.loads(row[2]) if row[2] else None)

    def signals(self):
        try:
            return {"signals": self.reader.feed()}
        except (sqlite3.Error, ValueError):
            raise RequestError(503, "Live telemetry is unavailable.") from None

    def recent(self):
        with connect(self.review_path) as db:
            rows = db.execute(
                "SELECT payload, state FROM reviews ORDER BY rowid DESC LIMIT 20",
            ).fetchall()
        reports = [(json.loads(body), state) for body, state in rows]
        return {"incidents": [{
            "id": report["signal"]["id"], "stream": report["signal"]["stream"], "title": report["title"],
            "classification": report["classification"], "review_state": state if report["cause"] else "unavailable",
        } for report, state in reports]}

    def create(self, body):
        signal_id = body.get("signal_id")
        if not valid_id(signal_id):
            raise RequestError(422, "signal_id must be a positive integer.")
        with self.investigation_locks[signal_id % len(self.investigation_locks)]:
            try:
                return self.lookup(signal_id)
            except RequestError as exc:
                if exc.status != 404:
                    raise
            try:
                anchor = self.reader.incident(signal_id)
                if anchor is None:
                    raise RequestError(404, "This signal has expired or is unavailable. Select a live signal.")
                report = investigate(self.reader, anchor, Planner(external=self.external))
            except (sqlite3.Error, ValueError):
                raise RequestError(503, "Telemetry could not be read.") from None
            with connect(self.review_path) as db, db:
                db.execute("INSERT OR IGNORE INTO reviews(signal_id,payload) VALUES(?,?)",
                           (signal_id, json.dumps(report)))
            return self.lookup(signal_id)

    def decide(self, signal_id, body):
        state, reviewer, note = body.get("state"), body.get("reviewer"), body.get("note", "")
        if state not in ("approved", "rejected", "returned"):
            raise RequestError(422, "Choose approve, reject, or send back.")
        if not isinstance(reviewer, str) or not isinstance(note, str) or len(reviewer) > 80 or len(note) > 1000:
            raise RequestError(422, "Reviewer and note must be valid text within the length limits.")
        try:
            reviewer.encode("utf-8")
            note.encode("utf-8")
        except UnicodeEncodeError:
            raise RequestError(422, "Reviewer and note must contain valid Unicode text.") from None
        if not reviewer.strip() or (state != "approved" and not note.strip()):
            raise RequestError(422, "A reviewer and a note for rejection or return are required.")
        report = self.lookup(signal_id)
        if not report["proposal"]:
            raise RequestError(409, "A supported diagnosis is required before review.")
        decision = {"reviewer": mask_review(reviewer.strip()), "note": mask_review(note.strip()), "at": now_iso()}
        with connect(self.review_path) as db, db:
            updated = db.execute(
                "UPDATE reviews SET state=?, decision=? WHERE signal_id=? AND state='pending'",
                (state, json.dumps(decision), signal_id),
            )
            if updated.rowcount != 1:
                raise RequestError(409, "This proposal already has a recorded decision.")
        return self.lookup(signal_id)


ASSETS = {
    "/": ("index.html", "text/html"),
    "/assets/index.html": ("index.html", "text/html"),
    "/assets/app.js": ("app.js", "text/javascript"),
    "/assets/style.css": ("style.css", "text/css"),
}
INCIDENT_ROUTE = re.compile(r"/api/incidents/([0-9]{1,19})(?:/(decision|export/(?:json|md)))?\Z")
DOCS = """<!doctype html><html lang="en"><meta charset="utf-8"><title>Dispatch Trace API</title>
<h1>Dispatch Trace API</h1><ul>
<li>GET /api/signals returns current freshness readings.</li>
<li>GET /api/incidents lists saved investigations.</li>
<li>POST /api/incidents accepts JSON with an integer signal_id.</li>
<li>GET /api/incidents/{id} returns the evidence and review package.</li>
<li>POST /api/incidents/{id}/decision accepts state, reviewer, and note. State is approved, rejected, or returned.</li>
<li>GET /api/incidents/{id}/export/json or /export/md returns the dossier.</li>
</ul></html>"""


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(10)

    def log_request(self, code="-", size="-"):
        pass

    def send_content(self, content, media, status=200, attachment=None):
        body = content.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", f"{media}; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        if attachment:
            self.send_header("Content-Disposition", f'attachment; filename="{attachment}"')
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def send_json(self, data, status=200, attachment=None):
        self.send_content(json.dumps(data, ensure_ascii=True, indent=2 if attachment else None),
                          "application/json", status, attachment)

    def json_body(self):
        if self.headers.get_content_type() != "application/json":
            raise RequestError(415, "Use application/json for this request.")
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= MAX_REQUEST_BODY:
                raise RequestError(413 if length > MAX_REQUEST_BODY else 422, "Request size is invalid.")
            raw = self.rfile.read(length)
            self.body_read = True
            body = json.loads(raw)
        except (ValueError, RecursionError):
            raise RequestError(422, "A valid JSON object is required.") from None
        if not isinstance(body, dict):
            raise RequestError(422, "A valid JSON object is required.")
        return body

    def discard_rejected_body(self):
        # A client may still be sending its body when we report a header-level error.
        # Closing with unread bytes can reset the connection before it receives the response.
        if self.body_read or self.headers.get("Transfer-Encoding") or self.headers.get("Expect"):
            return
        try:
            remaining = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return
        if not 0 < remaining <= MAX_REQUEST_BODY:
            return
        deadline = monotonic() + 0.25
        while remaining:
            timeout = deadline - monotonic()
            if timeout <= 0:
                break
            self.connection.settimeout(timeout)
            chunk = self.rfile.read1(remaining)
            if not chunk:
                break
            remaining -= len(chunk)

    def dispatch(self):
        method = "GET" if self.command == "HEAD" else self.command
        host = self.headers.get("Host", "")
        port = self.server.server_port
        if host.lower() not in ("127.0.0.1", "localhost", f"127.0.0.1:{port}", f"localhost:{port}"):
            raise RequestError(400, "Use the local Dispatch Trace URL.")
        origin = self.headers.get("Origin")
        if method == "POST" and origin and origin.lower() != f"http://{host.lower()}":
            raise RequestError(403, "Only local same-origin requests can submit changes.")
        try:
            path = urlsplit(self.path).path
        except ValueError:
            raise RequestError(400, "Invalid request path.") from None
        service = self.server.service
        if path in ASSETS and method == "GET":
            name, media = ASSETS[path]
            self.send_content((ROOT / "web" / name).read_text(encoding="utf-8"), media)
        elif path in ("/docs", "/docs/") and method == "GET":
            self.send_content(DOCS, "text/html")
        elif path == "/api/signals" and method == "GET":
            self.send_json(service.signals())
        elif path == "/api/incidents" and method in ("GET", "POST"):
            self.send_json(service.recent() if method == "GET" else service.create(self.json_body()))
        elif match := INCIDENT_ROUTE.fullmatch(path):
            signal_id, operation = int(match[1]), match[2]
            if not valid_id(signal_id):
                raise RequestError(404, "Investigation package was not found.")
            if operation == "decision" and method == "POST":
                self.send_json(service.decide(signal_id, self.json_body()))
            elif operation is None and method == "GET":
                self.send_json(service.lookup(signal_id))
            elif operation and operation.startswith("export/") and method == "GET":
                report = service.lookup(signal_id)
                if operation.endswith("/md"):
                    self.send_content(markdown(report), "text/markdown", attachment=f"incident-{signal_id}.md")
                else:
                    self.send_json(report, attachment=f"incident-{signal_id}.json")
            else:
                raise RequestError(405, "Method not allowed for this route.")
        elif path in ASSETS or path in ("/docs", "/docs/", "/api/signals", "/api/incidents"):
            raise RequestError(405, "Method not allowed for this route.")
        else:
            raise RequestError(404, "Route was not found.")

    def handle_request(self):
        self.body_read = False
        try:
            try:
                self.dispatch()
            except RequestError as exc:
                self.send_json({"detail": str(exc)}, exc.status)
                self.discard_rejected_body()
            except sqlite3.Error:
                self.send_json({"detail": "The local review store is unavailable."}, 503)
        except (ConnectionError, TimeoutError):
            self.close_connection = True

    do_GET = do_HEAD = do_POST = do_PUT = do_DELETE = do_PATCH = do_OPTIONS = handle_request


def create_server(evidence_path, review_path, port=0, external=True):
    service = IncidentService(evidence_path, review_path, external)
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.service = service
    return server


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", required=True, type=Path)
    parser.add_argument("--port", required=True, type=int)
    args = parser.parse_args()
    with create_server(args.data_dir / "platform.sqlite", args.data_dir / "approvals.sqlite", args.port) as server:
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
