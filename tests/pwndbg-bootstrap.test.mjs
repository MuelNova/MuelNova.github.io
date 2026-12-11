// Test the exact Python source shipped in /assets without booting a guest.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import test from 'node:test'
import {pwndbgBootstrap} from '../src/homeboot/pwndbgBootstrap.ts'

function python(s){
  const r=spawnSync('python3',['-I','-'],{input:pwndbgBootstrap+'\n'+s,encoding:'utf8'})
  assert.equal(r.status,0,r.stderr||r.error?.message)
}
const model=String.raw`
from types import SimpleNamespace
class GDB:
    def __init__(self):
        self.actual={'up','set','print'}
        self.calls=0
    def commands(self):
        self.calls+=1
        return set(self.actual)
    def add_command(self,name,handler,doc,subcommand_names):
        self.actual.add(name.split()[0])
        if name=='fails-after-native-change':
            raise ValueError('native failure')
        return ('real handle',name)
    def _load_gdbinit(self):
        # Represents a user's arbitrary script; it mutates the registry externally.
        self.actual.add('from-user-script')
        return ('from-user-script' in self.commands())
def add(obj,name):
    return obj.add_command(name,object(),doc='registered by GDB',subcommand_names=None)
def reset():
    _zm_command_cache_stats.clear()
    _zm_command_cache_stats.update(full_scans=0,lookups=0,registered=0)
reset()
old=(GDB.commands,GDB.add_command,GDB._load_gdbinit)
`
test('portable startup enumerates once, tracks primary names, aliases and real return values, and restores before user scripts',()=>python(model+String.raw`
g=GDB(); other=GDB()
def pre(): return 73
def main():
    assert init.pre_debugger_init()==73
    assert 'print' in g.commands()
    g.commands().clear()
    assert 'print' in g.commands()
    # Native override of a whitelisted existing command and explicit aliases.
    for name in ('up','primary','shortname'):
        assert add(g,name)==('real handle',name)
        assert name in g.commands()
    assert 'shortname' not in other.commands()
    assert g.calls==1
    assert g._load_gdbinit() and old==(GDB.commands,GDB.add_command,GDB._load_gdbinit)
    g.actual.remove('shortname')
    assert 'shortname' not in g.commands()
    return 42
init=SimpleNamespace(main=main,pre_debugger_init=pre)
assert _zm_run_scoped_init(init,lambda:GDB)==42
assert old==(GDB.commands,GDB.add_command,GDB._load_gdbinit)
assert init.pre_debugger_init is pre
assert _zm_command_cache_stats==dict(full_scans=1,lookups=6,registered=3)
`))
test('registration failures, changes outside the simple command API and upstream startup errors fall back cleanly',()=>python(model+String.raw`
g=GDB()
restore=_zm_registration_scope(GDB,_zm_command_cache_stats)
g.commands()
try: add(g,'fails-after-native-change')
except ValueError as e: assert str(e)=='native failure'
else: raise AssertionError('lost registration failure')
assert old==(GDB.commands,GDB.add_command,GDB._load_gdbinit)
assert 'fails-after-native-change' in g.commands() and _zm_command_cache_stats['registered']==0
restore()
restore=_zm_registration_scope(GDB,_zm_command_cache_stats)
g.commands()
assert add(g,'prefix subcommand')==('real handle','prefix subcommand')
assert old==(GDB.commands,GDB.add_command,GDB._load_gdbinit)
assert 'prefix' in g.commands();restore()
def pre(): pass
def main():
    init.pre_debugger_init()
    assert GDB.commands is not old[0]
    raise RuntimeError('upstream error')
init=SimpleNamespace(main=main,pre_debugger_init=pre)
try: _zm_run_scoped_init(init,lambda:GDB)
except RuntimeError as e: assert str(e)=='upstream error'
else: raise AssertionError('lost startup failure')
assert old==(GDB.commands,GDB.add_command,GDB._load_gdbinit) and init.pre_debugger_init is pre
`))
test('unpinned, explicitly disabled and mismatched packages always invoke the original plugin main',()=>python(model+String.raw`
import sys, tempfile
calls=[]
result=object()
def canonical():
    calls.append('genuine main')
    return result
def bytecode(fn):
    calls.append('verified bytecode wrapper')
    return fn()
_zm_with_verified_bytecode=bytecode
with tempfile.TemporaryDirectory() as tmp:
    module=SimpleNamespace(main=canonical,__file__=_zm_os.path.join(tmp,'pwndbginit','gdbinit.py'))
    sys.modules['pwndbginit']=SimpleNamespace(gdbinit=module)
    assert _zm_pwndbg_matches(module) is False
    assert zm_load_pwndbg(False) is result and not _zm_command_cache_stats['enabled']
    assert zm_load_pwndbg(True) is result and not _zm_command_cache_stats['enabled']
    _zm_os.environ['ZM_PWNDBG_COMMAND_CACHE']='0'
    assert zm_load_pwndbg(True) is result and not _zm_command_cache_stats['enabled']
assert calls==['genuine main','verified bytecode wrapper','genuine main','verified bytecode wrapper','genuine main']
`))
