import type {VM} from '../lib/guestRuntime.ts'

// Ask sh in the PTY's current directory. Drafts are data (argv), never
// interactive input, so completing a line cannot run it or affect history.
const query=`
cd -P -- "/proc/$1/cwd" || exit 1
if [ "$2" = command ]; then
  for f in /bin/"$3"* /usr/bin/"$3"*; do
    [ -x "$f" ] && printf '%s\\0' "\${f##*/}"
  done
else
  n=0
  for f in "$3"*; do
    if [ -d "$f" ]; then f="$f/"
    elif [ "$2" = dir ] || [ ! -e "$f" ]; then continue; fi
    printf '%s\\0' "$f"
    n=$((n+1)); [ "$n" -lt 128 ] || break
  done
fi
exit 0`

export async function completeShell(vm:VM,pid:number,prefix:string):Promise<string[]>{
  if(!pid || !prefix || prefix.length>1024 || /[\r\n\0]/.test(prefix))return []
  const part=prefix.match(/(?:\\.|[^\s\\;|&<>])*$/)?.[0]??''
  const before=prefix.slice(0,prefix.length-part.length)
  if(/['"`$]/.test(part))return []
  const command=!before.trim()||/[|;&]\s*$/.test(before)
  const kind=command&&!part.includes('/')?'command':/^\s*cd\s+$/.test(before)?'dir':'file'
  if(/^\s*debugger\s+$/.test(before))return '-S'.startsWith(part)?[before+'-S']:[]
  const name=part.replace(/\\(.)/g,'$1')
  const home=name.startsWith('~/')
  const target=home?'/root/'+name.slice(2):name
  const result=await vm.exec('/bin/sh',['-c',query,'complete',String(pid),kind,target])
  if(result.exitCode)return []
  const items=(result.stdout??'').split('\0')
  if(kind==='command')items.push('debugger','cd','export','exit','alias','unset','source','history')
  return items.filter(s=>s&&s.startsWith(target)&&!/\p{Cc}/u.test(s))
    .map(s=>before+(home?'~/':'')+(home?s.slice(6):s).replace(/[^\p{L}\p{N}_./+-]/gu,'\\$&'))
}
