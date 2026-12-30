import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {convert} from '../../engine.ts'
import type {OS,Model} from '../../types.ts'

const configuration=`
interfaces {
  ge-0/0/0 {
    unit 0 {
      family inet {
        address 192.0.2.1/30;
        filter { input TRANSIT; output EGRESS; }
      }
    }
  }
}
firewall { family inet {
  filter TRANSIT {
    term Z { from {
      source-address { 198.51.100.0/24; }
      destination-address { 203.0.113.5/32; }
      protocol tcp;
      destination-port 443;
    } then accept; }
    term A { from { destination-address 203.0.113.0/24; } then discard; }
    term OTHER { then accept; }
  }
  filter EGRESS {
    term X { from { protocol udp; destination-port 123; } then accept; }
  }
} }`

const actions=(m:Model,name:string)=>m.acls.filter(a=>a.name===name).map(a=>[a.action,a.protocol,a.src,a.dst,a.port])

for (const target of ['iosxe','ios','eos','junos'] as OS[]) {
  test('Junos term order, header scopes, direction and protocol predicates via '+target,()=>{
    const r=convert(configuration,{source:'junos',target,confirmed:true})
    assert(r.candidate,JSON.stringify(r.findings.slice(0,2)))
    for (const model of [r.before,r.after]) {
      assert.equal(model.ports[0].aclIn,'TRANSIT')
      assert.equal(model.ports[0].aclOut,'EGRESS')
      assert.deepEqual(actions(model,'TRANSIT'),[
        ['permit','tcp','198.51.100.0/24','203.0.113.5/32','443'],
        ['deny','ip','any','203.0.113.0/24',undefined],
        ['permit','ip','any','any',undefined]
      ])
      assert.deepEqual(actions(model,'EGRESS'),[['permit','udp','any','any','123']])
    }
  })
}

test('Junos blocks unsupported predicates, responses, ambiguous terms and dangling bindings',()=>{
  for (const bad of [
    configuration.replace('then discard','then reject'),
    configuration.replace('input TRANSIT','input UNRESOLVED'),
    configuration.replace('protocol tcp;', 'protocol tcp; protocol udp;'),
    configuration.replace('protocol tcp;', ''),
    configuration.replace('destination-port 443;', 'destination-port [ 443 8443 ];'),
    configuration.replace('source-address { 198.51.100.0/24; }','source-address { 198.51.100.0/24; 198.51.101.0/24; }'),
    configuration.replace('then accept;', 'then { count USE; accept; }'),
    configuration.replace('ge-0/0/0','lo0')
  ]) {
    const r=convert(bad,{source:'junos',target:'eos',confirmed:true})
    assert.equal(r.candidate,null)
    assert(r.findings.some(f=>f.severity==='error' && /^(?:JUNOS_|ACL_)/.test(f.code)))
  }
})

test('X04 ACL-only scope preserves all 481 rules. Full policy remains blocked at the BGP dependencies',()=>{
  const raw=readFileSync(new URL('../../../test-pack/examples/X04-iosxe-policy.cfg',import.meta.url),'utf8')
  const partial=raw.split('ip prefix-list ')[0]
  const r=convert(partial,{source:'iosxe',target:'junos',confirmed:true})
  assert(r.candidate)
  assert.equal(r.after.acls.length,481)
  assert.equal(r.after.routes.length,160)
  assert.deepEqual(actions(r.after,'BRANCH-IN'),actions(r.before,'BRANCH-IN'))
  assert.match(r.candidate,/unit 0 family inet filter input BRANCH-IN/)
  assert.match(r.candidate,/term T10 from destination-port 443/)
  assert.match(r.candidate,/term T30 then discard/)
  const back=convert(r.candidate,{source:'junos',target:'iosxe',confirmed:true})
  assert(back.candidate)
  assert.deepEqual(actions(back.after,'BRANCH-IN'),actions(r.before,'BRANCH-IN'))
  const full=convert(raw,{source:'iosxe',target:'junos',confirmed:true})
  assert.equal(full.candidate,null)
  const issues=full.findings.filter(f=>f.code==='JUNOS_TARGET')
  assert(issues.some(f=>f.message.includes('origination') && f.lines.length===160))
  assert(issues.some(f=>f.message.includes('communities')))
  assert(!issues.some(f=>f.message.includes('filter')))
})
