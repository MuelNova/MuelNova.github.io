#!/usr/bin/env python3
"""Turn the verified site overlay into a read-only, demand-paged Pwndbg tree.

Only /opt/pwndbg is exported. The guest's base root remains intact, so its
ordinary writable /tmp and its own init and shell are unchanged.
"""
import argparse
import gzip
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import posixpath
import re
import tarfile
import tempfile

CHUNK_BYTES = 1024 * 1024
PREFIX = "opt/pwndbg"
MAX_ENTRIES = 150_000


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()


def write_atomic(path, body):
    temporary = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    try:
        with temporary as f:
            f.write(body)
            os.fchmod(f.fileno(), 0o644)
        os.replace(temporary.name, path)
    finally:
        Path(temporary.name).unlink(missing_ok=True)


def ensure_blob(path, body, verify_only=False):
    if path.is_file() and path.stat().st_size == len(body) and path.read_bytes() == body:
        return
    if verify_only:
        raise ValueError(f"Missing or corrupt runtime blob: {path.name}")
    write_atomic(path, body)


def store_blob(output, raw, level):
    body = gzip.compress(raw, compresslevel=level, mtime=0)
    sha = hashlib.sha256(body).hexdigest()
    ensure_blob(output / (sha + ".gz.bin"), body)
    return dict(sha256=sha, size=len(body), rawSize=len(raw))


def read_index_blob(directory, ref, limit):
    digest = ref['sha256']
    if (not re.fullmatch('[0-9a-f]{64}', digest) or not 0 < ref['size'] <= limit + 65536
            or not 0 < ref['rawSize'] <= limit):
        raise ValueError('Invalid Pwndbg index descriptor')
    path = directory / (digest + '.gz.bin')
    if path.stat().st_size != ref['size']:
        raise ValueError(f'Incorrect size for {path.name}')
    packed = path.read_bytes()
    if hashlib.sha256(packed).hexdigest() != digest:
        raise ValueError(f'Incorrect digest for {path.name}')
    return packed


def read_index(directory, ref):
    packed = read_index_blob(directory, ref, 48 * 1024**2)
    with gzip.GzipFile(fileobj=io.BytesIO(packed)) as stream:
        raw = stream.read(ref['rawSize'] + 1)
    if len(raw) != ref['rawSize']:
        raise ValueError("Incorrect Pwndbg index length")
    return json.loads(raw)


PACK_BYTES = 8 * 1024**2
STARTUP_PROFILE = Path(__file__).with_name("startup-pages.json")


