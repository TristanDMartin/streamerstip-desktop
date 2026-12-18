// Explicit desktop continuation. Use the pinned engine's lease, guard, window
// planner, checkpoints, temporal investigation, scoring and library writer.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, statSync, readdirSync, appendFileSync } from 'node:fs'
import { dirname, join, basename, resolve, relative, isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

const json = p => JSON.parse(readFileSync(p, 'utf8'))
const hash = p => createHash('sha256').update(readFileSync(p)).digest('hex').toUpperCase()
function save(path, obj) {
  const tmp = path + '.' + process.pid + '.partial'
  writeFileSync(tmp, JSON.stringify(obj, null, 2), {flag:'wx'})
  renameSync(tmp,path)
}
const env = process.env
const root = env.TIPPY_STREAMERSTIP_REACT_ROOT
const scanner = join(root,'services','tippy-vod-scanner')
const moduleAt = p => import(pathToFileURL(p).href)
const load = name => moduleAt(join(scanner,'src',name+'.ts'))
const desktop = await load('desktopLongformFindAi')
const lf = await load('longformAnalysis')
const guard = await load('intensiveGuard')
const visual = await load('visualNominate')
const temporal = await load('temporalEvidence')
const evidenceApi = await load('longformTemporalEvidence')
const speech = await load('speechCheckpoint')
const { runDesktopJob } = await load('desktopJob')
const { inCoreRange } = await load('analysisWindows')
const { detectGameEvents } = await load('detectors')
const { decideHighlight } = await load('recommend')
const { applyLongformVisualRecommendationParity } = await load('ordinaryVisualGate')
const { resolveLocalProvider } = await moduleAt(join(scanner,'../tippy-media/src/transcription/resolve.ts'))

export function sourceWords(result,w) {
  if (!Array.isArray(result?.words)) return []
  return result.words.flatMap(token => {
    if (typeof token?.word !== 'string' || !token.word.trim() ||
        !Number.isFinite(token.startSec) || !Number.isFinite(token.endSec) ||
        token.startSec < 0 || token.endSec <= token.startSec || token.endSec > w.endSec-w.startSec+.05) return []
    return [{...token,word:token.word.trim(),startSec:token.startSec+w.startSec,endSec:token.endSec+w.startSec}]
  }).sort((a,b)=>a.startSec-b.startSec)
}

export function evidence(candidates,frames,raw,w) {
  const unique = new Map()
  for (const c of candidates) {
    assert(c.startSec>=w.startSec && c.endSec<=w.endSec+.001 && c.startSec<c.endSec)
    if (unique.has(c.id)) assert.deepEqual(unique.get(c.id),c,'conflicting duplicate event')
    unique.set(c.id,c)
  }
  return evidenceApi.buildLongformTemporalEvidence({
    candidates:[...unique.values()],
    speechWords:evidenceApi.temporalSpeechWords(sourceWords(raw,w)),
    ocrFrames:frames.filter(f=>typeof f?.text==='string'),
    windowStartSec:w.startSec,windowEndSec:w.endSec,
  })
}

function verifyFiles(dir, manifest) {
  for(const {path,hash:expected,ms} of manifest) {
    const file=resolve(dir,path), rel=relative(dir,file)
    assert(!isAbsolute(rel)&&!rel.startsWith('..'))
    assert.equal(hash(file),expected,path)
    assert(Math.abs(statSync(file).mtimeMs-ms)<1.1,'timestamp mismatch '+path)
  }
}

function compatibleFrames(dir,w) {
  const label='lf-w'+w.index
  const frames=json(join(dir,'ocr-raw-'+label+'.json')).frames
  assert.deepEqual(frames.map(x=>x.timestampSec),visual.sampleTimestampsForRange(w.startSec,w.endSec))
  return frames.map((f,n)=>{
    assert.equal(f.sampleId,label)
    assert.equal(f.frameName,'sample-'+n+'.jpg')
    const filePath=join(dir,'frames',label,f.frameName)
    assert(statSync(filePath).size>0 && typeof f.text==='string')
    return {...f,filePath}
  })
}

function speechStore(dir,file,provider) {
  return speech.createSpeechCheckpoint({source:file,outDir:dir,provider,configuration:JSON.stringify({
    model:env.TIPPY_WHISPER_MODEL,compute:env.TIPPY_ASR_COMPUTE_TYPE,device:env.TIPPY_ASR_DEVICE,
    whisperCppModel:env.TIPPY_WHISPER_CPP_MODEL,
  })})
}

export function inspect(dir,file,provider) {
  const original=json(join(dir,'source-identity.json'))
  const meta={file,durationSec:JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','format=duration','-of','json',file],{encoding:'utf8',windowsHide:true})).format.duration*1,audioTrack:0,category:'universal',faceMode:'yunet'}
  const identity=desktop.buildDesktopLongformIdentity(meta)
  for (const k of ['sizeBytes','mtimeMs','sampledHash','sourcePath']) assert.equal(identity[k],original.fingerprint[k],k)
  const cache=lf.resolveLongformCacheDir(join(dir,'analysis-cache'),identity)
  const cp=json(join(cache,'longform-checkpoint.json'))
  assert.deepEqual(cp.identity,identity)
  cp.identity=identity
  assert(cp && cp.status==='cancelled' && cp.completed.length===cp.lastCompletedIndex+1 && cp.lastCompletedIndex>=0,'incompatible or missing interrupted job')
  assert.equal(cp.cacheKey,basename(cache))
  const windows=lf.planLongformWindows(meta.durationSec)
  const store=speechStore(dir,file,provider)
  const manifest=json(join(env.TIPPY_DATA_DIR,'recovery-snapshot.json'))
  verifyFiles(dir,manifest)
  const webcam=json(join(dir,'webcam-detection.json'))
  assert(webcam.provider==='yunet' && webcam.state!=='unavailable')
  const work=[]
  for (const [index,record] of cp.completed.entries()) {
    const w=windows[index], prior=lf.readWindowArtifact(cache,index)
    assert.deepEqual(prior.window,w)
    assert.deepEqual(prior.providers,record.providers)
    assert.equal(record.index,index)
    const failed=prior.providers.filter(p=>p.state==='failed')
    if (!failed.length) continue
    assert.deepEqual(failed.map(p=>p.name),['qwen'])
    for (const name of ['ocr','siglip','histogram','speech','yunet']) assert(prior.providers.some(p=>p.name===name&&p.state==='ran'))
    const frames=compatibleFrames(dir,w)
    for(const name of ['histogram','siglip']) {
      const data=json(join(dir,name+'-lf-w'+index+'.json'))
      assert.deepEqual(data.frames.map(x=>x.timestampSec),frames.map(x=>x.timestampSec))
    }
    const raw=store.read({audioTrack:0,window:w})
    assert(raw && sourceWords(raw,w).length===raw.words.length,'Invalid saved speech')
    const input=evidence(prior.candidates,frames,raw,w)
    assert(input.rows.some(row=>row.outcome==='needs-review'))
    work.push({index,prior,input})
  }
  assert(work.length,'no failed temporal stages')
  const next=windows[cp.lastCompletedIndex+1]
  if(next && existsSync(join(dir,'ocr-raw-lf-w'+next.index+'.json'))) {
    compatibleFrames(dir,next)
    assert(store.read({audioTrack:0,window:next}),'missing partial window speech')
  }
  return {cache,cp,work,manifest,meta,windows,store}
}

function nominate(w,frames,hist,emb,words) {
  const rows=[]
  const inCore=t=>inCoreRange(t,w,w.coreEndSec===w.endSec)
  for(const f of frames) {
    if(!inCore(f.timestampSec)||!f.text.trim())continue
    for(const hit of detectGameEvents('universal',f.text)) {
      if(hit.event==='instruction')continue
      const decision=decideHighlight({onScreenText:hit.evidence,speechText:words.map(x=>x.word).join(' '),
        gameplayEvent:hit.event==='victory'?'victory':hit.event==='elimination'?'elimination':'death',
        staticCard:hit.event==='death',playerParticipated:false,consecutiveEliminations:hit.event==='elimination'?1:0})
      const startSec=Math.max(w.startSec,f.timestampSec-2)
      rows.push({id:'lf-ocr-'+hit.event+'-'+Math.round(f.timestampSec*1000),windowIndex:w.index,startSec,
        endSec:Math.min(w.endSec,startSec+5),outcome:decision.outcome,reason:decision.reason,title:hit.event})
    }
  }
  for(const x of [...visual.nominateVisualChanges(hist,[]),...visual.nominateEmbeddingChanges(emb,[])]) {
    if(!inCore(x.timestampSec))continue
    const startSec=Math.max(w.startSec,x.timestampSec-4)
    rows.push({id:'lf-visual-'+Math.round(x.timestampSec*1000),windowIndex:w.index,startSec,
      endSec:Math.min(w.endSec,startSec+10),outcome:'needs-review',reason:'Visual change in long-form window requires review.'})
  }
  return rows
}

async function recover(dir,jobId,file,provider) {
  const {cache,cp,work,manifest,meta,windows,store}=inspect(dir,file,provider)
  const log=(event,details={})=>{
    appendFileSync(join(dir,'recovery.jsonl'),JSON.stringify({at:new Date(),jobId,event,...details})+'\n')
    process.stderr.write('progress '+Math.floor(95*(details.index??0)/windows.length)+' '+event+' '+(details.index??'')+'\n')
  }
  const marker=json(join(dir,'intensive-work.marker.json'))
  assert.equal(marker.exitReason,'user-cancelled')
  const gpu=guard.unknownGpuObservation()
  lf.assertLongformAdmission(lf.admitLongformAnalysis(desktop.guardTelemetryForLongform(dir)))
  const instance=guard.beginCanonicalProductionGuard({outDir:dir,gpu})
  const check=()=>guard.enforceCanonicalProductionResources({guard:instance,gpu})
  const upstream=manifest.filter(x=>!['longform-stage.json','longform-checkpoint.json','intensive-work.marker.json',...work.map(x=>'window-'+x.index+'.json')].includes(basename(x.path)))
  async function investigate(index,candidates,input) {
    check()
    const ids=input.rows.filter(r=>r.outcome==='needs-review').map(r=>r.id)
    if(!ids.length)return candidates
    log('qwen-start',{index,ids,passages:input.speech.length})
    const output=temporal.longformTemporalInvestigationPath(dir,index)
    mkdirSync(dirname(output),{recursive:true})
    const report=await temporal.investigateTemporalEncounters({source:file,output,evidence:input,ffmpeg:'ffmpeg',
      python:env.TIPPY_VISION_PYTHON,followUp:{frameCount:4,maxEncounters:Math.min(3,input.rows.length)},windowKey:'lf-w'+index})
    if(report.modelError||Object.keys(report.failures).length)throw Error(JSON.stringify([report.modelError,report.failures]))
    const results=ids.map(id=>{
      const r=json(join(dirname(output),'temporal-results',id+'.json'))
      assert(r.inferenceRan===true&&r.generateCalls===1&&r.inputMode==='video'&&r.frames.length>=4&&r.rawModelText?.trim(),id)
      assert(report.rows.some(row=>row.id===id && row.diagnosis?.blocker!=='incomplete-processing'),id)
      return {id,device:r.device,model:r.model.repo,peak:r.peakGpuMemoryMb,parseError:r.parseError}
    })
    log('qwen-verified',{index,results})
    const merged=evidenceApi.mergeTemporalOutcomesIntoCandidates([...new Map(candidates.map(x=>[x.id,x])).values()],
      report.rows.map(r=>({...r,diagnosisReason:r.diagnosis?.reason,blocker:r.diagnosis?.blocker??null})))
    return applyLongformVisualRecommendationParity(merged.map(r=>({...r,path:r.id.includes('lf-visual')?'visual-only':undefined})),report.rows)
  }
  for(const {index,prior,input} of work){
    const start=performance.now()
    const candidates=await investigate(index,prior.candidates,input)
    const providers=prior.providers.map(x=>x.name==='qwen'?{name:'qwen',state:'ran',durationMs:Math.round(performance.now()-start)}:x)
    lf.writeWindowArtifact(cache,{...prior,candidates,providers})
    Object.assign(cp.completed[index],{providers,candidateIds:candidates.map(c=>c.id)})
    lf.writeLongformCheckpoint(cache,cp)
    assert(lf.readLongformCheckpoint(cache,cp.identity))
    verifyFiles(dir,upstream)
    log('repaired',{index,providers})
  }
  const result=await desktop.runDesktopLongformFindAi({...meta,outDir:dir,contentProfile:'universal',jobId:basename(dir),
    async analyzeWindow({window:w,index,signal,reportProvider}){
      assert(index>cp.lastCompletedIndex,'refusing duplicate work')
      const label='lf-w'+index
      async function stage(name,reused,fn){
        signal?.throwIfAborted()
        check()
        log(name+'-start',{index,reused})
        const start=performance.now(),value=await fn()
        const info={name,state:'ran',durationMs:Math.round(performance.now()-start)}
        reportProvider(info)
        log('provider',{index,reused,...info})
        return value
      }
      await stage('yunet',true,()=>json(join(dir,'webcam-detection.json')))
      const request={audioTrack:0,window:{startSec:w.startSec,endSec:w.endSec},signal}
      const saved=store.read(request)
      const raw=await stage('speech',!!saved,()=>saved??store.transcribe(request))
      const words=sourceWords(raw,w)
      if(words.length!==raw?.words?.length)log('invalid-words',{index,valid:words.length})
      const times=visual.sampleTimestampsForRange(w.startSec,w.endSec)
      const run=async(name,frames)=>{
        const output=join(dir,(name==='ocr'?'ocr-raw':name)+'-'+label+'.json')
        const reused=existsSync(output)
        return stage(name,reused,()=>{
          if(!reused){
            if(name==='ocr'){
              mkdirSync(join(dir,'frames',label),{recursive:true})
              frames=times.map((timestampSec,n)=>{
                const frameName='sample-'+n+'.jpg',filePath=join(dir,'frames',label,frameName)
                execFileSync('ffmpeg',['-nostdin','-v','error','-ss',String(timestampSec),'-threads','1','-i',file,'-frames:v','1','-n',filePath],{windowsHide:true,timeout:60000})
                return {timestampSec,filePath,frameName,sampleId:label,text:''}
              })
            }
            const path=join(dir,name+'-recovery-job-'+label+'.json')
            save(path,{frames})
            const script={ocr:'paddle_ocr',histogram:'visual_histogram',siglip:'siglip_embed'}[name]
            execFileSync(name==='siglip'?env.TIPPY_VISION_PYTHON:env.TIPPY_OCR_PYTHON,
              ['-u',join(scanner,'providers',script+'.py'),path,output],
              {windowsHide:true,timeout:300000,env:name==='siglip'?env:{...env,CUDA_VISIBLE_DEVICES:''}})
          }
          const data=json(output)
          assert(!data.error && !data.frames.some(f=>f.error))
          assert.deepEqual(data.frames.map(f=>f.timestampSec),times)
          return name==='ocr'?compatibleFrames(dir,w):data.frames
        })
      }
      const frames=await run('ocr'),hist=await run('histogram',frames),emb=await run('siglip',frames)
      let candidates=nominate(w,frames,hist,emb,words)
      const input=evidence(candidates,frames,raw,w)
      if(input.rows.some(r=>r.outcome==='needs-review'))candidates=await stage('qwen',false,()=>investigate(index,candidates,input))
      else reportProvider({name:'qwen',state:'skipped',error:'No needs-review rows',durationMs:0})
      return {window:w,candidates,providers:[],residentSampleCount:frames.length}
    }})
  assert.equal(result.status,'completed')
  assert.deepEqual(result.completedIndexes,windows.map(w=>w.index))
  verifyFiles(dir,upstream)
  const sourceWordsFinal=speech.completedSpeechWords({read(req){
    const raw=store.read(req)
    assert(raw)
    return {words:sourceWords(raw,req.window).map(t=>({...t,startSec:t.startSec-req.window.startSec,endSec:t.endSec-req.window.startSec}))}
  }},windows,result.completedIndexes,0).sort((a,b)=>a.startSec-b.startSec)
  assert(sourceWordsFinal.length)
  save(join(dir,'transcript.json'),{evidenceOrigin:'pipeline',provider:provider.id,audioTrack:0,sourceWords:sourceWordsFinal,words:sourceWordsFinal.length,longform:true})
  const {status,cacheKey,completedIndexes,highlights,peakResidentSamples,admission}=result
  save(join(dir,'job.json'),{evidenceOrigin:'pipeline',sourcePath:file,sourceBytes:statSync(file).size,durationSec:meta.durationSec,
    contentProfile:'universal',longform:{status,cacheKey,windows:windows.length,completedIndexes,highlightCount:highlights.length,peakResidentSamples,admission},fabricatedObservations:false})
  check()
  guard.endCanonicalProductionGuard(dir)
  log('complete',{completedIndexes})
  return true
}

async function main(){
  const [jobId,cli,command,...args]=process.argv.slice(2)
  assert(/^job_[a-f0-9]+$/.test(jobId)&&command==='job'&&env.TIPPY_CANONICAL_SESSION_AUTHORIZE==='1')
  assert.equal(resolve(cli).toLowerCase(),resolve(scanner,'src','cli.ts').toLowerCase())
  const arg=k=>{assert(args.includes(k));return args[args.indexOf(k)+1]}
  const file=arg('--file'),library=arg('--out'),ownerId=arg('--owner')
  assert(arg('--audio-track')==='0'&&arg('--face')==='yunet'&&arg('--consent')==='creator_authorized_local_file')
  const jobs=join(library,'jobs'),ids=readdirSync(jobs)
  assert.equal(ids.length,1)
  const dir=join(jobs,ids[0])
  const original=json(join(dir,'source-identity.json'))
  assert.equal(createHash('sha256').update(JSON.stringify(original)).digest('hex'),ids[0])
  assert(original.ownerId===ownerId&&original.source.sourcePath===file&&original.category==='universal'&&original.audioTrack===0&&original.faceMode==='yunet')
  for(const f of ['complete.json','usable.json','job.json','library-rows.json','transcript.json','recovery.jsonl'])assert(!existsSync(join(dir,f)),f)
  const provider=resolveLocalProvider()
  assert(provider?.id==='faster-whisper'&&!provider.isPaid)
  await runDesktopJob({source:file,library,ownerId,category:'universal',audioTrack:0,face:'yunet',run:async active=>{
    assert.equal(active,dir)
    try{return await recover(dir,jobId,file,provider)}
    catch(e){appendFileSync(join(dir,'recovery.jsonl'),JSON.stringify({at:new Date(),jobId,error:e.stack})+'\n');throw e}
  }})
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main()
