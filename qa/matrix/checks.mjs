// Independent assertions for the routed profiles. The native reference reader
// handles basic fixtures. Scale cases use the generator's explicit ground truth.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { isIP } from 'node:net'
import { inspect } from '../conversion/inspect.mjs'
import { canExport } from '../../src/reports/index.ts'
import { checkInventory, nativeFacts } from './native.mjs'

export const hash = data => createHash('sha256').update(data).digest('hex')
export const lines = text => text.replace(/\r?\n$/, '').split(/\r?\n/)

// Known data ports for explicit map collision tests. The same maps also supply
// expected source names for the existing simple and dual-stack cases.
export const links = {
  iosxe:['GigabitEthernet0/0/1','GigabitEthernet0/0/2','Loopback0'],
  eos:['Ethernet1','Ethernet2','Loopback0'],
  ios:['GigabitEthernet0/1','GigabitEthernet0/2','Loopback0'],
  junos:['ge-0/0/0','ge-0/0/1','lo0'],
  nxos:['Ethernet1/1','Ethernet1/2','Loopback0'],
  frr:['eth1','eth2','lo']
}

export function expectedSmall(os, dual) {
  const [west,spare,loop] = links[os]
  const ports = [{name:west,description:'West handoff',shutdown:false,addresses:['192.0.2.1/30']}]
  const routes = [{prefix:'198.51.100.0/24',nextHop:'192.0.2.2'}]
  if (dual) {
    ports[0].addresses.push('2001:db8:1::1/64')
    ports.push({name:loop,addresses:['10.77.0.1/32'],shutdown:false},
      {name:spare,description:'Cold spare',addresses:[],shutdown:true})
    routes.push({prefix:'2001:db8:2::/64',nextHop:'2001:db8:1::2'})
  }
  return {hostname:'qa-edge',ports,routes,vrfs:[]}
}

export function counts(model) {
  return {
    ports:model.ports.length, shut:model.ports.filter(p=>p.shutdown).length,
    addresses:model.ports.reduce((n,p)=>n+p.addresses.length,0),
    vrfs:model.vrfs.length, routes:model.routes.length,
    ipv6Routes:model.routes.filter(r=>r.prefix.includes(':')).length,
    explicitDistances:model.routes.filter(r=>r.distance!=null).length
  }
}

// A compressed IPv6 address and its unabbreviated form designate one address.
function address(s) {
  const [ip,len] = s.split('/')
  assert.ok(isIP(ip),'Invalid address in converted model')
  return (isIP(ip)===6 ? new URL('http://['+ip+']/').hostname : ip)+(len===undefined?'':'/'+len)
}
function routes(list) {
  return list.map(r=>JSON.stringify([r.vrf??'',address(r.prefix),address(r.nextHop),r.distance??null])).sort()
}

export function prepareFacts(facts) {
  return {...facts, routeKeys:routes(facts.routes)}
}

function match(model, facts, rename) {
  const prefix=rename?'Output':'Input'
  assert.equal(model.hostname,facts.hostname,prefix+' hostname differs')
  assert.equal(model.ports.length,facts.ports.length,prefix+' interface count differs')
  assert.deepEqual(model.vrfs.map(v=>v.name).sort(),[...facts.vrfs].sort(),prefix+' routing tables differ')
  for (const p of facts.ports) {
    const target=rename ? rename.get(p.name.toLowerCase()) : p.name
    assert.ok(target,'Missing interface mapping')
    const got=model.ports.find(actual=>actual.name.toLowerCase()===target.toLowerCase())
    assert.ok(got,prefix+' missing interface '+target)
    assert.equal(got.kind,/^(?:lo|loopback)\d*$/i.test(p.name)?'loopback':'physical',prefix+' interface type differs')
    assert.equal(got.shutdown,p.shutdown,prefix+' admin state differs')
    assert.equal(got.description??'',p.description??'',prefix+' description differs')
    assert.equal(got.vrf??'',p.vrf??'',prefix+' interface VRF differs')
    assert.deepEqual(got.addresses.map(address).sort(),p.addresses.map(address).sort(),prefix+' interface addresses differ')
  }
  assert.equal(model.routes.length,facts.routes.length,prefix+' static route count differs')
  const actual=routes(model.routes)
  const index=actual.findIndex((route,i)=>route!==facts.routeKeys[i])
  if(index>=0)assert.fail(prefix+' route, next hop, VRF or distance differs at sorted index '+index+
    '. Expected '+facts.routeKeys[index]+', saw '+actual[index])
}

export function checkResult(r,entry,options) {
  for (const field of ['source','sourceModel','sourceVersion','target','targetModel','targetVersion','confirmed','fragment']) {
    assert.equal(r.options[field],options[field]??false,'Wrong profile or gate for '+field)
  }
  assert.equal(r.before.os,options.source,'Source dialect changed')
  assert.equal(r.after.os,options.target,'Target dialect changed')
  assert.equal(r.statements.length,entry.lineCount,'Missing source statements')
  assert.ok(r.statements.every((s,i)=>s.line===i+1),'Source numbering changed')
  const errors=r.findings.filter(f=>f.severity==='error')
  if(entry.gate) {
    assert.equal(r.candidate,null,'Gate produced a candidate')
    assert.equal(canExport(r),false,'Gate enabled export')
    assert.equal(r.status,entry.gate,'Incorrect gate state')
    if(entry.code)assert.ok(r.findings.some(f=>f.code===entry.code),'Missing '+entry.code+' diagnostic')
    if(entry.gate==='blocked'){
      assert.ok(errors.length,'No reason for blocking')
      assert.equal(r.output.length,0,'Blocked preview exposed')
      if(entry.badLine)assert.ok(errors.some(f=>f.lines.includes(entry.badLine)),'Unknown statement lost source location')
    } else {
      assert.equal(errors.length,0,'Review-only flow has a conversion error')
      assert.ok(r.output.length,'Review-only flow has no preview')
    }
    return
  }
  assert.equal(errors.length,0,'Conversion errors')
  assert.equal(r.status,'candidate ready for lab','Candidate unavailable')
  assert.ok(canExport(r),'Candidate export disabled')
  assert.equal(r.candidate,r.output.map(o=>o.text).join('\n')+'\n','Candidate and preview differ')
  assert.ok(r.statements.every(s=>!['unparsed','unsupported','withheld','needs input'].includes(s.status)),'Unresolved source statement')
  const rename=new Map(r.mappings.map(m=>[m.source.toLowerCase(),m.target]))
  checkInventory(options.targetModel,r.mappings)
  if(options.source===options.target&&options.sourceModel===options.targetModel){
    for(const {source,target} of r.mappings)assert.equal(target.toLowerCase(),source.toLowerCase(),'Same-model migration moved a native link')
  }
  assert.equal(rename.size,entry.facts.ports.length,'Missing or unexpected interface mappings')
  assert.equal(new Set([...rename.values()].map(n=>n.toLowerCase())).size,rename.size,'Overlapping mapped links')
  match(r.before,entry.facts)
  match(r.after,entry.facts,rename)
  if (entry.small) {
    // IOS and IOS XE both use dotted IPv4 masks in the independent reader.
    const dst=options.target==='ios'?'iosxe':options.target
    const ports=entry.facts.ports.map(p=>[
      rename.get(p.name.toLowerCase()),p.addresses,p.shutdown,p.description
    ])
    const expected={host:entry.facts.hostname,ports,routes:entry.facts.routes.map(r=>[r.prefix,r.nextHop])}
    inspect({dst,facts:expected},r.candidate)
  }else match(nativeFacts(r.candidate,options.target,entry.id),entry.facts,rename)
}
