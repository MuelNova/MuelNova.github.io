import gzip
import hashlib
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch
from index_runtime import build_index, encode, startup_chunk_catalog, store_blob


class RuntimeIndex(unittest.TestCase):
    def test_rebuilding_repairs_a_corrupt_blob_at_its_expected_name(self):
        with tempfile.TemporaryDirectory() as td:
            directory = Path(td)
            raw = b'sample data'
            ref = store_blob(directory, raw, 4)
            blob = directory / (ref['sha256'] + '.gz.bin')
            original = blob.read_bytes()
            blob.write_bytes(bytes(len(original)))
            self.assertEqual(store_blob(directory, raw, 4), ref)
            self.assertEqual(blob.read_bytes(), original)

    def test_startup_packs_include_only_profiled_chunks_in_first_use_order(self):
        with tempfile.TemporaryDirectory() as td:
            directory = Path(td)
            blobs = [store_blob(directory, bytes([i]) * 128, 4) for i in range(4)]
            chunks = [blobs[0], blobs[1], blobs[0], blobs[2], blobs[3], blobs[1]]
            ref = store_blob(directory, encode({'chunks': chunks, 'chunkSize': 128, 'total': 128 * len(chunks)}), 5)
            profile = directory / 'startup-pages.json'
            # Pages 8 and 9 share chunk 4; chunks 1 and 5 share a digest. Chunk 3 is never touched.
            profile.write_bytes(encode({'indexSha256': ref['sha256'], 'pageSize': 64, 'pages': [8, 9, 11, 2, 4]}))
            limit = sum(chunk['size'] for chunk in blobs[:2])
            with patch('index_runtime.PACK_BYTES', limit), patch('index_runtime.STARTUP_PROFILE', profile):
                catalog = startup_chunk_catalog(directory, ref)
                self.assertEqual(catalog, startup_chunk_catalog(directory, ref, verify_only=True))
            self.assertEqual(catalog['indexSha256'], ref['sha256'])
            self.assertEqual([p['chunks'] for p in catalog['packs']], [[4, 5], [2]])
            for pack in catalog['packs']:
                body = (directory / (pack['sha256'] + '.pack.bin')).read_bytes()
                expected = b''.join((directory / (chunks[i]['sha256'] + '.gz.bin')).read_bytes()
                                    for i in pack['chunks'])
                self.assertEqual(body, expected)
                self.assertEqual(len(body), pack['size'])
                self.assertLessEqual(len(body), limit)

    def test_pack_and_reconstruct(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            archive, dest = root/'overlay.gz', root/'chunks'
            with tarfile.open(archive, 'w:gz') as tar:
                for sub in ('opt','opt/pwndbg','opt/pwndbg/bin','opt/pwndbg/lib','lib'):
                    m = tarfile.TarInfo(sub)
                    m.type=tarfile.DIRTYPE
                    tar.addfile(m)
                for sub, data in [('opt/pwndbg/bin/pwndbg',b'example launcher'),('opt/pwndbg/lib/loader',b'loader file')]:
                    m=tarfile.TarInfo(sub); m.size=len(data);m.mode=0o755;tar.addfile(m,io.BytesIO(data))
                m=tarfile.TarInfo('lib/ld-linux-aarch64.so.1');m.type=tarfile.SYMTYPE;m.linkname='../opt/pwndbg/lib/loader';tar.addfile(m)
                m=tarfile.TarInfo('opt/pwndbg/link');m.type=tarfile.SYMTYPE;m.linkname='lib/loader';tar.addfile(m)
                m=tarfile.TarInfo('opt/pwndbg/hard');m.type=tarfile.LNKTYPE;m.linkname='opt/pwndbg/bin/pwndbg';tar.addfile(m)
            first=build_index(archive,dest,8)
            self.assertEqual(first,build_index(archive,dest,8))
            def load(ref):
                data=(dest/(ref['sha256']+'.gz.bin')).read_bytes()
                self.assertEqual(ref['sha256'],hashlib.sha256(data).hexdigest())
                self.assertEqual(ref['size'],len(data))
                out=gzip.decompress(data);self.assertEqual(ref['rawSize'],len(out));return out
            idx=json.loads(load(first['index']))
            self.assertEqual(idx['interp'],'/opt/pwndbg/lib/loader')
            self.assertEqual(idx['entries']['/bin/pwndbg'],['f',0o755,0,16])
            self.assertEqual(idx['entries']['/link'][2],'lib/loader')
            self.assertEqual(idx['entries']['/hard'][1],'/bin/pwndbg')
            self.assertEqual(b''.join(load(b) for b in idx['chunks']),b'example launcherloader file')
