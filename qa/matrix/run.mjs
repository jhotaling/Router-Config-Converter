// node qa/matrix/run.mjs [--verify | --standard-only]
import assert from 'node:assert/strict'
import { convert, version } from '../../src/engine.ts'
import { profiles } from '../../src/profiles.ts'
import { axis, fingerprint, text, publish } from './common.mjs'
import { cases } from '../conversion/cases.mjs'
import { checkResult, counts, expectedSmall, hash, lines, links, prepareFacts } from './checks.mjs'

const flags=process.argv.slice(2)
assert.ok(flags.length<=1&&flags.every(a=>['--standard-only','--verify'].includes(a)),
  'Usage: node qa/matrix/run.mjs [--verify | --standard-only]')
const standardOnly=flags.includes('--standard-only')
const scripts=['qa/matrix/native.mjs','qa/matrix/run.mjs','qa/conversion/inspect.mjs']
const suiteHash=fingerprint(scripts)
const large=standardOnly?{}:JSON.parse(text('test-pack/scale/expected.json'))
const scenarios={},derived=axis.map(()=>[]),reimports=[]
function scenario(os,id,input,fields){
  const entry={id,input,lineCount:lines(input).length,...fields}
  if(entry.facts)entry.facts=prepareFacts(entry.facts)
  if(!scenarios[os])scenarios[os]=[]
  scenarios[os].push(entry)
}
for(const os of Object.keys(profiles)){
  const fixture=kind=>cases.find(c=>c.src===os&&c.kind===kind).input
  const simple=fixture('simple'),dual=fixture('complex')
  scenario(os,'simple',simple,{small:true,facts:expectedSmall(os,false)})
  scenario(os,'dual',dual,{small:true,facts:expectedSmall(os,true)})
  scenario(os,'unconfirmed',dual,{gate:'needs review',code:'UNCONFIRMED'})
  scenario(os,'fragment',dual,{gate:'needs review',code:'FRAGMENT'})
  scenario(os,'collision',dual,{gate:'blocked',code:'MAP_DUPLICATE'})
  const bad=lines(simple)
  const position=bad.at(-1)==='end'?bad.length-1:bad.length
  bad.splice(position,0,os==='junos'?'set system qa-nonexistent setting':'qa-nonexistent setting')
  scenario(os,'unknown',bad.join('\n')+'\n',{gate:'blocked',badLine:position+1})
}
if(!standardOnly)for(const [id,os] of Object.entries({X01:'iosxe',X02:'junos',X03:'eos'})){
  const facts=large[id]
  assert.equal(facts.source,os,'Incorrect source grammar for '+id)
  const input=text('test-pack/examples/'+facts.file.split('/').at(-1))
  assert.equal(hash(input),facts.sha256,id+' fixture hash differs')
  assert.equal(lines(input).length,facts.lines,id+' fixture line count changed')
  assert.ok(facts.commands>=800,id+' requires 800 active commands')
  scenario(os,id,input,{facts})
}

function runOne(i,j,entry){
  const src=axis[i],dst=axis[j]
  const options={
    source:src.os,sourceModel:src.model,sourceVersion:src.release,
    target:dst.os,targetModel:dst.model,targetVersion:dst.release,
    confirmed:entry.id!=='unconfirmed',fragment:entry.id==='fragment'
  }
  if(entry.id==='collision'){
    const [a,b]=links[src.os]
    options.mapping={[a]:links[dst.os][0],[b]:links[dst.os][0]}
  }
  const result={ok:false}
  try{
    const r=convert(entry.input,options)
    result.status=r.status
    for(const severity of ['error','warning','info']){
      const findings=r.findings.filter(f=>f.severity===severity)
      result[severity]=findings.length
      if(!findings.length)continue
      const byCode={}
      for(const f of findings)byCode[f.code]=(byCode[f.code]??0)+1
      result[severity+'Codes']=byCode
      result[severity+'SourceLines']=new Set(findings.flatMap(f=>f.lines)).size
      if(severity==='error'&&!entry.gate){
        result.examples=findings.slice(0,3).map(f=>[f.code,f.primaryLine??f.lines[0]??null,f.message.slice(0,180)])
      }
    }
    if(!entry.gate){
      result.source=counts(r.before)
      result.target=counts(r.after)
      result.generatedLines=r.output.length
      if(r.candidate)result.candidateSha256=hash(r.candidate)
    }
    checkResult(r,entry,options)
    // Use each nominated source template's checked candidates as the equivalent
    // inputs on other OSes. Keep the original route oracle. Only native port
    // names are rewritten according to the direct conversion under test.
    const f=entry.facts
    if(!entry.small&&f&&src.os===f.source&&src.model===f.sourceModel&&src.release===f.sourceVersion&&dst.os!==src.os){
      const rename=new Map(r.mappings.map(m=>[m.source.toLowerCase(),m.target]))
      const ports=f.ports.map(p=>({...p,name:rename.get(p.name.toLowerCase())}))
      const lineCount=lines(r.candidate).length
      assert.ok(lineCount>=800,'Derived configuration unexpectedly short')
      derived[j].push({id:entry.id,input:r.candidate,lineCount,facts:{...f,ports},derived:true})
      reimports.push({id:entry.id,origin:i,source:j,lines:lineCount,sha256:result.candidateSha256})
    }
    result.ok=true
  }catch(e){
    result.failure=String(e.message).split(/\r?\n/)[0].slice(0,240)
  }
  return result
}

