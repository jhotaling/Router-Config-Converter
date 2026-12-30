import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { convert } from '../../engine.ts'
import { profiles } from '../../profiles.ts'
import type { OS } from '../../types.ts'

const nx=(raw:string, target:OS='nxos')=>convert(raw,{source:'nxos',target,confirmed:true})
const vrfs=['BLUE','GREEN'].flatMap((name,i)=>[
  'vrf context '+name,
  '  ip route 203.0.113.0/24 192.0.2.2 17',
  '  ip route 203.0.113.0/24 192.0.2.3 17',
  '  ip route 203.0.113.0/24 192.0.2.4 110',
  '  ipv6 route 2001:db8:2::/64 2001:db8:1::2 17',
  '  ipv6 route 2001:db8:2::/64 2001:db8:1::3 17',
  'interface Ethernet1/'+(i+1),'  no switchport','  vrf member '+name,
  '  ip address 192.0.2.1/24','  ipv6 address 2001:db8:1::1/64','  no shutdown'
]).join('\n')

test('both NX-OS release templates keep VRF isolation, dual-stack ECMP and backup paths',()=>{
  for (const sourceVersion of profiles.nxos.versions) for(const targetVersion of profiles.nxos.versions) {
    const result=convert(vrfs,{source:'nxos',target:'nxos',confirmed:true,sourceVersion,targetVersion})
    assert.ok(result.candidate,JSON.stringify(result.findings))
    assert.equal(result.after.routes.length,10)
    for (const name of ['BLUE','GREEN']) {
      const paths=result.after.routes.filter(r=>r.vrf===name)
      assert.deepEqual(paths.map(p=>[p.nextHop,p.distance]),[
        ['192.0.2.2',17],['192.0.2.3',17],['192.0.2.4',110],['2001:db8:1::2',17],['2001:db8:1::3',17]
      ])
    }
  }
  const bad=nx(vrfs.replace('  vrf member GREEN','  vrf member RED'))
  assert.equal(bad.candidate,null)
  assert.ok(bad.findings.some(f=>f.code==='VRF_UNDEFINED'))
})

test('all destination templates accept dual-stack NX-OS routed links with explicit static distances',()=>{
  const simple=[
    'hostname TRANSIT','interface Ethernet1/1','  no switchport','  description WAN',
    '  ip address 192.0.2.1/30','  ipv6 address 2001:db8:1::1/64','  no shutdown',
    'ip route 203.0.113.0/24 192.0.2.2 31','ipv6 route 2001:db8:2::/64 2001:db8:1::2 39'
  ].join('\n')
  for (const target of Object.keys(profiles) as OS[]) for (const targetVersion of profiles[target].versions) {
    const result=convert(simple,{source:'nxos',target,targetVersion,confirmed:true})
    assert.ok(result.candidate,target+' '+targetVersion+' '+JSON.stringify(result.findings))
    assert.deepEqual(result.after.routes.map(r=>r.distance).sort(),[31,39])
  }
})

test('mapped egress, Null0, tags, labels, and preferences stay bound to the correct path',()=>{
  const input=[
    'interface Ethernet1/5','  no switchport','  ip address 192.0.2.1/24','  ipv6 address 2001:db8:1::1/64','  no shutdown',
    'ip route 203.0.113.0/24 Ethernet 1/5 192.0.2.2 name WAN tag 75 101',
    'ipv6 route 2001:db8:2::/64 2001:db8:1::2 Ethernet1/5 name WAN2 tag 80 102','ip route 0.0.0.0/0 Null0 220'
  ].join('\n')
  const r=convert(input,{source:'nxos',target:'nxos',confirmed:true,mapping:{'Ethernet1/5':'Ethernet1/12'}})
  assert.ok(r.candidate,JSON.stringify(r.findings))
  assert.match(r.candidate,/ip route 203\.0\.113\.0\/24 Ethernet1\/12 192\.0\.2\.2 name WAN tag 75 101/)
  assert.match(r.candidate,/ipv6 route 2001:db8:2::\/64 2001:db8:1::2 Ethernet1\/12 name WAN2 tag 80 102/)
  assert.match(r.candidate,/ip route 0\.0\.0\.0\/0 Null0 220/)
  for (const invalid of ['Null0 192.0.2.3','Ethernet1/7 192.0.2.2','192.0.2.2 tag 4294967296','192.0.2.2 0']) {
    assert.equal(nx(input.replace('Null0 220',invalid)).candidate,null,invalid)
  }
})

