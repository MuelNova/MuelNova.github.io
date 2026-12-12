import {useLayoutEffect,useRef,useState,type RefObject} from 'react'

type Matches={owner:string;values:string[];index:number;line:string;caret:number}

export function usePromptCompletion(
  field:RefObject<HTMLInputElement|null>, owner:string, enabled:boolean,
  complete:(prefix:string)=>Promise<string[]>, change:(line:string)=>void,
){
  const [matches,setMatches]=useState<Matches>()
  const request=useRef(0)
  function cancel(){request.current++;setMatches(undefined)}
  if(matches&&(!enabled||matches.owner!==owner))setMatches(undefined)
  useLayoutEffect(()=>{request.current++},[owner,enabled])
  useLayoutEffect(()=>{
    const el=field.current
    if(matches&&el?.value===matches.line&&el===document.activeElement)
      el.setSelectionRange(matches.caret,matches.caret)
  },[matches,field])

  async function tab(el:HTMLInputElement){
    const id=++request.current
    const {value,selectionStart:start,selectionEnd:end}=el
    if(start===null||end===null)return
    const prefix=value.slice(0,start),suffix=value.slice(end)
    const previous=matches?.line===value&&matches.caret===start&&matches.values.length>1?matches:undefined
    const values=previous?.values??[...new Set(await complete(prefix).catch(()=>[]))]
      .filter(s=>s.startsWith(prefix)&&!/\p{Cc}/u.test(s)).sort()
    if(id!==request.current||el!==document.activeElement||el!==field.current||el.value!==value||
      el.selectionStart!==start||el.selectionEnd!==end||el.closest('[hidden],[inert]'))return
    if(!values.length){setMatches({owner,values,index:-1,line:value,caret:start});return}
    // First Tab extends the common prefix. Subsequent Tabs cycle the candidates.
    const index=previous?(previous.index+1)%values.length:values.length===1?0:-1
    let text=values[Math.max(0,index)]
    if(index<0){
      const last=values[values.length-1]
      while(!last.startsWith(text))text=text.slice(0,-1)
    }
    const line=text+suffix
    change(line)
    setMatches({owner,values,index,line,caret:text.length})
  }
  return {matches,tab,cancel}
}
