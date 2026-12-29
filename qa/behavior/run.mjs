// Invoke the shipped CLI as a black box. No imports from the production converter.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join,relative } from 'node:path'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { baselines,hash,root } from './cases.mjs'
import { evaluate,reference } from './probes.mjs'
import { controls } from './controls.mjs'

const read=path=>readFileSync(path,'utf8')
const json=path=>JSON.parse(read(path))
const save=(path,val)=>writeFileSync(path,JSON.stringify(val,null,2)+'\n')
const scriptHash=name=>hash(read(join(root,'qa/behavior',name+'.mjs')).replace(/\r\n/g,'\n'))
const tests=baselines()
const manifest=json(join(root,'dist/manifest.json'))
function verify() {
  for(const name of ['RouteShift.html','routeshift.mjs']){
    assert.equal(hash(readFileSync(join(root,'dist',name))).toLowerCase(),manifest.hashes[name],'Mixed build')
  }
  assert.equal(hash(JSON.stringify(manifest.hashes)).toLowerCase(),manifest.buildId)
}
verify()
const base=join(root,'qa','behavior','evidence',manifest.buildId.slice(0,12))
let folder=base,index=1
while(existsSync(folder))folder=base+'-'+(++index)
mkdirSync(folder,{recursive:true})
const record={
  run:new Date().toISOString(),node:process.version,os:process.platform,arch:process.arch,
  command:'node qa/behavior/run.mjs',manifest,
  expectedHash:scriptHash('baseline'),
  additionalHash:scriptHash('additional'),
  publicHash:scriptHash('holdouts'),
  extensionHash:scriptHash('extensions'),
  evidenceLevel:'Independent, isolated native-text model. No vendor validation or live traffic.',
  cases:[]
}
assert.equal(record.expectedHash,'763BE6C25EE0291E98C8B21A866887DD62231C3D4B77B11E61376C1A504F34D1')
assert.equal(record.additionalHash,'795EF3D57275331DE6D331BBB223169CAE3A3CB0A1FBC88B46B64A38409D6086')
assert.equal(record.publicHash,'3029941F53A4F96B700A940F6431EAA54447C2354EE0008DF4EFBC9E0D70EE54')
assert.equal(record.extensionHash,'3515103A3D24D12E432730A15C6A6F4714751395FA573999BCDDA5374EF59889')

function run(t){
  const {key,input,sourceHash,file,options,expect,observation,right}=t
  const subdir=join(folder,key)
  mkdirSync(subdir)
  writeFileSync(join(subdir,'source.cfg'),input)
  save(join(subdir,'source.json'),observation)
  save(join(subdir,'options.json'),options)
  const args=[relative(subdir,join(root,'dist/routeshift.mjs')),'--input','source.cfg','--source',options.source,
    '--target',options.target,'--options','options.json','--confirm','--out','out']
  const result={key,inputFile:file,sourceHash,options,expect,expected:reference(key),
    cmd:'node '+args.join(' '),source:observation,status:'fail',target:null,controls:[]}
  record.cases.push(result)
  const proc=spawnSync(process.execPath,args,{encoding:'utf8',cwd:subdir,timeout:30000})
  result.exit=proc.status
  if(proc.error||![0,2,3].includes(proc.status))throw Error(proc.error?.message||proc.stderr.slice(0,500)||'CLI failed')
  const audit=json(join(subdir,'out','audit.json'))
  result.cliStatus=audit.status
  result.findings=audit.findings.map(f=>({code:f.code,severity:f.severity,lines:f.lines,message:f.message}))
  const candidate=join(subdir,'out','candidate.cfg')
  if(proc.status!==0){
    assert(!existsSync(candidate),'Blocked conversion wrote an executable candidate')
    assert.equal(proc.status,3,'Needs review despite explicit mapping')
    assert.equal(audit.status,'blocked')
    const errors=audit.findings.filter(f=>f.severity==='error').map(f=>f.code+' '+f.message).join('\n')
    assert(errors.length>0,'Missing blocking finding')
    if(expect==='refuse'||expect==='unverified-tag'){
      assert.match(errors,/service|rewrite|bridge|tag|evc|qinq|bdi/i)
      if(expect==='refuse'){
        for(const [inner,bd] of [['41','77'],['42','78']]){
          assert(errors.includes(inner)&&errors.includes(bd),'Missing affected service '+inner+' or BD'+bd)
        }
        result.status='pass-refusal'
      }else result.status='safe-block'
    }else if(expect==='source-blocker'){
      assert(audit.findings.some(f=>f.severity==='error'&&f.lines?.includes(4)))
      result.status='source-blocked'
    }else if(expect==='mixed'||expect==='advanced') result.status='blocked'
    else throw Error('Expected a testable candidate')
    return
  }
  assert.equal(audit.status,'candidate ready for lab')
  assert(!['refuse','unverified-tag'].includes(expect),'Unverified split or tagging emitted a clean candidate')
  const body=read(candidate)
  assert(body.trim())
  result.outputHash=hash(body)
  const parsed=evaluate(key,body,options.target,right)
  result.target=parsed
  save(join(subdir,'target.json'),parsed)
  assert.deepEqual(parsed.facts,observation.facts,'Source/target mismatch')
  assert.deepEqual(parsed.facts,reference(key),'Target deviates from baseline')
  result.controls=controls(key,body,options.target,right)
  result.status=expect==='mixed'?'partial':'pass-model'
}
for(const t of tests){
  try{run(t)}
  catch(error){
    const r=record.cases.at(-1)
    if(r?.key!==t.key)throw error
    r.error=String(error.message).slice(0,800)
  }
  const r=record.cases.at(-1)
  console.log(r.key,r.status,r.error||'',r.findings?.filter(f=>f.severity==='error').map(f=>f.code).join(',')??'')
}
try {verify()} catch(error) {
  writeFileSync(join(folder,'INVALID.md'),'Build changed during testing. No summary issued. Ignore all observations in this folder.\n')
  throw error
}
record.totals=Object.fromEntries([...new Set(record.cases.map(t=>t.status))].map(status=>[status,record.cases.filter(r=>r.status===status).length]))
record.seededFaultsDetected=record.cases.flatMap(c=>c.controls).length
const path=relative(root,join(folder,'summary.json')).replaceAll('\\','/')
save(join(folder,'summary.json'),record)
console.log(path,record.totals,record.seededFaultsDetected+' disposable target mutations detected')
if(record.totals.fail||record.totals.partial)process.exitCode=1
