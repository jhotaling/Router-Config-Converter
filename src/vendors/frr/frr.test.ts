import {test} from 'node:test'
import assert from 'node:assert/strict'
import {convert} from '../../engine.ts'
import type {Result} from '../../types.ts'
const toEos=(raw:string)=>convert(raw,{source:'frr',target:'eos',confirmed:true})
const toFrr=(raw:string)=>convert(raw,{source:'eos',target:'frr',confirmed:true})
function candidate(result:Result) {
  assert.equal(result.status,'candidate ready for lab',JSON.stringify(result.findings))
  assert.ok(result.candidate)
  return result.candidate
}
function blocked(result:Result,code:string) {
  assert.equal(result.status,'blocked')
  assert.equal(result.candidate,null)
  assert.ok(result.findings.some(f=>f.code===code),JSON.stringify(result.findings))
}
const frr=[
  'frr version 10.2','frr defaults traditional','hostname transit-linux','service integrated-vtysh-config',
  'interface lo',' ip address 203.0.113.1/32','exit',
  'interface eth1',' description Lab transit',' ip address 192.0.2.1/30',' ipv6 address 2001:db8:1::1/64','exit',
  'interface eth2',' shutdown','exit',
  'ip route 198.51.100.0/24 192.0.2.2','ipv6 route 2001:db8:2::/64 2001:db8:1::2'
].join('\n')
const eos=[
  'hostname transit-switch','ip routing','ipv6 unicast-routing',
  'interface Loopback0','   ip address 203.0.113.1/32',
  'interface Ethernet1','   description Lab transit','   no switchport',
  '   ip address 192.0.2.1/30','   ipv6 address 2001:db8:1::1/64',
  'interface Ethernet2','   no switchport','   shutdown',
  'ip route 198.51.100.0/24 192.0.2.2','ipv6 route 2001:db8:2::/64 2001:db8:1::2'
].join('\n')
const peer=[
  'ip prefix-list ORIGIN seq 5 deny 198.51.100.0/24 ge 25 le 32',
  'ip prefix-list ORIGIN seq 10 permit 198.51.100.0/24',
  'route-map EXPORT permit 10',' match ip address prefix-list ORIGIN','exit',
  'router bgp 65001',' bgp router-id 203.0.113.1',' no bgp default ipv4-unicast',
  ' neighbor TRANSIT peer-group',' neighbor TRANSIT remote-as 65002',
  ' neighbor 192.0.2.2 peer-group TRANSIT',' address-family ipv4 unicast',
  '  neighbor TRANSIT activate','  neighbor TRANSIT route-map EXPORT out',
  '  network 198.51.100.0/24',' exit-address-family','exit'
].join('\n')

