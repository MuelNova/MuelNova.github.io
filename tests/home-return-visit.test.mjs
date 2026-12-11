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
    await first.until(()=>first.q('[data-site-source="frame"]'))
    assert.equal(first.idle.size,0);assert.deepEqual(first.sessions,[])
    await first.open();assert.deepEqual(first.sessions,[[]])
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
    await next.until(()=>next.q('[data-site-source="frame"]')&&next.idle.size===1)
    assert.deepEqual(next.sessions,[])
    const [id,run]=next.idle.entries().next().value
    next.idle.delete(id);run()
    await next.until(()=>next.sessions.length===1)
    assert.deepEqual(next.sessions,[[]])
    assert.equal(next.q('.site-debug-dock'),null);assert.equal(next.shellStats.opened,0)
    assert.equal(next.q('[data-site-source="frame"]').dataset.sitePid,'47')
    await next.open();await next.attach();next.ready()
    await next.until(()=>next.q('.site-debug-dock[data-inferior-pid="47"] input[aria-label="GDB command"]:not(:disabled)'))
    assert.deepEqual(next.sessions,[['attach']],'explicit attach must reuse the standby client')
  }finally{next.close()}
})
