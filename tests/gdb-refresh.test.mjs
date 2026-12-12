import test from 'node:test'
import assert from 'node:assert/strict'
import {openGdbSession} from '../src/homeboot/gdbSession.ts'
import {auditedGdbIndex} from '../src/homeboot/guestBoot.ts'
import {SITE_FRAME_BYTES} from '../src/homeboot/siteFrame.ts'
import {siteFieldRange} from '../src/homeboot/siteLayout.ts'
import {sitePaths} from '../src/homeboot/sitePaths.ts'
import {paintPacketSize} from '../src/homeboot/paintProtocol.ts'
import {displayFrameFs} from '../src/homeboot/displayFrameFs.ts'
import {refreshForCommand,isPageWrite} from '../src/homeboot/gdbRefresh.ts'

const titleSize=siteFieldRange('page.title').size,starOffset=siteFieldRange('page.stars').offset
function hexField(hex,field){const {offset,size}=siteFieldRange('page.'+field);return hex.slice(2*offset,2*(offset+size))}

test('refresh classification keeps ordinary display commands cheap and expression side effects conservative', () => {
  for(const cmd of ['context regs','telescope &page 2','show version','x/4bx &page','p/x $pc','p page.stars','x/s page.title','info registers pc'])
    assert.equal(refreshForCommand(cmd),'none',cmd)
  for(const cmd of ['break draw_title','delete 2','disable 4','clear home.c:12'])
    assert.equal(refreshForCommand(cmd),'breakpoints',cmd)
  for(const cmd of ['set var page.title[0] = 78',"set variable page.title[0] = 'N'"])
    assert.equal(refreshForCommand(cmd),'memory',cmd)
  assert.equal(refreshForCommand('frame 1'),'frame')
  for(const cmd of ['p page.stars = 9','p/x $pc = 123','p page.stars++','p draw_title(&page)','set var page.stars = getter()',
    'x/4bx (page.stars = 3)','info symbol page.stars--','watch (page.stars = 1)','break *(page.stars = 2)','up (page.stars = 2)'])
    assert.equal(refreshForCommand(cmd),'all',cmd)
})