test('FRR integrated config to EOS preserves dual stack, loopback, descriptions and shutdown',()=>{
  const result=toEos(frr)
  const cfg=candidate(result)
  for (const line of ['interface Loopback0','description Lab transit','ip address 192.0.2.1/30','ipv6 address 2001:db8:1::1/64','ipv6 unicast-routing','ip route 198.51.100.0/24 192.0.2.2','ipv6 route 2001:db8:2::/64 2001:db8:1::2']) assert.ok(cfg.includes(line))
  assert.match(cfg,/interface Ethernet2\n\s+shutdown/)
  assert.ok(result.findings.some(f=>f.code==='FRR_HOST_STATE'))
  assert.equal(candidate(toEos(frr)),cfg)
})
test('EOS to FRR emits only FRR syntax with Linux preflight kept outside the candidate',()=>{
  const result=toFrr(eos)
  const cfg=candidate(result)
  assert.match(cfg,/interface lo\n ip address 203\.0\.113\.1\/32/)
  assert.match(cfg,/interface eth\d+\n description Lab transit\n ip address 192\.0\.2\.1\/30\n ipv6 address 2001:db8:1::1\/64/)
  assert.match(cfg,/interface eth\d+\n shutdown/)
  assert.ok(cfg.includes('ipv6 route 2001:db8:2::/64 2001:db8:1::2'))
  assert.ok(!/Linux|sysctl|switchport|^ip routing/m.test(cfg))
  assert.ok(result.findings.some(f=>f.code==='FRR_HOST_PREREQUISITES'&&f.message.includes('staticd')))
})
test('FRR traditional BGP retains denied more specifics, accepted aggregate and a blocked missing direction',()=>{
  const result=toEos(frr+'\n'+peer)
  const cfg=candidate(result)
  assert.match(cfg,/seq 5 deny 198\.51\.100\.0\/24 ge 25 le 32\n +seq 10 permit 198\.51\.100\.0\/24/)
  for (const statement of ['neighbor 192.0.2.2 remote-as 65002','neighbor 192.0.2.2 route-map EXPORT out','neighbor 192.0.2.2 route-map RS_FRR_DENY in','route-map RS_FRR_DENY deny 10','network 198.51.100.0/24']) assert.ok(cfg.includes(statement))
  assert.equal(result.after.bgp?.peers[0].community,'all')
  assert.ok(result.findings.some(f=>f.code==='FRR_POLICY_DEFAULT'))
})
test('FRR datacenter defaults and explicit overrides do not invent a filter',()=>{
  for (const source of [(frr+'\n'+peer).replace('traditional','datacenter'),frr+'\n'+peer.replace('router bgp 65001','router bgp 65001\n no bgp ebgp-requires-policy')]) {
    assert.doesNotMatch(candidate(toEos(source)),/RS_FRR_DENY/)
  }
})
test('EOS communities are restricted explicitly against FRR defaults for every supported set',()=>{
  for (const [line,state] of [['',''],[' send-community extended','extended'],[' send-community standard','standard'],[' send-community standard extended','both'],[' send-community','all']]) {
    const result=toFrr(eos+'\nrouter bgp 65001\n   neighbor 192.0.2.2 remote-as 65002'+(line?'\n   neighbor 192.0.2.2'+line:''))
    const cfg=candidate(result)
    assert.equal(result.after.bgp!.peers[0].community??'',state)
    assert.ok(cfg.includes('no bgp ebgp-requires-policy'))
    if (!state) assert.ok(cfg.includes('no neighbor 192.0.2.2 send-community all'))
  }
})
test('VRF-specific static routes retain their Linux routing context in both directions',()=>{
  const source='frr defaults traditional\nvrf BLUE\nexit-vrf\ninterface eth1 vrf BLUE\n ip address 192.0.2.1/30\nexit\nip route 198.51.100.0/24 192.0.2.2 vrf BLUE'
  const cfg=candidate(toEos(source))
  assert.ok(cfg.includes('ip route vrf BLUE 198.51.100.0/24 192.0.2.2'))
  const back=candidate(toFrr(cfg))
  assert.match(back,/interface eth\d+ vrf BLUE/)
  assert.ok(back.includes('ip route 198.51.100.0/24 192.0.2.2 vrf BLUE'))
})
test('OSPF selectors become FRR interface areas without mixing command styles',()=>{
  const cfg=candidate(toFrr(eos+'\nrouter ospf 10\n   router-id 203.0.113.1\n   network 192.0.2.0/30 area 0'))
  assert.ok(cfg.includes('ip ospf area 0'))
  assert.doesNotMatch(cfg,/network 192\.0\.2\.0/)
  blocked(toEos(frr.replace(' description Lab transit',' ip ospf area 0')+'\nrouter ospf\n network 192.0.2.0/30 area 0'),'FRR_OSPF_MIX')
})
test('No implicit activation, undefined routes, unknown AFs or secret exposure',()=>{
  blocked(toEos(frr+'\n'+peer.replace('  neighbor TRANSIT activate\n','')),'FRR_PEER_INACTIVE')
  blocked(toEos(frr+'\n'+peer.replace('address-family ipv4','address-family ipv6')),'FRR_AF')
  blocked(toEos(frr+'\n'+peer.replace('remote-as 65002','remote-as external')),'FRR_PEER')
  const unresolved=toEos(frr+'\n'+peer.replace('route-map EXPORT out','route-map RS_FRR_DENY out'))
  assert.equal(unresolved.candidate,null)
  assert.equal(unresolved.before.bgp!.peers[0].in,'RS_FRR_DENY_1')
  const secret=toEos(frr+'\n'+peer.replace(' neighbor TRANSIT peer-group',' neighbor TRANSIT password superFakeSecret_DoNotExport\n neighbor TRANSIT peer-group'))
  blocked(secret,'CREDENTIAL')
  assert.ok(!JSON.stringify(secret).includes('superFakeSecret_DoNotExport'))
})
test('Switch ACLs and Linux-host-only settings cannot disappear in export',()=>{
  blocked(toFrr(eos.replace('   description Lab transit','   ip access-group STOP in')+'\nip access-list STOP\n   10 deny ip any any'),'FRR_PACKET_FILTER')
  blocked(toFrr(eos.replace('   description Lab transit','   mtu 9000')),'FRR_PHYSICAL')
  blocked(toEos(frr+'\nno ip forwarding'),'FRR_FORWARDING_OFF')
})
test('FRR blockers identify field lines without implicating adjacent descriptions or addresses',()=>{
  const source=[
    'ip routing','interface Ethernet1','   description mtu 9000','   no switchport',
    '   ip address 192.0.2.1/30','   mtu 9000','   ip access-group STOP in',
    'ip access-list STOP','   10 deny ip any any'
  ].join('\n')
  const result=toFrr(source)
  for(const [code,line] of [['FRR_PHYSICAL',6],['FRR_ACL_BINDING',7],['FRR_PACKET_FILTER',8]] as const) {
    const issue=result.findings.find(f=>f.code===code)
    assert.deepEqual(issue?.lines,[line])
    assert.equal(issue?.primaryLine,line)
  }
  assert.equal(result.statements[2].status,'withheld')
  assert.equal(result.statements[4].status,'withheld')
  const disabled=toEos('frr defaults traditional\nno ip forwarding\ninterface eth1\n ip address 192.0.2.1/30')
  assert.deepEqual(disabled.findings.find(f=>f.code==='FRR_FORWARDING_OFF')?.lines,[2])
})
