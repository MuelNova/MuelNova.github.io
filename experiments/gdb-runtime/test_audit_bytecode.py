"""Synthetic index fixtures. No guest, network, execution or unmarshalling."""
import gzip
import hashlib
import importlib.util
import json
from pathlib import Path
import struct
import sys
import tempfile
import unittest

from audit_bytecode import audit


class AuditTest(unittest.TestCase):
    def fixture(self, *, stale=False, flags=3, orphan=False, bad_magic=False, escape=False):
        directory = Path(self.enterContext(tempfile.TemporaryDirectory()))
        dest = directory / 'indexed'
        dest.mkdir()
        def pack(data):
            packed = gzip.compress(data)
            digest = hashlib.sha256(packed).hexdigest()
            (dest / (digest + '.gz.bin')).write_bytes(packed)
            return {'sha256': digest, 'size': len(packed), 'rawSize': len(data)}
        txt = b'x = 123\n'
        pyc = ((b"BAD!" if bad_magic else importlib.util.MAGIC_NUMBER) + struct.pack('<I', flags)
               + importlib.util.source_hash(b'old' if stale else txt)
               + b'opaque synthetic code')
        tag = sys.implementation.cache_tag
        files = {'pkg/a.py': ['f', 0o444, 0, len(txt)],
                 'pkg/__pycache__/a.'+tag+'.pyc': ['f', 0o444, len(txt), len(pyc)],
                 'pkg/b.py': ['l', 0o777, 'a.py'],
                 'pkg/__pycache__/b.'+tag+'.pyc': ['h', 'pkg/__pycache__/a.'+tag+'.pyc']}
        if escape:
            files['pkg/alias'] = ['l', 0o777, '../../tmp']
        if orphan:
            del files['pkg/b.py']
        blob = txt+pyc
        # Chunk boundary crosses the header so both fragments have to pass SHA.
        chunks = [pack(blob[n:n+14]) for n in range(0,len(blob),14)]
        index = {'chunkSize': 14, 'chunks': chunks, 'entries': files}
        idx = pack(json.dumps(index).encode())
        (directory/'manifest.json').write_text(json.dumps({'indexed': {'index': idx}}))
        return directory, chunks, idx

    def test_checked_pair_and_links(self):
        path, _, idx = self.fixture()
        result = audit(path, target_tag=sys.implementation.cache_tag)
        self.assertEqual(result['checkedPairs'], 2)
        self.assertEqual(result['indexSha256'], idx['sha256'])
        self.assertEqual(result['sourceBytes'], 16)

    def test_mismatch_or_non_checked_bytecode_rejected(self):
        for case in [{'stale': True}, {'flags': 1}, {'flags': 0}, {'orphan': True}, {'bad_magic': True}, {'escape': True}]:
            with self.subTest(**case):
                path, _, _ = self.fixture(**case)
                with self.assertRaises(ValueError):
                    audit(path, target_tag=sys.implementation.cache_tag)

    def test_corrupted_blob_and_wrong_interpreter_rejected(self):
        path, chunks, _ = self.fixture()
        dest = path/'indexed'/(chunks[1]['sha256']+'.gz.bin')
        data = dest.read_bytes()
        dest.write_bytes(b'!'+data[1:])
        with self.assertRaisesRegex(ValueError,'integrity check failed'):
            audit(path,target_tag=sys.implementation.cache_tag)
        with self.assertRaisesRegex(ValueError,'matching CPython'):
            audit(path,target_tag='cpython-000')


if __name__ == '__main__':
    unittest.main()