// Count transport operations using the public session driver. This fixture models
// the one bundled program's stops; the separate guest integration checks GDB itself.
async function fixture(startAt='entry',borrow=false,options={}) {
  const {events=[],indexSha256,holdImport,failAt,standby=false}=options
  let output,state,renders=0,pc=100,pid=49,hasBreakpoint=false,unreadablePage=false,notifyWrite=false,interruptStops=false,display,initial,continueHeld=false,pauseWrites=0,continueId,shuts=0,debuggers=0,holdDetach=false,detachId,failAttach=false
  let plugin=false,activationCount=0,breakFile='zm.c'
  const page=Buffer.alloc(SITE_FRAME_BYTES);page.write('Muel Nova');page[starOffset]=120
  const requests=[],encoder=new TextEncoder(),decoder=new TextDecoder()
  const emit=s=>output.enqueue(encoder.encode(s+'\n'))
  const frame=func=>`{addr="0x${pc.toString(16)}",func="${func}",fullname="/var/www/zm.c",line="12"}`
  let listener;
  async function publish(){
    if(borrow){daemon.frameHex=page.toString('hex');listener?.(daemon.frameHex);return}
    const file=await display.open('/frame',{write:true,read:false,truncate:false,append:false})
    await file.write(0,page);await file.close()
  }
  function reply(raw){
    const [,id,cmd]=/^(\d+)([^\n]+)/.exec(raw)
    requests.push(cmd)
    events.push({cmd,plugin:state?.pluginStatus,prompt:state?.prompt})
    if(cmd==='-exec-interrupt'&&interruptStops){emit(id+'^done');emit('*stopped,reason="signal-received",signal-name="SIGINT",frame='+frame('startup'));return}
    if(cmd==='-target-detach'&&holdDetach){detachId=id;return}
    if(cmd.startsWith('-target-attach ')){
      if(failAttach){emit(id+'^error,msg="Permission denied"');return}
      emit('=thread-group-started,id="i1",pid="'+pid+'"');emit(id+'^done')
      emit('*stopped,reason="signal-received",signal-name="SIGSTOP",frame='+frame('main'));return
    }
    if(cmd.startsWith('-break-insert -t '))initial=cmd.endsWith('draw_page')?'draw_page':'_start'
    if(cmd==='-exec-continue'||cmd==='-interpreter-exec console "continue"'){
      if(cmd.startsWith('-exec-'))emit(id+'^running')
      else continueId=id // Some CLI continue commands acknowledge only at the stop.
      emit('*running,thread-id="all"')
      if(!continueHeld)setTimeout(()=>void publish(),0)
      return
    }
    if(cmd==='-exec-run'||cmd==='-exec-step-instruction'){
      if(cmd==='-exec-run')emit('=thread-group-started,id="i1",pid="'+(++pid)+'"')
      pc+=4
      emit(id+'^running');emit('*running,thread-id="all"')
      emit('*stopped,reason="end-stepping-range",frame='+frame(cmd==='-exec-run'?initial:'draw_title'));return
    }
    let payload=''
    if(cmd==='-data-list-register-names')payload='register-names=["x0","pc"]'
    if(cmd.startsWith('-data-list-register-values'))payload='register-values=[{number="1",value="0x'+pc.toString(16)+'"}]'
    if(cmd.startsWith('-data-read-memory-bytes')){
      const [,addr,count]=cmd.match(/-data-read-memory-bytes "([^"]+)" (\d+)/)
      if(addr==='&page'&&unreadablePage){emit(id+'^error,msg="Unreadable live page"');return}
      payload='memory=[{begin="'+(addr==='&page'?'0x2000':'0x3000')+'",contents="'+
        (addr==='&page'?page.subarray(0,Number(count)):Buffer.alloc(Number(count),0xff)).toString('hex')+'"}]'
    }
    const cli=cmd.startsWith('-interpreter-exec console ')?JSON.parse(cmd.slice('-interpreter-exec console '.length)):''
    const write=/^set var page\.(title|tint|stars) = (.+)$/.exec(cli)
    if(write){
      const numbers=write[2].replace(/[{}]/g,'').split(',').map(Number)
      Buffer.from(numbers).copy(page,siteFieldRange('page.'+write[1]).offset)
    }
    if(cmd==='-stack-info-frame')payload='frame='+frame('draw_title')
    if(cmd==='-break-list')payload='BreakpointTable={body=['+(hasBreakpoint?'bkpt={number="2",addr="0x99",line="12",file="'+breakFile+'"}':'')+']}'
    if(cli.startsWith('python zm_load_pwndbg(')){
      activationCount++
      const finish=()=>{if(failAt==='import')emit(id+'^error,msg="ImportError: missing module"');else{plugin=true;emit(id+'^done')}}
      if(holdImport)holdImport(finish);else finish()
      return
    }
    if(cmd==='-gdb-show prompt')payload=plugin&&failAt!=='prompt'?'value="pwndbg> "':'value="(gdb) "'
    if(cli.includes("gdb.execute('help telescope'")&&(!plugin||failAt==='verify')){emit(id+'^error,msg="No extension"');return}
    if(cmd==="-interpreter-exec console "+JSON.stringify('break draw_title')){
      hasBreakpoint=true;emit('=breakpoint-created,bkpt={number="2"}')
    }
    if(cmd.startsWith('-break-delete'))hasBreakpoint=false
    if(cmd.includes('set var page.title[0] = 78'))page[0]=78
    if(cmd.includes('p ((page.stars = 11), missing)')){
      page[starOffset]=11;emit(id+'^error,msg="unknown symbol"');return
    }
    if(notifyWrite&&cmd.startsWith('-interpreter-exec console')){
      notifyWrite=false;page[starOffset]=12;emit('=memory-changed,thread-group="i1",addr="0x'+(0x2000+starOffset).toString(16)+'",len="1"')
    }
    if(cmd.includes('context regs')){
      for(let i=0;i<90;i++)emit('~'+JSON.stringify('register dump line '+i+'\n'))
    }
    emit(id+'^done'+(payload?','+payload:''))
  }
  const vm={
    exec:async (file,args)=>{
      events.push({file,args})
      if(file==='sh'&&args[1]==='printf p > /run/zm.md/events'){
        pauseWrites++
        if(continueId){emit(continueId+'^done');continueId=undefined}
        emit('*stopped,reason="signal-received",signal-name="SIGTRAP",frame='+frame('pause_page'))
      }
      return {exitCode:0,stdout:'',stderr:''}
    },
    spawn:async(path)=>{
      if(path==='/var/www/zm.md'){setTimeout(()=>void publish(),0);return {pid,ended:new Promise(()=>{})}}
      debuggers++
      return {
      kill:options.killDebugger,
      stdout:new ReadableStream({start(c){output=c}}),
      stderr:new ReadableStream(),
      stdin:new WritableStream({write(chunk){reply(decoder.decode(chunk))}}),
      ended:new Promise(()=>{}),
    }},
    stop(){shuts++},
  }
  const life=new AbortController()
  const daemon={vm,signal:life.signal,pid,frameHex:page.toString('hex'),setPid(next){this.pid=next},
    subscribe(fn){listener=fn;return ()=>{listener=undefined}},
    getAssets(loader,report){return loader(life.signal,report)},async attachRuntime(){}}
  const loader=async(_signal,report)=>{
    options.onLoad?.(report)
    return {
      ...(indexSha256?{variant:'indexed',indexSha256,startupReady:options.startupReady,hasPreparedStartup:!!options.startupReady,stats:{bytesLoaded:0,chunksLoaded:0},interp:'/lib/ld.so',runtimeFs:{}}:{overlay:new Uint8Array()}),
      elf:new Uint8Array(),source:'\n'.repeat(30),
      sdk:{checkSupport:async()=>({ok:true}),createKernel:async o=>{display=o.mounts['/display'].fs;assert.ok(o.mounts['/assets']['zm.md']);assert.ok(o.mounts['/assets']['pwndbg-bootstrap.py']);return vm}}
    }
  }
  const open=()=>openGdbSession(life.signal,s=>{
    state=s;renders++
    events.push({status:s.status,plugin:s.pluginStatus,prompt:s.prompt,busy:s.busy,stage:s.startup.stage,loadedBytes:s.startup.loadedBytes})
  },loader,startAt,borrow?daemon:undefined,standby)
  const session=await open()
  return {session,requests,setBreakFile(file){breakFile=file},get activations(){return activationCount},
    get state(){return state},get renders(){return renders},get pauseWrites(){return pauseWrites},
    open,holdDetach(){holdDetach=true},finishDetach(){holdDetach=false;emit(detachId+'^done')},
    failAttach(){failAttach=true},stray(){emit('*stopped,reason="exited-normally"');emit('=thread-group-started,id="i1",pid="666"');emit('~"old target\\n"')},
    daemonSetTitle(title){page.fill(0,0,titleSize);page.write(title,0,titleSize-1);return publish()},
    get shuts(){return shuts},get debuggers(){return debuggers},holdContinue(){continueHeld=true},canInterrupt(){interruptStops=true},breakNow(){emit('*stopped,reason="breakpoint-hit",frame='+frame('draw_page'))},
    publish,paintTitle(){const f=display.open('/paint',{write:true}),packet=Buffer.alloc(paintPacketSize(1));packet.writeUInt32LE(1);f.write(0,packet);f.close()},
    setUnreadable(v){unreadablePage=v},notifyNextWrite(){notifyWrite=true},close(){life.abort()}}
}

