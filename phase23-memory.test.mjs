import {test} from 'node:test'
import assert from 'node:assert/strict'
import {summarize} from './phase23-memory.mjs'
const rows=Array.from({length:13},(_,index)=>({event:{index,pid:2,phase:'inter-window',at:1},at:2,end:3,scanner:2,complete:true,rustLive:1,tree:[{pid:2,name:'node.exe',privateBytes:index*6*1048576},{pid:1,name:'app',privateBytes:50}]}))
test('exclude warm-up and separate worker growth',()=>{
 const r=summarize(rows)
 assert.equal(r.observations,12)
 assert.deepEqual(r.mibPerWindow,{aggregate:6,worker:6,other:0,rustLive:0})
 assert(r.aboveLimit)
})
test('reject skew, missing transitions, incomplete and short samples',()=>{
 for(const patch of [{end:252},{complete:false},{tree:[]}])assert.throws(()=>summarize([...rows.slice(0,-1),{...rows.at(-1),...patch}]))
 assert.throws(()=>summarize(rows.slice(0,-1)))
 assert.throws(()=>summarize(rows.slice(2)))
})
