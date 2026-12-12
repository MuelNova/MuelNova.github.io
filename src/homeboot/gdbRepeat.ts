import {refreshForCommand} from './gdbRefresh.ts'

// An empty MI console request is a no-op. Let GDB's own cursors advance
// instead of resending the starting address or source location.
export function nextGdbCommand(line:string,impact=refreshForCommand(line)){
  if(/[\r\n\0]/.test(line))return ''
  if(/^x(?:[\s/]|$)/.test(line))return 'x'
  if(/^l(?:ist)?(?:\s|$)/.test(line))return /^l(?:ist)?\s+-$/.test(line)?'list -':'list'
  if(/^(?:s|step|si|stepi|n|next|ni|nexti|c|continue|finish|until)(?:\s+\d+)?$/i.test(line))return line
  return impact==='none'||impact==='frame'?line:''
}