test('the sink publishes only complete authorized fixed-size guest writes and cannot mix writers',()=>{
  const life=new AbortController(),frames=[],fs=displayFrameFs(x=>frames.push(x),life.signal),flags={write:true}
  const file=fs.open('/frame',flags),data=Buffer.alloc(SITE_FRAME_BYTES,0xac)
  file.write(0,data.subarray(0,15));assert.equal(frames.length,0)
  assert.throws(()=>file.write(16,data.subarray(15)),/EINVAL/)
  const next=fs.open('/frame',flags)
  assert.throws(()=>file.write(15,data.subarray(15)),/EBADF/)
  next.write(0,data.subarray(0,891));next.write(891,data.subarray(891))
  assert.deepEqual(frames,['ac'.repeat(SITE_FRAME_BYTES)])
  assert.throws(()=>next.write(SITE_FRAME_BYTES,data),/EINVAL/)
  assert.throws(()=>fs.open('/other',flags),/ENOENT/)
  assert.throws(()=>fs.open('/frame',{write:false}),/EACCES/)
  life.abort();assert.throws(()=>next.write(0,data),/EBADF/)
})

test('only supported site fields and in-bounds typed writes reach the console',()=>{
  for(const cmd of ['set var page.cv_title[47] = 90','set var page.projects[11].url[111] = 0',
    'set var page.bg = {148, 223, 255}','set var page.skills[0].items[3] = "Rust"',
    'set var page.about[2] = "Field notes"','set var page.css = "h1 { color: gold; }"',
    'set var {unsigned char[3]} &page.skills[0].items[0][45] = {65, 66, 0}','set var {unsigned char[3]} &page.cv_text[0] = {65, 66, 0}',
    'set var {unsigned char[3]} &page.projects[0].name[1] = {65, 66, 0}']){
    assert.ok(isPageWrite(cmd),cmd);assert.equal(refreshForCommand(cmd),'memory')
  }
  for(const cmd of ['set var page.cv_title[48] = 90','set var page.projects[12].name[0] = 0',
    'set var {unsigned char[3]} &page.cv_title[47] = {1, 2, 3}','set var {unsigned char[3]} &page.title[0] = {1, 2}',
    'set var page.skills[4].group = "No"','set var page.skills[0].items[6] = "No"',
    'set var {unsigned char[3]} &page.skills[0].items[0][46] = {65, 66, 0}',
    'set var page.bg = {1, 2, 256}','set var page.other = 2'])assert.equal(isPageWrite(cmd),false,cmd)
})

