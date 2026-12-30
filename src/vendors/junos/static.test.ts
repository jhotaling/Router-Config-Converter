import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {convert} from '../../engine.ts'
import {profiles} from '../../profiles.ts'
import type {OS,Model} from '../../types.ts'

const link='set interfaces ge-0/0/0 unit 0 family inet address 192.0.2.1/29'
const route='set routing-options static route 198.51.100.0/24 '
const policy=[
  'set policy-options policy-statement LOAD term PATHS from protocol static',
  'set policy-options policy-statement LOAD term PATHS then load-balance per-packet',
  'set routing-options forwarding-table export LOAD'
].join('\n')
const input=(...paths:string[])=>[link,...paths.map(p=>route+p)].join('\n')
function accepted(text:string,source:OS,target:OS) {
  const r=convert(text,{source,target,confirmed:true})
  assert(r.candidate,JSON.stringify(r.findings.slice(0,3)))
  return r
}
const facts=(m:Model)=>m.routes.map(r=>[r.vrf,r.prefix,r.nextHop,r.distance,r.tag,r.egress].join('|')).sort()

test('Junos default forwarding stays single on same-OS migration. Other targets need a known load-sharing policy',()=>{
  const source=input('next-hop [ 192.0.2.2 192.0.2.3 ]')
  const same=accepted(source,'junos','junos')
  assert.equal(same.after.staticEcmp,'single')
  assert.doesNotMatch(same.candidate!,/forwarding-table export/)
  assert.deepEqual(same.after.routes.map(r=>r.nextHop),['192.0.2.2','192.0.2.3'])
  const cross=convert(source,{source:'junos',target:'eos',confirmed:true})
  assert.equal(cross.candidate,null)
  assert(cross.findings.some(f=>f.code==='STATIC_ECMP_MODE'))
  const explicit=accepted(source+'\n'+policy,'junos','eos')
  assert.equal(explicit.before.staticEcmp,'per-flow')
  assert.equal(explicit.after.routes.length,2)
})

test('Junos hierarchy resolves a multiline next-hop list, route-level preference and per-hop override',()=>{
  const tree=`
interfaces { ge-0/0/0 { unit 0 { family inet { address 192.0.2.1/29; } } } }
routing-options {
  static {
    route 198.51.100.0/24 {
      next-hop [
        192.0.2.2
        192.0.2.3
      ];
      qualified-next-hop 192.0.2.4 { preference 180; }
      preference 10;
      tag 300;
    }
  }
  forwarding-table { export BALANCE; }
}
policy-options {
  policy-statement BALANCE {
    term LOAD { from { protocol static; } then { load-balance per-flow; } }
  }
}`
  const r=accepted(tree,'junos','junos')
  assert.equal(r.after.staticEcmp,'per-flow')
  assert.deepEqual(r.after.routes.map(x=>[x.nextHop,x.distance,x.tag]),[
    ['192.0.2.2',10,300],['192.0.2.3',10,300],['192.0.2.4',180,300]
  ])
  assert.deepEqual(facts(r.before),facts(r.after))
  assert.match(r.candidate!,/qualified-next-hop 192\.0\.2\.4 preference 180/)
  assert.match(r.candidate!,/term STATIC from protocol static/)
})

test('Junos isolates IPv6 backups by instance and keeps tagged discard routes distinct',()=>{
  const raw=['RED','BLUE'].map((vrf,i)=>{
    const scope='set routing-instances '+vrf+' '
    const dest=scope+'routing-options rib '+vrf+'.inet6.0 static route 2001:db8:120::/48 '
    return [
      scope+'instance-type virtual-router',scope+'interface ge-0/0/'+i+'.0',
      'set interfaces ge-0/0/'+i+' unit 0 family inet6 address 2001:db8:10::1/64',
      dest+'next-hop 2001:db8:10::'+(i+2),
      dest+'qualified-next-hop 2001:db8:10::'+(i+4)+' preference '+(180+i),
      scope+'routing-options static route 203.0.113.0/24 discard',
      scope+'routing-options static route 203.0.113.0/24 preference 220',
      scope+'routing-options static route 203.0.113.0/24 tag '+(300+i)
    ].join('\n')
  }).join('\n')
  const r=accepted(raw,'junos','junos')
  assert.deepEqual(facts(r.before),facts(r.after))
  assert.deepEqual(r.after.routes.filter(p=>p.egress).map(p=>[p.vrf,p.egress,p.tag]),[['RED','Null0',300],['BLUE','Null0',301]])
  assert.match(r.candidate!,/RED\.inet6\.0 .*qualified-next-hop 2001:db8:10::4 preference 180/)
  assert.match(r.candidate!,/BLUE\.inet6\.0 .*qualified-next-hop 2001:db8:10::5 preference 181/)
  assert.doesNotMatch(r.candidate!,/forwarding-table export/)
})

