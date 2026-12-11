// The guest owns a bounded stylesheet for this tab's portfolio. The console
// is a sibling of data-guest-site. Every selector stays inside that subtree.
const scope='[data-guest-site]'
const simple=/^(?:[a-z][a-z0-9-]*|\*|[.#][a-z_][\w-]*)(?:[.#][a-z_][\w-]*)*(?::(?:hover|focus|focus-visible|focus-within|active|first-child|last-child))?$/i
const namedVars=new Set(('accent bg bg-2 bg-3 bg-rgb bg2-rgb bg3-rgb cyan cyan-rgb cyan-soft ease-out ease-pop faint fill-1 fill-2 font-body font-mono font-pixel hairline ink line muted nav-h paper paper-2 pink pink-rgb pink-soft sig star-y t1 t2 t3 violet violet-rgb yellow yellow-rgb').split(' '))
const variable=(key:string)=>namedVars.has(key.slice(2))?key:'--zm-guest-'+key.slice(2)
const properties=new Set(('color background background-color background-image border border-color border-width border-style border-radius border-top border-bottom border-left border-right outline outline-color outline-width outline-style outline-offset opacity font font-size font-family font-weight font-style font-variant font-stretch line-height text-align text-decoration text-shadow text-transform text-indent letter-spacing word-spacing white-space overflow-wrap margin padding gap row-gap column-gap box-shadow width height min-width max-width min-height max-height display align-items align-content align-self justify-items justify-content justify-self place-items box-sizing aspect-ratio flex flex-basis flex-direction flex-flow flex-grow flex-shrink flex-wrap grid grid-area grid-template grid-template-columns grid-template-rows grid-template-areas grid-auto-columns grid-auto-rows grid-auto-flow grid-column grid-row grid-column-start grid-column-end grid-row-start grid-row-end order transition transition-property transition-duration transition-timing-function transition-delay transform transform-origin overflow overflow-x overflow-y').split(' '))
const functions=new Set(('rgb rgba hsl hsla hwb oklab oklch lab lch color color-mix calc min max clamp linear-gradient radial-gradient repeating-linear-gradient repeating-radial-gradient var repeat minmax fit-content cubic-bezier steps translate translatex translatey scale scalex scaley rotate skew skewx skewy').split(' '))
function selector(input:string){
  let s=input.trim()
  if(!s||s.length>190)return
  const root=/^(?:html\s+body|body|html|:root)(?=\s|>|$)/i.exec(s)
  if(root){s=s.slice(root[0].length).trim();if(!s)return scope}
  const parts=s.replaceAll('>',' > ').trim().split(/\s+/)
  if(parts.at(-1)==='>'||(!root&&parts[0]==='>'))return
  if(parts.some((p,i)=>p==='>'?parts[i-1]==='>':!simple.test(p)))return
  return scope+' '+parts.join(' ')
}
function declarations(text:string){
  const valid:string[]=[]
  for(const item of text.split(';')){
    const i=item.indexOf(':')
    if(i<=0)continue
    const rawKey=item.slice(0,i).trim(),custom=/^--[A-Za-z_][\w-]{0,63}$/.test(rawKey)
    const key=custom?variable(rawKey):rawKey.toLowerCase()
    let value=item.slice(i+1).trim()
    if(!custom&&!properties.has(key)&&!/^(?:margin|padding)-(?:top|right|bottom|left|block|inline)(?:-start|-end)?$/.test(key))continue
    if(!value||value.length>512||!/^[-\w\s#.,()%+*/!"']+$/u.test(value))continue
    // Image/string URL loaders, filter(), paint(), attr() and escaped
    // function names cannot survive this grammar. Keep custom variables
    // private unless they are known, resource-free theme tokens.
    if([...value.matchAll(/([\w-]+)\s*\(/g)].some(m=>!functions.has(m[1].toLowerCase())))continue
    // A quoted CSS string can name a font or grid area. Disallow escaping,
    // slash-containing URL-like strings and unclosed quotes.
    if(/["']/.test(value.replace(/"[-\w ]*"|'[-\w ]*'/g,'')))continue
    value=value.replace(/--[A-Za-z_][\w-]*/g,variable)
    valid.push(key+':'+value)
  }
  return valid.join(';')
}
const feature='\\(\\s*(?:(?:min-|max-)?(?:width|height)\\s*:\\s*\\d+(?:\\.\\d+)?(?:px|em|rem)|orientation\\s*:\\s*(?:portrait|landscape)|prefers-reduced-motion\\s*:\\s*(?:reduce|no-preference)|prefers-color-scheme\\s*:\\s*(?:dark|light))\\s*\\)'
const media=new RegExp('^@media\\s+(?:(?:only\\s+)?screen\\s+and\\s+)?'+feature+'(?:\\s+and\\s+'+feature+')*$','i')
export function safeSiteCss(input:string):string{
  if(!input||input.length>8192||/[\\<]/.test(input))return ''
  const css=input.replace(/\/\*[\s\S]*?\*\//g,' ')
  if(css.includes('/*')||css.includes('*/'))return ''
  function parse(start:number,end:number,depth:number):string|undefined{
    let pos=start
    const out:string[]=[]
    while(pos<end){
      while(pos<end&&/\s/.test(css[pos]))pos++
      if(pos===end)break
      const open=css.indexOf('{',pos)
      if(open<0||open>=end)return
      const name=css.slice(pos,open).trim()
      if(!name||name.includes('}'))return
      let last=open+1,level=1
      while(last<end&&level){
        if(css[last]==='{')level++
        if(css[last]==='}')level--
        last++
      }
      if(level)return
      if(name.startsWith('@')){
        if(!media.test(name)||depth>=2)return
        const children=parse(open+1,last-1,depth+1)
        if(children===undefined)return
        if(children)out.push(name+'{'+children+'}')
      }else{
        const rows=css.slice(open+1,last-1)
        if(rows.includes('{')||rows.includes('@'))return
        const selectors=name.split(',').map(selector),safe=declarations(rows)
        if(safe&&selectors.every(Boolean))out.push(selectors.join(',')+'{'+safe+'}')
      }
      pos=last
    }
    return out.join('\n')
  }
  return parse(0,css.length,0)??''
}
