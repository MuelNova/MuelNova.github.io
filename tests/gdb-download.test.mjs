import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import test from 'node:test'

test('Pwndbg release integrity checks, bounded retries and atomic archive caching', () => {
  execFileSync('python3', ['test_prepare.py'], {
    cwd:fileURLToPath(new URL('../experiments/gdb-runtime/', import.meta.url)),
    stdio:'pipe',
  })
})
