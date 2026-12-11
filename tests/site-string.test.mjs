import assert from 'node:assert/strict'
import test from 'node:test'
import {siteStringReader} from '../src/homeboot/siteString.ts'
import {publicPageBytes,siteFieldRange} from '../src/homeboot/siteLayout.ts'
import {SITE_FRAME_BYTES,decodeSiteControls,decodeSiteFrame,decodeSiteTitle,readSiteSnapshot} from '../src/homeboot/siteFrame.ts'

const span=key=>siteFieldRange('page.'+key)

test('offsets are relative to the supplied public byte view and stop at its first zero',()=>{
  const data=Buffer.from('!星空\0moon?','utf8')
  const read=siteStringReader(data.subarray(1,-1))
  assert.equal(read(0),'星空')
  assert.equal(read(3),'空')
  assert.equal(read(6),'')
  assert.equal(read(7),'moon')
  assert.equal(read(11),'')
  for(const i of [-1,0.5,12,NaN])assert.throws(()=>read(i),RangeError)
  assert.equal(siteStringReader(Buffer.alloc(0))(0),'')
})

test('a displayed title follows edits to subsequent public bytes and preserves a split UTF-8 code point',()=>{
  const b=Buffer.alloc(SITE_FRAME_BYTES), snapshot=()=>b.toString('hex')
  const n=span('title').size
  b.fill(65,0,n)
  b.write('RGB!star',n)
  assert.equal(decodeSiteFrame(snapshot()).title,'A'.repeat(n)+'RGB!star')
  b[n+1]=0
  assert.equal(decodeSiteTitle(snapshot()),'A'.repeat(n)+'R')
  b.write('星',n-1)
  b[n+2]=0
  assert.equal(decodeSiteFrame(snapshot()).title,'A'.repeat(n-1)+'星')
  b[2]=0
  assert.equal(decodeSiteTitle(snapshot()),'AA')
})

test('public page strings at top-level, nested and array offsets all follow the same terminator',()=>{
  const fields=[
    ['subtitle',p=>p.subtitle],['cv_title',p=>p.cvTitle],['cv_text',p=>p.cvText],['cv_markdown',p=>p.cvMarkdown],
    ['projects[0].name',p=>p.projects[0].name],['projects[0].url',p=>p.projects[0].url],
    ['about[0]',p=>p.about.paragraphs[0]],['sky[1].body',p=>p.skyCards[1].body],
    ['skills[0].items[0]',p=>p.skills[0].items[0]],['links[0].url',p=>p.socials[0].url],
    ['github',p=>p.profile.github],['milestones[0].color',p=>p.milestones[0].color],
    ['interests[0].accent',p=>p.interests[0].accent],
  ]
  for(const [path,get] of fields){
    const frame=Buffer.alloc(SITE_FRAME_BYTES),{offset,size}=span(path)
    frame.fill(65,offset,offset+size)
    frame.write('xyz',offset+size)
    const value=()=>get(decodeSiteFrame(frame.toString('hex')))
    assert.equal(value(),'A'.repeat(size)+'xyz',path)
    frame[offset+size+1]=0
    assert.equal(value(),'A'.repeat(size)+'x',path)
    frame[offset+1]=0
    assert.equal(value(),'A',path)
  }
})

test('a public page with no terminator ends at the last CSS byte',()=>{
  const frame=Buffer.alloc(SITE_FRAME_BYTES,65),{offset,size}=span('css')
  assert.equal(offset+size,publicPageBytes)
  frame.fill(66,publicPageBytes)
  const hex=frame.toString('hex'),page=decodeSiteFrame(hex)
  assert.equal(page.title,'A'.repeat(publicPageBytes))
  assert.equal(decodeSiteTitle(hex),page.title)
  assert.equal(page.css,'A'.repeat(size))
  assert.equal(page.extension[0],66)
  frame[publicPageBytes-1]=0
  assert.equal(decodeSiteFrame(frame.toString('hex')).css,'A'.repeat(size-1))
})

test('debugger summaries and full snapshots reject malformed bytes beyond the visible header',()=>{
  const hex=Buffer.alloc(SITE_FRAME_BYTES).toString('hex')
  for(const invalid of [hex.slice(2), hex.slice(0,-1)+'z', hex.slice(0,-2)+'  ']){
    assert.equal(readSiteSnapshot(invalid),null)
    assert.equal(decodeSiteControls(invalid),null)
    assert.throws(()=>decodeSiteTitle(invalid),/Incomplete homepage frame/)
    assert.throws(()=>decodeSiteFrame(invalid),/Incomplete homepage frame/)
  }
})
