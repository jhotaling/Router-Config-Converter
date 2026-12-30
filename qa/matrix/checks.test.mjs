// Keep the candidate and preview in sync for these mutations. The production
// model stays untouched, so only an independent native check can catch them.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { convert } from '../../src/engine.ts'
import { prepareFacts, checkResult, lines } from './checks.mjs'
import { checkInventory } from './native.mjs'

const file=path=>readFileSync(new URL('../../test-pack/'+path,import.meta.url),'utf8')
const facts=JSON.parse(file('scale/expected.json'))
function sample(id,target,targetModel,targetVersion) {
  const f=facts[id]
  const input=file('examples/'+f.file)
  const options={
    source:f.source,sourceModel:f.sourceModel,sourceVersion:f.sourceVersion,
    target,targetModel,targetVersion,confirmed:true
  }
  const entry={id,lineCount:lines(input).length,facts:prepareFacts(f)}
  const r=convert(input,options)
  checkResult(r,entry,options)
  return (from,to,reason)=>{
    const candidate=r.candidate.replace(from,to)
    assert.notEqual(candidate,r.candidate,'No fault was injected')
    const output=lines(candidate).map(text=>({text}))
    assert.throws(()=>checkResult({...r,candidate,output},entry,options),reason)
  }
}

test('matrix rejects a changed next hop, moved loopback and re-enabled spare',()=>{
  const inject=sample('X01','eos','7020SR-24C2','4.x')
  inject('0.0.0.0/0 192.0.2.254','0.0.0.0/0 192.0.2.253',/route, next hop/)
  inject('interface Loopback0','interface Loopback2',/missing interface/)
  inject(/^(\s*)shutdown$/m,'$1no shutdown',/admin state/)
})
test('matrix catches cross-VRF route and binding changes at constant counts',()=>{
  const inject=sample('X02','iosxe','ASR-920-24SZ-IM','17.x')
  inject('route vrf CLINIC ','route vrf FREIGHT ',/route, next hop/)
  inject('vrf forwarding CLINIC','vrf forwarding FREIGHT',/interface VRF/)
})
test('matrix catches a reprioritized qualified path and a detached load-balancing term',()=>{
  const inject=sample('X03','junos','vMX','22.x')
  inject('preference 180','preference 179',/route, next hop/)
  inject('forwarding-table export ','forwarding-table export DECOY-',/must select static/)
})
test('matrix rejects a physical link outside the selected model',()=>{
  const mappings=[{source:'Ethernet1',target:'GigabitEthernet0/0/5'}]
  checkInventory('ASR-920-24SZ-IM',mappings)
  assert.throws(()=>checkInventory('ISR 4331',mappings),/Invalid ISR/)
})
