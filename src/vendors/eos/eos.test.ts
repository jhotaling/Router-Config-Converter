import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {emptyModel} from '../../common.ts'
import {prepare} from '../../import/index.ts'
import type {Finding,Model} from '../../types.ts'
import {parse,render} from './index.ts'

function read(raw:string) {
  const {lines,findings}=prepare(raw),model=emptyModel('eos')
  const missing=new Set(lines.filter(l=>!l.skip).map(l=>l.n))
  const omitted:number[]=[]
  parse({model,lines,os:'eos',
    mark:n=>{missing.delete(n)},omit:(n,_reason,kind)=>{missing.delete(n);if(kind==='setting')omitted.push(n)},
    issue:(n,code,message,severity='error')=>{
      findings.push({severity,code,message,lines:[n]})
      missing.delete(n)
    }})
  const errors=findings.filter(f=>f.severity==='error').map(f=>f.code)
  return {model,missing:[...missing],errors,findings,omitted}
}
function clean(raw:string) {
  const a=read(raw)
  assert.deepEqual(a.errors,[])
  assert.deepEqual(a.missing,[])
  return a.model
}
function write(m:Model) {
  const out:string[]=[],findings:Finding[]=[]
  render(m,(s,lines,reason)=>{
    assert.ok(lines.length||reason)
    assert.doesNotMatch(s,/[\n\r]/)
    out.push(s)
  },{source:'iosxe',target:'eos',confirmed:true},findings)
  assert.deepEqual(findings.filter(f=>f.severity==='error'),[])
  return out.join('\n')
}
function stable(s:string) {
  const first=write(clean(s))
  const m=clean(first)
  assert.equal(write(m),first)
  return m
}

