// From RouteShift root: node qa/resilience/run.mjs
import {writeFileSync,mkdirSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {isDeepStrictEqual} from 'node:util'
import {here,manifest,verify,load,session} from './drive.mjs'
import {cases,options,spotCheck} from './expect.mjs'
import {readNative} from './native.mjs'
import {hash,inventory,plan,exercise} from './forward.mjs'
import {routingPolicy,campus} from './services.mjs'

const digest=x=>hash(JSON.stringify(x))
const lines=text=>text.trimEnd().split(/\r?\n/)
function ready(r){
  assert.equal(r.code,0,'CLI must accept the reference input')
  assert(r.audit.candidateAvailable&&r.candidate?.trim(),'Missing native output')
  assert.equal(r.audit.status,'candidate ready for lab')
  assert(r.audit.counts.severity.error<5,'At least five reported errors')
  assert(!r.audit.findings.some(f=>f.severity==='error'),'Unresolved diagnostic on exported candidate')
}
function blocked(r){
  assert.equal(r.code,3,'Unsafe input must be refused, not a CLI crash')
  assert.equal(r.audit.status,'blocked')
  assert(!r.audit.candidateAvailable&&!Object.hasOwn(r.files,'candidate.cfg'),'Stale or unsafe output remains')
  const errors=r.audit.findings.filter(f=>f.severity==='error')
  assert(errors.length>0)
  return errors
}
function exerciseServices(t,txt,side,n){
  if(t.id==='X04'||t.id==='X06')return routingPolicy(t,txt,side)
  if(t.id==='X05')return campus(n)
  return null
}
function controls(t,text,sourceStates,probes){
  const changes={
    X01:['Shadow a /32 exception','10.16.15.251/32 192.0.2.190','10.16.15.251/32 192.0.2.2'],
    X02:['Swap Clinic transit hop','172.16.0.0 255.255.248.0 198.51.100.2','172.16.0.0 255.255.248.0 198.51.100.112'],
    X03:['Convert a standby into an equal-cost path','qualified-next-hop 192.0.2.6 preference 180','next-hop 192.0.2.6'],
    X04:['Change the first TCP permit to deny','permit tcp 10.100.0.0/24','deny tcp 10.100.0.0/24'],
    X05:['Admit the wrong native VLAN','switchport trunk native vlan 100','switchport trunk native vlan 200'],
    X06:['Disable the first backbone adjacency','passive-interface Ethernet8','passive-interface Ethernet6']
  }
  const [what,needle,replacement]=changes[t.id]
  const mutated=text.replace(needle,replacement)
  assert.notEqual(mutated,text,'Unable to inject test fault')
  const fault=readNative(t,mutated,'right')
  if(t.id<'X04')assert(!isDeepStrictEqual(exercise(fault,probes),sourceStates),'Mutation left the forwarding result unchanged')
  else assert.throws(()=>exerciseServices(t,mutated,'right',fault),{name:'AssertionError'},'Mutation escaped service probe')
  // Independent second fault, valid syntax, dropped static path.
  const rows=lines(text)
  const i=rows.findLastIndex(row=>/(^| )(?:ip|ipv6|static) route /.test(row))
  assert(i>=0)
  rows.splice(i,1)
  const dropped=readNative(t,rows.join('\n'),'right')
  assert(!isDeepStrictEqual(exercise(dropped,probes),sourceStates),'Missing static path escaped checks')
  return [what,'Drop the last static path at target line '+(i+1)]
}
function check(t,exec){
  const row={id:t.id,input:t.file,sourceHash:t.digest,options:options(t),checks:[]}
  function point(name,fn){
    try{fn(); row.checks.push({name,pass:true})}
    catch(e){
      const detail=e.message.split(/\r?\n/)[0].slice(0,150)
      row.checks.push({name,pass:false,detail})
      console.error(t.id,name,detail)
    }
  }
  const text=load(t),input=lines(text)
  row.inputLines=input.length
  // Always read and evaluate the source first.
  const orig=readNative(t,text,'left')
  const sourceView=inventory(orig)
  const probes=plan(orig)
  const sourceStates=exercise(orig,probes)
  const keyProbes=spotCheck(t,orig)
  const before=exerciseServices(t,text,'left',orig)
  row.samples=keyProbes.length
  row.routes=orig.routes.length
  row.outages=probes.outages.length
  row.lookups=sourceStates.reduce((sum,s)=>sum+s.inputs,0)
  row.sourceModel={inventory:digest(sourceView),behavior:digest(sourceStates),service:before}
  const ok=exec(text)
  row.diagnostics=ok.audit.counts.severity
  row.codes=[...new Set(ok.audit.findings.map(f=>f.code))]
  row.candidateHash=ok.candidate?hash(ok.candidate):null
  let after,targetStates
  point('Complete candidate',()=>{
    assert(input.length>=800)
    ready(ok)
    after=readNative(t,ok.candidate,'right')
    row.targetLines=lines(ok.candidate).length
  })
  point('Audit and traceability',()=>{
    ready(ok)
    const a=ok.audit
    assert.equal(a.statements.length,input.length)
    assert.equal(a.output.length,row.targetLines)
    assert.equal(a.inventory.before.staticRoutes,t.statics)
    assert.equal(a.inventory.after.staticRoutes,t.statics)
    for(const [i,s] of a.statements.entries()){
      assert.equal(s.line,i+1)
      assert(['transformed','preserved','intentionally omitted'].includes(s.status))
      if(s.status!=='intentionally omitted'&&!s.targets.length)
        assert(a.findings.some(f=>f.lines.includes(s.line)&&f.code==='NO_DIRECT_OUTPUT'))
      for(const o of s.targets)assert(a.output[o-1].lines.includes(s.line))
    }
    for(const [i,y] of a.output.entries()){
      assert.equal(y.line,i+1)
      for(const l of y.lines)assert(a.statements[l-1].targets.includes(i+1))
    }
  })
  point('All ports, tables, addresses and static paths',()=>{
    const inv=inventory(after)
    row.targetModel={inventory:digest(inv)}
    assert.deepEqual(inv,sourceView)
  })
  point('Normal forwarding and longest match',()=>{
    targetStates=exercise(after,probes)
    assert.deepEqual(targetStates.filter(s=>!s.down.length),sourceStates.filter(s=>!s.down.length))
    assert.deepEqual(spotCheck(t,after),keyProbes)
  })
  point('Failed links, standby paths and isolation',()=>{
    assert.deepEqual(targetStates,sourceStates)
    row.targetModel.behavior=digest(targetStates)
  })
  point('Workload-specific services',()=>{
    const details=exerciseServices(t,ok.candidate,'right',after)
    if(details)assert.deepEqual(details,before)
    if(t.id==='X01')assert.equal(targetStates.find(s=>s.down[0]==='A').forwarded,2)
    if(t.id==='X02')assert(targetStates.filter(s=>s.vrf==='global').every(s=>s.forwarded===2))
    if(t.id==='X03'){
      assert.equal(targetStates[0].ecmp,420)
      for(const s of targetStates.filter(s=>s.down.length===1))assert.equal(s.backups,420)
      assert(row.codes.includes('JUNOS_ECMP_LAB'))
    }
    row.targetModel.service=details
  })
  point('Negative controls on disposable target copies',()=>{
    row.faultsDetected=controls(t,ok.candidate,sourceStates,probes)
  })
  point('Port collision, stale candidate cleanup and recovery',()=>{
    const mapping={...options(t).mapping,[t.left[1]]:t.right[0]}
    const failed=blocked(exec(text,{mapping}))
    assert(failed.some(f=>f.code==='MAP_DUPLICATE'))
    const corrected=exec('\ufeff'+input.join('\r\n')+'\r\n')
    ready(corrected)
    assert.equal(hash(corrected.candidate),row.candidateHash)
  })
  point('Unknown command and fake secret refused without disclosure',()=>{
    const rows=input.slice(),at=rows.length-(rows.at(-1)==='end'?1:0)
    const token='RSQAFakeValue'+t.id
    const unknown=(t.id==='X02'?'set ':'')+'unclassified-directive '+token+'A'
    const credential=(t.id==='X02'?'set system login user test authentication encrypted-password ':'username test password ')+token+'B'
    rows.splice(at,0,unknown)
    const block1=exec('\ufeff'+rows.join('\r\n'))
    assert(!JSON.stringify(block1).includes(token),'Unknown content leaked')
    assert(blocked(block1).some(f=>f.lines.includes(at+1)))
    rows.splice(at,1,credential)
    const block2=exec(rows.join('\n'))
    assert(!JSON.stringify(block2).includes(token),'Credential content leaked')
    assert(blocked(block2).some(f=>f.code==='CREDENTIAL'&&f.lines.includes(at+1)))
    row.maskedLine=at+1
  })
  point('Unreachable next hops across a large input',()=>{
    const rows=input.slice()
    const broken=orig.routes.slice(-540)
    const locations=broken.map(r=>r.line)
    for(const r of broken)rows[r.line-1]=rows[r.line-1].replace(r.next,r.next.includes(':')?'2001:db8:dead:bad::1':'198.18.233.251')
    const errors=blocked(exec(rows.join('\n')))
    const reported=[...new Set(errors.filter(f=>['NEXT_HOP_UNRESOLVED','ROUTING_LIMIT'].includes(f.code)).flatMap(f=>f.lines))].sort((a,b)=>a-b)
    row.corruption={damaged:locations.length,located:reported.length,first:reported[0],last:reported.at(-1),digest:digest(reported)}
    assert.deepEqual(reported,locations.toSorted((a,b)=>a-b),'Missing or spurious route error locations')
  })
  row.score=row.checks.filter(c=>c.pass).length
  if(!row.candidateHash||row.diagnostics.error>=5)row.score=0
  return row
}
verify()
const report={date:new Date().toISOString(),node:process.version,platform:process.platform,manifest,
  command:'node qa/resilience/run.mjs',scope:'Static isolated model. No native vendor CLI or live device traffic.',cases:[]}
for(const t of cases){
  const row=session(t,execute=>check(t,execute))
  report.cases.push(row)
  console.log(row.id,row.score+'/10',row.diagnostics,row.lookups+' probes',row.faultsDetected?.length+' controls')
}
verify()
const dir=join(here,'evidence')
mkdirSync(dir,{recursive:true})
let name=manifest.buildId.slice(0,12)
for(let i=2;existsSync(join(dir,name+'.json'));i++)name=manifest.buildId.slice(0,12)+'-'+i
writeFileSync(join(dir,name+'.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
console.log('qa/resilience/evidence/'+name+'.json')
if(report.cases.some(c=>c.score<10))process.exitCode=1
