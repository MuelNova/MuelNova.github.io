const decoder=new TextDecoder()

// Offsets are relative to this view. No guest address translation or further reads.
export function siteStringReader(view:Uint8Array) {
  return (offset:number):string=>{
    if(!Number.isSafeInteger(offset)||offset<0||offset>view.length)throw RangeError('Invalid text offset.')
    const end=view.indexOf(0,offset)
    return decoder.decode(view.subarray(offset,end<0?view.length:end))
  }
}