const routing=[
  'feature ospf','router ospf 1','  router-id 10.1.1.1','  passive-interface default',
  'ip access-list LAN','  20 deny ip any any','  10 permit tcp 192.0.2.0 0.0.0.255 host 198.51.100.1 eq 443',
  'ip access-list RETURN','  permit udp any any eq 53','  deny ip any any',
  'interface Ethernet1/1','  no switchport','  no shutdown','  ip address 192.0.2.1/24',
  '  ip router ospf 1 area 0','  no ip ospf passive-interface','  ip access-group LAN in','  ip access-group RETURN out',
  'interface Ethernet1/2','  no switchport','  no shutdown','  ip address 198.51.100.1/24','  ip router ospf 1 area 10'
].join('\n')

test('ordered NX-OS router ACLs keep both directions and OSPF passive membership',()=>{
  for(const target of ['nxos','eos','iosxe','ios'] as const) {
    const r=nx(routing,target)
    assert.ok(r.candidate,target+' '+JSON.stringify(r.findings))
    assert.ok(r.candidate.indexOf('permit tcp')<r.candidate.indexOf('deny ip'))
    const [active,passive]=r.after.ports
    assert.deepEqual([active.aclIn,active.aclOut],['LAN','RETURN'])
    assert.equal(active.ospfArea,'0')
    assert.equal(!!active.passive,false)
    assert.equal(passive.ospfArea,'10')
    assert.equal(passive.passive,true)
    assert.equal(r.after.acls.find(a=>a.protocol==='tcp')?.src,'192.0.2.0/24')
  }
  for(const change of [
    ['feature ospf',''],['ospf 1 area 10','ospf 2 area 10'],['eq 443','range 443 444'],
    ['LAN in','MISSING in'],['0.0.0.255','0.255.0.255'],['10 permit','20 permit']
  ]) assert.equal(nx(routing.replace(change[0],change[1])).candidate,null,change[0])
})

test('ACL remarks reserve sequence IDs even when omitted from the target',()=>{
  const source=routing.replace('  20 deny ip any any\n  10 permit tcp','  40 remark reserve the slot\n  permit tcp')
    .replace('eq 443','eq 443\n  20 deny ip any any')
  const result=nx(source)
  assert.ok(result.candidate,JSON.stringify(result.findings))
  assert.deepEqual(result.after.acls.filter(a=>a.name==='LAN').map(a=>[a.seq,a.action]),[[20,'deny'],[50,'permit']])
  assert.doesNotMatch(result.candidate,/reserve the slot/)
  assert.equal(nx(source.replace('40 remark','20 remark')).candidate,null)
})

