// Start the packaged GNU GDB with the MI adapter installed. The session loads
// and checks Pwndbg over MI before attaching or exposing the first prompt.
import {sitePaths} from './sitePaths.ts'
import type { BootProgress } from 'unkernel'
import type { StartupUpdate } from './gdbTypes.ts'

export const gdbStartupArgs = ['--quiet','-nx','--interpreter=mi2',
  '-iex','source /assets/mi-console.py',
  sitePaths.elf]

// Digest of the immutable index audited with experiments/gdb-runtime/audit_bytecode.py.
// A different index, an extracted writable tree or a portable overlay keeps the
// upstream launcher and Python's ordinary bytecode checks.
export const auditedGdbIndex='8c5f9e30c2da656a27f42082c9839d808e949cab34fe7ea4936125fcbfb37d25'
export function gdbLaunchCommand(root:string,verifiedIndexSha256?:string,optimize:boolean|'direct'=true):string[]{
  const base=['HOME=/root','TERM=xterm-256color','LANG=C.UTF-8','PYTHONDONTWRITEBYTECODE=1','PWNLIB_NOTERM=1','DEBUGINFOD_URLS=','PATH='+root+'/bin:/bin:/usr/bin']
  if(!optimize||root!=='/opt/pwndbg'||verifiedIndexSha256!==auditedGdbIndex)return [...base,'ZM_GDB_VERIFIED_BYTECODE=0',root+'/bin/gdb',...gdbStartupArgs]
  // The official bin/gdb and bin/python3 run exe/gdb. Its gdb_for_pwndbg
  // Python launcher resolves precisely these locations, then execs the native
  // GNU debugger under the bundled dynamic loader (not the bootstrap Python).
  const lib=root+'/lib/python3.13',vendor=lib+'/site-packages/gdb_for_pwndbg/_vendor'
  return [...base,'ZM_GDB_VERIFIED_BYTECODE='+(optimize===true?auditedGdbIndex:'0'),
    'PYTHONNOUSERSITE=1','PYTHONHOME='+root+':'+root,
    'PYTHONPATH='+[root+'/exe',root+'/lib/python313.zip',lib,lib+'/lib-dynload',lib+'/site-packages'].join(':'),
    'TERMINFO_DIRS=/etc/terminfo:/lib/terminfo:/usr/share/terminfo:/run/current-system/sw/share/terminfo:'+root+'/share/terminfo',
    root+'/lib/ld-linux-aarch64.so.1',vendor+'/bin/gdb','--data-directory',vendor+'/share/gdb',...gdbStartupArgs]
}

export const miConsoleAdapter = String.raw`import gdb, re
_zm_execute = gdb.execute
_zm_esc = re.compile(r'\\(?:[0-7]{1,3}|x[0-9a-fA-F]{2}|.)')
_zm_chars = {'n':'\n','t':'\t','r':'\r','e':'\x1b','a':'\a','b':'\b','f':'\f','v':'\v','"':'"','\\':'\\'}
def _zm_unescape(m):
    v = m.group(0)[1:]
    if v[0] in '01234567': return chr(int(v,8))
    if v.startswith('x') and len(v) == 3: return chr(int(v[1:],16))
    return _zm_chars.get(v,v)
def _zm_console(command,*args,**kwargs):
    value = _zm_execute(command,*args,**kwargs)
    if isinstance(value,str) and value.startswith(('~"','&"','@"')):
        lines = value.splitlines()
        if all(line.startswith(('~"','&"','@"')) and line.endswith('"') for line in lines):
            return ''.join(_zm_esc.sub(_zm_unescape,line[2:-1]) for line in lines)
    return value
gdb.execute = _zm_console

def _zm_with_verified_bytecode(fn):
    import os, sys, importlib.util, importlib.machinery
    if os.environ.get('ZM_GDB_VERIFIED_BYTECODE') != '${auditedGdbIndex}':
        return fn()
    cls = importlib.machinery.SourceFileLoader
    old = cls.get_data
    prefix = '/opt/pwndbg/'
    magic = bytes.fromhex('f30d0d0a')
    if (sys.implementation.cache_tag != 'cpython-313' or importlib.util.MAGIC_NUMBER != magic
            or sys.prefix != '/opt/pwndbg' or sys.exec_prefix != '/opt/pwndbg'):
        return fn()
    own_method = 'get_data' in cls.__dict__
    def verified(self, path):
        data = old(self, path)
        # Only the immutable audited source AND cache are eligible. All other
        # imports use unchanged bytecode headers and normal CPython validation.
        if (path.endswith('.pyc') and self.path.startswith(prefix) and path.startswith(prefix)
                and '/..' not in self.path and '/..' not in path and data[:8] == magic + b'\x03\0\0\0'):
            return magic + b'\x01\0\0\0' + data[8:]
        return data
    try:
        cls.get_data = verified
        return fn()
    finally:
        if own_method: cls.get_data = old
        else: del cls.get_data
`

export function kernelProgress(p:BootProgress):StartupUpdate {
  switch(p.stage){
    case 'download': return {stage:'boot',detail:`Loading ${p.what}`,loadedBytes:p.loaded,totalBytes:p.total||undefined}
    case 'compiled': return {stage:'boot',detail:'Kernel compiled',lines:[`[Wasm] Compiled in ${Math.round(p.ms)} ms`]}
    case 'memory': return {stage:'boot',detail:`Preparing ${p.mib} MiB of guest memory`,lines:[`[Unkernel] Memory: ${p.mib} MiB`]}
    case 'worker': return {stage:'boot',detail:'Kernel worker ready',lines:[`[Unkernel] Worker JSPI: ${p.jspi}`]}
    case 'compile': return {stage:'boot',detail:'Compiling WebAssembly'}
    case 'instantiate': return {stage:'boot',detail:'Instantiating the kernel'}
    case 'start': return {stage:'boot',detail:'Booting Linux',lines:[`[Unkernel] ${p.cmdline}`]}
  }
}

// Serial arrives in arbitrary byte chunks. The init shell may leave a partial
// prompt and never add a newline. Limit both input and visible line history.
export function guestConsoleLines(onLines:(lines:string[])=>void){
  const decoder=new TextDecoder(), ansiCSI=new RegExp(String.fromCharCode(27)+'\\[[0-?]*[ -/]*[@-~]','g')
  let partial=''
  return (bytes:Uint8Array)=>{
    const raw=(partial+decoder.decode(bytes,{stream:true})).replace(ansiCSI,'').replace(/\r\n?/g,'\n')
    const lines=raw.split('\n');partial=(lines.pop()||'').slice(-512)
    const complete=lines.filter(Boolean).slice(-48).map(line=>'[console] '+line.slice(0,350))
    if(complete.length)onLines(complete)
  }
}
