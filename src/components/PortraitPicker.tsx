import {useEffect,useRef,useState,type RefObject} from 'react'
import {diskCrop,consensus,type Disk} from '../lib/portrait'
import {parsePercentRect} from '../lib/webcamGeometry'
export function PortraitPicker({source,crop,onCrop,onFocus,subject,recording}:{
 source:RefObject<HTMLVideoElement|null>,crop:string,subject?:number,recording:string,
 onCrop:(s:string,manual:boolean)=>void,onFocus:(x:number,aspect:number)=>void
}){
 const canvas=useRef<HTMLCanvasElement>(null)
 const [mode,setMode]=useState<'camera'|'subject'>('subject')
 const [status,setStatus]=useState('Play the source to locate a circular webcam.')
 const [draft,setDraft]=useState('')
 const start=useRef<{x:number,y:number}|null>(null)
 const apply=useRef(onCrop)
 apply.current=onCrop
 useEffect(()=>{
  let active=true,last=-1,busy=false,count=0
  const matches:Disk[]=[]
  let worker:Worker|undefined
  const sample=()=>{
   const el=canvas.current,v=source.current
   if(!active||!v||v.readyState<2||!el||!v.videoWidth||v.currentTime===last)return
   const ctx=el.getContext('2d',{willReadFrequently:true})
   if(!ctx)return
   el.width=640;el.height=Math.round(640*v.videoHeight/v.videoWidth)
   ctx.drawImage(v,0,0,el.width,el.height)
   if(crop||count>=3||busy||Math.abs(last-v.currentTime)<.3)return
   last=v.currentTime
   try{
    const pixels=ctx.getImageData(0,0,el.width,el.height).data
    worker??=new Worker(new URL('../lib/disk.worker.ts',import.meta.url),{type:'module'})
    busy=true
    worker.onmessage=({data})=>{
     if(!active)return
     busy=false
     if(data)matches.push(data)
     if(++count===3){
      const selected=consensus(matches,el.width,el.height)
      if(selected)apply.current(selected,false)
      else setStatus('Uncertain boundary. Drag from the webcam center to its inner rim.')
      worker?.terminate()
     }
    }
    worker.onerror=()=>{count=3;setStatus('Select the camera manually.')}
    worker.postMessage({pixels,width:el.width,height:el.height},[pixels.buffer])
   }catch{count=3;setStatus('Select the camera manually.')}
  }
  const timer=setInterval(sample,350)
  return ()=>{active=false;clearInterval(timer);worker?.terminate()}
 },[recording,source,crop])
 const box=parsePercentRect(draft||crop)
 function point(e:React.PointerEvent<HTMLCanvasElement>){
  const b=e.currentTarget.getBoundingClientRect()
  return {x:(e.clientX-b.left)*e.currentTarget.width/b.width,y:(e.clientY-b.top)*e.currentTarget.height/b.height}
 }
 function region(e:React.PointerEvent<HTMLCanvasElement>){
  const p=point(e),c=start.current!
  return diskCrop(c.x,c.y,Math.hypot(p.x-c.x,p.y-c.y),e.currentTarget.width,e.currentTarget.height)
 }
 return <div>
  <button type="button" aria-pressed={mode==='subject'} onClick={()=>setMode('subject')}>Set gameplay focus</button>
  <button type="button" aria-pressed={mode==='camera'} onClick={()=>setMode('camera')}>Select circular webcam</button>
  <p>{mode==='camera'?'Drag from the center to just inside the rim. Release to save for this recording.':'Click the gameplay subject to frame the portrait crop.'}</p>
  <div style={{position:'relative',lineHeight:0}}>
   <canvas ref={canvas} aria-label="Source framing" style={{width:'100%',touchAction:'none',cursor:'crosshair'}}
    onPointerDown={e=>{if(!source.current?.videoWidth)return
     const p=point(e)
     if(mode==='subject'){onFocus(p.x/e.currentTarget.width,source.current.videoWidth/source.current.videoHeight);return}
     e.currentTarget.setPointerCapture(e.pointerId);start.current=p}}
    onPointerMove={e=>{if(start.current)setDraft(region(e))}}
    onPointerCancel={()=>{start.current=null;setDraft('')}}
    onPointerUp={e=>{if(start.current){const r=region(e);start.current=null;setDraft('');if(r)onCrop(r,true)}}}/>
    {box&&<span style={{pointerEvents:'none',position:'absolute',border:'2px solid #6fffd4',borderRadius:'50%',left:box.x*100+'%',top:box.y*100+'%',width:box.width*100+'%',height:box.height*100+'%'}}/>}
    {subject!=null&&<span style={{position:'absolute',left:subject*100+'%',top:0,height:'100%',borderLeft:'1px dashed white',pointerEvents:'none'}}/>}
  </div>
  <p>{crop?'Check the outlined webcam before generating.':status}</p>
 </div>
}
