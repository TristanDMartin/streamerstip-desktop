import {it,expect} from 'vitest'
import {diskCrop,portraitSettings,consensus,findDisk} from './portrait'
import {defaultAssemblyLayout} from './exportCompositionSpec'
import {previewAndRenderSpec,prepareGenerate} from './generateComposition'
import {planLightweightComposition} from './lightweightComposition'
const facecam=diskCrop(1620,210,140,1920,1080)
const base=defaultAssemblyLayout({facecam,subjectX:.58,sourceAspect:16/9,cameraX:50,cameraY:10,cameraSize:36})
for(const layout of ['floating','balanced','gameplay'] as const)it(layout+' shares a subject crop with Director and excludes camera',()=>{
 const settings={...base,layout}
 const spec=previewAndRenderSpec(settings)
 const p=prepareGenerate({settings,orientation:'vertical'})
 expect(p.ok&&p.spec).toEqual(spec)
 expect(p.ok&&p.settings.gameplay).toBe(spec.gameplay)
 const g=spec.gameplayCrop!
 expect(g.x+g.width).toBeLessThan((1620-140)/1920)
 expect(g.x).toBeLessThan(.58)
 expect(g.x+g.width).toBeGreaterThan(.58)
 const plan=planLightweightComposition(spec)
 expect(plan.gameplay.dest.height).toBe(layout==='balanced'?1248:1920)
 expect(plan.gameplay.source).toEqual(g)
 if(layout==='gameplay')expect(plan.webcam).toBeNull()
 else if(layout==='balanced')expect(plan.webcam?.dest.height).toBe(672)
 else {expect(plan.webcam?.dest).toMatchObject({width:388,height:388,x:346});expect(plan.webcam?.dest.y).toBeCloseTo(153.2)}
})
it('rejects unsafe focus, out-of-frame disks and changing positions',()=>{
 expect(portraitSettings({...base,layout:'floating',subjectX:.85}).gameplay).toBe('')
 expect(diskCrop(1,3,10,100,100)).toBe('')
 const d={cx:40,cy:45,radius:32,score:50,crop:'',ratio:1}
 expect(consensus([d,d,{...d,cx:300}],640,360)).toBe('')
 expect(consensus([d,d,d],640,360)).toBeTruthy()
 expect(findDisk(new Uint8ClampedArray(160*90*4),160,90)).toBeNull()
})
it('finds the outer ring independent of a small detail within it',()=>{
 const a=new Uint8ClampedArray(320*180*4)
 for(let y=0;y<180;y++)for(let x=0;x<320;x++)if(Math.hypot(x-45,y-40)<28&&Math.hypot(x-41,y-39)>7)a[4*(320*y+x)]=240
 expect(findDisk(a,320,180)?.radius).toBeCloseTo(28,-1)
})
