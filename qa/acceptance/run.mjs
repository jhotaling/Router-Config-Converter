// Black-box acceptance. Inputs are actual files and outputs are unmodified package downloads.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync, mkdtempSync, mkdirSync, readdirSync, unlinkSync, realpathSync, rmdirSync } from 'node:fs'
import { resolve, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inspectFile, submitChecks, qualify, summarize, checkAudit, mutationChecks } from './reader.mjs'
import { checkBrowser } from './browser.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const root = resolve(here, '../..')
const dist = resolve(process.env.ROUTESHIFT_DIST ?? join(root, 'dist'))
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const json = path => JSON.parse(readFileSync(path, 'utf8'))
const manifest = json(join(dist, 'manifest.json'))
const cli = join(dist,'routeshift.mjs'), html = join(dist,'RouteShift.html')
function verifyBuild(){
  for(const name of ['RouteShift.html','routeshift.mjs']){
    assert.equal(digest(readFileSync(join(dist,name))),manifest.hashes[name],'Package changed while testing')
  }
  assert.equal(digest(JSON.stringify(manifest.hashes)),manifest.buildId)
}
verifyBuild()

const inputs = [
  ['X01-iosxe-edge.cfg','iosxe','ASR-920-24SZ-IM','17.x','eos','7020SR-24C2','4.x'],
  ['X02-junos-regional.set','junos','vMX','22.x','iosxe','ISR 4331','17.x'],
  ['X03-eos-core.cfg','eos','7020SR-24C2','4.x','junos','vMX','22.x'],
  ['X04-iosxe-policy.cfg','iosxe','ASR-920-24SZ-IM','17.x','eos','7020SR-24C2','4.x'],
  ['X05-nxos-campus.cfg','nxos','N9K-C93180YC-EX','10.x','eos','7020SR-24C2','4.x'],
  ['X06-frr-fabric.cfg','frr','Linux','10.x','eos','7020SR-24C2','4.x']
]
const matrix = [
  ['iosxe',['ASR-920-24SZ-IM','ISR 4331'],['17.x','16.x']],
  ['eos',['7020SR-24C2','vEOS'],['4.x','4.21.1.1F']],
  ['ios',['IOSv'],['15.x','15.7','15.2']],
  ['junos',['vMX'],['22.x','21.x','23.x','24.x']],
  ['nxos',['N9K-C93180YC-EX'],['10.x','9.x']],
  ['frr',['Linux'],['10.x','9.x','8.x']]
]
const profiles = matrix.flatMap(([os,models,versions])=>models.flatMap(model=>versions.map(version=>[os,model,version])))
assert.equal(profiles.length,20)
const rubric=['active source','CLI below 5 errors','export','accounting','native shape and host','links','routing domains','routes','additional settings and negative controls','browser parity']
const results=[]
const reports=join(here,'evidence')
const scratch=mkdtempSync(join(here,'.work-'))
const output=join(scratch,'out')
const flags=process.argv.slice(2)
const picks=flags.filter(a=>!a.startsWith('--'))
const early = flags.includes('--cli-only')
const instant=new Date().toISOString()
const report={...manifest,created:instant,node:process.version,command:'node qa/acceptance/run.mjs '+flags.join(' '),
  limits:'Offline UI and emitted text validation for generated examples. No vendor-native parser, live packets or hardware.',
  matrix:profiles,rubric,results}
const tip = error => String(error.message).split(/\n/)[0].slice(0,230)
const missed=x=>x.flatMap((ok,i)=>ok?[]:[i+1])
const register=(flags,i,callback,messages)=>{
  try{callback();flags[i]=true}
  catch(err){flags[i]=false;messages.push(tip(err))}
}

