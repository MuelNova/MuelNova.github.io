// The overlay is accepted only after the real plugin can command the inferior.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createKernel} from 'unkernel/node'
import {displayFrameFs} from '../../src/homeboot/displayFrameFs.ts'
import {SITE_FRAME_BYTES,decodeSiteFrame} from '../../src/homeboot/siteFrame.ts'
import {symbols} from '../../tests/fixtures/home-elf.mjs'
const [runtime,elf,source]=await Promise.all([
  readFile(process.argv[2] ?? new URL('../../public/lab/gdb-runtime/root.tar.gz',import.meta.url)),
  readFile(new URL('../../public/lab/zm.md',import.meta.url)),
  readFile(new URL('../../public/lab/zm.c',import.meta.url))
])
const signal=AbortSignal.timeout(600_000), frames=[]
const vm=await createKernel({cpus:1,memoryMiB:2048,signal,mounts:{
  '/pkg':{runtime,elf,source},'/display':displayFrameFs(hex=>frames.push(hex),signal),
}})
const timeout=setTimeout(()=>{console.error('Pwndbg smoke test timed out');process.exit(1)},600_000)
try {
  const setup=await vm.exec('/bin/sh',['-ec',[
    'tar xzf /pkg/runtime -C /','mkdir -p /var/www /run/zm.md',
    'cp /pkg/elf /var/www/zm.md','cp /pkg/source /var/www/zm.c',
    'chmod 755 /var/www/zm.md','mkfifo /run/zm.md/events',
  ].join('\n')])
  assert.equal(setup.exitCode,0,setup.stderr)
  // Supply the daemon's quit event for this non-interactive package probe.
  const [result,quit]=await Promise.all([vm.exec('/usr/bin/zm-pwndbg',['-q','--batch','/var/www/zm.md',
    '-ex','python import gdb, pwndbg; print("PLUGIN_FILE:", pwndbg.__file__)',
    '-ex','break draw_title','-ex','run',
    '-ex','python print("SOURCE_FILE:", gdb.selected_frame().find_sal().symtab.fullname())',
    '-ex','context regs','-ex','set variable page.title[0] = 78',
    '-ex','x/s page.title','-ex','continue']),vm.exec('/bin/sh',['-c','printf q > /run/zm.md/events'])])
  assert.equal(quit.exitCode,0,quit.stderr)
  const output=(result.stdout+'\n'+result.stderr).replace(/\x1b\[[\d;]*[A-Za-z]/g,'')
  assert.equal(result.exitCode,0,output.slice(-5000))
  assert.match(output,/PLUGIN_FILE:.*pwndbg/i)
  assert.match(output,/Breakpoint 1,\s*draw_title/)
  assert.match(output,/SOURCE_FILE:\s+\/var\/www\/zm\.c\b/)
  assert.match(output,/\b(?:X0|CPSR)\b/i)
  assert.match(output,/"Nuel Nova"/)
  assert.match(output,/exited normally/)
  assert.equal(frames.length,1,'GDB should resume the initial draw and quit on the next event.')
  const page=symbols(elf).get('page')
  assert.equal(page.size,SITE_FRAME_BYTES)
  const expected=Buffer.from(elf.subarray(page.offset,page.offset+page.size))
  expected[0]=78
  assert.equal(decodeSiteFrame(frames[0]).title,'Nuel Nova')
  assert.deepEqual(Buffer.from(frames[0],'hex'),expected,'Only the one edited byte may change in the full published frame.')
  console.log('Genuine Pwndbg loaded. Its register context, source breakpoint and title edit passed.')
}finally{clearTimeout(timeout);await vm.stop()}
