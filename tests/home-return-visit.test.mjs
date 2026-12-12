import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFile} from 'node:fs/promises'
import {symbols} from './fixtures/home-elf.mjs'
import {prepareHomeDom} from './fixtures/home-dom.mjs'
import {emptyGdbState} from '../src/homeboot/gdbTypes.ts'

const require=createRequire(import.meta.url)
let JSDOM
try{({JSDOM}=require(process.env.ZM_JSDOM_PATH||'jsdom'))}
catch(e){if(e.code!=='MODULE_NOT_FOUND'||process.env.ZM_JSDOM_PATH)throw e}

test('passing over the launcher cancels Linux startup; a deliberate hover warms only the page', {skip:!JSDOM},async()=>{
  const {w,q,until,shellStats,start,close}=await prepareHomeDom(JSDOM)
  try{
    let starts=0
    w.openDaemon=async signal=>{starts++;return {pid:61,signal,close(){}}}
    start()
    await until(()=>q('.sky-lab-link'))
    const launcher=q('.sky-lab-link')
    const timers=new Map(),schedule=w.setTimeout,cancel=w.clearTimeout
    w.setTimeout=(fn,ms,...args)=>{
      if(ms!==200)return schedule(fn,ms,...args)
      timers.set(-1,fn);return -1
    }
    w.clearTimeout=id=>id===-1?timers.delete(id):cancel(id)
    const pointer=type=>launcher.dispatchEvent(Object.assign(new w.Event(type,{bubbles:true}),{pointerType:'mouse'}))
    pointer('pointerover')
    assert.equal(timers.size,1)
    pointer('pointerout')
    assert.equal(timers.size,0)
    assert.equal(starts,0)
    pointer('pointerover')
    timers.get(-1)()
    await until(()=>q('.site-process-status')?.textContent.includes('61'))
    assert.equal(starts,1)
    assert.equal(shellStats.opened,0)
    assert.equal(q('.site-debug-dock'),null)
    launcher.click()
    await until(()=>shellStats.opened===1)
    assert.equal(starts,1)
  }finally{close()}
})

test('data saver permits explicit console startup but not focus or debugger prefill downloads', {skip:!JSDOM},async()=>{
  const {w,q,until,start,close}=await prepareHomeDom(JSDOM)
  try{
    let starts=0,debuggers=0,finishLinux,finishShell
    Object.defineProperty(w.navigator,'connection',{value:{saveData:true}})
    w.openDaemon=async signal=>{
      starts++
      await new Promise(resolve=>{finishLinux=resolve})
      return {pid:62,signal,close(){}}
    }
    const openShell=w.openSiteShellTransport
    w.openSiteShellTransport=async(...args)=>{
      await new Promise(resolve=>{finishShell=resolve})
      return openShell(...args)
    }
    w.openFake=async()=>{debuggers++;return {close(){}}}
    start()
    await until(()=>q('.sky-lab-link'))
    q('.sky-lab-link').focus()
    await new Promise(resolve=>w.requestAnimationFrame(resolve))
    assert.equal(starts,0)
    q('.sky-lab-link').click()
    await until(()=>finishLinux&&q('.gd-startup')?.textContent.includes('Starting Linux'))
    assert.equal(starts,1)
    finishLinux()
    await until(()=>finishShell&&q('.gd-startup')?.textContent.includes('Connecting shell'))
    finishShell()
    const debug=()=>q('[aria-label="Shell actions"]:not([hidden]) button[aria-label="debugger"]:enabled')
    await until(debug)
    assert.equal(q('.gd-startup'),null)
    assert.equal(q('.gd-terminal button:not([type="submit"])'),null)
    debug().click()
    const field=()=>q('input[aria-label="Shell command"]')
    await until(()=>field()?.value==='debugger')
    assert.equal(debuggers,0)
    field().form.requestSubmit()
    await until(()=>debuggers===1)
  }finally{close()}
})