test('default attach, resident frames, CLI continue, rapid cooperative Pause, warm restart and advanced entry',async()=>{
  const t=await fixture('attach',true),s=t.session
  try{
    assert.equal(t.state.func,'main');assert.equal(t.state.inferiorPid,'49')
    assert.equal(t.state.frameHex,t.state.livePageHex)
    await s.command('continue')
    assert.equal(t.state.status,'running');assert.equal(t.state.busy,false)
    assert.equal(t.state.livePageHex,null);assert.equal(t.state.frameHex.length,SITE_FRAME_BYTES*2)
    assert.equal(t.state.title,'Muel Nova')
    await Promise.all([s.pause(),s.pause()])
    assert.equal(t.state.status,'stopped');assert.equal(t.state.func,'pause_page');assert.equal(t.pauseWrites,1)
    assert.equal(t.state.inferiorPid,'49');assert.equal(t.state.frameHex,t.state.livePageHex)
    await s.writePage('stars','17')
    assert.equal(hexField(t.state.frameHex,'stars'),'78')
    await s.resume('continue')
    assert.equal(hexField(t.state.frameHex,'stars'),'17')
    await s.restart('entry');assert.equal(t.state.func,'_start');assert.equal(t.state.inferiorPid,'50')
    assert.equal(t.state.frameHex,null);assert.equal(t.state.title,null)
    await s.restart();assert.equal(t.state.func,'_start');assert.equal(t.state.inferiorPid,'50')
    await s.detach();assert.equal(t.shuts,0);assert.ok(t.requests.includes('-target-detach'))
    assert.ok(!t.requests.includes('-gdb-exit'))
    const count=t.renders
    t.stray();await t.daemonSetTitle('Actually resident');await new Promise(r=>setTimeout(r,0))
    assert.equal(t.renders,count,'a detached GDB client must not repaint the hidden desk')
    await s.restart('attach');assert.equal(t.state.inferiorPid,'50');assert.equal(t.debuggers,1)
    assert.equal(t.state.title,'Actually resident')
    assert.equal(t.state.frameHex,t.state.livePageHex)
    assert.ok(!t.state.log.includes('old target'))
    await s.close();assert.equal(t.shuts,0)
    assert.equal(t.requests.filter(cmd=>cmd==='-gdb-exit').length,1)
    await assert.rejects(s.restart('attach'),/closed/)
  }finally{t.close()}
})

test('reopen during pending detach waits for GDB and keeps the breakpoint settings across true reattachment',async()=>{
  const t=await fixture('attach',true),s=t.session
  try{
    await s.command('break draw_title')
    t.holdDetach()
    const detach=s.detach(),reopen=s.restart('attach'),duplicate=s.restart('attach')
    await new Promise(r=>setTimeout(r,0))
    assert.equal(t.requests.filter(c=>c.startsWith('-target-attach')).length,1)
    t.finishDetach();await Promise.all([detach,reopen,duplicate])
    assert.equal(t.requests.filter(c=>c.startsWith('-target-attach')).length,2)
    assert.equal(t.state.breakpoints[0].id,'2')
    assert.equal(t.debuggers,1)
    await s.detach();await s.restart('entry')
    assert.equal(t.state.func,'_start');assert.equal(t.state.inferiorPid,'50')
    assert.deepEqual(t.state.breakpoints,[]);assert.equal(t.debuggers,1)
    await Promise.all([s.close(),s.close()])
    assert.equal(t.requests.filter(c=>c==='-gdb-exit').length,1)
  }finally{t.close()}
})

test('a failed reconnection cannot reuse an untrusted MI state or shut down the site daemon',async()=>{
  const t=await fixture('attach',true),s=t.session
  try{
    await s.detach();t.failAttach()
    await assert.rejects(s.restart('attach'),/Permission denied/)
    await assert.rejects(s.restart('attach'),/closed/)
    assert.equal(t.requests.filter(c=>c==='-gdb-exit').length,1)
    assert.equal(t.shuts,0)
    await s.close()
  }finally{t.close()}
})

