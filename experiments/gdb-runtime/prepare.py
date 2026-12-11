#!/usr/bin/env python3
"""Package the official Pwndbg/GDB Linux ARM64 release and test it inside unkernel."""
import argparse
import gzip
from dataclasses import dataclass
from http.client import IncompleteRead
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import posixpath
import re
import shutil
import subprocess
import tarfile
import tempfile
import zlib
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError
from index_runtime import build_index, encode, full_catalog, read_index, read_index_blob, write_atomic

ROOT = Path(__file__).resolve().parents[2]
TAG = '2026.10.28'
def matches(name):
    return (isinstance(name, str) and re.fullmatch(r'[a-zA-Z0-9_.+-]+', name) and name.startswith('pwndbg') and TAG in name
            and name.endswith('.tar.xz') and 'portable' in name
            and re.search(r'(?:arm64|aarch64)',name,re.I) is not None
            and not re.search(r'lldb|darwin|macos|android',name,re.I))
RELEASE = f'https://github.com/pwndbg/pwndbg/releases/tag/{TAG}'
def release_url(name):return f'https://github.com/pwndbg/pwndbg/releases/download/{TAG}/{name}'
API = f'https://api.github.com/repos/pwndbg/pwndbg/releases/tags/{TAG}'
BLOCK = 1024 * 1024
PART = 20 * BLOCK
WRAPPER = b'''#!/bin/sh
export TERM=xterm-256color PYTHONDONTWRITEBYTECODE=1 DEBUGINFOD_URLS='' PWNLIB_NOTERM=1
exec /opt/pwndbg/bin/pwndbg "$@"
'''

def normalize(s):
    if s.startswith('/') or '..' in PurePosixPath(s).parts or '\\' in s:
        raise ValueError(f'Unsafe name in upstream archive: {s!r}')
    return PurePosixPath(s).as_posix()

@dataclass(frozen=True)
class ReleaseAsset:
    name: str
    sha256: str
    size: int = None
    asset_id: int = None


# GitHub release asset metadata locked for unattended builds.
PINNED_ASSET = ReleaseAsset(
    f'pwndbg_{TAG}_arm64-portable.tar.xz',
    'e9be66991de166f6f48b7a63ebb7d43092891c9a65f3a62e436957e7a85002b3',
    106196048, 686260728,
)


def parse_asset(metadata):
    if metadata.get('tag_name') != TAG or metadata.get('draft') or metadata.get('prerelease'):
        raise ValueError('Wrong release metadata')
    choices = [a for a in metadata['assets'] if matches(a.get('name'))]
    if len(choices) != 1:
        raise ValueError(f'Expected one Linux ARM64 portable GDB release asset; found {len(choices)}')
    asset = choices[0]
    expected = asset.get('digest', '')
    if asset.get('browser_download_url') != release_url(asset['name']) or not re.fullmatch(r'sha256:[0-9a-f]{64}', expected):
        raise ValueError('Missing or invalid official GitHub asset digest')
    size, aid = asset.get('size'), asset.get('id')
    if type(size) is not int or size <= 0 or type(aid) is not int or aid <= 0:
        raise ValueError('Missing or invalid official GitHub asset size or ID')
    return ReleaseAsset(asset['name'], expected[7:], size, aid)


def web(url, accept='application/vnd.github+json'):
    return urlopen(Request(url, headers={'User-Agent': 'zm-md-pwndbg-prepare/1',
        'Accept': accept, 'Accept-Encoding': 'identity', 'Cache-Control': 'no-cache'}), timeout=120)


XZ_MAGIC = bytes.fromhex('fd377a585a00')
CACHE = ROOT / '.cache.local' / 'pwndbg'
class VerificationError(ValueError):
    pass


