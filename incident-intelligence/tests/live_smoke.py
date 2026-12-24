"""Exercise the real launcher, HTTP source, pipeline, and dashboard API."""

import json
import os
import signal
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.error import URLError
from urllib.request import ProxyHandler, Request, build_opener


def main():
    root = Path(__file__).resolve().parents[1]
    with socket.socket() as reservation:
        reservation.bind(("127.0.0.1", 0))
        port = reservation.getsockname()[1]
    opener = build_opener(ProxyHandler({}))

    def get(path, body=None):
        url = f"http://127.0.0.1:{port}{path}"
        request = Request(url) if body is None else Request(
            url, json.dumps(body).encode(), {"Content-Type": "application/json"},
        )
        with opener.open(request, timeout=9) as response:
            return response.read()

    def stop(process):
        if process.poll() is not None:
            return
        process.send_signal(signal.CTRL_BREAK_EVENT if sys.platform == "win32" else signal.SIGINT)
        try:
            process.wait(timeout=6)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
            raise RuntimeError("Launcher did not shut down cleanly")

    with tempfile.TemporaryDirectory() as runtime:
        command = [sys.executable, "run.py", "--port", str(port), "--data-dir", runtime]
        options = {"cwd": root,
                   "creationflags": subprocess.CREATE_NEW_PROCESS_GROUP if sys.platform == "win32" else 0}
        process = subprocess.Popen(command, **options)
        try:
            deadline = time.monotonic() + 45
            while True:
                if process.poll() is not None:
                    raise RuntimeError(f"Launcher exited with {process.returncode}")
                try:
                    signals = json.loads(get("/api/signals"))["signals"]
                    if len(signals) == 6 and any(
                        row["stream"] == "eu-dispatch" and row["freshness"] >= 9 for row in signals
                    ):
                        break
                except (URLError, TimeoutError):
                    pass
                if time.monotonic() >= deadline:
                    raise TimeoutError("Live signals did not become available")
                time.sleep(0.5)

            expected = {
                "eu-dispatch": "schema", "apac-dispatch": "throttle", "bulk-dispatch": "quality",
                "returns-dispatch": "sql", "express-dispatch": None, "na-dispatch": None,
            }
            assert b"Dispatch Trace" in get("/")
            assert b"refreshSignals" in get("/assets/app.js")
            duplicate = subprocess.run(command, **options, capture_output=True, timeout=10)
            assert duplicate.returncode != 0
            assert b"already running with this data directory" in duplicate.stderr, duplicate.stderr
            review_path = None
            for reading in signals:
                report = json.loads(get("/api/incidents", {"signal_id": reading["id"]}))
                assert report["cause"] == expected[reading["stream"]], report
                if reading["stream"] == "na-dispatch":
                    assert report["classification"] == "false_alarm"
                if reading["stream"] == "express-dispatch":
                    assert report["classification"] == "incident" and report["gaps"]
                if reading["stream"] == "eu-dispatch":
                    trigger = next((claim for claim in report["causal_chain"]
                                    if "source contract dropped parcel_weight" in claim["statement"]), None)
                    assert trigger and len(trigger["evidence_ids"]) == 5, report
                    base = f"/api/incidents/{reading['id']}"
                    review_path = base
                    if sample_dir := os.environ.get("DISPATCH_SAMPLE_DIR"):
                        samples = Path(sample_dir)
                        samples.mkdir(parents=True, exist_ok=True)
                        for extension in ("json", "md"):
                            (samples / f"schema-incident.{extension}").write_bytes(get(f"{base}/export/{extension}"))
                    decision = json.loads(get(f"{base}/decision", {"state": "approved", "reviewer": "Smoke test"}))
                    assert decision["review"]["state"] == "approved"
                    assert b"Execution is outside this workflow." in get(f"{base}/export/md")
                    assert json.loads(get(f"{base}/export/json"))["review"]["state"] == "approved"
            print("Live smoke passed for all six streams, approval, and both export formats.")
            if os.environ.get("DISPATCH_BROWSER_CHECK"):
                subprocess.run(
                    ["node", os.environ["DISPATCH_BROWSER_CHECK"]],
                    cwd=root, env={**os.environ, "DISPATCH_PORT": str(port)}, check=True,
                )
            stop(process)
            assert process.returncode == 0, process.returncode
            process = subprocess.Popen(command, **options)
            deadline = time.monotonic() + 15
            while True:
                if process.poll() is not None:
                    raise RuntimeError(f"Restart exited with {process.returncode}")
                try:
                    saved = json.loads(get(review_path))
                    assert saved["review"]["state"] == "approved"
                    assert saved["cause"] == "schema"
                    break
                except (URLError, TimeoutError):
                    if time.monotonic() >= deadline:
                        raise
                    time.sleep(0.25)
            print("Duplicate launcher was blocked. The saved approval survived shutdown and restart.")
        finally:
            stop(process)


if __name__ == "__main__":
    main()
