export type StartAt = 'attach'|'entry'
export type PluginStatus = 'loading'|'ready'|'failed'
export type ResumeKind = 'step'|'next'|'stepi'|'continue'
export type PageField = 'title'|'tint'|'stars'
export type StartupStage = 'check'|'assets'|'download'|'verify'|'boot'|'connect'|'prepare'|'debugger'|'pwndbg'|'attach'|'entry'|'restart'
export type StartupUpdate = {
  stage?: StartupStage; detail?: string; loadedBytes?: number; totalBytes?: number; persistentBytesRead?: number; estimatedFileFinish?: number
  /** Complete lines emitted by the session or guest. No synthetic log entries. */
  lines?: readonly string[]
}
export type GdbStartup = {
  startedAt: number; stage: StartupStage; detail: string; loadedBytes?: number; totalBytes?: number; persistentBytesRead?: number; estimatedFileFinish?: number; lines: string[]
}
// Use observed non-cached throughput. A quick burst from disk says little about
// network work ahead, and the final plugin initialization has its own stage.
export function createFileTimeEstimate() {
  let start = 0, baseline = 0, lastBytes = -1, lastSample = 0, samples = 0, extent = 0
  return (now: number, loaded: number, total: number, cached = 0): number | undefined => {
    const fetched = Math.max(0, loaded - cached)
    if (extent !== total || fetched < lastBytes || (samples === 0 && fetched === lastBytes)) {
      start = now
      baseline = fetched
      samples = 0
    } else if (fetched > lastBytes) {
      samples++
      lastSample = now
    }
    extent = total
    lastBytes = fetched
    const elapsed = lastSample - start
    if (samples < 2 || elapsed < 1500 || now - lastSample > 10_000 || fetched <= baseline || loaded >= total) return
    return now + elapsed * (total - loaded) / (fetched - baseline)
  }
}
const bootLogLimit = 48
const escape = String.fromCharCode(27), bell = String.fromCharCode(7)
const terminalControl = new RegExp(escape + '(?:\\[[0-?]*[ -/]*[@-~]|\\][^' + bell + escape + ']*(?:' + bell + '|' + escape + '\\\\|$)|[@-_])', 'g')
const cleanLine = (s: string) => Array.from(s.slice(0, 768).replace(terminalControl, '')).filter(c => c === '\t' || (c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127)).join('').slice(0, 320)
const bytes = (n: number|undefined) => n !== undefined && Number.isSafeInteger(n) && n >= 0 ? n : undefined
export const emptyStartup = (startedAt = Date.now()): GdbStartup => ({ startedAt, stage: 'check', detail: '', lines: [] })
export function updateStartup(previous: GdbStartup, update: StartupUpdate): GdbStartup {
  const stage = update.stage ?? previous.stage, changed = stage !== previous.stage
  const detail = update.detail === undefined ? (changed ? '' : previous.detail) : cleanLine(update.detail)
  const nextLoaded = bytes(update.loadedBytes)
  const clearTransfer = changed || (detail !== previous.detail && nextLoaded === undefined)
  const loadedBytes = nextLoaded ?? (clearTransfer ? undefined : previous.loadedBytes)
  const totalBytes = bytes(update.totalBytes) ?? (clearTransfer ? undefined : previous.totalBytes)
  const persistentBytesRead = bytes(update.persistentBytesRead) ?? (clearTransfer ? undefined : previous.persistentBytesRead)
  const estimatedFileFinish = clearTransfer || nextLoaded !== undefined ? update.estimatedFileFinish : previous.estimatedFileFinish
  const add: string[] = []
  for (const chunk of (update.lines ?? []).slice(-bootLogLimit)) {
    for (const line of chunk.split(/\r\n|[\r\n]/).slice(-bootLogLimit)) {
      const clean = cleanLine(line)
      if (clean.trim()) add.push(clean)
    }
  }
  if (!changed && detail === previous.detail && loadedBytes === previous.loadedBytes && totalBytes === previous.totalBytes &&
      persistentBytesRead === previous.persistentBytesRead && estimatedFileFinish === previous.estimatedFileFinish && !add.length) return previous
  const lines = add.length ? previous.lines.concat(add).slice(-bootLogLimit) : previous.lines
  return { startedAt: previous.startedAt, stage, detail, loadedBytes, totalBytes, persistentBytesRead, estimatedFileFinish, lines }
}
export type GdbState = {
  status:'loading'|'stopped'|'running'|'exited'|'error'; error:string; startup: GdbStartup
  pluginStatus:PluginStatus
  startAt:StartAt; inferiorPid:string|null; prompt?:string; repeatCommand:string; log:string[]; source:string; line:number|null; func:string; address:string
  breakpoints:{id:string;line:number|null;address:string}[]
  registers:{name:string;value:string}[]
  memory:{expr:string;address:string;hex:string}|null; busy:boolean
  title:string|null; livePageHex:string|null; frameHex:string|null
}
export type GdbActions = {
  complete(prefix:string):Promise<string[]>
  pause():Promise<void>; command(text:string):Promise<void>; toggleBreak(line:number):Promise<void>
  inspect(expr:string):Promise<void>; resume(kind:ResumeKind):Promise<void>
  writePage(field:PageField, hex:string):Promise<void>
}
export type GdbDesk = GdbState & GdbActions & {
  close():void; restart(mode?:StartAt):void; suggestedCommand?:{id:number;text:string}; suggestCommand(text:string):void
}
export const emptyGdbState = ():GdbState => ({status:'loading',pluginStatus:'loading',error:'',startAt:'attach',inferiorPid:null,repeatCommand:'',startup:emptyStartup(),log:[],source:'',line:null,func:'',address:'',breakpoints:[],registers:[],memory:null,busy:true,title:null,livePageHex:null,frameHex:null})
