// The local preview can take a user-selected package without sending it anywhere.
// A package is reused only after its debugger has successfully stopped at main.
type Archive = {variant:'overlay'|'portable';overlay:Uint8Array}
let previous:Archive|undefined

export async function pickArchive(signal:AbortSignal):Promise<Archive> {
  signal.throwIfAborted()
  if(previous)return previous
  const file=await new Promise<File>((resolve,reject)=>{
    const input=document.createElement('input')
    input.type='file'
    input.accept='.xz,.gz'
    input.setAttribute('aria-label','Open Pwndbg package')
    input.hidden=true
    const cleanup=()=>{signal.removeEventListener('abort',abort);input.remove()}
    const abort=()=>{cleanup();reject(signal.reason)}
    input.oncancel=()=>{cleanup();reject(Error('No Pwndbg package selected.'))}
    input.onchange=()=>{const f=input.files?.[0];cleanup();if(f)resolve(f);else reject(Error('No Pwndbg package selected.'))}
    signal.addEventListener('abort',abort,{once:true})
    document.body.append(input)
    try {input.click()}catch(error){cleanup();reject(error)}
  })
  signal.throwIfAborted()
  const sig=new Uint8Array(await file.slice(0,6).arrayBuffer())
  const portable=[0xfd,0x37,0x7a,0x58,0x5a,0].every((v,i)=>sig[i]===v)
  const packed=sig[0]===0x1f && sig[1]===0x8b
  if(!((portable && /^pwndbg[-_].*(?:arm64|aarch64)[-_]portable\.tar\.xz$/i.test(file.name)
       && !/(?:darwin|macos|lldb)/i.test(file.name))
       || (packed && /^root\.tar\.gz$/i.test(file.name))))
    throw Error('Choose the Linux arm64 Pwndbg portable archive or root.tar.gz.')
  const archive:Archive={variant:portable?'portable':'overlay',overlay:new Uint8Array(await file.arrayBuffer())}
  signal.throwIfAborted()
  const observer=new MutationObserver(()=>{
    if(document.querySelector('.gdb-dock[data-status=stopped]')) {previous=archive;clean()}
    else if(document.querySelector('.gdb-dock[data-status=error]'))clean()
  })
  const clean=()=>{observer.disconnect();signal.removeEventListener('abort',clean)}
  signal.addEventListener('abort',clean,{once:true})
  observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['data-status']})
  return archive
}
