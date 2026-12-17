import {consensus,type Disk} from './portrait'
export async function fromClipSamples(frames:number[][]){
 if(frames.length!==4||frames.some(p=>p.length!==640*360*4))return ''
 const worker=new Worker(new URL('./disk.worker.ts',import.meta.url),{type:'module'})
 const hits:Disk[]=[]
 try {
  for(const frame of frames){
   const pixels=new Uint8ClampedArray(frame)
   const hit=await new Promise<Disk|null>((resolve,reject)=>{
    worker.onmessage=e=>resolve(e.data)
    worker.onerror=()=>reject(Error('Camera detection unavailable'))
    worker.postMessage({pixels,width:640,height:360},[pixels.buffer])
   })
   if(hit)hits.push(hit)
  }
  return consensus(hits,640,360)
 }finally{worker.terminate()}
}