test('a successful first attach enables idle standby on a fresh visit, without opening a console or attaching', {skip:!JSDOM},async()=>{
  const elf=await readFile(new URL('../public/lab/zm.md',import.meta.url))
  const {offset,size}=symbols(elf).get('page')
  const frameHex=elf.subarray(offset,offset+size).toString('hex')
  const usedKey='zm.md:debugger-used'
  async function visit(pid,saved){
    const dom=await prepareHomeDom(JSDOM),{w,q,until}=dom
    const sessions=[],idle=new Map()
    let nextId=0,finishAttach
    for(const [key,value] of saved)w.localStorage.setItem(key,value)
    w.requestIdleCallback=fn=>{const id=++nextId;idle.set(id,fn);return id}
    w.cancelIdleCallback=id=>idle.delete(id)
    w.openDaemon=async(signal,publish)=>{publish(frameHex);return {pid,signal,frameHex,close(){}}}
    w.openFake=async(_signal,update,_mode,_daemon,standby)=>{
      assert.equal(standby,true)
      const attaches=[];sessions.push(attaches)
      return {close(){},async detach(){},async restart(mode){
        attaches.push(mode)
        // Keep the attach pending until this visit explicitly reports a usable prompt.
        await new Promise(resolve=>{finishAttach=()=>{
          update({...emptyGdbState(),status:'stopped',pluginStatus:'ready',busy:false,
            prompt:'pwndbg> ',inferiorPid:String(pid),frameHex,livePageHex:frameHex})
          resolve()
        }})
      }}
    }
    const open=async()=>{
      q('[aria-label="Open Console · zm.md"]').click()
      await until(()=>q('input[aria-label="Shell command"]:not(:disabled)'))
    }
    const attach=async()=>{
      const suggest=()=>q('[aria-label="Shell actions"] [aria-label="debugger"]')
      await until(()=>suggest()&&!suggest().disabled)
      suggest().click()
      const field=()=>q('input[aria-label="Shell command"]')
      await until(()=>field()?.value==='debugger')
      field().form.requestSubmit()
      await until(()=>!!finishAttach)
    }
    return {...dom,sessions,idle,open,attach,ready:()=>finishAttach()}
  }

  const first=await visit(31,[])
  let saved
  try{
    first.start()
    await first.until(()=>first.q('[data-site-source="static"] #cv'))
    await new Promise(resolve=>first.w.requestAnimationFrame(()=>first.w.requestAnimationFrame(resolve)))
    assert.equal(first.q('[data-site-pid]'),null)
    assert.equal(first.idle.size,0);assert.deepEqual(first.sessions,[])
    await first.open();assert.deepEqual(first.sessions,[])
    assert.equal(first.q('[data-site-source="frame"]').dataset.sitePid,'31')
    assert.equal(first.w.localStorage.length,0)
    await first.attach()
    assert.deepEqual(first.sessions,[['attach']])
    assert.equal(first.w.localStorage.length,0,'a loading debugger must not mark the visitor')
    first.ready()
    await first.until(()=>first.w.localStorage.getItem(usedKey)==='1')
    saved=Object.entries(first.w.localStorage)
    assert.deepEqual(saved,[[usedKey,'1']])
  }finally{first.close()}

  const next=await visit(47,saved)
  try{
    next.start()
    await next.until(()=>next.q('[data-site-source="static"]')&&next.idle.size===1)
    assert.deepEqual(next.sessions,[])
    const [id,run]=next.idle.entries().next().value
    next.idle.delete(id);run()
    await next.until(()=>next.sessions.length===1&&next.q('[data-site-source="frame"]'))
    assert.deepEqual(next.sessions,[[]])
    assert.equal(next.q('.site-debug-dock'),null);assert.equal(next.shellStats.opened,0)
    assert.equal(next.q('[data-site-source="frame"]').dataset.sitePid,'47')
    await next.open();await next.attach();next.ready()
    await next.until(()=>next.q('.site-debug-dock[data-inferior-pid="47"] input[aria-label="GDB command"]:not(:disabled)'))
    assert.deepEqual(next.sessions,[['attach']],'explicit attach must reuse the standby client')
  }finally{next.close()}
})
