import test from 'node:test'
import assert from 'node:assert/strict'
import {parseMi} from '../src/homeboot/gdbMi.ts'
import {normalizeGdbPrompt, terminalSpans} from '../src/homeboot/terminalColors.ts'

const prompt=raw=>normalizeGdbPrompt(parseMi(raw).data.value)
const visible=spans=>spans.map(s=>s.text).join('')
test('GDB show prompt has a second escape layer for Readline markers and terminal colors',()=>{
  const raw=String.raw`17^done,value="\\001\\e[31m\\002pwndbg>\\001\\e[0m\\002 "`
  const got=prompt(raw)
  assert.equal(got,'\x1b[31mpwndbg>\x1b[0m ')
  const spans=terminalSpans(got)
  assert.equal(visible(spans),'pwndbg> ')
  assert.equal(spans[0].style.color,'#d65966')
  assert.deepEqual(spans[1].style,{})
  const alternatives=[
    String.raw`^done,value="\001\033[31m\002pwndbg>\001\033[0m\002 "`,
    String.raw`^done,value="\\x01\\x1b[31m\\x02pwndbg>\\001\\033[0m\\002 "`,
  ]
  for(const raw of alternatives)assert.equal(prompt(raw),got)
})
test('only a displayed setting receives a second pass, and literal slashes survive',()=>{
  const raw=String.raw`^done,value="星 \\\\e[31m C:\\\\temp> "`
  const got=terminalSpans(prompt(raw))
  assert.equal(visible(got),String.raw`星 \e[31m C:\temp> `)
  assert.deepEqual(got[0].style,{})
  const echo=parseMi(String.raw`~"user typed \\e[31m and \\001 at C:\\temp"`).text
  assert.equal(visible(terminalSpans(echo)),String.raw`user typed \e[31m and \001 at C:\temp`)
  assert.equal(visible(terminalSpans(normalizeGdbPrompt(String.raw`\example> `))),String.raw`\example> `)
})
test('quoted OSC prompt metadata is discarded without hiding the visible prompt or typed command',()=>{
  const raw=String.raw`^done,value="\\e]0;hidden title\\a\\e[1;32m星>\\e[0m "`
  const got=terminalSpans(prompt(raw)+String.raw`x \e[31m`)
  assert.equal(visible(got),String.raw`星> x \e[31m`)
  assert.equal(got[0].style.fontWeight,700)
  assert.ok(got[0].style.color)
  assert.deepEqual(got.at(-1).style,{})
})
