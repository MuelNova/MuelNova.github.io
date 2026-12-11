import {publicPageBytes,siteFieldRange} from './siteLayout.ts'
import {extensionRange} from './presentation.ts'

function commandField(path:string){
  const extra=path.length<=256 && extensionRange(path)
  return extra ? {offset:publicPageBytes+extra.offset,size:extra.size} : siteFieldRange(path)
}

function byteList(rhs:string){
  const m=/^\{\s*((?:0x[\da-f]+|\d+)(?:\s*,\s*(?:0x[\da-f]+|\d+))*)\s*\}$/i.exec(rhs)
  if(!m)return null
  const data=m[1].split(',').map(Number)
  return data.every(b=>b>=0 && b<=255)?data:null
}
function pageWrite(command:string){
  const match=/^set\s+(?:var(?:iable)?\s+)?(?:\{unsigned char\[(\d+)\]\}\s*&)?(page\.\w+(?:(?:\.\w+)|(?:\[\d+\]))*)\s*=\s*(.+)$/i.exec(command)
  if(!match)return null
  const [,typed,path,rhs]=match,slot=commandField(path)
  if(!slot)return null
  const list=byteList(rhs)
  if(typed){
    const index=/\[(\d+)\]$/.exec(path)
    if(!index || slot.size!==1 || !list || Number(typed)!==list.length)return null
    const parent=commandField(path.slice(0,index.index))
    return parent && slot.offset+list.length<=parent.offset+parent.size ? 'memory' : null
  }
  if(rhs.startsWith('{'))return list && list.length<=slot.size?'memory':null
  if(/^"(?:[^"\\]|\\.)*"$/.test(rhs))return 'memory'
  if(/^(?:-?(?:\d+|0x[\da-f]+)|'(?:\\.|[^'\\])')$/i.test(rhs))return 'memory'
  return 'all'
}
export const isPageWrite=(command:string)=>pageWrite(command)!==null

// Recognize only operations whose effects are known. Other allowed GDB
// expressions may assign a register or call an inferior function.
export function refreshForCommand(command: string): 'none'|'memory'|'breakpoints'|'frame'|'all' {
  const m = /^(\w+)(?:\/[\da-z]+)?(?:\s+(.*))?$/i.exec(command)
  if (!m) return 'all'
  const op = m[1].toLowerCase(), args = m[2] ?? ''
  if (op==='set')return pageWrite(command)??'all'
  // Several commands accept *expressions* for an address, condition, or
  // frame. Even "watch" or "info symbol" can evaluate a modifying expression.
  if (/[=(){};,|]|\+\+|--/.test(args)) return 'all'
  if (/^(break|b|tbreak|clear)$/.test(op) && /^(?:(?:[\w./-]+:)?[\w.]+|\*(?:0x[\da-f]+|\$pc))?$/i.test(args)) return 'breakpoints'
  if (/^(delete|d|disable|enable)$/.test(op) && /^(?:\d+(?:\.\d+)?(?:[\s-]+\d+(?:\.\d+)?)*)?$/.test(args)) return 'breakpoints'
  if (op==='watch' && /^[a-z_]\w*(?:\.\w+|\[\d+\])*$/i.test(args)) return 'breakpoints'
  if (op==='condition' && /^\d+$/.test(args)) return 'breakpoints'
  if (/^(up|down|frame)$/.test(op) && /^(?:\d+)?$/.test(args)) return 'frame'
  // GDB's simple named displays do not advance the inferior. Treat complex
  // arguments conservatively; e.g. "p (page.stars = 7)" needs live data.
  if (/^(help|show|version|ctx|context|regs|bt|backtrace|list|l|info|i|vmmap|whatis|ptype)$/.test(op) &&
      /^[\w.$\s-]*$/.test(args)) return 'none'
  if (/^(x|p|print|telescope|hexdump|nearpc|disasm|disassemble)$/.test(op) &&
      /^(?:\s*[&*]*\s*(?:[\w$]+)(?:(?:\.|->)\w+|\[(?:\d+|0x[\da-f]+)\])*(?:\s*[+-]\s*(?:\d+|0x[\da-f]+))?(?:\s+\d+)?)?$/i.test(args)) return 'none'
  return 'all'
}
