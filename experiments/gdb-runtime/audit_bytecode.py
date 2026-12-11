"""Read-only audit of cache/source pairs for a pinned CPython 3.13 runtime index.

Run with CPython 3.13 itself. Its PEP 552 hash and magic number are the same
across architectures. Never execute or unmarshal code from the archive.
"""
import argparse
from functools import lru_cache
import gzip
import hashlib
import importlib.util
import json
from pathlib import Path, PurePosixPath
import posixpath
import struct
import sys


def blob_bytes(directory, ref):
    packed = (directory / (ref['sha256'] + '.gz.bin')).read_bytes()
    if len(packed) != ref['size'] or hashlib.sha256(packed).hexdigest() != ref['sha256']:
        raise ValueError('Runtime blob integrity check failed')
    data = gzip.decompress(packed)
    if len(data) != ref['rawSize']:
        raise ValueError('Invalid decompressed runtime blob')
    return data


def audit(directory, *, target_tag='cpython-313'):
    if sys.implementation.name != 'cpython' or sys.implementation.cache_tag != target_tag:
        raise ValueError(f'Run with matching CPython to validate {target_tag} bytecode')
    ref = json.loads((directory / 'manifest.json').read_text())['indexed']['index']
    directory = directory / 'indexed'
    idx = json.loads(blob_bytes(directory, ref))
    files, chunk_size = idx['entries'], idx['chunkSize']
    # The embedded import optimization is limited to this read-only mount.
    # Check directory aliases too: a symlink prefix must never reach a mutable
    # location elsewhere in the guest, even if its remaining path ends in .pyc.
    mount = '/opt/pwndbg'
    for path, item in files.items():
        if item[0] != 'l':
            continue
        target = item[2]
        real = posixpath.normpath(posixpath.join(mount, posixpath.dirname(path).lstrip('/'), target))
        key = posixpath.normpath(posixpath.join(posixpath.dirname(path), target))
        if (posixpath.isabs(target) or not (real == mount or real.startswith(mount + '/'))
                or key not in files):
            raise ValueError('Link leaves immutable runtime index: '+path)

    @lru_cache(maxsize=3)
    def chunk(i):
        return blob_bytes(directory, idx['chunks'][i])

    def read(entry, length):
        at, size = entry[2:]
        if length > size: raise ValueError('Truncated file in Pwndbg index')
        end = at + length
        return b''.join(chunk(i)[max(0, at - i*chunk_size):end - i*chunk_size]
                        for i in range(at//chunk_size, (end+chunk_size-1)//chunk_size))

    tag = sys.implementation.cache_tag
    expected, actual = {}, {}
    source_bytes = cache_bytes = 0
    def resolve(path):
        seen = set()
        while path in files and files[path][0] in ('h', 'l'):
            if path in seen: raise ValueError('Loop in Python source link: '+path)
            seen.add(path)
            item = files[path]
            path = item[1] if item[0] == 'h' else posixpath.normpath(posixpath.join(posixpath.dirname(path), item[2]))
        return files[path]

    entries = sorted(((k, resolve(k)) for k in files if k.endswith(('.py','.pyc'))),
                     key=lambda kv: kv[1][2] if kv[1][0] == 'f' else -1)
    for path, item in entries:
        if item[0] != 'f':
            raise ValueError('Unexpected link instead of packaged Python file: '+path)
        if path.endswith('.py'):
            src = PurePosixPath(path)
            cache = str(src.parent / '__pycache__' / (src.stem + '.' + tag + '.pyc'))
            expected[cache] = importlib.util.source_hash(read(item, item[3]))
            source_bytes += item[3]
        else:
            header = read(item,16)
            if header[:4] != importlib.util.MAGIC_NUMBER or struct.unpack_from('<I', header, 4)[0] != 3:
                raise ValueError('Expected a checked hash cache with matching interpreter magic: '+path)
            actual[path] = header[8:16]
            cache_bytes += item[3]
    if not expected or expected != actual:
        wrong = sorted(k for k in expected.keys() | actual.keys() if expected.get(k) != actual.get(k))
        raise ValueError('Cache/source mismatch: '+', '.join(wrong[:5]))
    return dict(indexSha256=ref['sha256'],cacheTag=tag,magic=importlib.util.MAGIC_NUMBER.hex(),
                checkedPairs=len(actual),sourceBytes=source_bytes,cacheBytes=cache_bytes)


if __name__ == '__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('directory',nargs='?',type=Path,default=Path(__file__).resolve().parents[2]/'public/lab/gdb-runtime')
    print(json.dumps(audit(p.parse_args().directory),indent=2))
