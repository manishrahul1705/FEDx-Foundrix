"""Run a synthetic shipment pipeline and publish live operational telemetry."""

import argparse
import json
import math
import sqlite3
import time
from contextlib import closing
from dataclasses import dataclass
from http.client import HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.error import HTTPError
from urllib.request import ProxyHandler, build_opener


SCENARIOS = {
    "schema": "eu-dispatch",
    "throttle": "apac-dispatch",
    "healthy": "na-dispatch",
    "partial": "express-dispatch",
    "quality": "bulk-dispatch",
    "sql": "returns-dispatch",
}
FRESHNESS_LIMIT = 6
LOCAL_HTTP = build_opener(ProxyHandler({}))
MAX_PAYLOAD = 4096


@dataclass(frozen=True)
class SourceResult:
    status: int | None
    payload: dict | None = None
    retry_after: int | None = None
    fault: str | None = None


def connect(path: Path) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path)
    db.execute("PRAGMA journal_mode=WAL")
    db.executescript("""
    CREATE TABLE IF NOT EXISTS telemetry (
        id INTEGER PRIMARY KEY AUTOINCREMENT, stream TEXT NOT NULL, cycle TEXT NOT NULL,
        observed REAL NOT NULL, kind TEXT NOT NULL, component TEXT NOT NULL,
        record TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS telemetry_scope ON telemetry(stream, kind, observed);
    CREATE TABLE IF NOT EXISTS shipments (
        stream TEXT, shipment_id TEXT, payload TEXT,
        PRIMARY KEY(stream, shipment_id)
    );
    CREATE TABLE IF NOT EXISTS reporting (
        stream TEXT PRIMARY KEY, rows INTEGER NOT NULL, watermark REAL NOT NULL
    );
    """)
    return db