function runCLI(file, raw, expected, from, to){
  const [source,sourceModel,sourceVersion]=from
  const [target,targetModel,targetVersion]=to
  const params={source,sourceModel,sourceVersion,target,targetModel,targetVersion}
  const state=Array(10).fill(false), failures=[]
  const run={to,failures}
  const result=spawnSync(process.execPath,[cli,'--input',file,'--source',source,'--source-model',sourceModel,
    '--source-version',sourceVersion,'--target',target,'--target-model',targetModel,'--target-version',targetVersion,'--confirm','--out',output],
    {cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1_000_000})
  run.exit=result.status
  if(result.error||![0,2,3].includes(result.status)){
    failures.push(result.error?tip(result.error):result.stderr.slice(0,140))
    return {state,run}
  }
  const audit=json(join(output,'audit.json'))
  const candidate=existsSync(join(output,'candidate.cfg'))?readFileSync(join(output,'candidate.cfg'),'utf8'):''
  const portMap=json(join(output,'mapping.json'))
  run.mapping=portMap
  run.status=audit.status
  run.errors=audit.findings.filter(f=>f.severity==='error').length
  run.warnings=audit.findings.filter(f=>f.severity==='warning').length
  run.diagnostics=[...new Set(audit.findings.map(f=>f.code))]
  run.auditSHA256=digest(readFileSync(join(output,'audit.json')))
  register(state,1,()=>{
    assert.ok(run.errors<5,'At least five errors')
    for(const key of Object.keys(params))assert.equal(audit.options[key],params[key],'Wrong applied '+key)
  },failures)
  register(state,2,()=>{
    assert.equal(result.status,0,'CLI withheld export')
    assert.equal(audit.status,'candidate ready for lab')
    assert(audit.candidateAvailable&&candidate.trim(),'Empty or missing export')
  },failures)
  register(state,3,()=>checkAudit(raw,audit),failures)
  if(!candidate)return {state,run}
  run.sha256=digest(candidate)
  let actual
  register(state,4,()=>{
    actual=inspectFile(candidate,target)
    submitChecks(expected,actual,portMap,'identity')
  },failures)
  if(actual)for(const [i,what] of [[5,'interfaces'],[6,'vrfs'],[7,'routes'],[8,'extra']]){
    register(state,i,()=>{
      submitChecks(expected,actual,portMap,what)
      if(i===8)run.negativeControls=mutationChecks(expected,candidate,target,portMap)
    },failures)
  }
  return {state,run}
}

try{
  for(const [name,...pair] of inputs){
    const id=name.slice(0,3)
    if(picks.length&&!picks.includes(id))continue
    const source=pair.slice(0,3), uiTarget=pair.slice(3)
    const file=join(root,'test-pack','examples',name)
    const input=readFileSync(file,'utf8')
    const expected=inspectFile(input,source[0])
    const entry={id,name,source,inputSHA256:digest(input),facts:summarize(expected),profileRuns:[]}
    results.push(entry)
    const met=Array(10).fill(true)
    const failures=[]
    register(met,0,()=>qualify(id,expected),failures)
    const targets=id>='X04'?[uiTarget]:profiles
    let uiMatch
    for(const target of targets){
      const {state,run}=runCLI(file,input,expected,source,target)
      for(let k=1;k<=8;k++)met[k]&&=state[k]
      run.missing=missed(state).filter(n=>n>=2&&n<=9)
      if(!run.failures.length)delete run.failures
      else console.log(id,target.join(' '),run.diagnostics,run.failures)
      if(target.join('|')===uiTarget.join('|'))uiMatch=run
      entry.profileRuns.push(run)
    }
    entry.accepted=entry.profileRuns.filter(t=>!t.missing.length).length
    entry.browser=[]
    if(early)met[9]=false
    if(!early)for(const [colorScheme,width,height] of [['light',1440,960],['dark',320,768]]){
      try{
        entry.browser.push(await checkBrowser({html,file,source,uiTarget,uiMatch,colorScheme,width,height,digest}))
      }catch(error){
        met[9]=false
        failures.push(colorScheme+' browser '+tip(error))
        console.log(id,tip(error))
      }
    }
    entry.failures=failures
    entry.missedCriteria=missed(met)
    entry.score=10-entry.missedCriteria.length
    if(entry.score<(early?9:10))process.exitCode=1
    console.log(id,entry.score+'/10',entry.accepted+'/'+targets.length+' target profiles',entry.failures)
  }
  assert(results.length,'Choose case IDs X01 to X06')
  assert.equal(new Set(results.map(r=>r.inputSHA256)).size,results.length,'Reused input')
  verifyBuild()
  mkdirSync(reports,{recursive:true})
  const name=manifest.buildId.slice(0,12)+'-'+instant.replace(/[-:.]/g,'')+'.json'
  writeFileSync(join(reports,name),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
  console.log('Evidence:',name)
}finally{
  if(realpathSync(scratch).startsWith(realpathSync(here)+sep+'.work-')){
    if(existsSync(output)){
      for(const name of readdirSync(output))unlinkSync(join(output,name))
      rmdirSync(output)
    }
    rmdirSync(scratch)
  }
}
