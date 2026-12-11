// GDB/MI2 on the private guest's pipes. Tokens match command replies; the
// independent *stopped event identifies when a new frame can be inspected.
export type MiValue = string | { [name: string]: MiValue } | MiValue[]
type Fields = { [name: string]: MiValue }
export type MiRecord = {
  kind: '^' | '*' | '=' | '+' | '~' | '@' | '&'
  cls: string
  data: Fields
  text?: string
  token?: number
}

const maxLine = 1024 * 1024
const maxDepth = 48
const syntax = () => new Error('Invalid GDB/MI record.')
const escaped: Record<string, string> = {
  a: '\x07', b: '\b', e: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v',
  '"': '"', "'": "'", '?': '?', '\\': '\\',
}
const utf8 = new TextDecoder()

// A result-list such as [bkpt={...},bkpt={...}] retains each name in its own
// object. Lists of values such as register-values=[{...},{...}] stay flat.
export function parseMi(raw: string): MiRecord | null {
  if (raw.length > maxLine) throw Error('GDB output line is too large.')
  const s = raw.endsWith('\r') ? raw.slice(0, -1) : raw
  const header = /^(\d*)([\^*+=~@&])/.exec(s)
  if (!header) return null
  let i = header[0].length
  const kind = header[2] as MiRecord['kind']
  const token = header[1] === '' ? undefined : Number(header[1])
  if (token !== undefined && !Number.isSafeInteger(token)) throw syntax()
  const names = /[A-Za-z_][\w.-]*/y
  function name() {
    names.lastIndex = i
    const m = names.exec(s)
    if (!m) throw syntax()
    i = names.lastIndex
    return m[0]
  }
  function quoted() {
    if (s[i++] !== '"') throw syntax()
    const chunks: string[] = [], bytes: number[] = []
    const flush = () => { if (bytes.length) { chunks.push(utf8.decode(Uint8Array.from(bytes))); bytes.length = 0 } }
    for (;;) {
      const start = i
      while (i < s.length && s[i] !== '"' && s[i] !== '\\') i++
      if (i !== start) { flush(); chunks.push(s.slice(start, i)) }
      if (i === s.length) throw syntax()
      if (s[i++] === '"') { flush(); return chunks.join('') }
      const c = s[i++]
      if (c === undefined) throw syntax()
      if (c >= '0' && c <= '7') {
        const a = i - 1
        while (i < s.length && i - a < 3 && s[i] >= '0' && s[i] <= '7') i++
        bytes.push(parseInt(s.slice(a, i), 8) & 255)
      } else if (c === 'x') {
        const a = i
        let n = 0
        while (i < s.length && /[\da-f]/i.test(s[i])) { n = ((n << 4) | parseInt(s[i++], 16)) & 255 }
        if (i === a) throw syntax()
        bytes.push(n)
      } else {
        flush()
        chunks.push(escaped[c] ?? c)
      }
    }
  }
  function field(obj: Fields, depth: number) {
    const key = name()
    if (s[i++] !== '=') throw syntax()
    // MI names are data, including a possible key named "__proto__".
    Object.defineProperty(obj, key, { value: value(depth), enumerable: true, writable: true, configurable: true })
  }
  function value(depth: number): MiValue {
    if (depth > maxDepth) throw Error('GDB output is nested too deeply.')
    if (s[i] === '"') return quoted()
    if (s[i] === '{') {
      const o: Fields = {}
      i++
      if (s[i] !== '}') {
        for (;;) { field(o, depth + 1); if (s[i] !== ',') break; i++ }
      }
      if (s[i++] !== '}') throw syntax()
      return o
    }
    if (s[i] === '[') {
      const a: MiValue[] = []
      i++
      if (s[i] !== ']') {
        for (;;) {
          if (s[i] === '{' || s[i] === '[' || s[i] === '"') a.push(value(depth + 1))
          else { const obj: Fields = {}; field(obj, depth + 1); a.push(obj) }
          if (s[i] !== ',') break
          i++
        }
      }
      if (s[i++] !== ']') throw syntax()
      return a
    }
    throw syntax()
  }
  const record: MiRecord = {kind, cls: '', data: {}}
  if (token !== undefined) record.token = token
  if (kind === '~' || kind === '@' || kind === '&') record.text = quoted()
  else {
    record.cls = name()
    while (s[i] === ',') { i++; field(record.data, 0) }
  }
  if (i !== s.length) throw syntax()
  return record
}

