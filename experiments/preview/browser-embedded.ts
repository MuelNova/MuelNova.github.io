type Decoder = (encoded: string) => Uint8Array<ArrayBuffer>
type Report = (loadedBytes:number,totalBytes:number) => void
const nativeDecode=(Uint8Array as unknown as {fromBase64?:Decoder}).fromBase64
const decode: Decoder = nativeDecode
  ? s=>nativeDecode.call(Uint8Array,s)
  : s=>{const text=atob(s), out=new Uint8Array(text.length);for(let i=0;i<out.length;i++)out[i]=text.charCodeAt(i);return out}

// The homepage script is first. A tag can exist before its raw text has all
// arrived, so look for a following sibling before reading while parsing. An
// early click waits only for the needed tag, not all of the bundled files.
async function embeddedTag(id:string,signal:AbortSignal):Promise<HTMLElement|null> {
  signal.throwIfAborted()
  const tag=document.getElementById(id)
  if(document.readyState!=='loading'||tag?.nextSibling)return tag
  return new Promise((resolve,reject)=>{
    const clean=()=>{observer.disconnect();document.removeEventListener('DOMContentLoaded',check);signal.removeEventListener('abort',abort)}
    const check=()=>{
      const found=document.getElementById(id)
      if(document.readyState!=='loading'||found?.nextSibling){clean();resolve(found)}
    }
    const observer=new MutationObserver(check)
    const abort=()=>{clean();reject(signal.reason)}
    observer.observe(document.body,{childList:true})
    document.addEventListener('DOMContentLoaded',check)
    signal.addEventListener('abort',abort,{once:true})
  })
}
export async function readEmbedded(id:string,signal:AbortSignal,onBytes?:Report) {
  const text=(await embeddedTag(id,signal))?.textContent
  if(!text)throw Error('Missing local preview asset: '+id)
  const length=text.length/4*3-(text.endsWith('==')?2:text.endsWith('=')?1:0)
  if(text.length<=1024*1024){
    const out=decode(text)
    onBytes?.(out.byteLength,length)
    return out
  }
  const bytes=new Uint8Array(length), stride=1024*1024
  let start=performance.now(),pos=0
  for(let i=0;i<text.length;i+=stride){
    signal.throwIfAborted()
    const part=decode(text.slice(i,i+stride))
    bytes.set(part,pos);pos+=part.length
    if(i+stride<text.length && performance.now()-start>=16){
      onBytes?.(pos,length)
      await new Promise<void>(r=>setTimeout(r,0))
      start=performance.now()
    }
  }
  onBytes?.(pos,length)
  return bytes
}