// Deduplicate identical outcomes across release templates without skipping a
// conversion. Rows retain an explicit source and target profile for every run.
const pairs=[], outcomes=[], seen=new Map(), totals={}, failures=new Map()
function runPair(row,entries){
  const {source:i,target:j}=row
  for(const entry of entries){
    assert.ok(!Object.hasOwn(row,entry.id),'Duplicate pair scenario')
    const result=runOne(i,j,entry)
    const key=JSON.stringify(result)
    if(!seen.has(key)){
      seen.set(key,outcomes.length)
      outcomes.push(result)
    }
    row[entry.id]=seen.get(key)
    const label=entry.id+(entry.derived?'Reimport':'')
    const t=totals[label]??={tested:0,passed:0,failed:0,errors:0,warnings:0,info:0}
    t.tested++
    t.errors+=result.error??0
    t.warnings+=result.warning??0
    t.info+=result.info??0
    if(result.ok)t.passed++
    else{
      t.failed++
      const message=label+' '+axis[i].os+' → '+axis[j].os+' '+result.failure+' '+
        Object.keys(result.errorCodes??{}).join(',')+' '+JSON.stringify(result.examples?.[0]??'')
      failures.set(message,(failures.get(message)??0)+1)
    }
  }
}
for(const [source,src] of axis.entries())for(const target of axis.keys()){
  const row={source,target}
  runPair(row,scenarios[src.os])
  pairs.push(row)
}
for(const row of pairs)runPair(row,derived[row.source])
assert.equal(pairs.length,400)
assert.equal(new Set(pairs.map(p=>p.source+'/'+p.target)).size,400)
console.log(axis.length+' source and target profiles, '+pairs.length+' ordered pairs, engine '+version)
console.table(totals)
if(failures.size){
  for(const [message,n] of failures)console.error(n+' × '+message)
  console.error('Matrix failed. Existing evidence was left untouched.')
  process.exitCode=1
}else if(!standardOnly){
  assert.equal(reimports.length,48,'Expected 16 checked reimports for each large scenario')
  for(const row of pairs)for(const id of ['X01','X02','X03'])assert.ok(Object.hasOwn(row,id),'Missing '+id+' pair')
  assert.equal(fingerprint(scripts),suiteHash,'Source changed during the run. Rerun with a stable checkout.')
  const fixtures=Object.fromEntries(Object.entries(scenarios).map(([os,entries])=>[
    os,Object.fromEntries(entries.filter(e=>!e.gate||e.id==='unknown').map(e=>[
      e.id,{lines:e.lineCount,sha256:hash(e.input),...(e.facts?{expectedSha256:hash(JSON.stringify(e.facts))}:{})}
    ]))
  ]))
  const evidence={
    engine:version,suiteSha256:suiteHash,method:'Offline source engine. Pair indices refer to axis and outcome indices refer to outcomes. Error counts include deliberate negative controls.',
    totals,axis,fixtures,reimports,pairs,outcomes
  }
  publish('results',evidence,flags.includes('--verify'))
}