type MiChild = {
  stdin: WritableStream<Uint8Array>
  stdout: ReadableStream<Uint8Array>
  stderr?: ReadableStream<Uint8Array>
  ended?: Promise<{type: string; code?: number}>
}
type Options = {
  onRecord: (record: MiRecord) => void
  onClose?: (error: Error) => void
}
type Pending = { resolve: (value: MiRecord) => void; reject: (error: Error) => void; timer?: ReturnType<typeof setTimeout> }

export function createMi(child: MiChild, {onRecord, onClose}: Options) {
  const output = child.stdout.getReader()
  const diagnostics = child.stderr?.getReader()
  const input = child.stdin.getWriter()
  const pending = new Map<number, Pending>()
  const encoder = new TextEncoder()
  let seq = 0, ended: Error | undefined
  function stop(reason: Error, notify = true) {
    if (ended) return
    ended = reason
    for (const {timer, reject} of pending.values()) { clearTimeout(timer); reject(reason) }
    pending.clear()
    void input.abort().catch(() => {})
    void output.cancel().catch(() => {})
    void diagnostics?.cancel().catch(() => {})
    if (notify) onClose?.(reason)
  }
  function consume(frame: MiRecord) {
    onRecord(frame)
    if (frame.kind !== '^' || frame.token === undefined) return
    const p = pending.get(frame.token)
    if (!p) return
    pending.delete(frame.token)
    clearTimeout(p.timer)
    if (frame.cls === 'error') p.reject(Error(typeof frame.data.msg === 'string' ? frame.data.msg : 'GDB rejected the command.'))
    else p.resolve(frame)
  }
  function emitLine(line: string) {
    const r = parseMi(line)
    if (r) consume(r)
    // A native inferior can share GDB's stdout. Keep its text out of MI data.
    else if (line.trim() && line.trim() !== '(gdb)') onRecord({kind:'@', cls:'', data:{}, text:line.replace(/\r$/, '')+'\n'})
  }
  void (async () => {
    const decoder = new TextDecoder()
    let tail = ''
    for (;;) {
      const {value, done} = await output.read()
      if (ended) return
      tail += decoder.decode(value, {stream: !done})
      let start = 0
      for (let nl = tail.indexOf('\n'); nl !== -1; nl = tail.indexOf('\n', start)) {
        emitLine(tail.slice(start, nl)); start = nl + 1
      }
      tail = tail.slice(start)
      if (tail.length > maxLine) throw Error('GDB output line is too large.')
      if (done) {
        if (tail) emitLine(tail)
        stop(Error('GDB closed its output.'))
        return
      }
    }
  })().catch(e => stop(e instanceof Error ? e : Error(String(e))))
  if (diagnostics) {
    void (async () => {
      const decoder = new TextDecoder()
      for (;;) {
        const {value, done} = await diagnostics.read()
        if (ended) return
        const text = decoder.decode(value, {stream: !done})
        if (text) onRecord({kind:'&', cls:'', data:{}, text})
        if (done) return
      }
    })().catch(e => stop(e instanceof Error ? e : Error(String(e))))
  }
  // The 'ended' promise can resolve before the last stdout chunk is drained.
  // Let EOF finish that path so a final ^exit reply reaches its request.
  void child.ended?.catch(e => stop(e instanceof Error ? e : Error(String(e))))
  function request(command: string, timeoutMs = 15000, filesReady?:Promise<void>): Promise<MiRecord> {
    if (ended) return Promise.reject(ended)
    // Full text fields can be up to 8 KiB of UTF-8 expressed as decimal byte
    // initializers. Leave room for the validated assignment and MI quoting.
    const maxInput=command.startsWith('-interpreter-exec console "set var page.')?65536:8192
    if (command.length > maxInput || !/^-[a-z][a-z0-9-]*(?:[ \t]|$)/.test(command) || (/[\r\n]/.test(command) || command.includes('\0'))) {
      return Promise.reject(Error('Expected one GDB/MI command.'))
    }
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2147483647) return Promise.reject(Error('Invalid GDB timeout.'))
    if (pending.size >= 128) return Promise.reject(Error('Too many pending GDB commands.'))
    const id = ++seq
    return new Promise((resolve, reject) => {
      const entry:Pending={resolve,reject}
      pending.set(id,entry)
      const arm=()=>{
        if(!pending.has(id))return
        entry.timer=setTimeout(()=>{
          pending.delete(id)
          reject(Error('GDB command timed out.'))
        },timeoutMs)
      }
      if(filesReady)void filesReady.then(arm,error=>{
        if(pending.delete(id))reject(error)
      })
      else arm()
      // The pending entry exists even if the guest replies before write() resolves.
      void input.write(encoder.encode(id+command+'\n')).catch(e => stop(e instanceof Error ? e : Error(String(e))))
    })
  }
  return { request, close: () => stop(Error('GDB session closed.'), false) }
}
