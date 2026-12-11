#!/usr/bin/env python3
"""Publish the filesystem pages read on the way to the first debugger prompt."""
import argparse
from functools import lru_cache
import gzip
import io
import json
import os
from pathlib import Path
import tempfile

from index_runtime import encode, read_index_blob, store_blob

PAGE_BYTES = 32 * 1024
PAGES_PER_PACK = 128
PROFILE = Path(__file__).with_name("startup-pages.json")


def read_raw(directory, ref, limit):
    packed = read_index_blob(directory, ref, limit)
    with gzip.GzipFile(fileobj=io.BytesIO(packed)) as stream:
        raw = stream.read(ref["rawSize"] + 1)
    if len(raw) != ref["rawSize"]:
        raise ValueError("Incorrect size after decompressing " + ref["sha256"])
    return raw


def write_manifest(path, manifest):
    output = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    name = Path(output.name)
    try:
        with output:
            output.write(encode(manifest) + b"\n")
            os.fchmod(output.fileno(), 0o644)
        os.replace(name, path)
    finally:
        name.unlink(missing_ok=True)


def publish_startup_packs(folder, profile):
    manifest_path = folder / "manifest.json"
    manifest = json.loads(manifest_path.read_bytes())
    ref = manifest["indexed"]["index"]
    if ref["sha256"] != profile["indexSha256"]:
        if manifest.pop("startup", None) is not None:
            write_manifest(manifest_path, manifest)
        print("No startup page profile for this index. Using ordinary runtime blocks.")
        return

    directory = folder / "indexed"
    index = json.loads(read_raw(directory, ref, 48 * 1024**2))
    total = index["total"]
    chunk_size = index["chunkSize"]
    pages = profile["pages"]
    if (profile["pageSize"] != PAGE_BYTES or not 0 < chunk_size <= 4 * 1024**2
            or chunk_size % PAGE_BYTES or not isinstance(pages, list) or not pages
            or not all(type(p) is int and 0 <= p * PAGE_BYTES < total for p in pages)
            or len(pages) != len(set(pages))):
        raise ValueError("Invalid startup page profile or incompatible filesystem geometry")

    @lru_cache(maxsize=8)
    def chunk(i):
        blob = index["chunks"][i]
        if blob["rawSize"] != min(chunk_size, total - i * chunk_size):
            raise ValueError("Incorrect source chunk length")
        return read_raw(directory, blob, chunk_size)

    # A short first pack lets the first guest read complete while larger packs download.
    packs = []
    start = 0
    while start < len(pages):
        group = pages[start:start + (8 if start == 0 else PAGES_PER_PACK)]
        raw = bytearray()
        for page in group:
            i, offset = divmod(page * PAGE_BYTES, chunk_size)
            raw.extend(chunk(i)[offset:offset + PAGE_BYTES])
        packs.append(dict(**store_blob(directory, raw, 4), pages=group))
        start += len(group)

    manifest["startup"] = dict(version=1, indexSha256=ref["sha256"], pageSize=PAGE_BYTES, packs=packs)
    write_manifest(manifest_path, manifest)
    packed_size = sum(p["size"] for p in packs)
    print(f"Published {len(pages):,} startup pages in {len(packs)} packs ({packed_size:,} bytes).")


def prepare_startup_packs(folder):
    publish_startup_packs(folder, json.loads(PROFILE.read_bytes()))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runtime_dir", type=Path)
    prepare_startup_packs(parser.parse_args().runtime_dir)