test('a breakpoint before the first frame completes both waiting actions without a stale FIFO byte',async()=>{
  const t=await fixture('entry'),s=t.session
  try{
    t.holdContinue()
    const run=s.resume('continue')
    await new Promise(r=>setTimeout(r,0))
    assert.equal(t.state.status,'running')
    const pause=s.pause();t.breakNow()
    await Promise.all([pause,run])
    assert.equal(t.state.status,'stopped');assert.equal(t.pauseWrites,0)
  }finally{t.close()}
})
test('Pause before FIFO creation can interrupt the actual inferior without waiting for a rendered frame',async()=>{
  const t=await fixture('entry'),s=t.session
  try{
    t.holdContinue();t.canInterrupt()
    const run=s.resume('continue')
    await new Promise(r=>setTimeout(r,0))
    await Promise.all([run,s.pause()])
    assert.equal(t.state.func,'startup');assert.equal(t.state.frameHex,null)
    assert.ok(t.requests.includes('-exec-interrupt'));assert.equal(t.pauseWrites,0)
  }finally{t.close()}
})
test('stops, displays, writes and gutter actions fetch only affected live state', async()=>{
  const t=await fixture(),{session:s,requests}=t
  const since=async run=>{const start=requests.length;await run();return requests.slice(start)}
  try{
    assert.equal(t.state.status,'stopped')
    assert.equal(Buffer.from(t.state.livePageHex,'hex').subarray(0,9).toString(),'Muel Nova')
    assert.equal(t.state.livePageHex.length,SITE_FRAME_BYTES*2)
    assert.equal(t.state.memory.hex.length,titleSize*2)
    assert.equal(t.state.frameHex,null)
    const before=t.renders
    assert.equal((await since(()=>s.command('context regs'))).length,1)
    assert.equal(t.state.log.at(-1),'register dump line 89')
    assert.ok(t.renders-before<=4,'one burst of MI stream records must not repaint the panel per line')
    assert.equal(t.state.frameHex,null)
    assert.deepEqual(await since(()=>s.command('set var page.title[0] = 78')),[
      '-interpreter-exec console "set var page.title[0] = 78"',('-data-read-memory-bytes "&page" '+SITE_FRAME_BYTES),
    ])
    assert.equal(t.state.memory.hex,hexField(t.state.livePageHex,'title'))
    assert.equal(Buffer.from(t.state.livePageHex,'hex').subarray(0,9).toString(),'Nuel Nova')
    assert.equal(t.state.title,null)
    assert.equal(t.state.frameHex,null)
    assert.deepEqual(await since(()=>s.command('break draw_title')),['-interpreter-exec console "break draw_title"','-break-list'])
    assert.equal(t.state.breakpoints[0].id,'2')
    let ops=await since(()=>s.resume('stepi'))
    assert.ok(!ops.some(cmd=>cmd==='-break-list'||cmd==='-stack-info-frame'||cmd.includes('context')))
    assert.equal(t.state.title,null)
    assert.equal(t.state.frameHex,null)
    await t.publish();await s.resume('stepi')
    assert.equal(t.state.title,'Nuel Nova')
    ops=await since(()=>s.resume('stepi'))
    assert.equal(ops.length,3,'resume + register values + watched memory')
    assert.deepEqual(await since(()=>s.toggleBreak(12)),['-break-delete 2','-break-list'])
    assert.deepEqual(t.state.breakpoints,[])
    ops=await since(()=>s.command('p (page.stars = 9)'))
    assert.ok(ops.includes('-stack-info-frame')&&ops.includes('-break-list'))
  }finally{t.close()}
})

