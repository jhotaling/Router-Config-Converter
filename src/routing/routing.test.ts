import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { convert } from '../engine.ts'
import type { Model, Finding, OS, Statement } from '../types.ts'
import { emptyModel, getPort } from '../common.ts'
import { address, prefix, prefixKey, areaNumber } from './ip.ts'
import { compareRouting, validateRouting } from './index.ts'

function issues(m: Model, target: OS='eos') {
  const findings: Finding[]=[]
  validateRouting(m,{source:m.os,target},findings)
  return findings.filter(f => f.severity === 'error')
}
function differences(before:Model, after:Model) {
  const findings:Finding[]=[]
  compareRouting(before,after,findings)
  return findings.map(f => f.code)
}
function edge() {
  const m = emptyModel('iosxe')
  const p = getPort(m,'GigabitEthernet0/0/1',4)
  p.addresses=['192.0.2.1/30','2001:db8:10::1/64']
  m.ipv6Routing=true
  m.routes=[
    {prefix:'0.0.0.0/0',nextHop:'192.0.2.2',lines:[9]},
    {prefix:'2001:db8:20::/64',nextHop:'2001:db8:10::2',lines:[10]},
  ]
  return m
}
function policy() {
  const m = edge()
  m.ports[0].aclIn='LAN'
  m.acls=[
    {name:'LAN',seq:10,src:'any',dst:'203.0.113.10/32',protocol:'tcp',port:'443',action:'permit',lines:[20]},
    {name:'LAN',seq:20,src:'any',dst:'any',protocol:'ip',action:'deny',lines:[21]},
  ]
  m.prefixes=[{name:'TO-TRANSIT',seq:10,action:'permit',prefix:'192.0.2.0/30',lines:[25]}]
  m.policies=[{name:'TRANSIT-OUT',seq:10,action:'permit',prefixList:'TO-TRANSIT',lines:[28]}]
  m.bgp={asn:'65010',routerId:'192.0.2.1',networks:['192.0.2.0/30'],maximumPaths:4,
    peers:[{ip:'192.0.2.2',remoteAs:'65020',community:'extended',out:'TRANSIT-OUT',lines:[31]}],lines:[30]}
  return m
}

test('address parsing accepts compressed IPv6 and rejects invalid notation', () => {
  assert.equal(prefixKey('2001:DB8::a/64'),prefixKey('2001:db8:0:0:0:0:0:000a/64'))
  assert.equal(prefixKey('::ffff:192.0.2.1/128'),prefixKey('::ffff:c000:201/128'))
  assert.equal(prefix('::/0')?.last,2n**128n-1n)
  assert.equal(prefix('0.0.0.0/0')?.last,2n**32n-1n)
  assert.equal(areaNumber('0.0.0.10'),10)
  for (const bad of ['1:2:3:4::5:6:7:8','::1::','::1:','1:2','fe80::1%eth0','0a.1.1.1','01.2.3.4','256.0.0.1']) assert.equal(address(bad),undefined,bad)
  for (const bad of ['::1//64','::/129','1.1.1.1/-1','0.0.0.0/33','192.0.2.1']) assert.equal(prefix(bad),undefined,bad)
})

test('table and family specific next-hop checks, including /31 and /127', () => {
  const m=edge()
  assert.deepEqual(issues(m),[])
  m.ports[0].addresses=['192.0.2.0/31','2001:db8:10::/127']
  m.routes[0].nextHop='192.0.2.1'
  m.routes[1].nextHop='2001:db8:10::1'
  assert.deepEqual(issues(m),[])
  m.routes[0].nextHop='192.0.2.0'
  m.routes[1].nextHop='192.0.2.1'
  assert.deepEqual(issues(m).map(f=>f.code),['NEXT_HOP_LOCAL','NEXT_HOP_FAMILY'])
  m.ports[0].shutdown=true
  m.routes[0].nextHop='192.0.2.1'
  assert.equal(issues(m)[0].code,'NEXT_HOP_UNRESOLVED')
})

