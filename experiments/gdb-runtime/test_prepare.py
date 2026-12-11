import contextlib
import hashlib
from http.client import IncompleteRead
import io
import lzma
from pathlib import Path
import tempfile
import unittest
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

if __name__ == '__main__': unittest.main()