test('field writes are bounded, verified against the inferior and independent from another memory selection',async()=>{
  const t=await fixture(),s=t.session
  try{
    await s.inspect('$sp')
    const start=t.requests.length
    await s.writePage('tint','01020A')
    assert.deepEqual(t.requests.slice(start),[
      '-interpreter-exec console "set var page.tint = {1, 2, 10}"',('-data-read-memory-bytes "&page" '+SITE_FRAME_BYTES),'-data-read-memory-bytes "$sp" 32',
    ])
    assert.equal(hexField(t.state.livePageHex,'tint'),'01020a')
    assert.equal(t.state.memory.expr,'$sp')
    assert.equal(t.state.memory.hex,'ff'.repeat(32))
    assert.equal(t.state.title,null)
    const count=t.requests.length
    await assert.rejects(s.writePage('stars','1234'),/Invalid bytes/)
    await assert.rejects(s.writePage('__proto__','00'),/Unknown page field/)
    assert.equal(t.requests.length,count)
    t.setUnreadable(true)
    await assert.rejects(s.writePage('stars','09'),/verify the write/)
    assert.equal(t.state.livePageHex,null,'an unreadable struct must not leave stale data marked live')
    assert.equal(t.state.memory.hex,'ff'.repeat(32))
    t.setUnreadable(false)
    await s.resume('stepi')
    assert.equal(hexField(t.state.livePageHex,'stars'),'09')
    assert.equal(t.state.title,null)
    await t.publish()
    await s.resume('stepi')
    assert.equal(t.state.title,'Muel Nova')
    const text='Night sky'
    const newTitle=Buffer.from((text+'\0hidden').padEnd(titleSize,'\0')).toString('hex')
    await s.writePage('title',newTitle)
    assert.equal(hexField(t.state.livePageHex,'title'),newTitle)
    assert.equal(t.state.title,'Muel Nova','already published output and current inferior memory have distinct meanings')
    await t.publish()
    assert.equal(t.state.title,text,'bytes after the first NUL in a published title stay hidden')
    const raw=Buffer.alloc(titleSize,65)
    await s.writePage('title',raw.toString('hex'))
    assert.equal(hexField(t.state.livePageHex,'title'),raw.toString('hex'),'raw title bytes are unchanged')
    await s.writePage('tint','434200')
    await t.publish()
    assert.equal(t.state.title,'A'.repeat(titleSize)+'CB')
    await s.writePage('tint','430042')
    assert.equal(t.state.title,'A'.repeat(titleSize)+'CB','unpublished bytes do not change the displayed frame')
    await t.publish()
    assert.equal(t.state.title,'A'.repeat(titleSize)+'C')
    assert.equal(hexField(t.state.frameHex,'title'),raw.toString('hex'),'the title field remains 32 bytes')
  }finally{t.close()}
})

test('prompt repetition belongs to a successful action in this attachment only',async()=>{
  const t=await fixture('attach',true),s=t.session
  const inert=async()=>{
    assert.equal(t.state.repeatCommand,'')
    const before=t.requests.length
    await s.command('')
    assert.equal(t.requests.length,before,'an unarmed Enter sends no MI requests')
  }
  try{
    await inert()
    await s.command('p page.stars')
    await s.complete('p page.s')
    const start=t.requests.length
    await s.command(' ')
    assert.deepEqual(t.requests.slice(start),['-interpreter-exec console "p page.stars"'])
    await s.command('set var page.title[0] = 78')
    await inert()
    await s.command('list draw_title')
    assert.equal(t.state.repeatCommand,'list')
    await s.toggleBreak(12)
    await inert()
    await s.command('p page.stars')
    await s.detach()
    await s.restart('attach')
    await inert()
  }finally{t.close()}
})

test('CLI errors and MI notifications cannot hide a target write',async()=>{
  const t=await fixture()
  try{
    await t.session.command('p ((page.stars = 11), missing)')
    assert.equal(hexField(t.state.livePageHex,'stars'),'0b')
    assert.ok(t.state.log.includes('unknown symbol'))
    t.notifyNextWrite()
    await t.session.command('show version')
    assert.equal(hexField(t.state.livePageHex,'stars'),'0c')
    assert.equal(t.state.repeatCommand,'','a reported mutation must disarm even a normally read-only command')
  }finally{t.close()}
})

test('warm restart refreshes the breakpoint table even when MI deletion sent no notification',async()=>{
  const t=await fixture()
  try{
    await t.session.command('break draw_title')
    assert.equal(t.state.breakpoints.length,1)
    const start=t.requests.length
    await t.session.restart('entry')
    const commands=t.requests.slice(start)
    assert.ok(commands.includes('-break-delete 2'))
    assert.equal(commands.filter(cmd=>cmd==='-break-list').length,2)
    assert.deepEqual(t.state.breakpoints,[])
    assert.equal(t.state.func,'_start')
  }finally{t.close()}
})

