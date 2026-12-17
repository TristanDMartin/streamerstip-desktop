import {formatPercentRect,parsePercentRect} from './webcamGeometry'
import type {AssemblyLayout} from '../types'

export function diskCrop(x:number,y:number,r:number,w:number,h:number){
 if(![x,y,r,w,h].every(Number.isFinite)||r<4||x<r||y<r||x+r>w||y+r>h)return ''
 return formatPercentRect({x:(x-r)/w,y:(y-r)/h,width:2*r/w,height:2*r/h})
}

// Measure support around a complete perimeter, never use the face rectangle.
export function findDisk(p:Uint8ClampedArray,w:number,h:number){
 if(p.length!==w*h*4||h<90||w<h)return null
 const rays=Array.from({length:48},(_,i)=>[Math.cos(i*Math.PI/24),Math.sin(i*Math.PI/24)])
 let aspect=1,ratio=1
 const score=(x:number,y:number,r:number)=>{
  if(x<r+2||y<r+2||x+r+2>=w||y+r+2>=h)return 0
  let sum=0
  const sectors=[0,0,0,0]
  for(let j=0;j<48;j++){
   const [dx,dy]=rays[j]
   const at=(d:number)=>4*(Math.max(0,Math.min(h-1,Math.round(y+dy*d*aspect)))*w+Math.round(x+dx*d))
   const a=at(r-2),b=at(r+2)
   const contrast=Math.max(Math.abs(p[a]-p[b]),Math.abs(p[a+1]-p[b+1]),Math.abs(p[a+2]-p[b+2]))
   if(contrast>22)sectors[Math.floor(j/12)]++
   const inner=at(r-6),outer=at(Math.min(r+6,r+Math.min(x-r,w-x-r-1)))
   let noise=0;for(let k=0;k<3;k++)noise=Math.max(noise,Math.abs(p[inner+k]-p[a+k])+Math.abs(p[outer+k]-p[b+k]))
   sum+=Math.min(contrast,100)-Math.min(noise,100)*.55
  }
  return Math.min(...sectors)<3?0:sum/48
 }
 const step=Math.max(2,Math.round(h/120))
 let best=0,cx=0,cy=0,radius=0
 function consider(x:number,y:number,r:number){
  const value=score(x,y,r)
  if(value>best){best=value;cx=x;cy=y;radius=r;ratio=aspect}
 }
 for(aspect of [1,1.06,.94])for(let r=Math.round(h*.08);r<=h*.22;r+=step)
 for(let x=r+2;x<=w*.28;x+=step)
 for(let y=r+2;y<=h*.35;y+=step)
 for(const u of [x,w-1-x])for(const v of [y,h-1-y])consider(u,v,r)
 if(!best)return null
 aspect=ratio
 const origin=[cx,cy,radius]
 for(let x=-step;x<=step;x++)for(let y=-step;y<=step;y++)for(let r=-step;r<=step;r++)
 consider(origin[0]+x,origin[1]+y,origin[2]+r)
 if(best<35)return null
 return {cx,cy,radius,ratio,score:best,crop:diskCrop(cx,cy,Math.floor(radius*Math.min(1,ratio)*.95),w,h)}
}

export function portraitSettings(s:AssemblyLayout):AssemblyLayout{
 const target=s.subjectX
 if(target==null||!Number.isFinite(target)||target<0||target>1||!s.sourceAspect||s.sourceAspect<1||!['floating','balanced','gameplay'].includes(s.layout))return s
 const cam=parsePercentRect(s.facecam)
 const width=(1080/(s.layout==='balanced'?1248:1920))/s.sourceAspect
 let left=0,right=1
 if(cam){
  if(target<cam.x)right=cam.x-.01
  else if(target>cam.x+cam.width)left=cam.x+cam.width+.01
  else return {...s,gameplay:''}
 }
 if(right-left<width||target<left||target>right)return {...s,gameplay:''}
 const x=Math.max(left,Math.min(right-width,target-width/2))
 return {...s,gameplay:formatPercentRect({x,y:0,width,height:1})}
}
export type Disk=NonNullable<ReturnType<typeof findDisk>>
export function consensus(a:Disk[],w:number,h:number){
 if(a.length<3)return ''
 const mid=(v:number[])=>v.sort((x,y)=>x-y)[Math.floor(v.length/2)]
 const x=mid(a.map(f=>f.cx)),y=mid(a.map(f=>f.cy)),r=mid(a.map(f=>f.radius))
 if(a.some(f=>Math.hypot(f.cx-x,f.cy-y)>r*.08||Math.abs(f.radius-r)>r*.08))return ''
 return diskCrop(x,y,Math.floor(.95*Math.min(...a.map(f=>f.radius*Math.min(1,f.ratio)-Math.hypot(x-f.cx,y-f.cy)))),w,h)
}
