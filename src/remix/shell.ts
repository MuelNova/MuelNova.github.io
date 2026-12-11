// The host exposes only mutable presentation files and the public portfolio.
// A fresh guest has its own temporary disk and no network or credentials.
import { readGuestCard } from './guestCard.ts'
export type FileMap = Readonly<Record<string, string>>
type MountedFiles = { files: FileMap; readOnly?: FileMap; write(path: string, value: string): void }
export type ProcessStar = { pid:number; name:string }
export type ShellHooks = {
  current(): MountedFiles
  text(chunk:string): void
  notice(message:string): void
  processes(items:ProcessStar[]):void
  ended():void
}
type Child = {write(data:string):Promise<void>; output:ReadableStream<Uint8Array>; ended:Promise<unknown>}
type Vm = {
  fetch?(url:string,init?:RequestInit):Promise<Response>
  stop():unknown
  exec(bin:string,args:string[],opt?:{input?:string}):Promise<{stdout:string;stderr:string;exitCode:number}>
  spawn(bin:string,args:string[],opt:{cwd:string;env:Record<string,string>;cols:number;rows:number}):Promise<Child>
}
type Mem = {readText(path:string):string; onChange(fn:(c:{type?:string;path:string})=>void):unknown}
type FsTree = {[key:string]: string|FsTree}
type Sdk = {
  novaElf?:Uint8Array
  MemoryFs:new()=>Mem
  createKernel(opts:object):Promise<Vm>
  checkSupport():Promise<{ok:boolean;problems:string[]}>
}
export type ShellSession = {readCard():Promise<{html:string;css:string;origin:string}>; write(line:string):Promise<void>; sync(files:FileMap):Promise<void>; close():void}
function tree(files:FileMap):FsTree {
  const root:FsTree=Object.create(null)
  for (const [path,text] of Object.entries(files)) {
    if(!path.startsWith('/nova/')) continue
    const parts=path.slice(6).split('/')
    let dir=root
    for(const name of parts.slice(0,-1)) {
      if(!Object.hasOwn(dir,name)) dir[name]=Object.create(null) as FsTree
      dir=dir[name] as FsTree
    }
    dir[parts[parts.length-1]]=text
  }
  return root
}
async function loadSdk(signal:AbortSignal):Promise<Sdk>{
  if(typeof WebAssembly==='undefined'||!('Suspending' in WebAssembly)) throw Error('此浏览器未提供运行 Linux 所需的 WebAssembly JSPI。')
  const r=await fetch('/lab/runtime/state.json',{signal,cache:'no-cache'})
  const data=r.ok ? await r.json().catch(()=>null):null
  if(!data?.available) throw Error('这个版本未包含 Linux 运行时。')
  const url='/lab/runtime/web.mjs'
  const [sdk, elf] = await Promise.all([
    import(/* @vite-ignore */ url) as Promise<Sdk>,
    fetch('/lab/nova',{signal}).then(async res=>{
      if(!res.ok) throw Error('无法读取 ELF 名片：HTTP '+res.status)
      const bytes=new Uint8Array(await res.arrayBuffer())
      if(bytes.length<64||bytes[0]!==0x7f||bytes[1]!==69||bytes[2]!==76||bytes[3]!==70) throw Error('名片不是 ELF 文件。')
      return bytes
    }),
  ])
  return {...sdk,novaElf:elf}
}