test('an independent session also starts a resident process before attaching',async()=>{
  const t=await fixture('attach')
  try{
    assert.equal(t.state.inferiorPid,'49');assert.equal(t.state.frameHex,t.state.livePageHex)
    assert.ok(t.requests.includes('-target-attach 49'))
    assert.ok(!t.requests.includes('-exec-run'))
    assert.throws(()=>t.paintTitle(),/EINVAL/,'this resident already committed its first frame')
    await t.session.restart('entry')
    assert.equal(t.state.inferiorPid,'50')
    assert.doesNotThrow(()=>t.paintTitle(),'the replacement PID must be able to publish its first draw')
  }finally{t.close()}
})

test('cold attach and -S verify Pwndbg before the first target operation or interactive stop',async()=>{
  for(const [mode,borrow,indexSha256] of [['attach',true,auditedGdbIndex],['entry',true,'0'.repeat(64)],['entry',false,undefined]]){
    const events=[]
    const t=await fixture(mode,borrow,{events,indexSha256})
    try{
      assert.equal(t.state.pluginStatus,'ready')
      assert.equal(t.state.prompt,'pwndbg>')
      assert.equal(t.state.func,mode==='entry'?'_start':'main')
      const commands=t.requests
      const source=commands.findIndex(cmd=>cmd.includes('source /assets/pwndbg-bootstrap.py'))
      const activate=commands.findIndex(cmd=>cmd.includes('python zm_load_pwndbg('+(indexSha256===auditedGdbIndex?'True':'False')+')'))
      const verified=commands.findIndex(cmd=>cmd.includes("gdb.execute('help telescope'"))
      const prompt=commands.indexOf('-gdb-show prompt')
      const target=commands.findIndex(cmd=>cmd.startsWith('-target-attach ')||cmd==='-exec-run')
      assert.ok(source>=0&&source<activate&&activate<verified&&verified<prompt&&prompt<target,
        'the shipped Python adapter, command registration probe and prompt must precede attachment')
      const states=events.filter(e=>e.status)
      assert.ok(states.some(e=>e.status==='loading'&&e.plugin==='loading'))
      assert.ok(states.every(e=>!e.prompt||e.prompt==='pwndbg>'))
      for(const event of events){
        if(event.status==='stopped'||event.cmd?.startsWith('-target-attach ')||event.cmd==='-exec-run'){
          assert.equal(event.plugin,'ready');assert.equal(event.prompt,'pwndbg>')
        }
      }
      const {inferiorPid,address}=t.state
      await t.session.command('context regs')
      assert.equal(t.state.log.at(-1),'register dump line 89')
      assert.equal(t.state.inferiorPid,inferiorPid);assert.equal(t.state.address,address)
      await t.session.command('pwndbg');await t.session.command('help telescope')
      await t.session.writePage('stars','07');await t.session.resume('stepi')
      assert.equal(hexField(t.state.livePageHex,'stars'),'07');assert.equal(t.activations,1)
    }finally{t.close()}
  }
})

test('while Python registration is pending there is no target operation, plain prompt or stopped UI',async()=>{
  const events=[]
  let finish
  const opening=fixture('attach',true,{events,holdImport:resolve=>{finish=resolve}})
  try{
    await new Promise(resolve=>setImmediate(resolve))
    assert.equal(typeof finish,'function')
    assert.ok(events.some(e=>e.status==='loading'&&e.plugin==='loading'))
    assert.ok(!events.some(e=>e.status==='stopped'||e.prompt||e.cmd?.startsWith('-target-attach ')||e.cmd==='-exec-run'))
  }finally{
    finish?.()
    const t=await opening
    t.close()
  }
})

test('failed import, missing commands or plain GDB prompt reject startup without touching the resident PID',async()=>{
  for(const [mode,failAt,message] of [['attach','import',/missing module/],['entry','verify',/No extension/],['entry','prompt',/prompt was not initialized/]]){
    const events=[]
    await assert.rejects(fixture(mode,true,{events,failAt}),message)
    assert.ok(events.some(e=>e.status==='error'&&e.plugin==='failed'))
    assert.equal(events.filter(e=>e.cmd==='-gdb-exit').length,1)
    assert.ok(!events.some(e=>e.status==='stopped'||e.prompt||e.cmd?.startsWith('-target-attach ')||
      e.cmd==='-exec-run'||e.cmd?.includes('console "kill"')))
  }
})

test('warm detach, reattach and -S keep the same verified plugin and genuine prompt',async()=>{
  const t=await fixture('attach',true)
  try{
    await t.session.command('break draw_title')
    const {inferiorPid,breakpoints}=t.state
    await t.session.detach();await t.session.restart('attach')
    assert.equal(t.state.prompt,'pwndbg>');assert.equal(t.state.pluginStatus,'ready')
    assert.equal(t.state.inferiorPid,inferiorPid);assert.deepEqual(t.state.breakpoints,breakpoints)
    await t.session.restart('entry');await t.session.command('telescope &page 2')
    assert.equal(t.state.prompt,'pwndbg>');assert.equal(t.state.pluginStatus,'ready')
    assert.equal(t.activations,1);assert.equal(t.debuggers,1)
  }finally{t.close()}
})