test('VRFs allow overlapping addresses only across independent tables', () => {
  const m=edge()
  const p=getPort(m,'GigabitEthernet0/0/2',7)
  p.addresses=['192.0.2.2/31']
  assert(issues(m).some(f=>f.code==='ADDRESS_OVERLAP'))
  p.vrf='blue'
  assert.equal(issues(m)[0].code,'VRF_UNDEFINED')
  m.vrfs.push({name:'blue',lines:[1]})
  assert.deepEqual(issues(m),[])
  const t=structuredClone(m)
  t.routes[1].vrf='blue'
  assert.equal(issues(t)[0].code,'NEXT_HOP_UNRESOLVED')
  t.ports[1].vrf=undefined
  assert.deepEqual(new Set(differences(m,t)),new Set(['COMPARE_STATIC_ROUTE','COMPARE_VRF_BINDING']))
})

test('missing prefix-list findings identify the dependent policy and BGP peer', () => {
  const m=policy()
  assert.deepEqual(issues(m),[])
  m.prefixes=[]
  const f=issues(m).find(f=>f.code==='PEER_POLICY_UNRESOLVED')!
  assert.match(f.message,/192\.0\.2\.2.*TRANSIT-OUT.*TO-TRANSIT/)
  assert.deepEqual(f.lines,[28,31])
})

test('malformed policy and ACL values block conversion', () => {
  const m=policy()
  m.bgp!.peers[0].updateSource='Loopback99'
  m.prefixes[0].ge=28
  m.acls[1].seq=10
  m.acls[0].port='70000'
  m.ports[0].aclOut='NO-SUCH-ACL'
  assert.deepEqual(new Set(issues(m).map(f=>f.code)),new Set(['BGP_UPDATE_SOURCE','PREFIX_RANGE','RULE_ID','ACL_PORT','ACL_UNDEFINED']))
})

test('ACL comparison tolerates renumbering and catches changed order and attachment', () => {
  const m=policy(), t=structuredClone(m)
  t.acls[0].seq=1
  t.acls[1].src='0.0.0.0/0'
  t.prefixes[0].seq=2
  t.bgp!.peers[0].group='inherited'
  assert.deepEqual(differences(m,t),[])
  t.acls[0].seq=30
  t.ports[0].aclIn=undefined
  t.ports[0].aclOut='LAN'
  assert.deepEqual(new Set(differences(m,t)),new Set(['COMPARE_ACL','COMPARE_ACL_BINDING']))
})

test('BGP peer, origin, policy, attribute and prefix expansion cannot pass unnoticed', () => {
  const m=policy(), t=structuredClone(m)
  t.bgp!.peers[0].community='both'
  t.bgp!.networks.push('0.0.0.0/0')
  t.policies[0].metric=110
  t.prefixes[0].le=32
  assert.deepEqual(new Set(differences(m,t)),new Set(['COMPARE_BGP','COMPARE_BGP_PEER','COMPARE_PREFIX_LIST','COMPARE_POLICY']))
})

test('effective OSPF membership across local process IDs and area formats', () => {
  const m=edge()
  m.ospf={process:'17',networks:[{prefix:'192.0.2.0/24',area:'12'}],lines:[14]}
  assert.deepEqual(issues(m),[])
  assert.equal(m.ports[0].ospfArea,'12')
  const t=structuredClone(m)
  t.ospf={...t.ospf!,process:'1',networks:[]}
  t.ports[0].ospfArea='0.0.0.12'
  assert.deepEqual(differences(m,t),[])
  t.ports[0].passive=true
  assert.deepEqual(differences(m,t),['COMPARE_OSPF_INTERFACE'])
  m.ospf.networks.push({prefix:'192.0.2.0/30',area:'13'})
  assert(issues(m).some(f=>f.code==='OSPF_CONFLICT'))
})

test('fail closed when forwarding prerequisites and destination prefixes are invalid', () => {
  const m=edge()
  m.os='eos'
  m.ipv6Routing=false
  m.routes[0].prefix='192.0.2.1/24'
  assert.deepEqual(new Set(issues(m,'iosxe').map(f=>f.code)),new Set(['IP_FORWARDING','IPV6_FORWARDING','ROUTE_PREFIX']))
})

