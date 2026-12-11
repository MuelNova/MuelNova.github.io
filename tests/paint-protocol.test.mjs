import assert from 'node:assert/strict'
import test from 'node:test'
import {applyPaintPacket,MAX_PAINT_PACKET_BYTES,PAINT_STAGES,paintPacketSize,paintRange,paintStageId} from '../src/homeboot/paintProtocol.ts'
import {siteFieldRange,siteLayout} from '../src/homeboot/siteLayout.ts'
const css=siteFieldRange('page.css'),paintEnd=css.offset+css.size

test('native first-paint packets cover every original field exactly once, in draw order',()=>{
  const frame=new Uint8Array(siteLayout.size),expected=new Uint8Array(siteLayout.size)
  for(let i=0;i<paintEnd;i++)expected[i]=i%255+1
  assert.equal(PAINT_STAGES.length,24);assert.equal(MAX_PAINT_PACKET_BYTES,8196)
  const touched=new Uint8Array(paintEnd)
  for(const [i,stage] of PAINT_STAGES.entries()){
    const id=i+1,r=paintRange(id),length=paintPacketSize(id)
    assert.equal(paintStageId(stage),id);assert.equal(length,r.size+4)
    const packet=new Uint8Array(length+3).subarray(3) // nonzero byteOffset
    new DataView(packet.buffer,packet.byteOffset,4).setUint32(0,id,true)
    packet.set(expected.subarray(r.offset,r.offset+r.size),4)
    assert.equal(applyPaintPacket(packet,frame),stage)
    assert.deepEqual(frame.subarray(r.offset,r.offset+r.size),expected.subarray(r.offset,r.offset+r.size))
    for(let k=r.offset;k<r.offset+r.size;k++)assert.equal(touched[k]++,0)
    if(stage==='title'){assert.equal(r.size,32);assert.equal(frame[r.size],0);assert.equal(frame[r.size-1],expected[r.size-1])}
    if(stage==='project0')assert.equal(frame[siteFieldRange('page.projects[1]').offset],0)
    assert.ok(frame.subarray(paintEnd).every(n=>n===0),'Only complete frames carry extension bytes')
  }
  assert.ok(touched.every(b=>b===1));assert.deepEqual(frame,expected)
})
test('malformed paint packets cannot disclose any later field or partially mutate the page',()=>{
  const frame=new Uint8Array(siteLayout.size)
  const titleSize=paintPacketSize(paintStageId('title'))
  for(const [id,length] of [[1,2],[1,titleSize-1],[1,titleSize+1],[1,132],[2,4],[0,4],[25,7],[0x1000001,36],[24,8197]]){
    const packet=new Uint8Array(length)
    if(length>=4)new DataView(packet.buffer).setUint32(0,id,true)
    assert.equal(applyPaintPacket(packet,frame),undefined)
  }
  assert.ok(frame.every(x=>x===0))
})
