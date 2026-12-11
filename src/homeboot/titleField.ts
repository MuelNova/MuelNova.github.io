import {siteFields} from './siteLayout.ts'

export const titleCapacity=siteFields.title.size

export function titleField(hex:string) {
  const field=hex.slice(0,titleCapacity*2)
  if(field.length!==titleCapacity*2||!/^[0-9a-f]+$/i.test(field))return null
  const bytes=Uint8Array.from(field.match(/../g)!,pair=>parseInt(pair,16))
  return {bytes,end:bytes.indexOf(0)}
}
