import gzip
import hashlib
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from index_runtime import build_index, store_blob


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