test('Junos rejects unsafe ECMP and per-route qualifiers',()=>{
  for (const bad of [
    input('next-hop [ 192.0.2.2 192.0.2.3'),
    input('next-hop [ ]'),
    input('next-hop 192.0.2.2','qualified-next-hop 192.0.2.2 preference 180'),
    input('next-hop 192.0.2.2','qualified-next-hop 192.0.2.3 metric 1'),
    input('next-hop 192.0.2.2','discard'),input('reject'),
    input('next-hop 192.0.2.2','tag 123','tag 456'),
    input('preference 200'),input('qualified-next-hop 192.0.2.3 preference 255'),
    input('next-hop [ 192.0.2.2 192.0.2.3 ]')+'\n'+policy.replace('protocol static','protocol bgp'),
    input('next-hop 192.0.2.2')+'\n'+policy+'\nset policy-options policy-statement LOAD term PATHS then reject',
    input('next-hop 192.0.2.2')+'\nset routing-options forwarding-table export MISSING'
  ]) {
    const r=convert(bad,{source:'junos',target:'junos',confirmed:true})
    assert.equal(r.candidate,null,bad)
    assert(r.findings.some(f=>f.severity==='error' && f.code.startsWith('JUNOS_') && f.lines.length),bad)
  }
})

test('Explicit Junos tags, floating paths and discard survive all target dialects in both directions',()=>{
  const src=input('next-hop 192.0.2.2 tag 302','qualified-next-hop 192.0.2.3 preference 180')+
    '\nset routing-options static route 203.0.113.0/24 discard\nset routing-options static route 203.0.113.0/24 preference 215'
  for (const os of Object.keys(profiles) as OS[]) {
    const r=accepted(src,'junos',os)
    assert.deepEqual(facts(r.before),facts(r.after))
    const reverse=accepted(r.candidate!,os,'junos')
    assert.deepEqual(facts(reverse.after),facts(r.before))
    assert.match(reverse.candidate!,/203\.0\.113\.0\/24 discard/)
    assert.doesNotMatch(reverse.candidate!,/reject/)
  }
})

test('Junos warns on a cosmetic route name, preserves the numeric tag and blocks mixed tags',()=>{
  const source=['interface GigabitEthernet0/0/1',' ip address 192.0.2.1 255.255.255.248',
    'ip route 198.51.100.0 255.255.255.0 192.0.2.2 name IX tag 302'].join('\n')
  const r=accepted(source,'iosxe','junos')
  assert(r.findings.some(f=>f.code==='ROUTE_LABEL_OMITTED' && f.lines.includes(3)))
  assert.match(r.candidate!,/tag 302/)
  const mixed=convert(source+'\nip route 198.51.100.0 255.255.255.0 192.0.2.3 180 tag 303',
    {source:'iosxe',target:'junos',confirmed:true})
  assert.equal(mixed.candidate,null)
  assert(mixed.findings.some(f=>f.code==='JUNOS_TARGET' && f.lines.includes(3) && f.lines.includes(4)))
})

test('Junos differentiates disabled EOS default forwarding from an active dual-stack VRF',()=>{
  const raw=['no ip routing','no ipv6 unicast-routing','vrf instance BLUE',
    'ip routing vrf BLUE','ipv6 unicast-routing vrf BLUE','interface Ethernet1',
    '   no switchport','   vrf BLUE','   ip address 192.0.2.1/30','   ipv6 address 2001:db8:1::1/64',
    'ip route vrf BLUE 198.51.100.0/24 192.0.2.2','ipv6 route vrf BLUE 2001:db8:2::/64 2001:db8:1::2'].join('\n')
  const r=accepted(raw,'eos','junos')
  assert.equal(r.after.routes.length,2)
  assert(r.after.routes.every(route=>route.vrf==='BLUE'))
  assert.equal(r.after.ports[0].vrf,'BLUE')
  assert.deepEqual(r.findings.filter(f=>f.code==='OMITTED_SETTING').map(f=>f.primaryLine),[1,2])
  const off=convert(raw.replace('ip routing vrf','no ip routing vrf'),{source:'eos',target:'junos',confirmed:true})
  assert.equal(off.candidate,null)
  assert(off.findings.some(f=>f.code==='JUNOS_TARGET' && f.primaryLine===4))
})

test('X03 on Junos preserves each static path and qualified backup for all six OS targets',()=>{
  const raw=readFileSync(new URL('../../../test-pack/examples/X03-eos-core.cfg',import.meta.url),'utf8')
  const r=accepted(raw,'eos','junos')
  assert.equal(r.after.routes.length,840)
  assert.equal(r.after.staticEcmp,'per-flow')
  assert.equal((r.candidate!.match(/qualified-next-hop \S+ preference 180/g)??[]).length,280)
  assert.deepEqual(facts(r.before),facts(r.after))
  for (const target of Object.keys(profiles) as OS[]) {
    const back=accepted(r.candidate!,'junos',target)
    assert.deepEqual(facts(back.after),facts(r.before),target)
  }
})
