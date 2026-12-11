import gzip
import hashlib
import json
from pathlib import Path
import tempfile
import unittest

from index_runtime import encode, store_blob
from startup_packs import publish_startup_packs


class StartupPacks(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.folder = Path(temporary.name)
        self.blobs = self.folder / 'indexed'
        self.blobs.mkdir()
        self.page_size = 32768
        self.pages = [bytes([i + 1]) * self.page_size for i in range(12)] + [b'tail']
        raw = b''.join(self.pages)
        chunk_size = self.page_size * 2
        self.chunks = [
            store_blob(self.blobs, raw[offset:offset + chunk_size], 4)
            for offset in range(0, len(raw), chunk_size)
        ]
        index = {
            'version': 1, 'chunkSize': chunk_size, 'total': len(raw), 'chunks': self.chunks,
            'interp': '/opt/pwndbg/bin/pwndbg',
            'entries': {'/': ['d', 0o755], '/bin': ['d', 0o755],
                        '/bin/pwndbg': ['f', 0o755, 0, len(raw)]},
        }
        self.index_ref = store_blob(self.blobs, encode(index), 5)
        self.manifest = self.folder / 'manifest.json'
        self.manifest.write_bytes(encode({'version': 1, 'indexed': {'version': 1, 'index': self.index_ref}}))
        self.profile = {'indexSha256': self.index_ref['sha256'], 'pageSize': self.page_size,
                        'pages': [3, 0, 4, 1, 7, 8, 5, 10, 12, 2]}

    def blob(self, ref):
        return self.blobs / (ref['sha256'] + '.gz.bin')

    def test_publishes_only_recorded_pages_in_first_read_order(self):
        publish_startup_packs(self.folder, self.profile)
        startup = json.loads(self.manifest.read_bytes())['startup']
        self.assertEqual(startup['version'], 1)
        self.assertEqual(startup['pageSize'], self.page_size)
        self.assertEqual(startup['indexSha256'], self.index_ref['sha256'])
        self.assertGreater(len(startup['packs']), 1)
        order = []
        for pack in startup['packs']:
            order.extend(pack['pages'])
            packed = self.blob(pack).read_bytes()
            self.assertEqual(hashlib.sha256(packed).hexdigest(), pack['sha256'])
            self.assertEqual(len(packed), pack['size'])
            expected = b''.join(self.pages[page] for page in pack['pages'])
            self.assertEqual(gzip.decompress(packed), expected)
            self.assertEqual(pack['rawSize'], len(expected))
        self.assertEqual(order, self.profile['pages'])

    def test_unknown_index_removes_the_stale_plan(self):
        base = json.loads(self.manifest.read_bytes())
        publish_startup_packs(self.folder, self.profile)
        publish_startup_packs(self.folder, {**self.profile, 'indexSha256': '0' * 64})
        self.assertEqual(json.loads(self.manifest.read_bytes()), base)

    def test_rejects_duplicate_or_out_of_range_pages(self):
        previous = self.manifest.read_bytes()
        for invalid in ([1, 1], [len(self.pages)], [-1]):
            with self.subTest(pages=invalid), self.assertRaises(ValueError):
                publish_startup_packs(self.folder, {**self.profile, 'pages': invalid})
            self.assertEqual(self.manifest.read_bytes(), previous)

    def test_source_digest_failure_keeps_the_published_manifest(self):
        publish_startup_packs(self.folder, self.profile)
        previous = self.manifest.read_bytes()
        # Changing a gzip header leaves the size and decoded bytes intact.
        for ref in (self.index_ref, self.chunks[-1]):
            with self.subTest(ref=ref['sha256']):
                path = self.blob(ref)
                original = path.read_bytes()
                changed = bytearray(original)
                changed[4] ^= 1
                path.write_bytes(changed)
                try:
                    with self.assertRaises(ValueError):
                        publish_startup_packs(self.folder, {**self.profile, 'pages': list(range(8)) + [12]})
                    self.assertEqual(self.manifest.read_bytes(), previous)
                finally:
                    path.write_bytes(original)


if __name__ == '__main__':
    unittest.main()
