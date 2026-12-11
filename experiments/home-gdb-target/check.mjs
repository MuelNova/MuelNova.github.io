// Standalone real Linux probe. One vCPU, no GDB package or browser.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createKernel} from 'unkernel/node'
import {displayFrameFs} from '../../src/homeboot/displayFrameFs.ts'
import {decodeSiteFrame, SITE_FRAME_BYTES} from '../../src/homeboot/siteFrame.ts'
import {siteFields} from '../../src/homeboot/siteLayout.ts'
import {PAINT_STAGES} from '../../src/homeboot/paintProtocol.ts'
import {symbols} from '../../tests/fixtures/home-elf.mjs'

const read = path => readFile(new URL('../../public/' + path, import.meta.url))
const [elf, source, cv, md] = await Promise.all([read('lab/zm.md'), read('lab/zm.c'), read('cv.txt'), read('cv.md')])
const initial = symbols(elf).get('page')
assert.equal(initial.size, SITE_FRAME_BYTES)
const titleBytes=siteFields.title.size
const expected = elf.subarray(initial.offset, initial.offset + initial.size)
const signal = AbortSignal.timeout(40_000), frames = [], stages = []
const vm = await createKernel({cpus: 1, memoryMiB: 128, worker: false, signal,
  mounts: {'/assets': {'zm.md': elf, 'zm.c': source}, '/display': displayFrameFs(hex => frames.push(hex), signal, draft => {
      const stage=draft.stages.at(-1);stages.push(stage)
      if(stage==='title'){
        assert.equal(draft.hex.slice(0, 2*titleBytes), expected.subarray(0, titleBytes).toString('hex'))
        assert.equal(decodeSiteFrame(draft.hex).title,'Muel Nova')
        assert.equal(decodeSiteFrame(draft.hex).projects[0].name,'')
      }
      if(stage==='project0'){
        const partial=decodeSiteFrame(draft.hex)
        assert.equal(partial.projects[0].name,'PwNo');assert.equal(partial.projects[1].name,'')
      }
    })}})
try {
  const result = await vm.exec('sh', ['-ec', [
    'mkdir -p /var/www /run/zm.md', 'cp /assets/zm.md /assets/zm.c /var/www/',
    'chmod 755 /var/www/zm.md', 'mkfifo /run/zm.md/events',
    '/var/www/zm.md & target=$!', 'printf rq > /run/zm.md/events', 'wait "$target"',
    'test -p /run/zm.md/events', 'test -f /var/www/zm.c',
    'for file in /tmp/home.*; do test ! -e "$file"; done',
  ].join('\n')], {signal})
  assert.equal(result.exitCode, 0, result.stderr)
  assert.deepEqual(stages,PAINT_STAGES,'The initial render publishes a packet after each C draw. Redraws publish only their finished frame.')
  assert.equal(frames.length, 2, 'initial draw and requested redraw each publish once; q exits')
  for (const hex of frames) {
    const bytes = Buffer.from(hex, 'hex')
    assert.equal(bytes.length, SITE_FRAME_BYTES)
    assert.deepEqual(bytes.subarray(0, titleBytes), Buffer.from('Muel Nova'.padEnd(titleBytes, '\0')))
    assert.deepEqual([...bytes.subarray(titleBytes, titleBytes+4)], [255, 224, 102, 120])
    assert.deepEqual(bytes, expected, 'Full display frame must equal the initialized native Page')
  }
  const page = decodeSiteFrame(frames[0])
  assert.ok(expected.subarray(-36).every(byte=>byte===0), 'The optional extension starts empty')
  assert.equal(page.title, 'Muel Nova')
  assert.equal(page.cvText, cv.toString('utf8'))
  assert.equal(page.cvMarkdown, md.toString('utf8'))
  assert.equal(page.projects.length, 12)
  assert.equal(page.projects[0].name, 'PwNo')
  assert.equal(page.projects.at(-1).name, 'ani')
  console.log('zm.md published 24 native draw packets and two complete frames through /display/frame, published the CV and 12 projects, and exited on q.')
} finally {
  await vm.stop()
}