class ShipmentSource(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        stream = self.path.removeprefix("/shipments/")
        scenario = self.server.scenarios.get(stream)
        if not self.path.startswith("/shipments/") or scenario is None:
            self.send_error(404)
            return
        if scenario == "throttle":
            self.send_response(429)
            self.send_header("Retry-After", "12")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        field = "parcel_weight_kg" if scenario in {"schema", "partial"} else "parcel_weight"
        payload = json.dumps({"shipment_id": str(time.time_ns()), field: -9 if scenario == "quality" else 3.2})
        body = payload.encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def invalid_constant(value):
    raise ValueError(f"Non-finite JSON value: {value}")


def fetch_shipment(endpoint, stream) -> SourceResult:
    try:
        with LOCAL_HTTP.open(f"{endpoint}/shipments/{stream}", timeout=2) as response:
            status = response.status
            if status != 200:
                return SourceResult(status)
            body = response.read(MAX_PAYLOAD + 1)
            try:
                payload = json.loads(body, parse_constant=invalid_constant) if len(body) <= MAX_PAYLOAD else None
            except (ValueError, RecursionError):
                payload = None
            if not isinstance(payload, dict) or not isinstance(payload.get("shipment_id"), str) or not payload["shipment_id"]:
                return SourceResult(status, fault="invalid_payload")
            return SourceResult(status, payload)
    except HTTPError as exc:
        with exc:
            value = exc.headers.get("Retry-After", "")
            return SourceResult(exc.code, retry_after=int(value) if value.isascii() and value.isdecimal()
                                and len(value) <= 6 else None)
    except (OSError, HTTPException):
        return SourceResult(None, fault="connection")


def tick(db: sqlite3.Connection, stream: str, scenario: str, now: float, fetch) -> None:
    cycle = str(time.time_ns())
    result = fetch(stream, scenario)

    def emit(kind, component, **record):
        db.execute(
            "INSERT INTO telemetry(stream, cycle, observed, kind, component, record) "
            "VALUES(?,?,?,?,?,?)", (stream, cycle, now, kind, component, json.dumps(record)),
        )

    with db:
        db.execute("INSERT OR IGNORE INTO reporting VALUES(?,0,?)", (stream, now))
        fields = ["shipment_id", "parcel_weight"]
        if scenario in {"schema", "partial"}:
            fields[1] = "parcel_weight_kg"
        if scenario != "partial":
            emit("contract", "shipment-api", fields=fields, unit="kg", revision=f"source-{fields[1]}")
        query_field = "route_cost" if scenario == "sql" else "parcel_weight"
        if scenario != "partial":
            emit("deployment", "transform", required_field=query_field,
                 revision=f"transform-{query_field}", unit="kg")

        if result.status != 200 or result.fault:
            emit("source", "shipment-api", http_status=result.status, retry_after=result.retry_after, fault=result.fault)
            emit("ingest", "ingestion", outcome="blocked", http_status=result.status, fault=result.fault)
            emit("job", "transform", outcome="skipped", error="no_input")
        else:
            emit("source", "shipment-api", http_status=200)
            db.execute("INSERT INTO shipments VALUES(?,?,?)", (stream, cycle, json.dumps(result.payload)))
            emit("ingest", "ingestion", outcome="accepted", fields=list(result.payload))
            try:
                # The SQL runs on the actual ingested row. The field is demo-controlled.
                if query_field == "route_cost":
                    weight, weight_type = db.execute(
                        "SELECT route_cost, typeof(route_cost) FROM shipments WHERE stream=? AND shipment_id=?",
                        (stream, cycle),
                    ).fetchone()
                else:
                    field_path = f"$.{query_field}"
                    weight, weight_type = db.execute(
                        "SELECT json_extract(payload, ?), json_type(payload, ?) "
                        "FROM shipments WHERE stream=? AND shipment_id=?",
                        (field_path, field_path, stream, cycle),
                    ).fetchone()
                if weight_type is None:
                    emit("job", "transform", outcome="failed", error="missing_field", field=query_field)
                elif weight_type not in ("integer", "real") or not math.isfinite(weight) or weight <= 0:
                    emit("job", "transform", outcome="failed", error="invalid_value", field=query_field)
                    emit("quality", "ingestion", field=query_field, rule="positive_weight", invalid_rows=1)
                else:
                    db.execute("UPDATE reporting SET rows=rows+1, watermark=? WHERE stream=?", (now, stream))
                    emit("job", "transform", outcome="success")
            except sqlite3.OperationalError as exc:
                if scenario != "sql" or "no such column" not in str(exc):
                    raise
                emit("job", "transform", outcome="failed", error="invalid_sql_column", field=query_field)

        rows, watermark = db.execute("SELECT rows, watermark FROM reporting WHERE stream=?", (stream,)).fetchone()
        emit("metric", "reporting", freshness=round(now - watermark, 2),
             threshold=FRESHNESS_LIMIT, row_count=rows)


def run(path: Path, interval: float) -> None:
    with ThreadingHTTPServer(("127.0.0.1", 0), ShipmentSource) as source:
        source.scenarios = {stream: scenario for scenario, stream in SCENARIOS.items()}
        thread = Thread(target=source.serve_forever, daemon=True)
        thread.start()
        endpoint = f"http://127.0.0.1:{source.server_port}"

        def fetch(stream, _scenario):
            return fetch_shipment(endpoint, stream)

        try:
            with closing(connect(path)) as db:
                first_cycle = True
                while True:
                    now = time.time()
                    for scenario, stream in SCENARIOS.items():
                        active = "healthy" if first_cycle and scenario == "schema" else scenario
                        source.scenarios[stream] = active
                        tick(db, stream, active, now, fetch)
                    first_cycle = False
                    with db:
                        db.execute("DELETE FROM telemetry WHERE observed < ?", (now - 900,))
                        cutoff = str(int((now - 900) * 1e9)).zfill(19)
                        db.execute("DELETE FROM shipments WHERE shipment_id < ?", (cutoff,))
                    time.sleep(interval)
        finally:
            source.shutdown()
            thread.join()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--database", type=Path, required=True)
    parser.add_argument("--interval", type=float, default=2)
    args = parser.parse_args()
    if args.interval <= 0:
        parser.error("interval must be positive")
    try:
        run(args.database, args.interval)
    except KeyboardInterrupt:
        pass
