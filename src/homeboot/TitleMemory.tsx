import {memo, useMemo} from 'react'
import './titleMemory.css'

import {titleCapacity,titleField} from './titleField.ts'

const recipes=[
  ['Field size','p sizeof page.title'],
  ['Inspect bytes',`x/${titleCapacity}bx &page.title`],
  [`Fill all ${titleCapacity} bytes`,'set var page.title = title_sample'],
] as const

export default memo(function TitleMemory({hex,suggest}:{hex:string;suggest:(command:string)=>void}){
  const field=useMemo(()=>titleField(hex),[hex])
  if(!field)return null
  const {bytes,end}=field
  return <details className="gd-title-bytes">
    <summary>Title bytes <code>char[{titleCapacity}]</code></summary>
    <div className="gd-byte-grid" aria-label={`${titleCapacity} bytes of page.title`}>{Array.from({length:Math.ceil(bytes.length/8)},(_,row)=>row*8).map(start=>
      <div key={start}><small>+{start.toString(16).padStart(2,'0')}</small>
        {Array.from(bytes.subarray(start,start+8),(b,i)=><code key={i} data-first-nul={i+start===end||undefined} title={`page.title[${start+i}]`}>{b.toString(16).padStart(2,'0')}</code>)}
      </div>)}</div>
    <p className="gd-byte-result">{end<0?'No NUL in this field.':`First NUL at byte ${end}. ${end} text ${end===1?'byte':'bytes'}.`}</p>
    <div className="gd-byte-recipes">{recipes.map(([label,command])=><button type="button" key={command} title={command} onClick={()=>suggest(command)}>{label}</button>)}</div>
  </details>
})
