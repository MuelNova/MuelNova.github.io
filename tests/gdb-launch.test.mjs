import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {auditedGdbIndex,gdbLaunchCommand,gdbStartupArgs,miConsoleAdapter} from '../src/homeboot/guestBoot.ts'

test('all launches start the genuine GNU GDB core without an eager Pwndbg import',()=>{
  const root='/opt/pwndbg'
  for(const [input,digest,on] of [[root,auditedGdbIndex,true],[root,auditedGdbIndex,false],[root,auditedGdbIndex,'direct'],
    ['/tmp/pwndbg',auditedGdbIndex,true],[root,'another-index',true],[root,undefined,true]]){
    const args=gdbLaunchCommand(input,digest,on)
    assert.deepEqual(args.slice(-gdbStartupArgs.length),gdbStartupArgs)
    assert.equal(args.at(-1),'/var/www/zm.md')
    assert.ok(args.includes('--interpreter=mi2'));assert.ok(args.includes('source /assets/mi-console.py'))
    assert.ok(!args.some(a=>a.startsWith('python ')||/pwndbginit\.gdbinit/.test(a)))
    if(input===root&&digest===auditedGdbIndex&&on){
      assert.ok(args.includes(root+'/lib/ld-linux-aarch64.so.1'))
      assert.ok(args.includes(root+'/lib/python3.13/site-packages/gdb_for_pwndbg/_vendor/bin/gdb'))
      assert.ok(args.includes('--data-directory'))
      assert.ok(args.includes('PYTHONHOME='+root+':'+root))
      assert.ok(args.includes('ZM_GDB_VERIFIED_BYTECODE='+(on===true?auditedGdbIndex:'0')))
    }else{
      assert.ok(args.includes(input+'/bin/gdb'));assert.ok(args.includes('ZM_GDB_VERIFIED_BYTECODE=0'))
      assert.ok(!args.includes('--data-directory'))
    }
  }
})

test('verified bytecode scope leaves app modules and stale or differently versioned caches untouched and restores the loader',()=>{
  const script=String.raw`
import sys, types, os, importlib.util, importlib.machinery, json
payload=json.load(sys.stdin)
gdb=types.ModuleType('gdb')
gdb.execute=lambda *a,**kw:None
sys.modules['gdb']=gdb
ns={}; exec(payload['adapter'],ns)
assert 'pwndbginit.gdbinit' not in sys.modules
scope=ns['_zm_with_verified_bytecode']
cls=importlib.machinery.SourceFileLoader
magic=bytes.fromhex('f30d0d0a')
full=magic+bytes([3,0,0,0])+bytes(range(12))
cached=magic+bytes([1,0,0,0])+bytes(range(12))
init=lambda loader,path:full
cls.get_data=init
stdlib='/opt/pwndbg/lib/python3.13/'
a=cls('demo',stdlib+'demo.py')
outside=cls('visitor','/tmp/visitor.py')
def check():
    assert a.get_data(stdlib+'__pycache__/demo.pyc')==cached
    assert a.get_data('/tmp/demo.pyc')==full
    assert a.get_data('/opt/pwndbg/../tmp/demo.pyc')==full
    assert outside.get_data(stdlib+'visitor.pyc')==full
    assert a.get_data(stdlib+'demo.py')==full
    return 'ok'
os.environ['ZM_GDB_VERIFIED_BYTECODE']=payload['digest']
sys.prefix=sys.exec_prefix='/opt/pwndbg'
importlib.util.MAGIC_NUMBER=magic
sys.implementation.cache_tag='cpython-313'
assert scope(check)=='ok' and cls.get_data is init
def fail():
    assert check()=='ok'
    raise RuntimeError('original exception')
try: scope(fail)
except RuntimeError as e: assert str(e)=='original exception'
else: raise AssertionError('lost loader error')
assert cls.get_data is init
for attr,value in [('cache_tag','cpython-311'),('prefix','/tmp/pwndbg'),('digest','0')]:
    sys.implementation.cache_tag='cpython-313';sys.prefix='/opt/pwndbg';os.environ['ZM_GDB_VERIFIED_BYTECODE']=payload['digest']
    if attr=='cache_tag': sys.implementation.cache_tag=value
    if attr=='prefix': sys.prefix=value
    if attr=='digest': os.environ['ZM_GDB_VERIFIED_BYTECODE']=value
    assert scope(lambda: cls.get_data is init)
`
  execFileSync(process.env.PYTHON||'python3',['-I','-c',script],{input:JSON.stringify({adapter:miConsoleAdapter,digest:auditedGdbIndex})})
})
