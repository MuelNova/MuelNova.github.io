import test from 'node:test'
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
import {openSiteShell} from '../src/homeboot/siteShell.ts'

const tick=()=>delay(0)
const deferred=()=>{let resolve,reject;const promise=new Promise((r,j)=>{resolve=r;reject=j});return {promise,resolve,reject}}

function fixture({postpone=false}={}){
  let stream,options,stops=0,hangups=0,output='',ready=0,ends=0,reason
  const controller=new AbortController(),daemonLife=new AbortController(),encoder=new TextEncoder()
  const spawned=deferred(),exited=deferred(),writes=[]
  const child={
    output:new ReadableStream({start(c){stream=c}}),ended:exited.promise,
    async write(s){writes.push(s)},async close(){hangups++;exited.resolve({type:'closed'})},
  }
  const vm={stop(){stops++},async spawn(file,args,opts){
    assert.equal(file,'/bin/sh');assert.deepEqual(args,['-i']);assert.equal(opts.pty,true)
    assert.equal(opts.cwd,'/root');assert.equal(opts.env.HOME,undefined)
    options=opts;if(postpone)await spawned.promise;return child
  }}
  const pending=openSiteShell({vm,signal:daemonLife.signal},controller.signal,{
    output(s){output+=s},ready(){ready++},ended(e){ends++;reason=e},
  })
  const bytes=data=>stream.enqueue(typeof data==='string'?encoder.encode(data):data)
  const token=()=>String.fromCharCode(30)+options.env.PS1.match(/[0-9a-f]{32}/)[0]+String.fromCharCode(31)
  const prompt=()=>bytes('$ '+token())
  return {pending,prompt,token,bytes,writes,controller,daemonLife,spawned,child,get options(){return options},
    get output(){return output},get ready(){return ready},get ends(){return ends},get reason(){return reason},
    get stops(){return stops},get hangups(){return hangups},
    exit(code=0){stream.close();exited.resolve({type:'exit',code})}}
}

test('one guest PTY forwards raw shell input, real echo, foreground stdin and VINTR',async()=>{
  const f=fixture();f.prompt();const sh=await f.pending
  assert.equal(f.output,'$ ');assert.equal(f.ready,1)
  await sh.send('cd /tmp; export A=two')
  await sh.send("cat <<'FINISH'")
  await sh.send('debugger -S')
  await sh.send('FINISH\n')
  assert.deepEqual(f.writes,['cd /tmp; export A=two\n',"cat <<'FINISH'\n",'debugger -S\n','FINISH\n'])
  assert.equal(f.ready,1,'input accepted by the PTY cannot manufacture a prompt')
  f.bytes('ordinary $ \r\nprefix debugger> \r\n> ')
  f.bytes(f.options.env.PS1+'\r\n');await tick()
  assert.equal(f.ready,1,'literal PS1, output ending in $, and continuation prompts remain data')
  sh.interrupt();assert.equal(f.writes.at(-1),'\x03')
  f.bytes('^C\r\n');f.prompt();await tick()
  assert.equal(f.ready,2);assert.ok(f.output.endsWith('^C\r\n$ '))
  f.exit();await tick();assert.equal(f.ends,1);assert.equal(f.reason,undefined)
  await assert.rejects(sh.send('late'),/closed/i);sh.close();assert.equal(f.hangups,0);assert.equal(f.stops,0)
})

test('split control records and UTF-8, raw carriage returns, trailing partial text and both streams drain in order',async()=>{
  const f=fixture(),text=new TextEncoder().encode('图标\r12%\r34%')
  for(const byte of text)f.bytes(Uint8Array.of(byte))
  f.bytes('$ ');for(const c of f.token())f.bytes(c)
  const sh=await f.pending;assert.equal(f.output,'图标\r12%\r34%$ ')
  f.bytes('guest stdout\r\nguest stderr\r\n'+f.token().slice(0,4))
  f.exit(7);await tick();assert.equal(f.reason.message,'The site shell exited with status 7.')
  assert.ok(f.output.endsWith('guest stderr\r\n'+f.token().slice(0,4)));assert.equal(f.ready,1)
  sh.close();assert.equal(f.ends,1)
})

