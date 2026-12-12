import {refreshForCommand} from './gdbRefresh.ts'

// MI bypasses readline. A deliberate empty Enter can repeat execution and
// inspection, but not edits, breakpoint changes or expressions with side effects.
export function repeatableGdbCommand(line:string){
  if(/^(?:s|step|si|stepi|n|next|ni|nexti|c|continue|finish|until)(?:\s+\d+)?$/i.test(line))return true
  if(/[\r\n\0]/.test(line))return false
  const impact=refreshForCommand(line.replace(/^i(?=\s)/,'info'))
  return impact==='none'||impact==='frame'
}
