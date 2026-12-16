// Read two explicit, locally recorded benchmark manifests. Never dispatch providers.
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
const stages=['initMs','extractionMs','jpegMs','preprocessMs','inferenceMs','totalMs','peakPrivateMiB','settledPrivateMiB','idlePrivateMiB','peakVramMiB','peakCommitPct']
export function compare(a,b){
  const hash=/^[a-f0-9]{64}$/i
  assert.equal(a.fixture,'reaction-5min.mp4')
  assert.equal(a.engine,'9d308344eac2d301031f69de5d7908e55861cfdd')
  assert.equal(b.engine,'eddbd49cf57d026d4be4dc10c90b4252e9bccff5')
  for(const run of [a,b]){
    for(const key of ['fixtureSha','exeSha','settingsSha','hardwareSha','evidenceSha','outputsSha'])assert.match(run[key],hash)
    assert.match(run.desktop,/^[0-9a-f]{40}$/)
    assert.ok(run.session && run.guardNormal===true && run.contained===true && run.cleanExit===true)
    assert.ok(run.windows>0 && run.inferences>0 && run.completed===run.windows)
    for(const key of stages) assert.ok(Number.isFinite(run[key])&&run[key]>=0,key)
    assert.ok(run.totalMs>0 && run.inferenceMs>0 && run.peakPrivateMiB>=run.idlePrivateMiB)
    assert.equal(run.errors,0)
  }
  assert.notEqual(a.session,b.session)
  for(const key of ['fixture','fixtureSha','settingsSha','hardwareSha','windows','inferences','evidenceSha','outputsSha'])assert.equal(a[key],b[key],key)
  return {speedup:a.totalMs/b.totalMs,retainedMiB:[a,b].map(r=>r.settledPrivateMiB-r.idlePrivateMiB),
    changes:Object.fromEntries(stages.map(k=>[k,b[k]-a[k]]))}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  assert.equal(process.argv.length,4)
  console.log(JSON.stringify(compare(...process.argv.slice(2).map(p=>JSON.parse(readFileSync(p,'utf8')))),null,2))
}
