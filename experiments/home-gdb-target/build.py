"""Build the homepage fixture with Clang's native symbol and DWARF tables.

Clang compiles both C sources using the generated page layout.
The small ELF writer supplies separate read/execute and writable segments.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import struct as st
import subprocess
import tempfile

root = Path(__file__).resolve().parents[2]
assets = root / "public/lab"
native = Path(__file__).resolve().parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--check", action="store_true", help="verify the checked-in source and compiled ELF without writing")
parser.add_argument("--if-needed", action="store_true", help="reuse the released ELF when its sources and bytes match")
args = parser.parse_args()
source_path = assets / "zm.c"
inputs = json.loads(subprocess.check_output([os.environ.get("NODE", "node"),
                                           Path(__file__).with_name("site-defaults.mjs")]))
expected_page = bytearray()
site, layout = inputs["defaults"], inputs["layout"]

def field(key, value, size):
    if isinstance(value, str):
        encoded = value.encode("utf-8")
        if len(encoded) >= size or "\0" in value:
            raise ValueError(f"{key}: expected UTF-8 with room for a NUL within {size} bytes")
        expected_page.extend(encoded.ljust(size, b"\0"))
        lines = value.splitlines(keepends=True) or [""]
        # Preserve ANSI escape bytes in cv.txt using fixed-width C octal escapes.
        def quote(line):
            escaped = []
            for c in line:
                if ord(c) < 32 and c not in "\t\r\n":
                    escaped.append("\\" + format(ord(c), "03o"))
                else:
                    escaped.append(json.dumps(c, ensure_ascii=False)[1:-1])
            return '"' + ''.join(escaped) + '"'
        literal = "\n        ".join(quote(line) for line in lines)
    elif isinstance(value, list):
        if len(value) != size:
            raise ValueError(f"{key}: invalid RGB")
        expected_page.extend(bytes(value))
        literal = "{ " + ", ".join(map(str, value)) + " }"
    else:
        assert size == 1
        expected_page.extend(bytes([value]))
        literal = str(value)
    return literal

def declaration(name, node, indent="    "):
    dims = ""
    while node["kind"] == "array":
        dims += f'[{node["count"]}]'
        node = node["item"]
    kind = node["kind"]
    if kind == "record":
        inner = "\n".join(declaration(k, v, indent + "    ") for k, v in node["fields"].items())
        return f'{indent}struct {{\n{inner}\n{indent}}} {name}{dims};'
    if kind == "text": return f'{indent}char {name}{dims}[{node["size"]}];'
    if kind == "rgb": return f'{indent}unsigned char {name}{dims}[3];'
    return f'{indent}unsigned char {name}{dims};'

def initializer(name, node, value, indent=""):
    kind = node["kind"]
    if kind == "record":
        return "{\n" + "".join(indent+"    ."+key+" = "+initializer(key, child, value[key], indent+"    ")+",\n"
                                  for key, child in node["fields"].items()) + indent+"}"
    if kind == "array":
        if len(value) != node["count"]: raise ValueError(f"{name}: expected {node['count']} entries")
        return "{\n" + "".join(indent+"    "+initializer(name, node["item"], v, indent+"    ")+",\n" for v in value) + indent+"}"
    return field(name, value, node["size"])

def replace_region(c, start, end, text):
    if c.count(start) != 1 or c.count(end) != 1: raise ValueError(f"missing {start}")
    return c[:c.index(start)+len(start)] + "\n" + text + "\n" + c[c.index(end):]

defaults = ['static const struct Page initial_page __attribute__((used, nodebug, section(".zm.defaults"))) = {']
for key, node in layout.items():
    literal = initializer(key, node, site[key], "    ")
    if key == "extension":
        # The native extension starts with all bytes clear.
        assert not any(expected_page[-node["size"]:])
    else:
        defaults.append(f"    .{key} = {literal},")
defaults.append("};")
assert len(expected_page) == sum(node["size"] for node in layout.values())
c = source_path.read_text()
keys = list(layout)
assert keys[-1] == "extension"
decls = "\n".join(declaration(k, layout[k]) for k in keys[keys.index("sky_kana"):])

updated = replace_region(c, "    /* EXTENDED FIELDS BEGIN */", "    /* EXTENDED FIELDS END */", decls)
updated = replace_region(updated, "/* SITE DEFAULTS BEGIN */", "/* SITE DEFAULTS END */", "\n".join(defaults))
stages=inputs["stages"]
assert len(stages)==24 and all(0<=r["offset"] and 0<r["size"] and r["offset"]+r["size"]<=len(expected_page) for r in stages)
paint_defs = ["enum {"] + [f'    PAINT_{r["name"].upper()} = {i+1},' for i,r in enumerate(stages)] + [f'    PAINT_MAX_BYTES = {max(r["size"] for r in stages)+4}', "};"]
paint_defs += ["static const struct { unsigned short offset, size; } paint_ranges[] = {"] + [
    f'    {{ {r["offset"]}, {r["size"]} }}, /* {r["name"]} */' for r in stages
] + ["};"]
updated = replace_region(updated, "/* PAINT LAYOUT BEGIN */", "/* PAINT LAYOUT END */", "\n".join(paint_defs))
if updated != c:
    if args.check:
        raise SystemExit("zm.c defaults differ from the current site; rebuild the ELF")

elf = st.Struct("<16sHHIQQQIHHHHHH")
section = st.Struct("<IIQQQQIIQQ")
symbol = st.Struct("<IBBHQQ")
relocation = st.Struct("<QQq")
segment = st.Struct("<IIQQQQQQ")
base = 0x400000
phnum = 3


def align(n, alignment):
    return (n + alignment - 1) & -alignment


schema = json.dumps(layout, separators=(",", ":"), ensure_ascii=True).encode("ascii")
frame_inputs = {name: (native / name).read_bytes() for name in
                ("frame.c", "frame-state.h", "frame.stars")}
target_path = assets / "zm.md"
receipt = native / "build-state.json"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def build_state(binary):
    return {
        "source": digest(updated.encode()),
        "layout": digest(schema),
        "frame_sources": {name: digest(payload) for name, payload in frame_inputs.items()},
        "builder": digest(Path(__file__).read_bytes()),
        "elf": digest(binary),
    }


if args.if_needed and updated == c and target_path.exists() and receipt.exists():
    if build_state(target_path.read_bytes()) == json.loads(receipt.read_text()):
        print(f"{target_path.name}: up to date")
        raise SystemExit(0)


def frame_interface():
    # Clang sees the same packed Page, with named members in the final byte array.
    header = updated.split("extern struct Page page;", 1)[0]
    extent = layout["extension"]["size"]
    member = f"unsigned char extension[{extent}];"
    if header.count(member) != 1:
        raise ValueError("missing frame state member in page declaration")
    header = header.replace(member, "struct FrameState CHANNEL;")
    constants = updated[updated.index("enum { UNLINKAT"):updated.index("long system_call(long")]
    return ('#include "frame-state.h"\n' + header + constants +
            f'_Static_assert(sizeof(struct Page) == {len(expected_page)} && '
            f'__builtin_offsetof(struct Page, CHANNEL) == {len(expected_page)-extent}, '
            '"incompatible frame state");\n'
            'long system_call(long, long, long, long, long);\n'
            'int write_all_and_close(long, const void *, long);\n'
            'void copy_bytes(void *, const void *, unsigned int);\n')


def frame_data(source):
    filename = source["filename"]
    if filename in ("", ".", "..") or "/" in filename or "\0" in filename:
        raise ValueError("expected a filename within the guest run directory")
    note = "".join(line + "\n" for line in source["lines"]).encode("utf-8")
    path = b"/run/zm.md/" + filename.encode("utf-8") + b"\0"

    def byte_array(name, content):
        values = ", ".join(str(byte ^ 255) for byte in content)
        return f"static const unsigned char {name}[] = {{{values}}};\n"

    return byte_array("NOTE_BYTES", note) + byte_array("PATH_BYTES", path)


with tempfile.TemporaryDirectory() as temp:
    work = Path(temp)
    data = json.loads(subprocess.check_output([os.environ.get("NODE", "node"),
                                               root / "scripts/starlight.ts", "frame"]))
    names = data["names"]
    if not all(re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]*", name) for pair in names.items() for name in pair):
        raise ValueError("invalid native field name")
    obj = work / "zm.o"
    (work / "zm.c").write_text(updated)
    (work / "frame.c").write_bytes(frame_inputs["frame.c"])
    (work / "frame-state.h").write_bytes(frame_inputs["frame-state.h"])
    (work / "frame-names.h").write_text("".join(f"#define {k} {v}\n" for k, v in names.items()))
    (work / "frame-data.h").write_text(frame_data(data))
    (work / "frame-interface.h").write_text(frame_interface())
    clang = [os.environ.get("CC", "clang"), "--target=aarch64-linux-gnu",
             "-ffreestanding", "-fno-builtin", "-fno-stack-protector", "-fno-pic",
             "-fno-pie", "-mcmodel=tiny", "-O0", "-gdwarf-4",
             "-fdebug-compilation-dir=/var/www", "-fno-omit-frame-pointer",
             "-funwind-tables", "-gno-column-info"]
    subprocess.run([*clang, "-emit-llvm", "-c", "frame.c", "-o", "frame.bc"],
                   check=True, cwd=work)
    subprocess.run([*clang, "-Xclang", "-mlink-bitcode-file", "-Xclang", "frame.bc",
                    "-c", "zm.c", "-o", obj], check=True, cwd=work)
    data = obj.read_bytes()
header = list(elf.unpack_from(data))
assert header[1:3] == [1, 183]  # ELF relocatable, AArch64
sections = [list(section.unpack_from(data, header[6] + i * section.size))
            for i in range(header[12])]
buffers = [bytearray(data[h[4]:h[4] + h[5]]) for h in sections]
# Clang completed both C initializers. Copy the public initial values into
# the writable global whose debugger type is provided by the native module.
# Discard the build-only defaults so the ELF carries a single copy of the CV.
names = buffers[header[13]]
defaults_section, = [i for i,h in enumerate(sections)
                     if names[h[0]:].split(b"\0", 1)[0] == b".zm.defaults"]
initial = bytes(buffers[defaults_section])
if initial != expected_page:
    raise SystemExit("compiled page initializer differs from the site defaults")
sections[defaults_section][2] = sections[defaults_section][5] = 0
buffers[defaults_section] = bytearray()
address = lambda i: sections[i][3]
cursor = elf.size + phnum * segment.size
# Keep section indices stable for symbols and debug tables.
for writable in (False, True):
    if writable:
        cursor = align(cursor, 4096)
        rw = cursor
    for i, h in enumerate(sections):
        if h[2] & 2 and bool(h[2] & 1) == writable:
            assert h[1] == 1 and not (writable and h[2] & 4)
            cursor = align(cursor, h[8])
            h[3], h[4] = base + cursor, cursor
            cursor += h[5]
    if not writable:
        rx_end = cursor
rw_end = cursor

table = next(i for i, h in enumerate(sections) if h[1] == 2)
strings = buffers[sections[table][6]]
symbols = list(symbol.iter_unpack(buffers[table]))
entry = None
objects = {}
for i, (name, info, other, idx, val, size) in enumerate(symbols):
    assert i == 0 or idx != 0, "unexpected undefined symbol"
    if idx == defaults_section:
        # The unused temporary initializer has no references.
        info, name, size = 0, 0, 0
    label = bytes(strings[name:].split(b'\0', 1)[0])
    if label == b'page':
        if size != len(initial):
            raise SystemExit("native page storage and initial data differ in size")
        buffers[idx][val:val + size] = initial
    val += address(idx) if idx < len(sections) else 0
    symbol.pack_into(buffers[table], i * symbol.size, name, info, other, idx, val, size)
    if label in (b'page', b'title_sample'):
        objects[label] = (idx, val, size)
    if label == b'_start':
        entry = val
assert entry is not None
for i, h in enumerate(sections):
    if h[1] != 4:
        continue
    assert h[6] == table
    target, buf = h[7], buffers[h[7]]
    for pos, info, addend in relocation.iter_unpack(buffers[i]):
        kind, sym = info & 0xffffffff, info >> 32
        value = symbol.unpack_from(buffers[table], symbol.size * sym)[4] + addend
        delta = value - address(target) - pos
        if kind in (257, 258, 261):  # ABS64, ABS32, PREL32
            st.pack_into({257: "<Q", 258: "<I", 261: "<i"}[kind], buf, pos, delta if kind == 261 else value)
        elif kind == 274:  # ADR_PREL_LO21
            assert -(1 << 20) <= delta < 1 << 20
            op, = st.unpack_from("<I", buf, pos)
            op = (op & ~0x60ffffe0) | ((delta & 3) << 29) | (((delta >> 2) & 0x7ffff) << 5)
            st.pack_into("<I", buf, pos, op)
        elif kind == 283:  # CALL26
            assert delta % 4 == 0 and -(1 << 27) <= delta < 1 << 27
            st.pack_into("<I", buf, pos, 0x94000000 | ((delta >> 2) & 0x3ffffff))
        else:
            raise ValueError(f"unsupported zm.c relocation {kind}")
    sections[i], buffers[i] = [0] * 10, b""

for i, h in enumerate(sections):
    if h[1] and not h[2] & 2:
        cursor = align(cursor, h[8] or 1)
        h[4] = cursor
        cursor += h[5]
shoff = align(cursor, 8)
output = bytearray(shoff + len(sections) * section.size)
for i, h in enumerate(sections):
    if not h[1]:
        continue
    output[h[4]:h[4] + h[5]] = buffers[i]
    section.pack_into(output, shoff + i * section.size, *h)
elf.pack_into(output, 0, header[0], 2, 183, 1, entry, elf.size, shoff, 0,
              elf.size, segment.size, phnum, section.size, len(sections), header[13])
for i, ph in enumerate([(1, 5, 0, base, base, rx_end, rx_end, 4096),
                        (1, 6, rw, base + rw, base + rw, rw_end - rw, rw_end - rw, 4096),
                        (0x6474e551, 6, 0, 0, 0, 0, 0, 16)]):
    segment.pack_into(output, elf.size + i * segment.size, *ph)
title_sample = b"0123456789ABCDEF" * 2
assert len(title_sample) == layout["title"]["size"]
for name, expected in ((b"page", expected_page), (b"title_sample", title_sample)):
    index, value, size = objects[name]
    sec = sections[index]
    at = sec[4] + value - sec[3]
    assert size == len(expected) and output[at:at + size] == expected, f"linked {name!r} differs from site data"
if args.check:
    if target_path.read_bytes() != output:
        raise SystemExit("zm.md differs from a fresh build using this Clang; rebuild to update it")
    if not receipt.exists() or build_state(output) != json.loads(receipt.read_text()):
        raise SystemExit("build-state.json differs from the current sources; rebuild to update it")
else:
    # Finish compilation and verification before publishing any regenerated files.
    def publish(path, payload, mode=0o644):
        if path.exists() and path.read_bytes() == payload:
            return
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
            handle.write(payload)
        temporary = Path(handle.name)
        try:
            temporary.chmod(mode)
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)

    publish(source_path, updated.encode())
    publish(target_path, output, 0o755)
    publish(receipt, (json.dumps(build_state(output), indent=2) + "\n").encode())
print(f"{target_path.name}: {len(output)} bytes; verified the complete {len(expected_page)}-byte page and the full-width {len(title_sample)}-byte title sample")
