// GDB/MI's interpreter-exec bypasses readline. Repeat only commands with a
// predictable one-step or read-only effect, never continue, calls or writes.
export function repeatableGdbCommand(line:string){
  if(/^(?:s|step|si|stepi|n|next|ni|nexti|bt|backtrace|frame|regs|context regs)$/i.test(line))return true
  if(/^info\s+(?:registers(?:\s+[a-z][\w]*)*|breakpoints)$/i.test(line))return true
  return /^(?:p|print)(?:\/[a-z])?\s+(?:\$(?:pc|sp|lr|fp|x\d+)|page(?:\.\w+|\[\d+\])*)$/i.test(line)
}
