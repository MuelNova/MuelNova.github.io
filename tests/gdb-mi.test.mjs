import test from 'node:test'
import assert from 'node:assert/strict'
import {createMi,parseMi} from '../src/homeboot/gdbMi.ts'

test('MI stop records, stack, registers, memory and breakpoint tables retain GDB values',()=>{
  const stop=parseMi('*stopped,reason="breakpoint-hit",bkptno="2",frame={addr="0x400320",func="paint_sky",args=[],file="zm.c",fullname="/var/www/zm.c",line="25"},thread-id="1",stopped-threads="all"')
  assert.equal(stop.kind,'*');assert.equal(stop.cls,'stopped');assert.equal(stop.data.reason,'breakpoint-hit')
  assert.deepEqual(stop.data.frame,{addr:'0x400320',func:'paint_sky',args:[],file:'zm.c',fullname:'/var/www/zm.c',line:'25'})
  const table=parseMi('43^done,BreakpointTable={nr_rows="2",nr_cols="6",hdr=[{width="7",alignment="-1",col_name="number",colhdr="Num"}],body=[bkpt={number="1",type="breakpoint",disp="keep",enabled="y",addr="0x4011a8",func="main",line="29"},bkpt={number="2",type="breakpoint",line="25",locations=[{number="2.1",line="25"}]}]}\r')
  assert.equal(table.token,43)
  assert.deepEqual(table.data.BreakpointTable.body.map(p=>p.bkpt.number),['1','2'])
  assert.deepEqual(table.data.BreakpointTable.body[1].bkpt.locations,[{number:'2.1',line:'25'}])
  assert.deepEqual(parseMi('8^done,register-values=[{number="31",value="0xabc"},{number="32",value="0x400320"}]').data['register-values'],[{number:'31',value:'0xabc'},{number:'32',value:'0x400320'}])
  assert.equal(parseMi('9^done,memory=[{begin="0x420000",offset="0x0",end="0x420004",contents="4d75656c"}]').data.memory[0].contents,'4d75656c')
  assert.deepEqual(parseMi('10^done,stack=[frame={level="0",func="paint_sky"},frame={level="1",func="main"}]').data.stack.map(x=>x.frame.func),['paint_sky','main'])
  assert.deepEqual(parseMi('11^done,register-names=["x0","x1",""]')?.data['register-names'],['x0','x1',''])
  assert.equal(parseMi('(gdb) \r'),null);assert.equal(parseMi(''),null)
})
test('C string escapes and chunked UTF-8 encode visible console text',()=>{
  assert.equal(parseMi(String.raw`~"main said \"sky\"\\path\n\t\033[0m"`).text,'main said "sky"\\path\n\t\x1b[0m')
  assert.equal(parseMi(String.raw`@"\345\244\234空 \xe2\x98\x85"`).text,'夜空 ★')
  assert.equal(parseMi(String.raw`&"no file\n"`).text,'no file\n')
})
test('malformed and oversized records fail explicitly; special property names stay data',()=>{
  for(const s of ['1^done,','*stopped,frame={','^done,a=[','^done,x="no end','~"ok"extra','~"bad\\x"']) assert.throws(()=>parseMi(s),/Invalid/)
  assert.throws(()=>parseMi('~"'+'a'.repeat(2**20)+'"'),/too large/)
  assert.throws(()=>parseMi('^done,x='+ '['.repeat(99)+'"a"'+']'.repeat(99)),/too deeply/)
  assert.throws(()=>parseMi('99999999999999999^done'),/Invalid/)
  const fields=parseMi('^done,__proto__={ok="yes"}').data
  assert.equal(Object.getPrototypeOf(fields),Object.prototype)
  assert.deepEqual(fields.__proto__,{ok:'yes'})
})
function fixture(){
  const seen=[],writes=[]
  let out,err,fail
  const ended=new Promise((_,reject)=>{fail=reject})
  const child={
    stdin:new WritableStream({write(b){writes.push(new TextDecoder().decode(b))}}),
    stdout:new ReadableStream({start(c){out=c}}),
    stderr:new ReadableStream({start(c){err=c}}),
    ended,
  }
  const encoder=new TextEncoder()
  const add=(s,to=out)=>to.enqueue(encoder.encode(s))
  let closeError
  const mi=createMi(child,{onRecord:r=>seen.push(r),onClose:e=>{closeError=e}})
  return {mi, seen,writes,add,err,out,fail,get closeError(){return closeError}}
}
test('driver matches concurrent commands by token, emits async and diagnostic records, accepts split replies',async()=>{
  const t=fixture()
  const p=t.mi.request('-break-insert main'),q=t.mi.request('-data-list-register-values x 32')
  t.add('(gdb) \n=thread-group-added,id="i1"\n*running,thread-id="all"\n2^do')
  t.add('ne,register-values=[{number="32",value="0xabcd"}]\n')
  const b=new TextEncoder().encode('~"夜空\\n"\n')
  t.out.enqueue(b.subarray(0,3));t.out.enqueue(b.subarray(3))
  t.add('question\n',t.err)
  t.add('1^done,bkpt={number="1"}\n*stopped,reason="breakpoint-hit"\n')
  assert.equal((await p).data.bkpt.number,'1');assert.equal((await q).data['register-values'][0].value,'0xabcd')
  assert.deepEqual(t.writes,['1-break-insert main\n','2-data-list-register-values x 32\n'])
  assert.ok(t.seen.some(r=>r.kind==='*'&&r.cls==='stopped'))
  assert.ok(t.seen.some(r=>r.kind==='~'&&r.text==='夜空\n'))
  assert.ok(t.seen.some(r=>r.kind==='&'&&r.text==='question\n'))
  t.mi.close()
})
test('a bad command rejects only its caller; public input is constrained to one MI command',async()=>{
  const t=fixture()
  for(const s of ['', ' ', 'continue', '-exec-next\n-exec-next', '-exec-step\r','-exec-run\x00','999-exec-finish']) await assert.rejects(t.mi.request(s),/one GDB/)
  assert.deepEqual(t.writes,[])
  const bad=t.mi.request('-data-evaluate-expression missing');t.add('1^error,msg="No symbol in current context."\n')
  await assert.rejects(bad,/No symbol/)
  const good=t.mi.request('-exec-next');t.add('2^running\n');assert.equal((await good).cls,'running')
  t.mi.close()
})
test('timeouts, clean shutdown, truncated final output and stderr errors settle outstanding requests',async()=>{
  const t=fixture()
  await assert.rejects(t.mi.request('-exec-step',4),/timed out/)
  t.add('1^running\n')
  const a=t.mi.request('-gdb-exit'),b=t.mi.request('-list-features')
  t.add('2^exit');t.out.close();assert.equal((await a).cls,'exit')
  await assert.rejects(b,/closed/);assert.match(t.closeError.message,/closed/)
  await assert.rejects(t.mi.request('-break-list'),/closed/)
  const err=fixture(),q=err.mi.request('-break-list');err.err.error(Error('diagnostics disconnected'))
  await assert.rejects(q,/diagnostics disconnected/)
  const manual=fixture(),r=manual.mi.request('-break-list');manual.mi.close();manual.mi.close()
  await assert.rejects(r,/session closed/);assert.equal(manual.closeError,undefined)
})
test('malformed recognized protocol records close the transport',async()=>{
  const t=fixture(),p=t.mi.request('-break-list')
  t.add('1^done,bkpt=[{number="foreign"\n')
  await assert.rejects(p,/Invalid GDB/);assert.match(t.closeError.message,/Invalid GDB/)
})

test('MI command deadlines start when the streamed files finish loading',async clock=>{
  clock.mock.timers.enable({apis:['setTimeout']})
  const t=fixture(),files=Promise.withResolvers()
  const cmd=t.mi.request('-list-features',10,files.promise)
  const settled=assert.rejects(cmd,/timed out/)
  clock.mock.timers.tick(120_000)
  const first=t.mi.request('-gdb-show prompt',10,files.promise)
  t.add('2^done,value="pwndbg>"\n')
  assert.equal((await first).data.value,'pwndbg>')
  files.resolve();await files.promise
  clock.mock.timers.tick(10)
  await settled
  t.mi.close()
})
