#!/usr/bin/env python3
"""Regenerate the read-only debugger replay using QEMU and a supplied ARM64 Linux Image."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
p = argparse.ArgumentParser(description=__doc__)
p.add_argument("--kernel", required=True, type=Path, help="ARM64 Linux Image with virtio-pci, virtio-blk, VFAT and devtmpfs")
p.add_argument("--output", type=Path, default=ROOT / "public/lab/nova-trace.json")
args = p.parse_args()
with tempfile.TemporaryDirectory(prefix="nova-record-") as tmp:
    work = Path(tmp)
    guest = work / "root"
    for directory in ("dev", "tmp"):
        (guest / directory).mkdir(parents=True)
    binary = ROOT / "public/lab/nova"
    shutil.copyfile(binary, guest / "nova")
    env = dict(os.environ, GOOS="linux", GOARCH="arm64", CGO_ENABLED="0", GOTOOLCHAIN="local", GOPROXY="off")
    env.setdefault("GOCACHE", str(work / "go-cache"))
    subprocess.run(["go", "build", "-trimpath", "-ldflags=-s -w -buildid=", "-o", guest / "init", HERE / "record_linux_arm64.go", HERE / "observe_linux_arm64.go"], check=True, env=env)
    # Fresh synthetic read-only FAT volume. Only init and the publicly shipped guest file are exposed.
    process = subprocess.run([
        "qemu-system-aarch64", "-machine", "virt", "-accel", "tcg", "-cpu", "max", "-m", "384",
        "-kernel", args.kernel.resolve(), "-drive", "file=fat:ro:" + str(guest) + ",format=raw,if=none,id=root,readonly=on",
        "-device", "virtio-blk-pci,drive=root", "-append",
        "console=ttyAMA0 root=/dev/vda1 ro rootfstype=vfat init=/init panic=-1 quiet",
        "-display", "none", "-monitor", "none", "-serial", "stdio", "-nic", "none", "-no-reboot",
    ], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=90, check=True)
    lines = process.stdout.decode("utf-8", errors="replace").splitlines()
    matches = [line.removeprefix("NOVA_TRACE ") for line in lines if line.startswith("NOVA_TRACE ")]
    if len(matches) != 1:
        raise SystemExit("No complete recording.\n" + "\n".join(lines[-8:]))
    trace = json.loads(matches[0])
    assert trace["elfSha256"] == hashlib.sha256(binary.read_bytes()).hexdigest()
    assert len(trace["frames"]) == 8 and trace["exitCode"] == 0
    assert trace["frames"][4]["stdout"] == "" and trace["frames"][5]["stdout"] == trace["stdout"]
    assert len(trace["stdout"].encode("utf-8")) == 154
    args.output.write_text(json.dumps(trace, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print("Recorded all eight user instructions, stdout and exit status.")
