import {test} from 'node:test'
import assert from 'node:assert/strict'
import {convert} from '../src/engine.ts'
import {examples} from '../src/examples.ts'
import {directions,profiles} from '../src/profiles.ts'
import type {Options} from '../src/types.ts'
const xe:Options={source:'iosxe',target:'eos',confirmed:true}
const sample=(id:string)=>examples.find(c=>c.id===id)!.text
const simple=sample('S01'),complex=sample('C01')

test('all six operating systems are valid destinations for all 20 source profiles',()=>{
  const all=Object.keys(profiles).sort()
  assert.equal(all.length,6)
  assert.deepEqual(Object.keys(directions).sort(),all)
  for(const list of Object.values(directions))assert.deepEqual([...list].sort(),all)
  assert.equal(Object.values(profiles).reduce((n,p)=>n+p.models.length*p.versions.length,0),20)
})
test('same-OS migrations map a new port and still enforce the original export rules',()=>{
  const opts:Options={...xe,target:'iosxe',targetModel:'ISR 4331',targetVersion:'16.x',
    mapping:{'GigabitEthernet0/0/1':'GigabitEthernet0/0/0','GigabitEthernet0/0/2':'GigabitEthernet0/0/1'}}
  const r=convert(simple,opts)
  assert.ok(r.candidate,JSON.stringify(r.findings))
  assert.match(r.candidate,/interface GigabitEthernet0\/0\/0/)
  assert.equal(r.after.ports.find(p=>p.name==='GigabitEthernet0/0/1')?.shutdown,true)
  assert.equal(convert(simple,{...opts,confirmed:false}).candidate,null)
  assert.equal(convert(simple+'\nunknown-operation\n',opts).candidate,null)
  const ios=convert(simple,{...xe,target:'ios'})
  assert.ok(ios.candidate,JSON.stringify(ios.findings))
  assert.match(ios.candidate,/interface GigabitEthernet0\/\d+\s/)
})
test('review and confirmed S01 preserve a reversible source-to-output index',()=>{
  const draft=convert(simple,{source:'auto',target:'eos'})
  assert.equal(draft.status,'needs review',JSON.stringify(draft.findings))
  assert.equal(draft.candidate,null)
  const result=convert(simple,xe)
  assert.equal(result.status,'candidate ready for lab',JSON.stringify(result.findings))
  assert.equal(result.candidate,convert(simple.replaceAll('\n','\r\n'),xe).candidate)
  assert.equal(result.statements.length,simple.trimEnd().split('\n').length)
  assert.equal(result.output.map(o=>o.text).join('\n')+'\n',result.candidate)
  assert.match(result.candidate!,/ip route 0\.0\.0\.0\/0 192\.0\.2\.2/)
  assert(result.after.ports.find(p=>p.name==='Ethernet2')?.shutdown)
  for(const s of result.statements) for(const t of s.targets) assert(result.output[t-1].lines.includes(s.line))
  for(const [i,o] of result.output.entries())for(const n of o.lines)assert(result.statements[n-1].targets.includes(i+1))
  assert(result.statements.find(s=>s.text.includes('WAN handoff'))?.targets.length)
  const address=result.statements.find(s=>s.text.includes('192.0.2.1 255.255.255.252'))!
  assert.deepEqual(address.targets.map(t=>result.output[t-1].text.trim()),['ip address 192.0.2.1/30'])
  assert.equal(convert(simple,{...xe,fragment:true}).candidate,null)
})
test('overlapping ACL entries and peer policies survive together',()=>{
  const result=convert(complex,xe)
  assert(result.candidate,JSON.stringify(result.findings))
  assert.deepEqual(result.after.acls.map(x=>x.action),['permit','deny','permit'])
  assert.equal(result.after.ports.find(p=>p.name==='Ethernet2')?.aclIn,'CLIENT-IN')
  assert.equal(result.after.bgp?.peers[0].in,'TRANSIT-IN')
  assert.equal(result.after.bgp?.peers[0].out,'TRANSIT-OUT')
  assert.equal(result.after.prefixes.length,2)
  const outbound=result.statements.find(s=>s.text.trim().endsWith('route-map TRANSIT-OUT out'))!
  assert.deepEqual(outbound.targets.map(t=>result.output[t-1].text.trim()),['neighbor 192.0.2.2 route-map TRANSIT-OUT out'])
  const missing=convert(complex.replace(/^ip prefix-list TO-TRANSIT.*$/m,''),xe)
  assert.equal(missing.status,'blocked')
  assert.equal(missing.candidate,null)
  assert.deepEqual(missing.output,[])
})
test('a failed profile, unknown statement, secret, or collision cannot yield a clean candidate',()=>{
  for(const [raw,options] of [
    [simple,{...xe,target:'ios',targetVersion:'17.x'}],[simple,{...xe,targetModel:'unknown'}],
    [simple,{...xe,mapping:{'GigabitEthernet0/0/1':'Ethernet1','GigabitEthernet0/0/2':'Ethernet1'}}],
    [simple+'\nunsupported-command QA_CANARY\n',xe],
    [simple.replace('hostname EDGE-SIMPLE','username person secret QA_CANARY'),xe],
    [simple.replace('192.0.2.1','999.0.2.2'),xe],
    ['ip route 0.0.0.0 0.0.0.0 192.0.2.2',{...xe,source:'auto'}]
  ] as [string,Options][]){
    const result=convert(raw,options)
    assert.equal(result.status,'blocked')
    assert(!result.candidate)
    assert.equal(result.output.length,0)
    assert(!JSON.stringify(result).includes('QA_CANARY'))
  }
})
test('a double-tag handoff cannot be flattened to one VLAN',()=>{
  for(const id of ['C02','N01']){
    const r=convert(sample(id),xe)
    assert.equal(r.status,'blocked')
    assert.equal(r.candidate,null)
    assert.equal(r.before.ports.flatMap(p=>p.services).length,id==='N01'?2:1)
    assert(r.findings.some(f=>f.message.includes('310')))
  }
})
test('both dual stack target configurations use separate families',()=>{
  for(const target of ['iosxe','eos'] as const){
    const res=convert(sample('S02'),{source:'junos',target,confirmed:true})
    assert(res.candidate,JSON.stringify(res.findings))
    assert.deepEqual(res.after.routes.map(r=>r.nextHop).sort(),['192.0.2.6','2001:db8:10::2'])
  }
})
