import contextlib
import gzip
import hashlib
from http.client import IncompleteRead
import io
import json
import lzma
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

import prepare


class Body(io.BytesIO):
    def __init__(self, data, ctype='application/octet-stream', length=None, status=200):
        super().__init__(data)
        self.headers = {'Content-Type': ctype, 'Content-Length': str(len(data) if length is None else length)}
        self.status = status


class ReleaseChecks(unittest.TestCase):
    def setUp(self):
        self.scope = tempfile.TemporaryDirectory()
        self.addCleanup(self.scope.cleanup)
        self.work = Path(self.scope.name)
        self.payload = lzma.compress(b'example ARM64 package')
        self.name = f'pwndbg_{prepare.TAG}_arm64-portable.tar.xz'
        self.sha = hashlib.sha256(self.payload).hexdigest()
        self.meta = {'tag_name': prepare.TAG, 'draft': False, 'prerelease': False, 'assets': [
            {'id':42, 'size':len(self.payload),'name':self.name,'digest':'sha256:'+self.sha,'browser_download_url':prepare.release_url(self.name)}
        ]}
        self.asset = prepare.parse_asset(self.meta)
        self.cache, self.downloads = self.work/'cache', self.work/'downloads'
        self.downloads.mkdir()
        self.logs = io.StringIO()
        cm = contextlib.redirect_stdout(self.logs)
        cm.__enter__()
        self.addCleanup(cm.__exit__,None,None,None)

    def acquire(self, opener, explicit=None):
        return prepare.acquire(self.asset, explicit, self.cache,self.downloads,opener)

    def test_html_then_api_then_reuse_verified(self):
        urls = []
        def opener(url,accept):
            urls.append(url)
            self.assertEqual(accept,'application/octet-stream')
            return (Body(b'<html>secret-response-token</html>','text/html; charset=utf-8') if len(urls)==1 else Body(self.payload))
        verified = self.acquire(opener)
        self.assertEqual(verified.read_bytes(),self.payload)
        self.assertEqual(urls,[prepare.release_url(self.name),'https://api.github.com/repos/pwndbg/pwndbg/releases/assets/42'])
        self.assertIn('received an HTML response',self.logs.getvalue())
        self.assertIn('Content-Type text/html',self.logs.getvalue())
        self.assertIn(self.sha,self.logs.getvalue())
        self.assertNotIn('secret-response-token',self.logs.getvalue())
        self.assertEqual(self.acquire(lambda *unused:self.fail('network after a successful cache write')),verified)

    def test_partial_or_wrong_hash_never_publishes(self):
        broken = bytearray(self.payload)
        broken[-4] ^= 1
        replies = iter([Body(self.payload[:20],status=206),Body(broken)])
        with self.assertRaises(prepare.VerificationError) as caught:
            self.acquire(lambda *_:next(replies))
        self.assertIn('partial HTTP response (206)',self.logs.getvalue())
        self.assertIn('fewer bytes than the release asset',self.logs.getvalue())
        self.assertIn(f'Received SHA-256: {hashlib.sha256(broken).hexdigest()}',str(caught.exception))
        self.assertFalse(any(f.is_file() for f in self.cache.rglob('*')))

    def test_bad_explicit_input_preserved_even_when_cache_exists(self):
        verified = self.acquire(lambda *_: Body(self.payload))
        manual=self.work/self.name
        manual.write_bytes(b'wrong')
        with self.assertRaisesRegex(prepare.VerificationError,'missing XZ header'):
            self.acquire(lambda *_:self.fail('explicit input triggered network'),manual)
        self.assertEqual(manual.read_bytes(),b'wrong')
        self.assertEqual(verified.read_bytes(),self.payload)
        self.assertFalse(list(self.cache.rglob('.incoming-*')))

    def test_bad_downloads_file_left_alone(self):
        file=self.downloads/self.name
        file.write_bytes(b'damaged')
        result=self.acquire(lambda *_:Body(self.payload))
        self.assertEqual(file.read_bytes(),b'damaged')
        self.assertEqual(result.read_bytes(),self.payload)

    def test_premature_stream_close_counts_partial_bytes(self):
        class Cut(Body):
            def read(self, *_):
                raise IncompleteRead(self.getvalue(), 100)
        short = self.payload[:10]
        with self.assertRaises(prepare.VerificationError) as caught:
            self.acquire(lambda *_:Cut(short,length=len(self.payload)))
        self.assertIn('transfer interrupted',str(caught.exception))
        self.assertIn('10 of ',str(caught.exception))
        self.assertIn(hashlib.sha256(short).hexdigest(),str(caught.exception))
        self.assertFalse(any(f.is_file() for f in self.cache.rglob('*')))

    def test_login_or_access_denied_does_not_retry_and_redacts_url(self):
        urls=[]
        def opener(url, *_):
            urls.append(url)
            raise HTTPError('https://example.invalid/?key=secret',403,'secret',{},None)
        with self.assertRaisesRegex(ValueError,'HTTP 403') as caught: self.acquire(opener)
        self.assertEqual(len(urls),1)
        self.assertNotIn('secret',str(caught.exception)+self.logs.getvalue())

    def test_metadata_rejects_asset_url_and_size_mismatch(self):
        rec=self.meta['assets'][0]
        rec['size']=None
        with self.assertRaisesRegex(ValueError,'size or ID'):prepare.parse_asset(self.meta)
        rec['size']=len(self.payload);rec['browser_download_url']='https://example.invalid/archive'
        with self.assertRaisesRegex(ValueError,'official GitHub'):prepare.parse_asset(self.meta)


