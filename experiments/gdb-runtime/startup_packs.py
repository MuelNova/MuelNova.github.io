#!/usr/bin/env python3
"""Publish the filesystem pages used by Pwndbg startup and profiled commands."""
import argparse
from functools import lru_cache
import gzip
import io
import json
from pathlib import Path

from index_runtime import encode, read_index, read_index_blob, store_blob, write_atomic

PAGE_BYTES = 32 * 1024
PAGES_PER_PACK = 128
PACK_COMPRESSION_LEVEL = 7
PROFILE = Path(__file__).with_name("startup-pages.json")


def read_raw(directory, ref, limit):
    packed = read_index_blob(directory, ref, limit)
    with gzip.GzipFile(fileobj=io.BytesIO(packed)) as stream:
        raw = stream.read(ref["rawSize"] + 1)
    if len(raw) != ref["rawSize"]:
        raise ValueError("Incorrect size after decompressing " + ref["sha256"])
    return raw


def with_startup_pages(manifest, directory, *, profile=None, index=None, verify_only=False):
    """Derive the published page map from the canonical filesystem and recorded page order."""
    current = {k: v for k, v in manifest.items() if k not in ("startup", "full", "startupChunks")}
    ref = current["indexed"]["index"]
    if profile is None:
        profile = json.loads(PROFILE.read_bytes())
    if ref["sha256"] != profile["indexSha256"]:
        return current
    if index is None:
        index = read_index(directory, ref)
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
        packs.append(dict(**store_blob(directory, raw, PACK_COMPRESSION_LEVEL, verify_only=verify_only), pages=group))
        start += len(group)

    current["startup"] = dict(version=1, indexSha256=ref["sha256"], pageSize=PAGE_BYTES, packs=packs)
    return current


def publish_startup_packs(folder, profile):
    manifest_path = folder / "manifest.json"
    previous = json.loads(manifest_path.read_bytes())
    manifest = with_startup_pages(previous, folder / "indexed", profile=profile)
    if manifest != previous:
        write_atomic(manifest_path, encode(manifest) + b"\n")


def prepare_startup_packs(folder):
    publish_startup_packs(folder, json.loads(PROFILE.read_bytes()))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runtime_dir", type=Path)
    prepare_startup_packs(parser.parse_args().runtime_dir)
