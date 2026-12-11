// The debugger supplies the terminal formatting. Only text and SGR attributes
// reach React. OSC hyperlinks, titles, cursor commands and private controls do not.
export type TerminalStyle = {
  color?: string; backgroundColor?: string; fontWeight?: number; opacity?: number;
  fontStyle?: 'italic'; textDecoration?: string; visibility?: 'hidden'
}
export type TerminalSpan = { text: string; style: TerminalStyle }

const esc = String.fromCharCode(27), bell = String.fromCharCode(7)
const soh = String.fromCharCode(1), stx = String.fromCharCode(2)

// -gdb-show prompt prints a representation of the setting inside an MI
// C-string. parseMi has already removed the outer layer. Decode the terminal
// escapes of that one setting exactly once. Stream records and user input
// are ordinary terminal text and must never go through this second pass.
export function normalizeGdbPrompt(value: string): string {
  const tokens = new RegExp('\\\\(?:\\\\|00[127]|033|x(?:0[127]|1[bB])|[ea])|[' + soh + stx + bell + esc + ']', 'g')
  let osc = false
  return value.replace(tokens, (token: string, offset: number) => {
    if (token === '\\\\') return '\\' // A quoted literal slash shields the next character.
    if ([soh, stx, '\\001', '\\002', '\\x01', '\\x02'].includes(token)) return ''
    if ([bell, '\\007', '\\a', '\\x07'].includes(token)) {
      if (!osc) return token
      osc = false
      return bell
    }
    const next = value[offset + token.length]
    // Leave ordinary text such as "\example" intact. The prompt renderer
    // understands CSI, OSC, character-set selectors and string terminators.
    if (token !== esc && !['[', ']', '(', ')', '\\'].includes(next)) return token
    if (next === ']') osc = true
    if (next === '\\') osc = false
    return esc
  })
}

const palette = [
  '#18171c','#d65966','#69b58a','#dbb969','#699ed3','#b184ce','#6bb3be','#d1cdcf',
  '#89858e','#ff8392','#90dba8','#f0d189','#98bfff','#d6a3ed','#95deea','#f6f2f7',
]
const byte = (n: number) => Number.isInteger(n) && n >= 0 && n <= 255
function color(n: number) {
  if (!byte(n)) return undefined
  if (n < 16) return palette[n]
  if (n >= 232) { const v = 8 + (n - 232) * 10; return 'rgb(' + [v,v,v].join(',') + ')' }
  const cube = [0,95,135,175,215,255], v = n - 16
  return 'rgb(' + [cube[Math.floor(v / 36)], cube[Math.floor(v / 6) % 6], cube[v % 6]].join(',') + ')'
}

export function terminalSpans(input: string): TerminalSpan[] {
  const output: TerminalSpan[] = []
  let style: TerminalStyle = {}, reverse = false, underline = false, strike = false, last = 0
  const controls = new RegExp(esc + '(?:\\[[0-?]*[ -/]*[@-~]|\\][^' + bell + esc + ']*(?:' + bell + '|' + esc + '\\\\|$)|[()][0-9A-Z]|[@-_])', 'g')
  function append(end: number) {
    // Readline encloses nonprinting prompt fragments in SOH/STX.
    const text = input.slice(last,end).replaceAll(soh,'').replaceAll(stx,'').replace(/\r\n?/g,'\n')
    if (!text) return
    const current = {...style}
    if (reverse) {current.color = style.backgroundColor ?? '#0d0c13'; current.backgroundColor = style.color ?? '#e9e5f2'}
    if (underline || strike) current.textDecoration = [underline && 'underline',strike && 'line-through'].filter(Boolean).join(' ')
    output.push({text,style:current})
  }
  for (const match of input.matchAll(controls)) {
    append(match.index)
    last = match.index + match[0].length
    if (!match[0].startsWith(esc + '[') || !match[0].endsWith('m')) continue
    const fields = match[0].slice(2,-1).replaceAll('::',':').split(/[;:]/).map(x => Number(x))
    for (let i=0; i<fields.length; i++) {
      const n=fields[i]
      if (n===0) {style={};reverse=false;underline=false;strike=false}
      else if (n===1) style.fontWeight=700
      else if (n===2) style.opacity=.72
      else if (n===3) style.fontStyle='italic'
      else if (n===4||n===21) underline=true
      else if (n===7) reverse=true
      else if (n===8) style.visibility='hidden'
      else if (n===9) strike=true
      else if (n===22) {delete style.fontWeight;delete style.opacity}
      else if (n===23) delete style.fontStyle
      else if (n===24) underline=false
      else if (n===27) reverse=false
      else if (n===28) delete style.visibility
      else if (n===29) strike=false
      else if (n>=30&&n<=37) style.color=palette[n-30]
      else if (n===39) delete style.color
      else if (n>=40&&n<=47) style.backgroundColor=palette[n-40]
      else if (n===49) delete style.backgroundColor
      else if (n>=90&&n<=97) style.color=palette[n-90+8]
      else if (n>=100&&n<=107) style.backgroundColor=palette[n-100+8]
      else if ((n===38||n===48)&&i+1<fields.length) {
        const key = n===38?'color':'backgroundColor', kind=fields[++i]
        if (kind===5 && i+1<fields.length) {const c=color(fields[++i]);if(c)style[key]=c}
        if (kind===2 && i+3<fields.length) {const rgb=fields.slice(i+1,i+4);i+=3;if(rgb.every(byte))style[key]='rgb('+rgb.join(',')+')'}
      }
    }
  }
  append(input.length)
  return output
}