const bgp=[
  'feature bgp','ip prefix-list EXACT seq 5 permit 203.0.113.0/24',
  'ip prefix-list EXPORT seq 5 permit 198.51.100.0/24','route-map RECEIVE permit 10',
  '  match ip address prefix-list EXACT','  set local-preference 180','route-map RECEIVE deny 20',
  'route-map ADVERTISE permit 10','  match ip address prefix-list EXPORT','  set metric 50',
  'interface Ethernet1/1','  no switchport','  ip address 192.0.2.1/30','  no shutdown',
  'interface Ethernet1/2','  no switchport','  ip address 198.51.100.1/24','  no shutdown',
  'router bgp 65001','  router-id 192.0.2.1','  address-family ipv4 unicast',
  '    distance 19 199 220','    network 198.51.100.0/24','  neighbor 192.0.2.2',
  '    remote-as 65002','    address-family ipv4 unicast','      send-community both',
  '      route-map RECEIVE in','      route-map ADVERTISE out'
].join('\n')
test('NX-OS preserves scoped IPv4 BGP activation, policy direction, local preference and MED',()=>{
  const r=nx(bgp)
  assert.ok(r.candidate,JSON.stringify(r.findings))
  assert.ok(r.candidate.indexOf('ip prefix-list EXACT')<r.candidate.indexOf('route-map RECEIVE permit'))
  assert.match(r.candidate,/neighbor 192\.0\.2\.2 remote-as 65002\n    address-family ipv4 unicast\n      send-community both/)
  assert.deepEqual(r.after.bgp?.distance,[19,199,220])
  const peer=r.after.bgp!.peers[0]
  assert.deepEqual([peer.in,peer.out],['RECEIVE','ADVERTISE'])
  assert.equal(r.after.policies[0].localPref,180)
  assert.equal(r.after.policies[2].metric,50)
  assert.equal(nx(r.candidate).candidate,r.candidate)
  for(const change of [
    ['feature bgp',''],['ipv4 unicast','ipv6 unicast'],['send-community both','send-community large'],
    ['match ip address prefix-list EXACT','match ip address prefix-list MISSING'],
    ['route-map RECEIVE in','route-map MISSING in'],['    address-family ipv4 unicast',''],
    ['    remote-as 65002','    remote-as 0'],['distance 19','distance 0']
  ]) assert.equal(nx(bgp.replace(change[0],change[1])).candidate,null,change[0])
})

test('IOS XE C01 preserves BGP prefix limits and named ACLs in native Nexus syntax',()=>{
  const input=readFileSync(new URL('../../../test-pack/examples/C01-asr920-bgp-acl.cfg',import.meta.url),'utf8')
  const r=convert(input,{source:'iosxe',target:'nxos',confirmed:true})
  assert.ok(r.candidate,JSON.stringify(r.findings))
  assert.match(r.candidate,/distance 20 200 200/)
  assert.match(r.candidate,/ip access-group CLIENT-IN in/)
  assert.deepEqual(r.after.acls.map(a=>a.action),['permit','deny','permit'])
  assert.deepEqual(r.after.prefixes.map(a=>a.prefix),['203.0.113.0/24','198.51.100.0/24'])
  assert.equal(r.after.bgp?.peers[0].in,'TRANSIT-IN')
  assert.equal(r.after.bgp?.peers[0].out,'TRANSIT-OUT')
  assert.equal(nx(r.candidate,'iosxe').status,'candidate ready for lab')
})

test('X04 scales to hundreds of policy entries, X06 blocks unverified large-community propagation for each peer',()=>{
  const ios=readFileSync(new URL('../../../test-pack/examples/X04-iosxe-policy.cfg',import.meta.url),'utf8')
  const frr=readFileSync(new URL('../../../test-pack/examples/X06-frr-fabric.cfg',import.meta.url),'utf8')
  for(const targetVersion of profiles.nxos.versions) {
    const x04=convert(ios,{source:'iosxe',target:'nxos',targetVersion,confirmed:true})
    assert.ok(x04.candidate,JSON.stringify(x04.findings))
    assert.deepEqual([x04.after.routes.length,x04.after.acls.length,x04.after.prefixes.length,
      x04.after.policies.length,x04.after.bgp?.networks.length],[160,481,320,2,160])
    const x06=convert(frr,{source:'frr',target:'nxos',targetVersion,confirmed:true})
    assert.equal(x06.candidate,null)
    const blocked=x06.findings.filter(f=>f.code==='NX_BGP_NEIGHBOR'&&f.severity==='error')
    assert.deepEqual(blocked.map(f=>f.object),['192.0.2.2','192.0.2.6','192.0.2.10','192.0.2.14'])
    assert.ok(blocked.every(f=>f.lines.length>0&&f.message.includes('Large-community')))
  }
})