test('public vEOS spine retains all five peers, path count, route origins and community types',()=>{
  const raw=readFileSync(new URL('../../../test-pack/public-lab/L03-veos-spine.cfg',import.meta.url),'utf8')
  const m=stable(raw)
  assert.equal(m.ports.filter(p=>p.mode==='routed').length,5)
  assert.deepEqual(m.bgp?.peers.map(p=>p.remoteAs),['65001','65001','65002','65002','65100'])
  assert.equal(m.bgp?.peers.filter(p=>p.community==='extended').length,5)
  assert.equal(m.bgp?.maximumPaths,4)
  assert.deepEqual(m.bgp?.networks,['1.1.1.1/32','192.168.123.1/32'])
  assert.deepEqual(read(raw.replace('ecmp 4','ecmp 2')).errors,['EOS_ECMP'])
})
test('EOS creates routing prerequisites, keeps VRF assignment before addresses, and retains both families',()=>{
  const input=[
    'hostname LEAF', 'vrf instance BLUE','ip routing vrf BLUE','ipv6 unicast-routing vrf BLUE',
    'interface Ethernet1','   no switchport','   vrf BLUE','   ip address 192.0.2.1/30','   ipv6 address 2001:db8::1/64',
    'interface Ethernet2','   no switchport','   shutdown',
    'ip route vrf BLUE 198.51.100.0/24 192.0.2.2 8','ipv6 route vrf BLUE 2001:db8:1::/64 2001:db8::2'
  ].join('\n')
  const m=stable(input),raw=write(m)
  assert.equal(m.ports[1].shutdown,true)
  assert.ok(raw.indexOf('   vrf BLUE')<raw.indexOf('ip address 192.0.2.1'))
  assert.equal(m.routes[0].distance,8)
  assert.ok(m.routes.every(r=>r.vrf==='BLUE'))
  assert.equal(m.routes[1].nextHop,'2001:db8::2')
  assert.deepEqual(read(input.replace('ipv6 unicast-routing vrf BLUE','')).errors,['EOS_VRF_ROUTING','EOS_VRF_ROUTING'])
})
test('EOS preserves ordered ACL, exact filter, peer-group inheritance and OSPF area',()=>{
  const input=[
    'ip routing','ip access-list CLIENT','   20 deny ip any any',
    '   10 permit tcp 198.51.100.0/24 host 203.0.113.10 eq https',
    'ip prefix-list PL seq 10 permit 203.0.113.0/24','route-map IN permit 10',
    '   match ip address prefix-list PL','   set local-preference 115',
    'interface Ethernet4','   no switchport','   ip address 192.0.2.1/30','   ip access-group CLIENT in',
    'router ospf 1','   network 192.0.2.0 0.0.0.3 area 0','   passive-interface Ethernet4',
    'router bgp 65000','   neighbor TRANSIT peer group','   neighbor TRANSIT remote-as 65001',
    '   neighbor TRANSIT route-map IN in','   neighbor 192.0.2.2 peer group TRANSIT',
    '   neighbor 192.0.2.2 send-community standard extended'
  ].join('\n')
  const m=stable(input)
  assert.equal(m.ports[0].aclIn,'CLIENT')
  assert.deepEqual(m.acls.map(r=>[r.seq,r.action]),[[10,'permit'],[20,'deny']])
  assert.equal(m.acls[0].dst,'203.0.113.10/32')
  assert.equal(m.acls[0].port,'443')
  assert.equal(m.policies[0].prefixList,'PL')
  assert.equal(m.policies[0].localPref,115)
  assert.equal(m.prefixes[0].le,undefined)
  assert.equal(m.bgp?.peers[0].remoteAs,'65001')
  assert.equal(m.bgp?.peers[0].in,'IN')
  assert.equal(m.bgp?.peers[0].community,'both')
  assert.deepEqual(m.ospf?.networks,[{prefix:'192.0.2.0/30',area:'0'}])
  assert.equal(m.ports[0].passive,true)
})
test('EOS VLANs, bounded LACP trunk, access and routed SVI',()=>{
  const raw=['ip routing','vlan 10,20','vlan 20','   name Blue',
    'interface Port-Channel10','   switchport mode trunk','   switchport trunk native vlan 10',
    '   switchport trunk allowed vlan 10,20-22','   switchport trunk allowed vlan remove 21-22',
    'interface Ethernet1','   channel-group 10 mode active','interface Ethernet2','   channel-group 10 mode active',
    'interface Ethernet3','   switchport access vlan 20',
    'interface Vlan20','   ip address 192.0.2.1/24'].join('\n')
  const m=stable(raw)
  assert.deepEqual(m.vlans.map(v=>v.id),[10,20])
  assert.deepEqual(m.ports[0].allowed,[10,20])
  assert.equal(m.ports[0].native,10)
  assert.equal(m.ports.filter(p=>p.bundle===10&&p.lacp==='active').length,2)
  assert.equal(m.ports[3].mode,'access')
  assert.equal(m.ports[4].kind,'svi')
  assert.deepEqual(read(raw.replace('vlan 10,20-22','vlan add 10,20-22')).errors,['EOS_TRUNK_BASE','EOS_TRUNK_BASE','EOS_OPEN_TRUNK'])
})
test('EOS leaves unknown subcommands for the blocking audit and diagnoses static mismatches',()=>{
  const unknown=read('interface Ethernet1\n   no switchport\n   unexpected setting')
  assert.deepEqual(unknown.missing,[3])
  assert.deepEqual(read('interface Ethernet1\n   ip address 192.0.2.2/30').errors,['EOS_SWITCHED_IP'])
  assert.deepEqual(read('router bgp 65000\n   neighbor 192.0.2.2 peer group MISSING').errors,['EOS_PEER_GROUP'])
  assert.deepEqual(read('router bgp 65000\n   neighbor 192.0.2.2 send-community large').errors,['EOS_LARGE_COMMUNITY'])
  assert.deepEqual(read('ip access-list DOWNSTREAM').errors,['EOS_EMPTY_FILTER'])
  assert.deepEqual(read('ip prefix-list OUT').errors,['EOS_EMPTY_FILTER'])
  assert.deepEqual(read('vlan 10-3').errors,['EOS_VLAN_RANGE'])
  assert.deepEqual(read('interface Ethernet1\n   switchport mode trunk').errors,['EOS_OPEN_TRUNK'])
})
test('EOS diagnostics identify the failing leaf within the correct source block',()=>{
  const input=['interface Ethernet1','   description WAN','   ip address 192.0.2.1/30',
    'interface Ethernet2','   description Tagged','   switchport mode trunk',
    'router bgp 65000','   neighbor 192.0.2.2 remote-as 65001','   neighbor 192.0.2.2 peer group MISSING'].join('\n')
  assert.deepEqual(read(input).findings.map(f=>[f.code,f.lines]),[
    ['EOS_SWITCHED_IP',[3]],['EOS_OPEN_TRUNK',[6]],['EOS_PEER_GROUP',[9]]
  ])
})
test('EOS omitted settings and replacement primary do not erase a secondary address',()=>{
  const r=read(['switchport default mode routed','interface Ethernet3','   ip address 192.0.2.1/30',
    '   ip address 198.51.100.1/24 secondary','   ip address 192.0.2.5/30','end'].join('\n'))
  assert.deepEqual(r.omitted,[1,3])
  assert.deepEqual(r.model.ports[0].addresses,['192.0.2.5/30','198.51.100.1/24'])
  assert.deepEqual(r.model.ports[0].lines,[2,4,5])
  assert.equal(r.model.ports[0].mode,'routed')
})
test('real L02 media and speed warnings point to independent commands, never the ACL or address',()=>{
  const raw=readFileSync(new URL('../../../test-pack/public-lab/L02-ios-border.cfg',import.meta.url),'utf8')
  const m=emptyModel('ios')
  m.ports.push({name:'Ethernet1',kind:'physical',lines:[14,15,16,17,18,19],mode:'routed',
    shutdown:false,addresses:['10.12.11.2/24'],media:'gbic',speed:'1000',services:[]})
  const findings:Finding[]=[],refs:number[]=[]
  render(m,(_s,lines)=>refs.push(...lines),{source:'ios',target:'eos'},findings,prepare(raw).lines)
  assert.deepEqual(findings.map(f=>[f.code,f.primaryLine,f.lines]),[['EOS_MEDIA',18,[18]],['EOS_SPEED',19,[19]]])
  assert.ok(refs.includes(15))
  assert.ok(!refs.includes(18)&&!refs.includes(19))
})
