import type {StartAt} from './gdbTypes.ts'

/** Only standalone site commands switch modes. Shell expressions and stdin
 * remain in the guest, including a command that only happens to mention GDB. */
export function debuggerCommand(line:string):StartAt|null {
  if(/[\r\n\0]/.test(line))return null
  const match=/^[ \t]*debugger(?:[ \t]+(-S))?[ \t]*$/.exec(line)
  return match ? match[1]?'entry':'attach' : null
}
