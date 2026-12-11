#!/usr/bin/env python3
"""Build the embedded ELF using a cross-capable clang. No linker or libraries."""
import argparse
import os
from pathlib import Path
import struct
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
DEFAULT_OUTPUT = HERE.parent.parent / "public" / "lab" / "meteor"


def text_segment(obj):
    if obj[:6] != b"\x7fELF\x02\x01":
        raise ValueError("expected a little-endian ELF64 object")
    offset, = struct.unpack_from("<Q", obj, 40)
    size, count, str_index = struct.unpack_from("<HHH", obj, 58)
    sections = [struct.unpack_from("<IIQQQQIIQQ", obj, offset + size * i)
                for i in range(count)]
    strings = sections[str_index]
    names = obj[strings[4]:strings[4] + strings[5]]
    for s in sections:
        if s[1] in (4, 9) and s[5]:
            raise ValueError("image must be position independent with no relocations")
    for s in sections:
        if names[s[0]:].split(b"\0", 1)[0] == b".text":
            return obj[s[4]:s[4] + s[5]]
    raise ValueError("no .text section")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--cc", default=os.environ.get("CC", "clang"))
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as working:
        obj = Path(working) / "meteor.o"
        subprocess.run([args.cc, "--target=aarch64-linux-gnu", "-c",
                        str(HERE / "meteor.S"), "-o", str(obj)], check=True)
        data = text_segment(obj.read_bytes())
    assert data.startswith(b"\x7fELF\x02\x01")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_bytes(data)
    args.output.chmod(0o755)
    print(f"Built {len(data)} bytes → {args.output}")
