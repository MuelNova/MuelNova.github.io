import type {Fs,FsAttr} from 'unkernel'
import {SITE_FRAME_BYTES} from './siteFrame.ts'
import {PAINT_STAGES,MAX_PAINT_PACKET_BYTES,paintPacketSize,paintRange,applyPaintPacket,type PaintStage} from './paintProtocol.ts'

export type PaintDraft={stages:readonly PaintStage[];hex:string}
export const emptyPaint=():PaintDraft=>({stages:[],hex:''})
const error=(code:string)=>Object.assign(Error(code),{code})
const pairs=Array.from({length:256},(_,b)=>b.toString(16).padStart(2,'0'))
const asHex=(b:Uint8Array)=>(b as Uint8Array&{toHex?:()=>string}).toHex?.()??Array.from(b,n=>pairs[n]).join('')
// Both buffers are complete frames with the same fixed byte layout.
function sameFrame(bytes:Uint8Array,previous:Uint8Array){
  for(let i=0;i<bytes.length;i++)if(bytes[i]!==previous[i])return false
  return true
}

export function displayFrameFs(onFrame:(hex:string)=>void,signal:AbortSignal,onPaint?:(draft:PaintDraft)=>void,wantsPaint=()=>true):Fs&{reset():void}{
  let frameSerial=0,paintSerial=0,previous:Uint8Array|undefined,previousHex=''
  let staged:Uint8Array|undefined,stagedHex:string|undefined,stageCount=0,finished=false
  function reset(){
    ++frameSerial;++paintSerial;staged=undefined;stagedHex=undefined;stageCount=0;finished=false
    previous=undefined;previousHex=''
  }
  signal.addEventListener('abort',reset,{once:true})
  function commit(bytes:Uint8Array){
    // Keep identical commits observable to MI, without allocating another string.
    if(!previous||!sameFrame(bytes,previous)){previous=bytes;previousHex=asHex(bytes)}
    ++paintSerial;staged=undefined;stagedHex=undefined;finished=true
    onFrame(previousHex)
  }
  const attr=(path:string):FsAttr=>{
    if(path==='/')return {type:'dir',mode:0o555,size:0,ino:1,uid:0,gid:0}
    if(path==='/frame'||path==='/paint')return {type:'file',mode:0o222,size:path==='/frame'?SITE_FRAME_BYTES:MAX_PAINT_PACKET_BYTES,
      ino:path==='/frame'?2:3,uid:0,gid:0,version:0}
    throw error('ENOENT')
  }
  return {reset,getattr:attr,
    readdir(path){if(attr(path).type!=='dir')throw error('ENOTDIR');return [{name:'frame',type:'file',ino:2},{name:'paint',type:'file',ino:3}]},
    open(path,flags){
      if(attr(path).type!=='file')throw error('EISDIR')
      if(!flags.write||flags.append)throw error('EACCES')
      const paint=path==='/paint',gen=paint?++paintSerial:++frameSerial
      // Paint arrives in stage order, so the next packet's capacity is already known.
      const capacity=paint?(paintPacketSize(stageCount+1)??0):SITE_FRAME_BYTES
      const bytes=new Uint8Array(capacity)
      let at=0,closed=false,expected=paint?0:SITE_FRAME_BYTES,done=false
      function invalid():never{closed=true;throw error('EINVAL')}
      return {
        read(){throw error('EACCES')},
        write(offset,data){
          if(signal.aborted||closed||gen!==(paint?paintSerial:frameSerial))throw error('EBADF')
          if(offset!==at||data.length>bytes.length-at)invalid()
          if(!data.length)return 0
          if(done || (paint&&finished))invalid()
          bytes.set(data,at);at+=data.length
          if(paint&&at>=4&&!expected){
            const id=new DataView(bytes.buffer).getUint32(0,true)
            if(id!==stageCount+1)invalid()
            expected=capacity
          }
          if(expected&&at>expected)invalid()
          if(expected&&at===expected){
            done=true
            if(paint){
              staged??=new Uint8Array(SITE_FRAME_BYTES)
              const stage=applyPaintPacket(bytes.subarray(0,at),staged)
              if(stage!==PAINT_STAGES[stageCount])invalid()
              stageCount++
              if(onPaint&&wantsPaint()){
                // Only encode newly written fields. Preserve immutable earlier
                // snapshots for React, with zero bytes for unpainted regions.
                const r=paintRange(stageCount)!
                const last=stagedHex??(stageCount===1?'00'.repeat(SITE_FRAME_BYTES):asHex(staged))
                stagedHex=last.slice(0,2*r.offset)+asHex(bytes.subarray(4,at))+last.slice(2*(r.offset+r.size))
                onPaint({stages:PAINT_STAGES.slice(0,stageCount),hex:stagedHex})
              }else stagedHex=undefined
            }else commit(bytes)
          }
          return data.length
        },
        close(){closed=true},
      }
    },
  }
}
