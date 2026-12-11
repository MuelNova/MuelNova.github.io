import assert from 'node:assert/strict'
import test from 'node:test'
import {displayFrameFs} from '../src/homeboot/displayFrameFs.ts'
import {PAINT_STAGES,paintRange,paintPacketSize} from '../src/homeboot/paintProtocol.ts'
import {SITE_FRAME_BYTES} from '../src/homeboot/siteFrame.ts'

export const makePacket=(id,data)=>{
  const r=paintRange(id),b=Buffer.alloc(paintPacketSize(id))
  b.writeUInt32LE(id);data.copy(b,4,r.offset,r.offset+r.size);return b
}
const source=Buffer.alloc(SITE_FRAME_BYTES)
for(let i=0;i<source.length;i++)source[i]=i%251+1
const send=(fs,data,path='/paint')=>{const f=fs.open(path,{write:true});f.write(0,data);f.close()}
test('fragmented paint publishes only complete C draw payloads, never a completion ACK',()=>{
  const drafts=[],commits=[],fs=displayFrameFs(v=>commits.push(v),new AbortController().signal,v=>drafts.push(v))
  assert.deepEqual(fs.readdir('/').map(e=>e.name),['frame','paint'])
  const wanted=Buffer.alloc(SITE_FRAME_BYTES)
  for(let id=1;id<=PAINT_STAGES.length;id++){
    const bytes=makePacket(id,source),f=fs.open('/paint',{write:true}),r=paintRange(id)
    for(let at=0;at<bytes.length;){
      const n=Math.min(at<4?1:383,bytes.length-at)
      assert.equal(f.write(at,bytes.subarray(at,at+n)),n);at+=n
      if(at<bytes.length)assert.equal(drafts.length,id-1)
    }
    f.close();source.copy(wanted,r.offset,r.offset,r.offset+r.size)
    assert.equal(drafts.at(-1).hex,wanted.toString('hex'))
    assert.deepEqual(drafts.at(-1).stages,PAINT_STAGES.slice(0,id));assert.equal(commits.length,0)
  }
  assert.notEqual(drafts[0].hex,drafts.at(-1).hex)
  send(fs,source,'/frame');send(fs,source,'/frame')
  assert.deepEqual(commits,[source.toString('hex'),source.toString('hex')])
  assert.throws(()=>send(fs,makePacket(1,source)),/EINVAL/)
})

test('incomplete, invalid and stale 9P writes do not publish a stage or mutate a new PID',()=>{
  const life=new AbortController(),states=[],frames=[],fs=displayFrameFs(h=>frames.push(h),life.signal,d=>states.push(d))
  const packet=makePacket(1,source)
  const partial=fs.open('/paint',{write:true});partial.write(0,packet.subarray(0,6));partial.close()
  assert.throws(()=>send(fs,makePacket(2,source)),/EINVAL/)
  assert.throws(()=>send(fs,Buffer.concat([packet,Buffer.from([0])])),/EINVAL/)
  assert.throws(()=>send(fs,Buffer.from([255,255,255,255])),/EINVAL/)
  const oldPaint=fs.open('/paint',{write:true}),oldFrame=fs.open('/frame',{write:true})
  oldPaint.write(0,packet.subarray(0,1));fs.reset()
  assert.throws(()=>oldPaint.write(1,packet.subarray(1)),/EBADF/);assert.throws(()=>oldFrame.write(0,source),/EBADF/)
  assert.deepEqual(states,[]);assert.deepEqual(frames,[])
  send(fs,packet);assert.deepEqual(states[0].stages,['title'])
  const canceled=fs.open('/paint',{write:true});life.abort();assert.throws(()=>canceled.write(0,packet),/EBADF/)
})
test('ordinary unpublished startup can skip all draft notifications without skipping the complete frame ACK',()=>{
  const frames=[],drafts=[];let needed=false
  const fs=displayFrameFs(h=>frames.push(h),new AbortController().signal,d=>drafts.push(d),()=>needed)
  for(let id=1;id<=PAINT_STAGES.length;id++)send(fs,makePacket(id,source))
  send(fs,source,'/frame');assert.equal(drafts.length,0);assert.equal(frames.length,1)
  fs.reset();needed=true;send(fs,makePacket(1,source));assert.equal(drafts.length,1)
})