test('aborting an opening or active shell hangs up only its own TTY exactly once',async()=>{
  const f=fixture({postpone:true}),closed=assert.rejects(f.pending)
  f.controller.abort();f.spawned.resolve();await closed;await tick()
  assert.equal(f.ends,1);assert.equal(f.hangups,1);assert.equal(f.stops,0)
  const a=fixture();a.prompt();const sh=await a.pending
  a.daemonLife.abort();sh.close();sh.interrupt()
  assert.equal(a.hangups,1);assert.equal(a.ends,1);assert.equal(a.stops,0);assert.deepEqual(a.writes,[])
})

// Deliberately opt in to starting a real Linux guest instead of silently adding
// another VM to a developer's ordinary unit-test pass.
test('actual site BusyBox preserves PID, cwd and exports, handles heredoc and interrupts a foreground process',
  {skip:process.env.ZM_TEST_SITE_SHELL!=='1',timeout:60_000},async()=>{
    const [sdk,{startSiteDaemon},{readFile}]=await Promise.all([import('unkernel/node'),import('../src/homeboot/siteDaemon.ts'),import('node:fs/promises')])
    const life=new AbortController()
    const [elf,source]=await Promise.all([readFile(new URL('../public/lab/zm.md',import.meta.url)),readFile(new URL('../public/lab/zm.c',import.meta.url),'utf8')])
    const daemon=await startSiteDaemon(life.signal,()=>{},async()=>({sdk,elf,source}))
    let sh,ready=0,buffer='',ended=false,reason
    const until=async pred=>{const until=Date.now()+5000;while(!pred()){if(Date.now()>=until)throw Error('Timed out: '+JSON.stringify(buffer.slice(-700)));await delay(5)}}
    try{
      sh=await openSiteShell(daemon,life.signal,{output(t){buffer+=t},ready(){ready++},ended(e){ended=true;reason=e}})
      const step=async input=>{const before=ready;await sh.send(input);await until(()=>ready>before)}
      assert.ok((await sh.complete('debu')).includes('debugger'))
      assert.ok((await sh.complete('pri')).includes('printf'))
      assert.ok((await sh.complete('cd /var/w')).includes('cd /var/www/'))
      assert.ok((await sh.complete('cat /var/www/zm.')).includes('cat /var/www/zm.c'))
      assert.equal(ready,1,'completing a draft never submits a line')
      await step('test -x /var/www/zm.md && test -r /var/www/zm.c && test -p /run/zm.md/events && pwd')
      assert.ok(buffer.includes('\r\n/root\r\n'),'the new PTY starts in /root and the site files remain separate')
      const home=await daemon.vm.exec('/bin/sh',['-c','cd / && printf "%s" ~'])
      assert.equal(home.exitCode,0);assert.match(home.stdout,/^\//)
      await step('printf "SHELL_HOME=%s\\n" "$HOME"')
      assert.ok(buffer.includes('\r\nSHELL_HOME='+home.stdout+'\r\n'))
      await step("cd /tmp; export ZM_SITE_SHELL=kept; printf 'PID=%s\\n' \"$$\"")
      await step("touch 'my draft'")
      assert.deepEqual(await sh.complete('cat my'),['cat my\\ draft'])
      const pid=/\r?\nPID=(\d+)\r?\n/.exec(buffer)?.[1]
      assert.ok(pid);assert.notEqual(pid,String(daemon.pid))
      await step("printf 'STATE=%s:%s:%s\\n' \"$ZM_SITE_SHELL\" \"$PWD\" \"$$\"")
      assert.ok(buffer.includes('STATE=kept:/tmp:'+pid+'\r\n'))
      await step('cat /proc/'+daemon.pid+'/comm >&2')
      assert.match(buffer,/\r?\nzm\.md\r?\n/,'stderr is connected to the real terminal')
      const n=ready
      await sh.send("cat <<'DONE'");await until(()=>buffer.includes('> '))
      await sh.send('data from heredoc');assert.equal(ready,n)
      await step('DONE');assert.match(buffer,/DONE\r?\ndata from heredoc\r?\n/)
      await sh.send("sh -c 'echo FOREGROUND; exec sleep 25'");await until(()=>buffer.includes('\r\nFOREGROUND\r\n'))
      const before=ready;sh.interrupt();await until(()=>ready>before)
      await step('echo alive');assert.match(buffer,/\r?\nalive\r?\n/)
      await sh.send('exit');await until(()=>ended);assert.equal(reason,undefined)
      assert.equal((await daemon.vm.exec('cat',['/proc/'+daemon.pid+'/comm'])).stdout.trim(),'zm.md')
    }finally{sh?.close();daemon.close();life.abort()}
  })
