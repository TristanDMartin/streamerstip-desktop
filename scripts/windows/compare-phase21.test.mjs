import test from 'node:test'
import assert from 'node:assert/strict'
import {compare} from './compare-phase21.mjs'
test('synthetic manifest checks only',()=>{
 const hash='a'.repeat(64)
 const a={desktop:'b'.repeat(40),engine:'9d308344eac2d301031f69de5d7908e55861cfdd',fixture:'reaction-5min.mp4',
 fixtureSha:hash,exeSha:hash,settingsSha:hash,hardwareSha:hash,evidenceSha:hash,outputsSha:hash,
 session:'a',guardNormal:true,contained:true,cleanExit:true,windows:1,completed:1,inferences:1,errors:0,
 initMs:1,extractionMs:1,jpegMs:1,preprocessMs:1,inferenceMs:1,totalMs:9,peakPrivateMiB:3,settledPrivateMiB:2,idlePrivateMiB:1,peakVramMiB:1,peakCommitPct:1}
 const b={...a,session:'b',engine:'eddbd49cf57d026d4be4dc10c90b4252e9bccff5'}
 assert.equal(compare(a,b).speedup,1)
 for(const patch of [{session:'a'},{guardNormal:false},{outputsSha:'b'.repeat(64)},{jpegMs:undefined},{errors:1},{inferences:2}])
   assert.throws(()=>compare(a,{...b,...patch}))
})