test('connected-only migration may not accidentally enable inter-subnet forwarding', () => {
  const m=edge()
  m.routes=[]
  m.os='eos'
  m.ipv6Routing=undefined
  getPort(m,'Ethernet2',5).addresses=['203.0.113.1/24','2001:db8:20::1/64']
  assert.deepEqual(issues(m,'iosxe').map(f=>f.code),['IP_FORWARDING','IPV6_FORWARDING'])
  m.os='iosxe'
  assert.deepEqual(issues(m,'eos').map(f=>f.code),['IPV6_FORWARDING'])
  m.os='eos'
  m.vrfs=[{name:'BLUE',lines:[1]}]
  for (const p of m.ports) p.vrf='BLUE'
  assert.deepEqual(issues(m,'nxos'),[])
})

test('a defined IPv6 prefix list cannot satisfy an IPv4 route map', () => {
  const m=policy()
  m.prefixes[0].prefix='2001:db8::/32'
  assert.deepEqual(issues(m).map(f=>f.code),['POLICY_AF'])
})

test('unrelated passive defaults do not change effective OSPF membership', () => {
  const m=edge()
  m.ospf={process:'1',networks:[{prefix:'192.0.2.0/30',area:'0'}],lines:[12]}
  const unrelated=getPort(m,'Ethernet2',5)
  unrelated.addresses=['203.0.113.1/24']
  unrelated.passive=true
  const t=structuredClone(m)
  t.ports[1].passive=false
  assert.deepEqual(differences(m,t),[])
})

test('large repeated invalid prefix blocks yield bounded findings', () => {
  const m=edge()
  m.ports[0].lines=Array.from({length:2000},(_,i)=>i+2)
  m.ports[0].addresses=m.ports[0].lines.map(()=> '192.0.2.1/30')
  const errors=issues(m)
  assert(errors.length<1000)
  assert(errors.some(f=>f.code==='ROUTING_LIMIT'))
  assert(errors.every(f=>f.lines.length<=128))
})

test('outgoing interface is mandatory for IPv6 link-local next hops', () => {
  const m=edge()
  m.ports[0].addresses.push('fe80::1/64')
  m.routes[1].nextHop='fe80::2'
  assert.deepEqual(issues(m).map(f=>f.code),['NEXT_HOP_SCOPE'])
})

test('duplicate emitted sequence numbers and unmatched OSPF selectors are unsafe', () => {
  const m=policy()
  m.ospf={process:'1',networks:[{prefix:'192.0.2.0/30',area:'0'}],lines:[12]}
  const t=structuredClone(m)
  t.acls[1].seq=t.acls[0].seq
  t.ospf!.networks.push({prefix:'203.0.113.0/24',area:'1'})
  assert.deepEqual(differences(m,t),['TARGET_RULE_ID','TARGET_OSPF_NO_MATCH'])
})

function sourceRows(...commands:string[]):Statement[] {
  return commands.map((text,i)=>({line:i+1,text,status:'transformed',reason:'',targets:[]}))
}

test('L02 each inherited iBGP neighbor points to its own membership, not the shared remote AS', () => {
  const raw=readFileSync(new URL('../../test-pack/public-lab/L02-ios-border.cfg',import.meta.url),'utf8')
  const result=convert(raw,{source:'ios',target:'eos',confirmed:true})
  const notes=result.findings.filter(f=>f.code==='BGP_REACHABILITY')
  assert.deepEqual(notes.map(f=>f.primaryLine),[41,43])
  assert.deepEqual(notes.map(f=>f.lines),[[41],[43]])
})

test('peer-specific failures distinguish the group membership, inherited AS and update source', () => {
  const m=policy()
  const peer=m.bgp!.peers[0]
  Object.assign(peer,{lines:[1,2,3,4,5],group:'EDGE',remoteAs:'0',updateSource:'Loopback9'})
  m.ports[0].shutdown=true
  const rows=sourceRows('neighbor EDGE peer-group','neighbor EDGE remote-as 0',
    'neighbor 192.0.2.2 peer-group EDGE','neighbor 192.0.2.2 update-source Loopback9','neighbor 192.0.2.2 activate')
  const findings:Finding[]=[]
  validateRouting(m,{source:'iosxe',target:'eos'},findings,rows)
  assert.equal(findings.find(f=>f.code==='BGP_LINK')?.primaryLine,3)
  assert.equal(findings.find(f=>f.code==='BGP_REMOTE_AS')?.primaryLine,2)
  assert.equal(findings.find(f=>f.code==='BGP_UPDATE_SOURCE')?.primaryLine,4)
  const target=structuredClone(m)
  target.bgp!.peers[0].community='both'
  rows[4].text='neighbor 192.0.2.2 send-community extended'
  const drift:Finding[]=[]
  compareRouting(m,target,drift,[],rows)
  assert.equal(drift.find(f=>f.code==='COMPARE_BGP_PEER')?.primaryLine,5)
})