def scan_archive(src, asset, label, out=None, headers=None, status=None):
    """Only publish after the size, exact upstream digest and XZ header all match."""
    h, count, prefix = hashlib.sha256(), 0, b''
    interrupted = False
    while True:
        try:
            chunk = src.read(BLOCK)
        except IncompleteRead as exc:
            chunk = exc.partial
            interrupted = True
        except (OSError, URLError):
            interrupted = True
            break
        if not chunk:
            break
        if len(prefix) < 512:
            prefix += chunk[:512-len(prefix)]
        h.update(chunk)
        count += len(chunk)
        if out is not None:
            out.write(chunk)
        if interrupted:
            break
    actual = h.hexdigest()
    if not interrupted and prefix.startswith(XZ_MAGIC) and actual == asset.sha256 and (asset.size is None or count == asset.size):
        return count
    # Don't log response contents, signed redirect URLs, or arbitrary headers.
    ctype = ((headers or {}).get('Content-Type') or '').split(';')[0].lower().strip()
    ctype = ctype if re.fullmatch(r'[a-z0-9!#$&^_.+-]+/[a-z0-9!#$&^_.+-]+',ctype) else ''
    length = str((headers or {}).get('Content-Length') or '')
    html = prefix.lstrip().lower().startswith((b'<!doctype html',b'<html',b'<head',b'<body'))
    issues = []
    if interrupted: issues.append('transfer interrupted')
    if html or (not prefix.startswith(XZ_MAGIC) and ctype in ('text/html','application/xhtml+xml')): issues.append('received an HTML response')
    if status == 206: issues.append('partial HTTP response (206)')
    if not prefix.startswith(XZ_MAGIC): issues.append('missing XZ header')
    if asset.size is not None and count < asset.size: issues.append('fewer bytes than the release asset')
    if asset.size is not None and count > asset.size: issues.append('more bytes than the release asset')
    if length.isdecimal() and int(length) != count: issues.append(f'HTTP Content-Length {length}')
    if not issues: issues.append('archive bytes differ from the release')
    expected_size = f' of {asset.size:,} expected' if asset.size is not None else ''
    size_info = f'{count:,}{expected_size} bytes read'
    if ctype: size_info += f'; Content-Type {ctype}'
    raise VerificationError(f'{label}: {", ".join(issues)} ({size_info}).\n'
        f'  Expected SHA-256: {asset.sha256}\n  Received SHA-256: {actual}')


def network_detail(error):
    # HTTPError/URLError can contain redirected URLs or proxy credentials.
    if isinstance(error, HTTPError):
        return 'HTTP ' + str(error.code)
    if isinstance(error, URLError):
        return 'network error (' + type(error.reason).__name__ + ')'
    return type(error).__name__


def acquire(asset, explicit=None, cache=CACHE, downloads=None, opener=web):
    target = cache / TAG / asset.sha256 / asset.name
    target.parent.mkdir(parents=True, exist_ok=True)
    def cache_stream(src, label, headers=None, status=None):
        with tempfile.NamedTemporaryFile(dir=target.parent, prefix='.incoming-', delete=False) as tmp:
            part = Path(tmp.name)
            try:
                n = scan_archive(src, asset, label, tmp, headers, status)
                tmp.flush()
                os.fsync(tmp.fileno())
                tmp.close()
                os.replace(part, target)
            finally:
                part.unlink(missing_ok=True)
        print(f'Verified {n:,} bytes, SHA-256 {asset.sha256}. Cached at {target}', flush=True)
        return target
    # An explicit input must always be checked, even if a different cached file is fine.
    if explicit is not None:
        with explicit.open('rb') as f: return cache_stream(f, str(explicit))
    if target.is_file():
        try:
            with target.open('rb') as f: n = scan_archive(f, asset, 'Cached archive')
            print(f'Reusing verified archive ({n:,} bytes) from {target}', flush=True)
            return target
        except VerificationError as error:
            print(error, flush=True)
    local = (downloads if downloads is not None else Path.home()/'Downloads') / asset.name
    if local.is_file():
        try:
            with local.open('rb') as f: return cache_stream(f, str(local))
        except VerificationError as error:
            print(f'{error}\nLeaving the file in Downloads unchanged.', flush=True)
    locations = [('GitHub release download', release_url(asset.name))]
    if asset.asset_id is not None:
        locations.append(('GitHub release assets API', f'https://api.github.com/repos/pwndbg/pwndbg/releases/assets/{asset.asset_id}'))
    for i, (label, url) in enumerate(locations):
        print(f'Downloading {asset.name} via {label} …', flush=True)
        try:
            with opener(url,'application/octet-stream') as response:
                return cache_stream(response, label, response.headers, getattr(response,'status',None))
        except VerificationError as error:
            if i + 1 == len(locations): raise
            print(error, flush=True)
        except (URLError, TimeoutError) as error:
            if isinstance(error, HTTPError):
                error.close()
            detail = network_detail(error)
            if i + 1 == len(locations) or (isinstance(error,HTTPError) and error.code not in (408,429,500,502,503,504)):
                raise ValueError(f'{label} failed: {detail}') from None
            print(f'{label} failed: {detail}', flush=True)


