#!/usr/bin/env python3
"""Exercise the shipped executable on a Linux arm64 test system."""
import os
import platform
import signal
import subprocess
import sys
import time
from pathlib import Path

PROGRAM = Path(__file__).resolve().parents[2] / "public/lab/meteor"
SETTINGS = Path("/tmp/zm-meteor.velocity")


def check_case(config, velocity):
    proc = subprocess.Popen([PROGRAM], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    created = False
    try:
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            pid, status = os.waitpid(proc.pid, os.WUNTRACED | os.WNOHANG)
            if pid:
                assert os.WIFSTOPPED(status), status
                assert os.WSTOPSIG(status) == signal.SIGSTOP, status
                break
            time.sleep(0.01)
        else:
            raise AssertionError("meteor did not stop")
        state = Path(f"/proc/{proc.pid}/status").read_text().splitlines()
        assert any(line.startswith("State:\tT") for line in state)
        if config is not None:
            with SETTINGS.open("x", encoding="ascii") as handle:
                created = True
                handle.write(config)
        proc.send_signal(signal.SIGCONT)
        out, err = proc.communicate(timeout=5)
        if velocity is None:
            assert proc.returncode == 2 and b"expected two velocities" in err, (err, proc.returncode)
            return
        assert proc.returncode == 0 and not err, (err, proc.returncode)
        vx, vy = velocity
        assert out.decode().splitlines() == [
            f"BREAK {proc.pid} 50 35 18 12",
            *(f"FRAME {100*i} {500+vx*i} {350+vy*i}" for i in range(31)),
            "END",
        ]
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait(timeout=5)
        if created:
            SETTINGS.unlink()


if __name__ == "__main__":
    if platform.system() != "Linux" or platform.machine() not in ("aarch64", "arm64"):
        sys.exit("Run on a Linux arm64 system with /proc mounted.")
    if SETTINGS.exists() or SETTINGS.is_symlink():
        sys.exit(f"An existing {SETTINGS} would affect this test. Use a fresh guest.")
    for cfg, v in [
        (None, (18, 12)), ("-18 12\n", (-18, 12)), ("+40 -40\n", (40, -40)),
        ("0 0", (0, 0)), ("41 0", None), ("x y", None),
    ]:
        check_case(cfg, v)
    print("Passed four trajectory cases and two invalid-input cases.")
