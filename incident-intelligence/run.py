"""Start the live demo and its local dashboard from one command."""

import argparse
import os
import signal
import sqlite3
import subprocess
import sys
import time
from contextlib import closing
from pathlib import Path


ROOT = Path(__file__).resolve().parent


def shutdown(_signum, _frame):
    raise KeyboardInterrupt


def run_children(runtime, port):
    pipeline_env = {key: value for key, value in os.environ.items() if key != "GROQ_API_KEY"}
    children = []
    signal.signal(signal.SIGTERM, shutdown)
    if hasattr(signal, "SIGBREAK"):
        signal.signal(signal.SIGBREAK, shutdown)
    try:
        children.append(subprocess.Popen(
            [sys.executable, "server.py", "--data-dir", str(runtime), "--port", str(port)], cwd=ROOT,
        ))
        children.append(subprocess.Popen(
            [sys.executable, "platform_demo.py", "--database", str(runtime / "platform.sqlite")],
            cwd=ROOT, env=pipeline_env,
        ))
        print(f"Dispatch Trace at http://127.0.0.1:{port}", flush=True)
        while all(child.poll() is None for child in children):
            time.sleep(0.25)
        return next(child.returncode for child in children if child.returncode is not None)
    except KeyboardInterrupt:
        return 0
    finally:
        for child in children:
            if child.poll() is None:
                child.terminate()
        for child in children:
            try:
                child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--data-dir", type=Path, default=ROOT / ".runtime")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("port must be between 1 and 65535")
    runtime = args.data_dir.resolve()
    runtime.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(runtime / "launcher.lock", timeout=0)) as lock:
        try:
            lock.execute("BEGIN IMMEDIATE")
        except sqlite3.OperationalError as exc:
            if exc.sqlite_errorcode != sqlite3.SQLITE_BUSY:
                raise
            parser.error("Dispatch Trace is already running with this data directory.")
        return run_children(runtime, args.port)


if __name__ == "__main__":
    sys.exit(main())
