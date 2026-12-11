#!/usr/bin/env python3
"""Cross-check the published recording against the shipped nova ELF without a VM."""
import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[2]
path = Path(sys.argv[1]) if len(sys.argv) > 1 else root / "public/lab/nova-trace.json"
trace = json.loads(path.read_bytes())
binary = (root / "public/lab/nova").read_bytes()
assert trace["version"] == 1 and trace["arch"] == "aarch64"
assert trace["elfSha256"] == hashlib.sha256(binary).hexdigest()
assert trace["exitCode"] == 0 and len(trace["frames"]) == 8
entry = int.from_bytes(binary[24:32], "little")
base = 0x400000
expected_regs = {"x" + str(i) for i in range(31)} | {"sp", "pc", "pstate"}
for i, frame in enumerate(trace["frames"]):
    regs = frame["registers"]
    assert set(regs) == expected_regs
    pc = int(frame["pc"], 16)
    assert pc == entry + 4*i and regs["pc"] == frame["pc"]
    assert bytes.fromhex(frame["bytes"]) == binary[pc-base:pc-base+4]
    assert len(frame["stack"]) == 4
    for j, slot in enumerate(frame["stack"]):
        assert int(slot["address"], 16) == int(regs["sp"], 16) + 8*j
    assert frame["stack"][0]["value"] == "0x1"
    assert [slot["value"] for slot in frame["stack"][2:]] == ["0x0", "0x0"]
    assert frame["stdout"] == ("" if i < 5 else trace["stdout"])
write = trace["frames"][4]["registers"]
addr = int(write["x1"], 16) - base
size = int(write["x2"], 16)
assert write["x0"] == "0x1" and write["x8"] == "0x40"
assert binary[addr:addr+size] == trace["stdout"].encode()
assert int(trace["frames"][5]["registers"]["x0"], 16) == size == 154
assert trace["frames"][-1]["registers"]["x8"] == "0x5d"
assert trace["frames"][-1]["registers"]["x0"] == "0x0"
print("Verified instructions, register snapshots, initial stack, write and exit against the distributed ELF.")