test('an included source breakpoint keeps its real address without marking the same line in zm.c',async()=>{
  const t=await fixture()
  try{
    t.setBreakFile('/var/www/included.c')
    await t.session.command('break draw_title')
    assert.deepEqual(t.state.breakpoints,[{id:'2',line:null,address:'0x99'}])
  }finally{t.close()}
})

test('standby verifies the plugin in GDB without ever acquiring a target or clearing page output',async()=>{
  for(const location of ['attach','entry']){
    const events=[],t=await fixture('attach',true,{standby:true,events,indexSha256:auditedGdbIndex})
    try{
      assert.equal(t.activations,1);assert.equal(t.debuggers,1)
      assert.equal(t.state.pluginStatus,'ready');assert.equal(t.state.prompt,'pwndbg>')
      assert.ok(!events.some(e=>e.file==='rm'||e.status==='stopped'||e.status==='running'))
      assert.ok(!t.requests.some(c=>c.startsWith('-target-attach')||c==='-target-detach'||c==='-exec-run'))
      await t.session.restart(location)
      assert.equal(t.state.status,'stopped');assert.equal(t.state.pluginStatus,'ready')
      assert.equal(t.state.inferiorPid,location==='entry'?'50':'49')
      assert.equal(t.requests.filter(c=>c.startsWith('-target-attach')).length,1)
      assert.equal(t.activations,1);assert.equal(t.debuggers,1)
      if(location==='entry' && sitePaths.sessionFiles.length){
        assert.ok(events.some(e=>e.file==='rm' && e.args[0]==='-f'))
      }else assert.ok(!events.some(e=>e.file==='rm'))
    }finally{t.close()}
  }
})
test('disposing an unused standby exits the debugger once without detaching or terminating the page',async()=>{
  const t=await fixture('attach',true,{standby:true})
  try{
    await Promise.all([t.session.close(),t.session.close()])
    assert.equal(t.requests.filter(c=>c==='-gdb-exit').length,1)
    assert.ok(!t.requests.some(c=>c.startsWith('-target-attach')||c==='-target-detach'||c==='-exec-run'))
    assert.equal(t.shuts,0)
  }finally{t.close()}
})

test('streaming launches the plugin while files arrive and holds the prompt until verification',async()=>{
  const events=[],files=Promise.withResolvers(),entered=Promise.withResolvers()
  let emit,finish
  const opening=fixture('attach',true,{indexSha256:auditedGdbIndex,events,startupReady:files.promise,
    onLoad(report){emit=report;emit({stage:'download',loadedBytes:2,totalBytes:8})},
    holdImport(done){finish=done;entered.resolve()},
  })
  await entered.promise
  assert.equal(events.filter(e=>e.status).at(-1).stage,'download')
  assert.equal(events.filter(e=>e.status).at(-1).loadedBytes,2)
  finish()
  await new Promise(r=>setImmediate(r))
  assert.ok(events.some(e=>e.cmd==='-gdb-show prompt'),'plugin finished before the startup packs')
  assert.ok(!events.some(e=>e.prompt||e.cmd?.startsWith('-target-attach')))
  emit({stage:'download',loadedBytes:8,totalBytes:8});files.resolve()
  const session=await opening
  try{
    const shown=events.filter(e=>e.status).map(e=>e.stage)
    assert.ok(shown.lastIndexOf('pwndbg')>shown.lastIndexOf('download'))
    assert.equal(session.state.pluginStatus,'ready')
  }finally{session.close()}
})

test('failure of a streamed file retires the starting debugger without attaching to the page',async()=>{
  const events=[],files=Promise.withResolvers(),entered=Promise.withResolvers()
  let killed=0
  const opening=fixture('attach',true,{indexSha256:auditedGdbIndex,events,startupReady:files.promise,
    holdImport(){entered.resolve()},killDebugger(){killed++},
  })
  await entered.promise
  files.reject(Error('unavailable startup file'))
  await assert.rejects(opening,/unavailable startup file/)
  assert.equal(killed,1)
  assert.ok(!events.some(e=>e.prompt||e.cmd?.startsWith('-target-attach')))
})