test('dangling filter references identify exact commands, preserving the dependency chain', () => {
  const m=policy()
  m.prefixes=[]
  m.policies[0].lines=[1,2,3]
  m.bgp!.peers[0].lines=[4,5,6]
  m.ports[0].lines=[7,8,9,10]
  m.ports[0].aclOut='MISSING'
  const rows=sourceRows('route-map TRANSIT-OUT permit 10',' match ip address prefix-list TO-TRANSIT',
    ' set metric 10',' neighbor 192.0.2.2 remote-as 65020',' neighbor 192.0.2.2 activate',
    ' neighbor 192.0.2.2 route-map TRANSIT-OUT out','interface Ethernet1',' ip address 192.0.2.1/30',
    ' ip access-group LAN in',' ip access-group MISSING out')
  const findings:Finding[]=[]
  validateRouting(m,{source:'iosxe',target:'eos'},findings,rows)
  const peer=findings.find(f=>f.code==='PEER_POLICY_UNRESOLVED')!
  assert.deepEqual(peer.lines,[2,6])
  assert.equal(peer.primaryLine,6)
  assert.deepEqual(findings.find(f=>f.code==='PREFIX_LIST_UNDEFINED')?.lines,[2])
  assert.deepEqual(findings.find(f=>f.code==='ACL_UNDEFINED')?.lines,[10])
})

test('invalid network, forwarding state and address conflicts use exact source commands', () => {
  const m=policy()
  m.ports[0].lines=[1,2,3]
  const p=getPort(m,'Ethernet2',4)
  p.addresses=['192.0.2.2/30']
  p.lines=[4,5,6]
  m.bgp!.lines=[7,8,9,10]
  m.bgp!.networks.push('198.51.100.9/24')
  m.ipRouting=false
  m.routes[0].lines=[11]
  const rows=sourceRows('interface Ethernet1',' ip address 192.0.2.1/30',' ipv6 address 2001:db8:10::1/64',
    'interface Ethernet2',' description Switch',' ip address 192.0.2.2/30','router bgp 65010',
    ' network 192.0.2.0/30',' network 198.51.100.9/24',' neighbor 192.0.2.2 activate',
    'ip route 0.0.0.0/0 192.0.2.2','no ip routing')
  const findings:Finding[]=[]
  validateRouting(m,{source:'iosxe',target:'eos'},findings,rows)
  assert.deepEqual(findings.find(f=>f.code==='ADDRESS_OVERLAP')?.lines,[2,6])
  assert.deepEqual(findings.find(f=>f.code==='BGP_NETWORK')?.lines,[9])
  assert.equal(findings.find(f=>f.code==='IP_FORWARDING')?.primaryLine,12)
})

test('target validation and changed ACL facts map generated commands to original lines', () => {
  const m=policy()
  m.acls[0].lines=[2,3]
  m.acls[1].lines=[2,4]
  const t=structuredClone(m)
  t.acls[0].lines=[1,2]
  t.acls[1].lines=[1,3]
  t.acls[1].seq=t.acls[0].seq
  t.acls[1].action='permit'
  const rows=sourceRows('hostname EDGE','ip access-list extended LAN',' 10 permit tcp any host 203.0.113.10 eq 443',' 20 deny ip any any')
  const output=[{text:'ip access-list LAN',lines:[2],reason:''},
    {text:' 10 permit tcp any host 203.0.113.10 eq 443',lines:[2,3],reason:''},
    {text:' 10 permit ip any any',lines:[2,4],reason:''}]
  const findings:Finding[]=[]
  compareRouting(m,t,findings,output,rows)
  assert.deepEqual(findings.map(f=>f.code),['TARGET_RULE_ID','COMPARE_ACL'])
  for (const finding of findings) {
    assert.equal(finding.primaryLine,4)
    assert.deepEqual(finding.lines,[4])
    assert.deepEqual(finding.targetLines,[3])
  }
})