/** Read /proc for actual sleeping guest processes; never infer a PID from typed text. */
const listSleep = [
  'read -r owner < /tmp/remix-shell.pid || exit 0',
  'for p in /proc/[0-9]*; do',
  '  read -r n < "$p/comm" 2>/dev/null || continue',
  '  [ "$n" = sleep ] || continue',
  '  pid=${p##*/}; parent=$pid',
  '  while [ "$parent" -gt 1 ]; do',
  '    if [ "$parent" = "$owner" ]; then printf "%s %s\\n" "$pid" "$n"; break; fi',
  // ash may leave a dead job in /proc until the next prompt reaps it.
  '    next=0; while read -r key val rest; do',
  '      case "$key $val" in "State: Z"|"State: X"|"State: x") break;; "PPid: "*) next=$val; break;; esac',
  '    done < "/proc/$parent/status" 2>/dev/null',
  '    [ "$next" != "$parent" ] || break; parent=$next',
  '  done',
  'done; :',
].join('\n')
export async function openRemixShell(hooks:ShellHooks, signal:AbortSignal, load=loadSdk):Promise<ShellSession>{
  signal.throwIfAborted()
  let vm:Vm|undefined, tty:Child|undefined, reader:ReadableStreamDefaultReader<Uint8Array>|undefined
  let closed=false, watching=false, pollTimer:ReturnType<typeof setTimeout>|undefined
  const timers=new Map<string,ReturnType<typeof setTimeout>>()
  const mutating=new Set<string>()
  const mirror:Record<string,string>={...hooks.current().files}
  const close=()=>{
    if(closed)return
    closed=true;watching=false
    signal.removeEventListener('abort',close)
    if(pollTimer!==undefined) clearTimeout(pollTimer)
    for(const timer of timers.values())clearTimeout(timer)
    timers.clear()
    if(reader)void reader.cancel().catch(()=>{})
    if(vm) {try {void Promise.resolve(vm.stop()).catch(()=>{})}catch{/* already ended */}}
    hooks.processes([])
  }
  signal.addEventListener('abort',close,{once:true})
  const guard=()=>{if(closed||signal.aborted)throw new DOMException('会话已关闭','AbortError')}
  const exec=async(bin:string,args:string[],input?:string)=>{
    guard()
    if(!vm)throw Error('Linux 尚未就绪。')
    const r=await vm.exec(bin,args,input===undefined?undefined:{input})
    guard()
    if(r.exitCode!==0)throw Error(r.stderr.trim()||bin+' 退出 '+r.exitCode)
    return r.stdout
  }
  let queue=Promise.resolve()
  const sync=(files:FileMap)=>{
    const update=async()=>{
      for(const [path,value] of Object.entries(files)){
        if(!Object.hasOwn(mirror,path)||mirror[path]===value)continue
        const timer=timers.get(path)
        if(timer!==undefined)clearTimeout(timer)
        timers.delete(path); mutating.add(path)
        try{
          await exec('sh',['-c','mkdir -p "${1%/*}" && cat > "$1"','sync',path],value)
          mirror[path]=value
        }finally{mutating.delete(path)}
      }
    }
    const next=queue.then(update)
    queue=next.catch(()=>{})
    return next
  }
  const timeLimit=AbortSignal.timeout(60000)
  const bootSignal=AbortSignal.any([signal,timeLimit])
  // An uninterruptible WASM compile can resolve after cancellation; that VM is
  // explicitly stopped below. Keep the user's cancel button responsive.
  const abortBoot=()=>close()
  timeLimit.addEventListener('abort',abortBoot,{once:true})
  const startup=async():Promise<ShellSession>=>{
    const sdk=await load(bootSignal)
    guard()
    const support=await sdk.checkSupport()
    guard()
    if(!support.ok) throw Error(support.problems.join('\n'))
    const mem=new sdk.MemoryFs()
    const mounted=await sdk.createKernel({
      memoryMiB:96,cpus:1,
      mounts:{'/site':mem,'/nova':tree(hooks.current().readOnly??{}),...(sdk.novaElf?{'/artifacts':{nova:sdk.novaElf}}:{})},
    })
    if(closed){void Promise.resolve(mounted.stop()).catch(()=>{}); guard()}
    vm=mounted
    if(sdk.novaElf)await exec('sh',['-c','mkdir -p /tmp/remix-bin && cp /artifacts/nova /tmp/remix-bin/nova && chmod 755 /tmp/remix-bin/nova'])
    const dirs=[...new Set(Object.keys(mirror).map(p=>p.slice(0,p.lastIndexOf('/'))))]
    await exec('mkdir',['-p',...dirs])
    for(const [path,value] of Object.entries(mirror))await exec('sh',['-c','cat > "$1"','init',path],value)
    const visible=()=>hooks.current().files
    const reconcile=(file:string)=>{
      if(mutating.has(file))return
      if(timers.has(file))clearTimeout(timers.get(file))
      timers.set(file,setTimeout(()=>{
        timers.delete(file)
        if(closed||mutating.has(file))return
        try {
          const value=mem.readText(file.slice(5))
          if(typeof value!=='string'||value.length>32000)throw Error('文件不存在或过大。')
          if(mirror[file]===value)return
          hooks.current().write(file,value)
          mirror[file]=value
        }catch(e){
          hooks.notice(e instanceof Error?e.message:String(e))
          // An invalid or unlinked editable file is restored on the guest too.
          mirror[file]='\u0000'
          void sync(visible()).catch(()=>{})
        }
      },85))
    }
    mem.onChange(c=>{
      if(!watching||closed||!c||typeof c.path!=='string')return
      const changed='/site/'+c.path.replace(/^\/+/, '')
      // Editors commonly rename a scratch file over its final path. Some 9p
      // events report the source name, so re-read canonical files on renames.
      if(/move|rename/i.test(c.type??'')){
        Object.keys(mirror).forEach(reconcile)
      }else{
        Object.keys(mirror).filter(f=>f===changed||f.startsWith(changed.replace(/\/$/,'')+'/')).forEach(reconcile)
      }
    })
    watching=true
    await sync(visible())  // pick up UI edits made while the kernel was booting
    tty=await vm.spawn('sh',['-c','echo $$ > /tmp/remix-shell.pid; exec sh -i'],{cwd:'/site',env:{TERM:'dumb',PS1:'linux:$ ',PATH:'/tmp/remix-bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'},cols:78,rows:20})
    guard()
    reader=tty.output.getReader()
    const stream=reader, decoder=new TextDecoder()
    void (async()=>{
      try{while(!closed){const {done,value}=await stream.read();if(done)break;hooks.text(decoder.decode(value,{stream:true}))}}
      catch(e){if(!closed)hooks.notice(String(e))}
      finally{try{stream.releaseLock()}catch{/* cancelled */}}
    })()
    void tty.ended.catch(()=>{}).then(()=>{if(!closed){close();hooks.ended()}})
    let previous=''
    const poll=async()=>{
      if(closed)return
      try{
        const out=await exec('sh',['-c',listSleep])
        if(out!==previous) {
          const items=out.trim().split('\n').map(s=>/^(\d+) (sleep)$/.exec(s)).filter(m=>m!==null).slice(0,32).map(m=>({pid:Number(m[1]),name:m[2]}))
          hooks.processes(items);previous=out
        }
      }catch{/* A stopped guest can race the poll. */}
      if(!closed)pollTimer=setTimeout(()=>void poll(),1200)
    }
    void poll()
    return {readCard:async()=>{guard();return readGuestCard(mounted,signal)},write:async line=>{guard();await tty!.write(line)},sync,close}
  }
  let cancel:()=>void=()=>{}
  try{
    const cancelled=new Promise<never>((_,reject)=>{
      cancel=()=>reject(new Error(signal.aborted?'Linux 启动已取消。':'Linux 启动超时。'))
      bootSignal.addEventListener('abort',cancel,{once:true})
    })
    return await Promise.race([startup(),cancelled])
  }catch(e){close();throw e}
  finally{timeLimit.removeEventListener('abort',abortBoot);bootSignal.removeEventListener('abort',cancel)}
}