def startup_chunk_catalog(directory, ref, *, index=None, verify_only=False):
    """Pack the canonical gzip chunks touched by the recorded startup reads, in order."""
    profile = json.loads(STARTUP_PROFILE.read_bytes())
    if profile["indexSha256"] != ref["sha256"]:
        return None
    if index is None:
        index = read_index(directory, ref)
    page_size, pages = profile["pageSize"], profile["pages"]
    if (type(page_size) is not int or page_size <= 0 or index["chunkSize"] % page_size
            or not isinstance(pages, list) or not pages
            or not all(type(p) is int and 0 <= p * page_size < index["total"] for p in pages)):
        raise ValueError("Invalid Pwndbg startup page profile")
    positions = dict.fromkeys(p * page_size // index["chunkSize"] for p in pages)
    seen = {}
    packs = []
    members = []
    payload = bytearray()

    def flush():
        sha = hashlib.sha256(payload).hexdigest()
        ensure_blob(directory / (sha + ".pack.bin"), payload, verify_only)
        packs.append(dict(sha256=sha, size=len(payload), chunks=members.copy()))
        members.clear()
        payload.clear()

    for i in positions:
        chunk = index['chunks'][i]
        sha = chunk['sha256']
        if sha in seen:
            if seen[sha] != chunk:
                raise ValueError("Conflicting descriptors for the same runtime blob")
            continue
        seen[sha] = chunk
        data = read_index_blob(directory, chunk, 4 * 1024**2)
        if members and len(payload) + len(data) > PACK_BYTES:
            flush()
        members.append(i)
        payload.extend(data)
    if members:
        flush()
    return dict(version=1, indexSha256=ref['sha256'], packs=packs)


def with_startup_chunks(manifest, directory, *, index=None, verify_only=False):
    current = {k: v for k, v in manifest.items() if k not in ("startup", "full", "startupChunks")}
    catalog = startup_chunk_catalog(directory, current["indexed"]["index"], index=index, verify_only=verify_only)
    if catalog is not None:
        current["startupChunks"] = catalog
    return current


def build_index(archive, output, chunk_size=CHUNK_BYTES):
    output.mkdir(parents=True, exist_ok=True)
    entries = {}
    chunks = []
    buf = bytearray()
    offset = 0
    loader = None
    # The overlay was already verified while packaging. Work in tar-stream order:
    # no 650+ MiB temporary tree, no random reads in the gzip, one compressor.
    with tarfile.open(archive, "r|gz") as src:
        for m in src:
            name = m.name.rstrip("/")
            if name.startswith("/") or ".." in PurePosixPath(name).parts or "\\" in name:
                raise ValueError(f"Invalid overlay path: {name}")
            if name == "lib/ld-linux-aarch64.so.1" and m.issym():
                loader = posixpath.normpath(posixpath.join("/lib", m.linkname))
            if name != PREFIX and not name.startswith(PREFIX + "/"):
                continue
            path = name[len(PREFIX):] or "/"
            if path in entries or len(entries) >= MAX_ENTRIES:
                raise ValueError(f"Duplicate or excessive tree entry {path}")
            mode = m.mode & 0o777
            if m.isdir():
                entries[path] = ["d", mode]
            elif m.issym():
                dest = posixpath.normpath(posixpath.join(posixpath.dirname(name), m.linkname))
                if not dest.startswith(PREFIX + "/") and dest != PREFIX:
                    raise ValueError(f"Link outside mount: {path}")
                entries[path] = ["l", mode, m.linkname]
            elif m.islnk():
                if not m.linkname.startswith(PREFIX + "/"):
                    raise ValueError(f"Hard link outside mount: {path}")
                entries[path] = ["h", m.linkname[len(PREFIX):]]
            elif m.isreg():
                entries[path] = ["f", mode, offset, m.size]
                remaining = m.size
                stream = src.extractfile(m)
                while remaining:
                    data = stream.read(min(remaining, chunk_size - len(buf)))
                    if not data:
                        raise ValueError(f"Short read: {path}")
                    buf.extend(data)
                    remaining -= len(data)
                    offset += len(data)
                    if len(buf) == chunk_size:
                        chunks.append(store_blob(output, buf, 4))
                        buf.clear()
            else:
                raise ValueError(f"Unsupported overlay entry: {path}")
    if buf:
        chunks.append(store_blob(output, buf, 4))
    if not loader or not loader.startswith("/" + PREFIX + "/") or loader[len(PREFIX)+1:] not in entries:
        raise ValueError("Missing ARM64 loader within /opt/pwndbg")
    if "/bin/pwndbg" not in entries:
        raise ValueError("Missing Pwndbg launcher")
    body = dict(version=1, chunkSize=chunk_size, total=offset, interp=loader, chunks=chunks, entries=entries)
    index = store_blob(output, encode(body), 5)
    return dict(version=1, index=index)


def reuse_overlay(folder):
    manifest_file = folder / "manifest.json"
    manifest = json.loads(manifest_file.read_bytes())
    archive = folder / "root.tar.gz"
    digest = hashlib.sha256()
    with archive.open("rb") as f:
        for piece in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(piece)
    if manifest["size"] != archive.stat().st_size or manifest["sha256"] != digest.hexdigest():
        raise ValueError("Local archive does not match the verified runtime manifest")
    directory = folder / "indexed"
    manifest["indexed"] = build_index(archive, directory)
    manifest = with_startup_chunks(manifest, directory)
    # Publish the manifest only after every immutable blob exists.
    write_atomic(manifest_file, encode(manifest) + b"\n")
    print("Indexed Pwndbg runtime ready.", flush=True)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Index an existing verified Pwndbg overlay without downloading it again.")
    ap.add_argument("directory", type=Path, nargs="?", default=Path(__file__).resolve().parents[2]/"public/lab/gdb-runtime")
    reuse_overlay(ap.parse_args().directory.resolve())
