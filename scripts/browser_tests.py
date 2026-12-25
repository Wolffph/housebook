#!/usr/bin/env python3
"""Runs the browser tests in as many parts at once as the machine has cores.

python3 scripts/browser_tests.py        all tests
python3 scripts/browser_tests.py 1/2    the first half; the GitHub workflow spreads the halves over two machines
"""

import os
import subprocess
import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory

FOLDER = Path(__file__).resolve().parents[1] / "tests/frontend"


def split(files, n):
    """Into at most n parts of about equal size: largest file first, each into the currently smallest part"""
    parts = [[] for _ in range(n)]
    for file in sorted(files, key=lambda f: (-f.stat().st_size, f.name)):
        min(parts, key=lambda part: sum(f.stat().st_size for f in part)).append(file)
    return [part for part in parts if part]


def run(files, n):
    """One pytest per part. Shows their output one after another and returns 1 if a part fails, otherwise 0"""
    started, runs = time.monotonic(), []
    with TemporaryDirectory() as logs:
        try:
            for i, part in enumerate(split(files, n), 1):
                log = Path(logs, f"{i}.txt")
                with log.open("w") as out:
                    command = [sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", *map(str, part)]
                    runs.append((log, subprocess.Popen(command, stdout=out, stderr=subprocess.STDOUT)))
            failed = not runs
            for i, (log, process) in enumerate(runs, 1):
                failed |= process.wait() != 0
                seconds = time.monotonic() - started
                print(f"--- Part {i} of {len(runs)}, after {seconds:.0f} seconds ---\n{log.read_text()}", flush=True)
        finally:
            for _, process in runs:
                if process.poll() is None:
                    process.kill()
    return int(failed)


if __name__ == "__main__":
    share, shares = map(int, sys.argv[1].split("/")) if len(sys.argv) > 1 else (1, 1)
    files = split(FOLDER.glob("test_*.py"), shares)[share - 1]
    sys.exit(run(files, max(2, os.cpu_count() or 2)))
