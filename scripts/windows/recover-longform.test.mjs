import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {inspect,evidence} from './recover-longform.mjs'
test('malformed transcript tokens cannot abort temporal preparation',()=>{
  const w={startSec:41,endSec:88}
  for(const words of [null,{},[null,{}, {word:8},{word:'ok',startSec:0,endSec:1}]]){
    const input=evidence([{id:'sample',outcome:'needs-review',startSec:41,endSec:45}],[],{words},w)
    assert.equal(input.speech.length,Array.isArray(words)?1:0)
  }
})
test('real preserved Whisper checkpoints feed both Qwen investigations without transcription',{skip:!process.env.SCAN},async()=>{
  const d=process.env.SCAN
  const file=JSON.parse(readFileSync(join(d,'source-identity.json'))).source.sourcePath
  const {work,cp,store,windows}=inspect(d,file,{id:'faster-whisper',isPaid:false,transcribe(){throw Error('duplicate')}})
  assert.deepEqual(work.map(x=>x.input.rows.length),[7,5])
  for(const {input,index} of work){
    const w=windows[index]
    assert(input.speech.length && input.speech.every(s=>s.text.trim()&&s.startSec>=w.startSec&&s.endSec<=w.endSec))
    assert.equal(store.read({audioTrack:0,window:w}).words.length,28)
  }
  const lf=await import(pathToFileURL(join(process.env.TIPPY_STREAMERSTIP_REACT_ROOT,'services/tippy-vod-scanner/src/longformAnalysis.ts')))
  const tmp=mkdtempSync(join(tmpdir(),'lf-order-'))
  lf.writeLongformCheckpoint(tmp,cp)
  assert.equal(lf.readLongformCheckpoint(tmp,cp.identity).lastCompletedIndex,1)
  assert.equal(lf.readLongformCheckpoint(tmp,{...cp.identity,audioTrack:1}),null)
})