class PreparedRuntimeChecks(unittest.TestCase):
    def setUp(self):
        scope = tempfile.TemporaryDirectory()
        self.addCleanup(scope.cleanup)
        root = Path(scope.name)
        self.output = root / 'runtime'
        self.archive = root / prepare.PINNED_ASSET.name
        with tarfile.open(self.archive, 'w:xz') as tar:
            for directory in ('package', 'package/bin', 'package/lib'):
                prepare.add(tar, directory, directory=True, mode=0o755)
            prepare.add(tar, 'package/bin/pwndbg', b'example launcher' * 5000, mode=0o755)
            prepare.add(tar, 'package/lib/ld-linux-aarch64.so.1', b'example loader', mode=0o755)
        # Package a small fixture through the real command; only skip downloading and booting Linux.
        with patch.object(prepare, 'acquire', return_value=self.archive), patch.object(prepare.subprocess, 'run'):
            self.run_prepare(str(self.archive), '--sha256', prepare.PINNED_ASSET.sha256)
        manifest = json.loads((self.output / 'manifest.json').read_bytes())
        self.profile = root / 'startup-pages.json'
        self.profile.write_text(json.dumps({'indexSha256': manifest['indexed']['index']['sha256'],
                                            'pageSize': 32768, 'pages': [1, 0]}))
        profile_patch = patch('startup_packs.PROFILE', self.profile)
        profile_patch.start()
        self.addCleanup(profile_patch.stop)
        self.run_prepare('--if-needed')

    def run_prepare(self, *args):
        args = ['prepare.py', '--output', str(self.output), *args]
        with patch('sys.argv', args), contextlib.redirect_stdout(io.StringIO()):
            prepare.main()

    def test_complete_package_supports_offline_build(self):
        with patch.object(prepare, 'acquire', side_effect=AssertionError('Unexpected archive preparation')), \
             patch.object(prepare, 'web', side_effect=AssertionError('Unexpected network request')):
            self.run_prepare('--if-needed')

    def test_fresh_build_and_migrated_package_publish_identical_manifests(self):
        fresh = self.output.parent / 'fresh'
        with patch.object(prepare, 'acquire', return_value=self.archive), patch.object(prepare.subprocess, 'run'):
            self.run_prepare(str(self.archive), '--sha256', prepare.PINNED_ASSET.sha256, '--output', str(fresh))
        self.assertEqual((self.output / 'manifest.json').read_bytes(), (fresh / 'manifest.json').read_bytes())

    def test_published_check_accepts_stripped_archive_and_reports_missing_assets(self):
        (self.output / 'root.tar.gz').unlink()
        with patch.object(prepare, 'acquire', side_effect=AssertionError('Read-only check fetched an archive')):
            self.run_prepare('--check-published')
            (self.output / 'part-000.bin').unlink()
            with self.assertRaises((ValueError, OSError)):
                self.run_prepare('--check-published')

    def test_startup_pack_repaired_offline_and_catalog_validated(self):
        path = self.output / 'manifest.json'
        manifest = json.loads(path.read_bytes())
        pack = manifest['startup']['packs'][0]
        blob = self.output / 'indexed' / (pack['sha256'] + '.gz.bin')
        original = blob.read_bytes()
        blob.write_bytes(bytes(len(original)))
        with self.assertRaisesRegex(ValueError, 'Missing or corrupt runtime blob'):
            self.run_prepare('--check-published')
        with patch.object(prepare, 'acquire', side_effect=AssertionError('Unexpected archive preparation')):
            self.run_prepare('--if-needed')
        self.assertEqual(blob.read_bytes(), original)
        pack['pages'].reverse()
        path.write_text(json.dumps(manifest))
        with self.assertRaisesRegex(ValueError, 'does not match the filesystem index'):
            self.run_prepare('--check-published')

    def test_reuses_previous_manifest_and_prunes_only_unreferenced_generated_files_from_export(self):
        path = self.output / 'manifest.json'
        manifest = json.loads(path.read_bytes())
        del manifest['startup']
        manifest['full'] = {'version': 1, 'packs': []}
        manifest['startupChunks'] = {'version': 1, 'packs': []}
        path.write_text(json.dumps(manifest))
        directory = self.output / 'indexed'
        obsolete = directory / ('a' * 64 + '.pack.bin')
        unrelated = directory / 'example.txt'
        obsolete.write_bytes(b'old start-up data')
        unrelated.write_bytes(b'developer note')
        self.run_prepare('--if-needed')
        self.assertNotIn('full', json.loads(path.read_bytes()))
        self.assertNotIn('startupChunks', json.loads(path.read_bytes()))
        self.assertTrue(obsolete.exists())
        self.run_prepare('--check-published', '--prune-unused')
        self.assertFalse(obsolete.exists())
        self.assertTrue(unrelated.is_file())
        self.run_prepare('--check-published')

    def test_unprofiled_index_preserves_demand_loading_and_omits_startup_packs(self):
        self.profile.write_text(json.dumps({'indexSha256': '0'*64}))
        self.run_prepare('--if-needed')
        manifest = json.loads((self.output / 'manifest.json').read_bytes())
        self.assertNotIn('startup', manifest)
        self.run_prepare('--check-published', '--prune-unused')
        self.assertEqual(list((self.output / 'indexed').glob('*.pack.bin')), [])
        self.run_prepare('--check-published')

    def test_stale_or_damaged_package_retries_official_release(self):
        path = self.output / 'manifest.json'
        manifest = json.loads(path.read_bytes())
        indexed = self.output / 'indexed'
        index_ref = manifest['indexed']['index']['sha256']
        index = json.loads(gzip.decompress((indexed / (index_ref + '.gz.bin')).read_bytes()))
        chunk = indexed / (index['chunks'][0]['sha256'] + '.gz.bin')
        replacements = [
            (path, json.dumps({**manifest, 'release': 'old-release'}).encode()),
            (path, json.dumps({**manifest, 'sourceSha256': '0'*64}).encode()),
            (chunk, chunk.read_bytes()[:-1]),
            (self.output / manifest['parts'][0]['file'], b'damaged part'),
        ]
        for file, damaged in replacements:
            with self.subTest(file=file.name):
                original = file.read_bytes()
                file.write_bytes(damaged)
                try:
                    with patch.object(prepare, 'acquire', side_effect=OSError('offline')) as acquire:
                        with self.assertRaisesRegex(OSError, 'offline'):
                            self.run_prepare('--if-needed')
                        self.assertEqual(acquire.call_args.args[0], prepare.PINNED_ASSET)
                finally:
                    file.write_bytes(original)


if __name__ == '__main__': unittest.main()