def add(t, name, data=None, mode=0o644, link=None, directory=False):
    ent=tarfile.TarInfo(name)
    ent.mode=mode
    if directory: ent.type=tarfile.DIRTYPE
    if link is not None: ent.type=tarfile.SYMTYPE;ent.linkname=link
    if data is not None: ent.size=len(data)
    t.addfile(ent,io.BytesIO(data) if data is not None else None)

def repack(archive,out):
    found=set(); up_root=None; expanded=0; loader=None; total=0
    with open(out,'wb') as stream, gzip.GzipFile(filename='',mode='wb',compresslevel=2,mtime=0,fileobj=stream) as gzipout, \
         tarfile.open(fileobj=gzipout,mode='w|',format=tarfile.GNU_FORMAT) as dest, \
         tarfile.open(archive,'r|xz') as source:
        add(dest,'opt',directory=True,mode=0o755)
        for member in source:
            n=normalize(member.name)
            if n == '.': continue
            top,*tail=n.split('/')
            if up_root is None: up_root=top
            if top!=up_root: raise ValueError('Expected one top-level directory in portable archive')
            rel='/'.join(tail)
            target='opt/pwndbg'+('/'+rel if rel else '')
            if target in found: raise ValueError(f'Duplicate member {target}')
            found.add(target)
            if not (member.isdir() or member.isreg() or member.issym() or member.islnk()):
                raise ValueError(f'Unsupported archive member {n}')
            clone=tarfile.TarInfo(target);clone.type=member.type
            clone.mode=member.mode&0o777;clone.size=member.size if member.isreg() else 0
            total+=1;expanded+=clone.size
            if total>150000 or expanded>2_500_000_000:raise ValueError('Unexpected portable archive size')
            if member.issym():
                link=member.linkname
                destrel=posixpath.normpath(posixpath.join(posixpath.dirname(target),link))
                if link.startswith('/') or not (destrel=='opt/pwndbg' or destrel.startswith('opt/pwndbg/')):
                    raise ValueError(f'Nonportable symbolic link {n} -> {link}')
                clone.linkname=link
            elif member.islnk():
                arg=normalize(member.linkname)
                if not arg.startswith(up_root+'/'): raise ValueError(f'Unsafe hard link {n}')
                clone.linkname='opt/pwndbg/'+arg[len(up_root)+1:]
            if rel.endswith('/ld-linux-aarch64.so.1') and (not loader or rel.startswith('lib/')): loader=target
            dest.addfile(clone,source.extractfile(member) if member.isreg() else None)
        if 'opt/pwndbg/bin/pwndbg' not in found:
            raise ValueError('Official portable launcher bin/pwndbg missing')
        if loader:
            add(dest,'lib',directory=True,mode=0o755)
            add(dest,'lib/ld-linux-aarch64.so.1',link='../'+loader,mode=0o777)
        # Keep every file below /bin and the original /init intact.
        add(dest,'usr/bin/env',link='../../bin/busybox',mode=0o777)
        add(dest,'usr/bin/zm-pwndbg',data=WRAPPER,mode=0o755)
    return expanded

def split_payload(overlay,output):
    parts=[];total=hashlib.sha256()
    with overlay.open('rb') as src:
        while chunk:=src.read(PART):
            filename=f'part-{len(parts):03}.bin'
            (output/filename).write_bytes(chunk)
            total.update(chunk)
            parts.append(dict(file=filename,size=len(chunk),sha256=hashlib.sha256(chunk).hexdigest()))
    return total.hexdigest(),parts

