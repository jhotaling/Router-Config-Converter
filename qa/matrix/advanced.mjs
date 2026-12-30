// Characterize real conversion boundaries separately from the acceptance suite.
// A refusal never counts as a successful conversion, even if it is necessary.
import assert from 'node:assert/strict'
import { convert,version } from '../../src/engine.ts'
import { canExport } from '../../src/reports/index.ts'
import { axis,fingerprint,text,publish } from './common.mjs'
import { hash,lines } from './checks.mjs'

const args=process.argv.slice(2)
assert.ok(!args.length||args.length===1&&args[0]==='--verify','Usage: node qa/matrix/advanced.mjs [--verify]')
const scripts=['qa/matrix/advanced.mjs']
const suiteHash=fingerprint(scripts)
const expected=JSON.parse(text('test-pack/scale/expected.json'))
const supported={X04:['iosxe','ios','eos','nxos'],X05:['eos','nxos'],X06:['eos','frr']}
const totals={},inputs={},rows=[],findings=[],ids=new Map()

// Match exactly the fields declared by the fixture authors. Allow the engine
// to add origin lines, inferred defaults and destination-specific annotations.
function compare(expected,actual,key){
  if(Array.isArray(expected)){
    assert.equal(actual?.length,expected.length,key+' count')
    for(const [i,v] of expected.entries())compare(v,actual[i],key+'['+i+']')
  }else if(expected!==null&&typeof expected==='object'){
    for(const [k,v] of Object.entries(expected))compare(v,actual?.[k],key+'.'+k)
  }else assert.equal(actual,expected,key)
}
function checkModel(f,m,mapping){
  assert.equal(m.hostname,f.hostname)
  assert.equal(m.ports.length,f.ports.length)
  for(const p of f.ports){
    const name=mapping?mapping.get(p.name):p.name
    const actual=m.ports.find(a=>a.name===name)
    assert.ok(actual,'Missing '+p.name)
    compare({...p,name},actual,'interface '+name)
  }
  assert.deepEqual(m.vrfs.map(v=>v.name).sort(),[...f.vrfs].sort())
  for(const key of ['vlans','acls','prefixes','policies','routes']){
    const index=r=>key==='routes'?[r.vrf,r.prefix,r.nextHop,r.distance].join('/'):key==='vlans'?String(r.id):r.name+'/'+r.seq
    const byName=new Map(m[key].map(r=>[index(r),r]))
    assert.equal(m[key].length,(f[key]??[]).length,key+' count')
    assert.equal(byName.size,m[key].length,'Duplicate '+key+' identity')
    for(const item of f[key]??[])compare(item,byName.get(index(item)),key+' '+index(item))
  }
  for(const key of ['ospf','bgp'])compare(f[key],m[key],key)
}
function codes(list) {
  const counts={}
  for(const f of list)counts[f.code]=(counts[f.code]??0)+1
  return counts
}
function examples(errors) {
  const examples={}
  for(const f of errors){
    examples[f.code]??={line:f.primaryLine??f.lines[0],message:f.message}
  }
  return examples
}
function run(id,f,input,src,dst){
  const options={
    source:src.os,sourceModel:src.model,sourceVersion:src.release,
    target:dst.os,targetModel:dst.model,targetVersion:dst.release,confirmed:true
  }
  const r=convert(input,options)
  for(const [key,value] of Object.entries(options))assert.equal(r.options[key],value)
  assert.equal(r.statements.length,f.lines)
  const errors=r.findings.filter(v=>v.severity==='error')
  const warnings=r.findings.filter(v=>v.severity==='warning')
  const info=r.findings.filter(v=>v.severity==='info')
  checkModel(f,r.before)
  const candidate=canExport(r)
  if(candidate){
    assert.equal(errors.length,0)
    assert.equal(r.status,'candidate ready for lab')
    assert.equal(r.after.os,dst.os)
    const names=new Map(r.mappings.map(m=>[m.source,m.target]))
    assert.equal(new Set(names.values()).size,f.ports.length)
    checkModel(f,r.after,names)
  }else{
    assert.ok(!supported[id].includes(dst.os),'Candidate regressed. '+Object.keys(codes(errors)).join(', '))
    assert.equal(r.candidate,null)
    assert.equal(r.status,'blocked')
    assert.equal(r.output.length,0)
    assert.ok(errors.length>0)
    assert.ok(errors.every(e=>e.lines.length>0&&!/^(?:DIRECTION|SOURCE_PARSE|TRANSLATION_STOPPED|UNPARSED|TARGET_)/.test(e.code)),
      'Unexplained blocker. '+Object.keys(codes(errors)).join(', '))
  }
  return {candidate,errors:errors.length,warnings:warnings.length,info:info.length,
    errorCodes:codes(errors),warningCodes:codes(warnings),infoCodes:codes(info),
    affectedSourceLines:new Set(errors.flatMap(f=>f.lines)).size,
    ...(errors.length?{firstByCode:examples(errors)}:{}),
    ...(candidate?{candidateSha256:hash(r.candidate),candidateLines:r.output.length}:{})}
}
for(const id of Object.keys(supported)){
  const f=expected[id],input=text('test-pack/examples/'+f.file)
  assert.equal(hash(input),f.sha256)
  assert.equal(lines(input).length,f.lines)
  assert.ok(f.commands>=800)
  inputs[id]={file:f.file,sha256:f.sha256,lines:f.lines,commands:f.commands,expectedSha256:hash(JSON.stringify(f))}
  const totalsForCase=totals[id]={tested:0,candidates:0,blocked:0,errors:0,warnings:0}
  for(const [i,src] of axis.entries()){
    if(src.os!==f.source)continue
    for(const [j,dst] of axis.entries()){
      try{
        const result=run(id,f,input,src,dst)
        const key=JSON.stringify(result)
        if(!ids.has(key)){
          ids.set(key,findings.length)
          findings.push(result)
        }
        rows.push({id,source:i,target:j,outcome:ids.get(key)})
        totalsForCase.tested++
        totalsForCase[result.candidate?'candidates':'blocked']++
        totalsForCase.errors+=result.errors
        totalsForCase.warnings+=result.warnings
      }catch(error){
        console.error(id,src,'→',dst,error.message.slice(0,240))
        process.exitCode=1
      }
    }
  }
}
console.table(totals)
if(!process.exitCode){
  assert.equal(rows.length,180)
  assert.equal(new Set(rows.map(r=>r.id+'/'+r.source+'/'+r.target)).size,180)
  assert.equal(fingerprint(scripts),suiteHash,'Source changed during run')
  publish('advanced',{
    engine:version,suiteSha256:suiteHash,
    method:'Native inputs only. Profile indices refer to axis. Outcome indices refer to outcomes. Blocks are reported separately from candidates.',
    totals,axis,inputs,pairs:rows,outcomes:findings
  },args.includes('--verify'))
}
