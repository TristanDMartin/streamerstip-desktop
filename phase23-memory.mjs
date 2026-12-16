import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'

export function summarize(rows) {
  const windows = []
  for (const r of rows) {
    const e = r.event
    if (e.phase !== 'inter-window' || e.index === 0) continue
    assert.equal(e.index,windows.length+1,'missing or duplicate transition')
    assert(r.complete && r.at>=e.at && r.end>=r.at && r.end-e.at<=250,'incomplete or delayed')
    assert(e.pid===r.scanner && r.tree.some(p=>p.pid===r.scanner))
    assert(new Set(r.tree.map(p=>p.pid)).size===r.tree.length)
    let aggregate=0, worker=0
    for (const p of r.tree) {
      assert(Number.isSafeInteger(p.privateBytes) && p.privateBytes>=0)
      aggregate+=p.privateBytes
      if (p.pid===r.scanner || /^(pythonw?|ffmpeg|ffprobe|node)(\.exe)?$/i.test(p.name)) worker+=p.privateBytes
    }
    assert(Number.isSafeInteger(r.rustLive) && r.rustLive>=0)
    windows.push({aggregate,worker,other:aggregate-worker,rustLive:r.rustLive})
  }
  assert(windows.length>=12,'insufficient matched observations')
  const mid=(windows.length-1)/2
  const denominator=windows.reduce((n,_,i)=>n+(i-mid)**2,0)
  const slopes=Object.fromEntries(Object.keys(windows[0]).map(k=>[k,
    windows.reduce((n,w,i)=>n+(i-mid)*w[k],0)/denominator/1048576]))
  return {observations:windows.length,mibPerWindow:slopes,aboveLimit:slopes.aggregate>5}
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(summarize(readFileSync(process.argv[2],'utf8').trim().split(/\r?\n/).map(s=>JSON.parse(s)))))