def validate_prepared(folder, published=False):
    manifest = json.loads((folder/'manifest.json').read_bytes())
    source = release_url(PINNED_ASSET.name)
    if (manifest['version'] != 1 or manifest['release'] != TAG or manifest['source'] != source
            or manifest['sourceSha256'] != PINNED_ASSET.sha256 or manifest['launcher'] != '/usr/bin/zm-pwndbg'):
        raise ValueError('Unexpected Pwndbg release in manifest.json')
    notices = (folder/'SOURCE.txt').read_text().splitlines()
    if source not in notices or f'Upstream SHA-256 {PINNED_ASSET.sha256}' not in notices:
        raise ValueError('Pwndbg source notice does not match the release')

    parts = manifest['parts']
    if not isinstance(parts, list) or not 1 <= len(parts) <= 128:
        raise ValueError('Invalid Pwndbg archive parts')
    archive_hash, size = hashlib.sha256(), 0
    for i, ref in enumerate(parts):
        path = folder / f'part-{i:03}.bin'
        if path.name != ref['file'] or not 0 < ref['size'] <= PART or path.stat().st_size != ref['size']:
            raise ValueError(f'Invalid Pwndbg archive part {path.name}')
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != ref['sha256']:
            raise ValueError(f'Incorrect digest for {path.name}')
        archive_hash.update(data)
        size += len(data)
    if size != manifest['size'] or archive_hash.hexdigest() != manifest['sha256']:
        raise ValueError('Pwndbg archive parts do not match the manifest')
    if not published:
        overlay_hash = hashlib.sha256()
        with (folder/'root.tar.gz').open('rb') as overlay:
            for block in iter(lambda: overlay.read(BLOCK), b''):
                overlay_hash.update(block)
        if overlay_hash.digest() != archive_hash.digest():
            raise ValueError('Local Pwndbg overlay does not match the archive parts')

    indexed = manifest['indexed']
    if indexed['version'] != 1:
        raise ValueError('Unsupported Pwndbg index format')
    directory = folder/'indexed'
    ref = indexed['index']
    index = read_index(directory, ref)
    chunks, chunk_size, total = index['chunks'], index['chunkSize'], index['total']
    if (index['version'] != 1 or not 0 < chunk_size <= 4 * BLOCK or total <= 0
            or not isinstance(chunks, list) or len(chunks) != (total + chunk_size - 1) // chunk_size
            or '/bin/pwndbg' not in index['entries'] or not index['interp'].startswith('/opt/pwndbg/')
            or index['interp'][len('/opt/pwndbg'):] not in index['entries']):
        raise ValueError('Invalid Pwndbg filesystem index')
    for i, chunk in enumerate(chunks):
        if chunk['rawSize'] != min(chunk_size, total - i * chunk_size):
            raise ValueError('Incorrect Pwndbg chunk length')
        if not published:
            read_index_blob(directory, chunk, 4 * BLOCK)
    if published:
        if ('startup' in manifest or manifest.get('full') !=
                full_catalog(directory, ref, index=index, verify_only=True)):
            raise ValueError('Published full download does not match the filesystem index')
    return manifest, index


def prune_unused_blobs(folder, manifest, index):
    # Only prune a deployment output. Local stores may serve older documents or exports.
    keep = {manifest['indexed']['index']['sha256'] + '.gz.bin'}
    keep.update(chunk['sha256'] + '.gz.bin' for chunk in index['chunks'])
    keep.update(pack['sha256'] + '.pack.bin' for pack in manifest['full']['packs'])
    for path in (folder / 'indexed').iterdir():
        if path.name not in keep and re.fullmatch(r'[0-9a-f]{64}\.(?:gz|pack)\.bin', path.name):
            path.unlink()



