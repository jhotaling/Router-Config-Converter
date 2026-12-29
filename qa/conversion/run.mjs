// Run against packaged artifacts only. No RouteShift source imports.
import { cases,base,root } from './cases.mjs'
import { inspect } from './inspect.mjs'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { basename,join,resolve } from 'node:path'
import { mkdtempSync, realpathSync, readFileSync,writeFileSync,mkdirSync,existsSync,readdirSync,rmdirSync,unlinkSync } from 'node:fs'
import assert from 'node:assert/strict'

const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const file=p=>readFileSync(p,'utf8')
const writeJSON=(p,d)=>writeFileSync(p,JSON.stringify(d,null,2)+'\n')
const dist=process.env.ROUTESHIFT_DIST ? resolve(process.env.ROUTESHIFT_DIST) : join(root,'dist')
const cli=join(dist,'routeshift.mjs')
const html=join(dist,'RouteShift.html')
const manifest=JSON.parse(file(join(dist,'manifest.json')))
function verify(){
  for(const path of [cli,html])assert.equal(digest(readFileSync(path)),manifest.hashes[basename(path)],'Build changed during QA. Rerun on a stable build.')
  assert.equal(digest(JSON.stringify(manifest.hashes)),manifest.buildId)
}
verify()
const uid=manifest.buildId.slice(0,12)+'-'+new Date().toISOString().replaceAll(/[-:.]/g,'')
const evidence=join(base,'evidence')
mkdirSync(evidence,{recursive:true})
const scratch=mkdtempSync(join(base,'.work-'))
const raw=join(scratch,'input.cfg')
const map=join(scratch,'ports.json')
const out=join(scratch,'exports')
const records=[]
const run={...manifest,env:{node:process.version,platform:process.platform,arch:process.arch},created:new Date().toISOString(),
  command:'node qa/conversion/run.mjs '+process.argv.slice(2).join(' '),
  method:'Offline CLI and independent native form checks. Browser parity enabled unless --skip-ui. No vendor validator, forwarding runtime, simulator or device.',
  profiles:'Selected template versions for tests, not equipment attestations.',records}
