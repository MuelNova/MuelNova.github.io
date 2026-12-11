import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import {symbols} from './fixtures/home-elf.mjs'
import {siteFieldRange} from '../src/homeboot/siteLayout.ts'
import {decodeSiteFrame,SITE_FRAME_BYTES} from '../src/homeboot/siteFrame.ts'
import {displayFrameFs} from '../src/homeboot/displayFrameFs.ts'

const runGuest = process.env.ZM_TEST_SITE_FILES === '1'

test('the distributed target exposes the native drawing functions, paths and default title',async()=>{
  const elf=await readFile(new URL('../public/lab/zm.md',import.meta.url)),sym=symbols(elf)
  for(const name of ['_start','main','pause_page','draw_page','draw_title','paint_sky','draw_hero','draw_theme','draw_cv',
    'draw_project','draw_sky','draw_about','draw_journey','draw_skills','draw_contact','draw_navigation','draw_css']){
    assert.ok(sym.get(name)?.size>0,name)
  }
  for(const path of ['/var/www','/run/zm.md/events','/display/paint','/display/frame'])assert.ok(elf.includes(path+'\0'),path)
  assert.equal(elf.includes('/tmp/home.'),false)
  const p=sym.get('page'),frame=decodeSiteFrame(elf.subarray(p.offset,p.offset+p.size).toString('hex'))
  assert.equal(p.size,SITE_FRAME_BYTES)
  assert.equal(frame.title,'Muel Nova')
})

test('native title draw preserves all 32 source bytes when the field has no NUL',
  {skip:!runGuest,timeout:30_000},async()=>{
    const [sdk,elf]=await Promise.all([import('unkernel/node'),readFile(new URL('../public/lab/zm.md',import.meta.url))])
    const {offset}=symbols(elf).get('page'),capacity=siteFieldRange('page.title').size
    elf.fill(0x54,offset,offset+capacity)
    const expected=Buffer.from(elf.subarray(offset,offset+SITE_FRAME_BYTES))
    assert.equal(capacity,32)
    const life=new AbortController(),titles=[],frames=[]
    const display=displayFrameFs(hex=>frames.push(hex),life.signal,draft=>{
      if(draft.stages.at(-1)==='title')titles.push(Buffer.from(draft.hex.slice(0,2*capacity),'hex'))
    })
    const vm=await sdk.createKernel({cpus:1,memoryMiB:128,worker:false,signal:life.signal,
      mounts:{'/assets':{'zm.md':elf},'/display':{fs:display}}})
    try{
      const result=await vm.exec('sh',['-ec',[
        'mkdir -p /var/www /run/zm.md','cp /assets/zm.md /var/www/zm.md','chmod +x /var/www/zm.md',
        'mkfifo /run/zm.md/events','/var/www/zm.md & target=$!','printf q > /run/zm.md/events','wait "$target"',
      ].join('\n')])
      assert.equal(result.exitCode,0,result.stderr)
      assert.deepEqual(titles,[expected.subarray(0,capacity)])
      assert.deepEqual(frames,[expected.toString('hex')])
    }finally{await vm.stop();life.abort()}
  })