CACHE_ERRORS = (OSError, ValueError, KeyError, TypeError, AttributeError, EOFError, zlib.error)


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('archive',nargs='?',type=Path,help='Use this exact local upstream archive')
    p.add_argument('--sha256',help='Official SHA-256 from the release page, for offline preparation')
    p.add_argument('--metadata',type=Path,help='Official GitHub release JSON, for offline preparation')
    p.add_argument('--output',type=Path,default=ROOT/'public/lab/gdb-runtime')
    mode=p.add_mutually_exclusive_group()
    mode.add_argument('--if-needed',action='store_true',help='Reuse a verified local runtime or prepare the pinned release')
    mode.add_argument('--check-published',action='store_true',help='Verify the published files without rebuilding')
    p.add_argument('--prune-unused',action='store_true',help='Drop unreferenced generated blobs from a verified deployment directory')
    args=p.parse_args()
    out=args.output.resolve()
    if args.prune_unused and (not args.check_published or out == (ROOT/'public/lab/gdb-runtime').resolve()):
        p.error('--prune-unused requires --check-published and a separate deployment directory')
    if args.if_needed or args.check_published:
        if args.archive or args.metadata or args.sha256:
            p.error('Automatic and verification modes use the pinned release')
        try:
            manifest, index = validate_prepared(out, published=args.check_published)
        except CACHE_ERRORS as error:
            if args.check_published:
                raise ValueError(f'Incomplete published Pwndbg runtime: {error}') from error
            print(f'Preparing the pinned Pwndbg runtime ({error}).',flush=True)
        else:
            if args.if_needed:
                full = full_catalog(out/'indexed', manifest['indexed']['index'], index=index)
                if manifest.get('full') != full or 'startup' in manifest:
                    manifest.pop('startup', None)
                    manifest['full'] = full
                    write_atomic(out/'manifest.json', encode(manifest) + b'\n')
            if args.prune_unused:
                prune_unused_blobs(out, manifest, index)
            print(f'Pwndbg {TAG} runtime verified.',flush=True)
            return
        asset=PINNED_ASSET
    elif args.sha256:
        if not args.archive:p.error('--sha256 must be used with the local release archive')
        name=args.archive.name
        if not matches(name):p.error('Expected a Linux ARM64 Pwndbg/GDB portable release archive for '+TAG)
        expected=args.sha256.lower()
        if not re.fullmatch('[0-9a-f]{64}',expected):p.error('--sha256 requires 64 hex digits')
        asset=ReleaseAsset(name,expected)
    else:
        if args.metadata:
            asset=parse_asset(json.loads(args.metadata.read_text()))
        else:
            print(f'Checking the official {TAG} release digest …',flush=True)
            try:
                with web(API) as res:asset=parse_asset(json.load(res))
            except (URLError, TimeoutError) as error:
                detail=network_detail(error)
                if isinstance(error,HTTPError):error.close()
                raise ValueError(f'Could not read official release metadata: {detail}') from None
    name,expected=asset.name,asset.sha256
    url=release_url(name)
    file=acquire(asset, args.archive)
    out.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='zm-pwndbg-pack-') as td:
        work=Path(td)
        print('Building the page debugger package …',flush=True)
        overlay=work/'root.tar.gz'
        expanded=repack(file,overlay)
        checksum,parts=split_payload(overlay,work)
        manifest=dict(version=1,release=TAG,launcher='/usr/bin/zm-pwndbg',source=url,
                      sourceSha256=expected,sha256=checksum,size=overlay.stat().st_size,unpackedBytes=expanded,parts=parts)
        print('Indexing the verified Pwndbg package for demand loading …',flush=True)
        # Content-addressed blobs are immutable; switching the manifest publishes them together.
        manifest['indexed']=build_index(overlay,out/'indexed')
        manifest['full']=full_catalog(out/'indexed', manifest['indexed']['index'])
        (work/'SOURCE.txt').write_text(f'Pwndbg for GNU GDB, Linux ARM64, {TAG}\n{RELEASE}\n{url}\n'
            f'Upstream SHA-256 {expected}\nSource and build recipes: https://github.com/pwndbg/pwndbg/tree/{TAG}\n'
            'Original runtime files and bundled license notices are retained under /opt/pwndbg.\n'
            'Project additions: the zm-pwndbg launcher and links for the unkernel guest.\n')
        (work/'manifest.json').write_text(json.dumps(manifest,indent=2)+'\n')
        print('Checking Pwndbg in unkernel …',flush=True)
        subprocess.run(['node',str(ROOT/'experiments/gdb-runtime/check.mjs'),str(overlay)],cwd=ROOT,check=True)
        with tempfile.TemporaryDirectory(prefix='.stage-',dir=out) as staging:
            stage=Path(staging)
            names=['root.tar.gz',*(x['file'] for x in parts),'SOURCE.txt','manifest.json']
            for name in names:shutil.move(work/name,stage/name)
            for name in names:os.replace(stage/name,out/name)
        print(f'Pwndbg ready. {len(parts)} parts, {manifest["size"]:,} bytes, SHA-256 {checksum}.')
if __name__=='__main__':
    try:main()
    except (URLError,OSError,ValueError,KeyError,tarfile.TarError,subprocess.CalledProcessError) as error:
        raise SystemExit(f'Could not prepare Pwndbg: {error}')
