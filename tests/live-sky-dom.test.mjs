// Uses real symbols and initial .data from the shipped AArch64 zm.md. MI stops
// and host frames are supplied by the test; no Linux VM is started here.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import test from 'node:test'
import {emptyGdbState} from '../src/homeboot/gdbTypes.ts'
import {decodeSiteFrame,SITE_FRAME_BYTES} from '../src/homeboot/siteFrame.ts'
import {startSiteDaemon} from '../src/homeboot/siteDaemon.ts'
import {paintRange,PAINT_STAGES} from '../src/homeboot/paintProtocol.ts'
import {siteFieldRange} from '../src/homeboot/siteLayout.ts'
import {symbols} from './fixtures/home-elf.mjs'
import {prepareHomeDom} from './fixtures/home-dom.mjs'
const require=createRequire(import.meta.url)
let JSDOM
try{({JSDOM}=require(process.env.ZM_JSDOM_PATH||'jsdom'))}
catch(e){if(e.code!=='MODULE_NOT_FOUND'||process.env.ZM_JSDOM_PATH)throw e}

test('resident ELF data renders on the real homepage; debugger -S uses its entry PC and real source symbols', {skip:!JSDOM},async()=>{
  const [elf,src,{w,q,until,startLive,close}]=await Promise.all([
    readFile(new URL('../public/lab/zm.md',import.meta.url)),readFile(new URL('../public/lab/zm.c',import.meta.url),'utf8'),prepareHomeDom(JSDOM)])
  const sym=symbols(elf),page=sym.get('page'),entry=elf.readBigUInt64LE(24)
  assert.equal(page.size,SITE_FRAME_BYTES);assert.equal(sym.get('_start').address,entry)
  for(const fn of ['draw_title','paint_sky','draw_hero','draw_theme','draw_cv','draw_project'])assert.ok(sym.get(fn)?.size>0,fn)
  const bytes=elf.subarray(page.offset,page.offset+page.size),hex=bytes.toString('hex'),initial=decodeSiteFrame(hex)
  assert.equal(initial.projects.length,12)
  let report,resident,display
  function write(path,data){
    const fd=display.open(path,{write:true})
    const chunk=Math.min(3,data.length)
    fd.write(0,data.subarray(0,chunk));fd.write(chunk,data.subarray(chunk));fd.close()
  }
  const state={...emptyGdbState(),status:'stopped',pluginStatus:'ready',prompt:'pwndbg> ',busy:false,source:src,frameHex:hex,livePageHex:hex,title:initial.title}
  const atEntry={...state,startAt:'entry',func:'_start',inferiorPid:'102',address:'0x'+entry.toString(16),frameHex:null,title:null}
  w.openDaemon=async(signal,notify)=>resident=await startSiteDaemon(signal,notify,async()=>({elf,source:src,sdk:{
    checkSupport:async()=>({ok:true,problems:[]}),createKernel:async({mounts})=>{display=mounts['/display'].fs;return {
      stop(){},exec:async()=>({exitCode:0,stdout:'',stderr:''}),spawn:async()=>{write('/frame',bytes);return {pid:101,ended:new Promise(()=>{})}}
    }}
  }}))
  w.openFake=async(_signal,notify,mode,daemon,standby)=>{
    async function restart(which){
      assert.equal(daemon,resident)
      if(which==='attach'){
        report=notify
        notify({...state,startAt:'attach',inferiorPid:String(daemon.pid),func:'wait_for_event'})
      }else{assert.equal(which,'entry');resident.setPid(102);report(atEntry)}
    }
    if(!standby)await restart(mode)
    return {close(){},async detach(){},restart}
  }
  try{
    await startLive();await until(()=>q('[data-site-source="frame"]')?.dataset.sitePid==='101')
    assert.equal(q('#sky h1').getAttribute('aria-label'),initial.title);assert.equal(q('[data-project-index="11"] .doc-name').textContent,initial.projects[11].name)
    q('[aria-label="Open Console · zm.md"]').click()
    const attach=()=>q('.gd-sidebar [aria-label="debugger"]'),sh=()=>q('[aria-label="Shell command"]')
    await until(()=>attach()&&!attach().disabled);assert.equal(report,undefined);attach().click()
    await until(()=>sh().value==='debugger');sh().form.requestSubmit();await until(()=>q('.site-debug-dock[data-inferior-pid="101"]'))
    q('.gd-inspect-tools summary').click();q('.gd-sidebar [aria-label="debugger -S"]').click()
    const gdb=q('[aria-label="GDB command"]')
    await until(()=>gdb.value==='debugger -S');gdb.form.requestSubmit()
    await until(()=>q('.site-debug-dock[data-inferior-pid="102"]')&&q('.gd-summary-func')?.textContent==='_start')
    assert.equal(BigInt(q('.gd-summary-pc').textContent),entry);assert.equal(q('code[aria-current=step]'),null)
    assert.equal(q('[data-site-source="empty"] [data-guest-site]').childElementCount,0)
    const painted=Buffer.from(bytes),newTitle='Later memory'
    painted[siteFieldRange('page.stars').offset]=5
    const edited=Buffer.from(painted)
    edited.fill(0,0,32);edited.write(newTitle)
    const stage=(id)=>{const r=paintRange(id),packet=Buffer.alloc(4+r.size)
      packet.writeUInt32LE(id);painted.copy(packet,4,r.offset,r.offset+r.size);write('/paint',packet)}
    stage(1);await until(()=>q('#sky h1')?.getAttribute('aria-label')===initial.title)
    assert.equal(q('#projects'),null);assert.equal(q('#cv'),null)
    stage(2)
    await until(()=>q('#sky')?.dataset.starCount==='5')
    assert.ok(q('[data-site-source="paint"]'));assert.equal(q('#sky h1').getAttribute('aria-label'),initial.title)
    const line=src.split('\n').findIndex(v=>v.startsWith('void draw_cv('))+1
    report({...atEntry,func:'draw_cv',line,address:'0x'+sym.get('draw_cv').address.toString(16),livePageHex:edited.toString('hex')})
    for(let id=3;id<=PAINT_STAGES.length;id++)stage(id)
    await until(()=>q('#cv')&&q('#projects')&&q('code[aria-current=step]'))
    assert.match(q('code[aria-current=step]').textContent,/draw_cv/)
    assert.equal(q('#sky h1').getAttribute('aria-label'),initial.title,'even 24 draft packets are not a frame commit')
    write('/frame',painted);await until(()=>q('[data-site-source="memory"]')&&q('#sky h1').getAttribute('aria-label')===newTitle)
    report({...atEntry,status:'running',livePageHex:null,line:null})
    await until(()=>q('[data-site-source="frame"]')&&q('#sky h1').getAttribute('aria-label')===initial.title)
    write('/frame',edited);await until(()=>q('#sky h1').getAttribute('aria-label')===newTitle)
    assert.ok(q('#projects')&&q('#cv')&&q('.gdb-dock[data-status=running]'))
    const label=q('#sky h1').previousElementSibling
    const kana=siteFieldRange('page.sky_kana')
    const frame=Buffer.from(edited)
    frame.fill(0,kana.offset,kana.offset+kana.size)
    frame.write('Guest lettering',kana.offset)
    write('/frame',frame)
    await until(()=>label.textContent==='Guest lettering')
    assert.equal(q('#sky h1').previousElementSibling,label)
  }finally{close()}
})