const opts=process.argv.slice(2)
const selected=cases.filter(c=>!opts.some(s=>!s.startsWith('--')) || opts.includes(c.id))
assert(selected.length>0,'Choose a valid case ID')
const leak=s=>s.includes('FAKE_MARKER_T11')
function clean(s){return String(s).replaceAll('FAKE_MARKER_T11','[REDACTED]').slice(0,420)}
const profiles={
  iosxe:['ASR-920-24SZ-IM','17.x'],eos:['7020SR-24C2','4.x'],ios:['IOSv','15.x'],
  junos:['vMX','22.x'],nxos:['N9K-C93180YC-EX','10.x'],frr:['Linux','10.x']
}
function selectProfiles(e){
  const source=e.src==='eos' && ['H-EOS','L03','missing-port'].includes(e.id)?['vEOS','4.21.1.1F']:
    e.src==='ios'&&['L01','H-IOS','L02'].includes(e.id)?['IOSv',e.id==='L02'?'15.2':'15.7']:
    e.src==='nxos'&&e.id==='H-NX'?['N9K-C93180YC-EX','9.x']:profiles[e.src]
  return {source:e.src==='iosxe'&&e.dst==='junos'?['ISR 4331','17.x']:source,
    target:e.src==='junos'&&e.dst==='iosxe'?['ISR 4331','17.x']:profiles[e.dst]}
}
function invoke(entry,record){
  const {source,target}=record.profiles
  writeFileSync(raw,entry.input)
  writeJSON(map,entry.map)
  const args=[cli,'--source',entry.src,'--target',entry.dst,'--source-model',source[0],'--target-model',target[0],
    '--source-version',source[1],'--target-version',target[1],'--input',raw,'--map',map,'--out',out]
  if(entry.confirm!==false)args.push('--confirm')
  record.cli=['node','dist/routeshift.mjs',...args.slice(1).map(a=>a===raw?'input.cfg':a===map?'ports.json':a===out?'exports':a)]
  const result=spawnSync(process.execPath,args,{encoding:'utf8',timeout:15000,windowsHide:true,cwd:root})
  if(result.error)throw result.error
  record.exit=result.status
  assert(!leak(result.stdout+result.stderr),'Marker in CLI output')
  const exported=Object.fromEntries((existsSync(out)?readdirSync(out):[]).map(n=>[n,file(join(out,n))]))
  assert(!Object.values(exported).some(leak),'Marker found in exported artifact')
  const candidate=exported['candidate.cfg']
  if(entry.expect==='oversize'){
    assert.ok([1,3].includes(result.status),'Oversize input accepted')
    assert(!candidate,'Candidate available on oversized input')
    assert.match(result.stderr+result.stdout+(exported['audit.json']||''),/large|limit|mib|bytes|size/i)
    record.observed='Oversized input rejected'
    return
  }
  assert.notEqual(result.status,1,'Unexpected invocation error '+clean(result.stderr))
  for(const n of ['audit.json','report.md','mapping.json','share.md'])assert(exported[n], 'Missing '+n)
  const audit=JSON.parse(exported['audit.json'])
  record.status=audit.status
  record.findings=audit.findings.map(f=>[f.code,f.lines])
  record.exportHashes=Object.fromEntries(Object.entries(exported).map(([n,t])=>[n,digest(t)]))
  const expectedLines=entry.input.replace(/\r\n?/g,'\n').replace(/\n$/,'').split('\n')
  assert.equal(audit.statements.length,expectedLines.length,'Missing input lines in audit')
  assert(audit.statements.every((s,i)=>s.line===i+1&&Boolean(s.status)),'Missing audit line number or disposition')
  if(entry.expect==='candidate'||(entry.expect==='mixed'&&candidate)){
    assert.equal(result.status,0,'Expected candidate. Got '+record.status+' '+record.findings.map(f=>f[0]).join(', '))
    assert.equal(audit.status,'candidate ready for lab')
    assert(candidate,'Expected exported candidate')
    record.observed=inspect(entry,candidate)
    return candidate
  }
  assert.ok(!('candidate.cfg' in exported),'Candidate available despite blocker or stale file')
  assert.ok(audit.findings.length,'Missing explanation for refused export')
  if(entry.expect==='review')assert.ok([2,3].includes(result.status))
  else {
    assert.equal(result.status,3,'Expected blocking exit')
    assert.equal(audit.status,'blocked')
    assert.ok(audit.findings.some(f=>f.severity==='error'),'Refused result missing an error')
  }
  const details=audit.findings.map(f=>f.code+' '+f.message).join('\n')
  if(entry.kind==='conflict')assert.match(details,/duplic|conflict|collision|assigned|more than once|already mapped|same target|used by/i)
  if(entry.id==='N01'){
    assert.match(details,/qinq|double|two.tag|stacked/i)
    for(const id of [17,18])assert.match(details,new RegExp('service '+id+'\\b','i'),'Missing service '+id)
    for(const binding of ['310/41','310/42','BDI77','BDI78'])assert.ok(details.includes(binding),'Missing QinQ mapping '+binding)
  }
  if(entry.id==='C02')assert.match(details,/service|EVC|bridge/i)
  if(entry.id==='dangling-policy'){
    assert.match(details,/TO-TRANSIT/i)
    assert.match(details,/192\.0\.2\.2/,'Missing affected neighbor')
  }
  if(entry.id==='L02')assert.match(details,/unsupported|unparsed|unknown|additional|aggregate|damp|unrecognized/i)
  if(entry.id==='L03')assert.match(details,/multipath|maximum|community|ECMP/i)
  record.observed=entry.expect==='partial'||entry.expect==='mixed'?'Blocked conversion, unsupported semantics':'No clean export and diagnostics present'
}
const snapshots=new Map()
try{
  for(const entry of selected){
    const rec={id:entry.id,kind:entry.kind,profiles:selectProfiles(entry),sha256:digest(entry.input),source:entry.provenance,map:entry.map,
      expected:entry.expect==='candidate'?entry.facts:entry.expect}
    records.push(rec)
    try{
      const candidate=invoke(entry,rec)
      snapshots.set(entry.id,candidate)
      if(candidate){
        const second=invoke(entry,{profiles:rec.profiles})
        assert.equal(digest(second),digest(candidate),'Candidate changed across executions')
        rec.deterministic=true
        if(['starter','holdout'].includes(entry.kind))rec.exampleCandidate=candidate
      }
      rec.verdict=rec.status==='blocked'&&['mixed','partial'].includes(entry.expect)?'blocked':'pass'
    }catch(error){
      rec.verdict='fail'
      rec.problem=clean(error.message)
    }
    console.log(entry.id,rec.verdict,rec.problem||rec.status||rec.exit)
  }
  // Run a known successful and a known blocked case back-to-back in the same output folder.
  if(selected.length===cases.length){
    const record={id:'stale-export',expected:'Remove previously exported candidate after a refused conversion'}
    records.push(record)
    try{
      for(const id of ['S01','N01']){
        const entry=cases.find(c=>c.id===id)
        invoke(entry,{profiles:selectProfiles(entry)})
      }
      assert(!existsSync(join(out,'candidate.cfg')))
      record.verdict='pass'
    }catch(e){record.verdict='fail';record.problem=clean(e.message)}
  }
  if(!opts.includes('--skip-ui')){
    try{
      const {browserQA}=await import('./browser.mjs')
      run.browser=await browserQA({html,selected,records,snapshots,digest,clean,selectProfiles})
    }catch(err){records.push({id:'browser-launch',verdict:'fail',problem:clean(err.message)})}
  }
  verify()
  run.summary=Object.fromEntries(['pass','fail','blocked'].map(s=>[s,records.filter(r=>r.verdict===s).length]))
  if(run.summary.fail)process.exitCode=1
} finally {
  if(realpathSync(scratch).startsWith(realpathSync(base)+'\\'+'.work-') || realpathSync(scratch).startsWith(realpathSync(base)+'/.work-')){
    for(const dir of [out,scratch])if(existsSync(dir)){
      for(const name of readdirSync(dir))unlinkSync(join(dir,name))
      rmdirSync(dir)
    }
  }
  const path=join(evidence,uid+'.json')
  writeJSON(path,run)
  console.log(run.summary,path)
}
