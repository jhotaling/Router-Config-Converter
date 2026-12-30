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

function denseFrr(){
 const lines=['frr version 10.2.1_git','frr defaults traditional','hostname edge-frr','vrf BLUE','exit-vrf','interface lo',' ip address 10.254.0.1/32',' ipv6 address 2001:db8:ffff::1/128','exit']
 for(const n of [0,1,2,3]){
   const i=n===3?0:n
   lines.push('interface eth'+n+(n===3?' vrf BLUE':''),' description Circuit '+n,' ip address 192.0.2.'+(4*i+1)+'/30',' ipv6 address 2001:db8:'+String(i+1)+'::1/64',' no shutdown','exit')
 }
 for(let n=0;n<110;n++) {
   const subnet='10.10.'+n+'.0/24'
   const v6='2001:db8:'+(0x1000+n).toString(16)+'::/48'
   lines.push('ip route '+subnet+' 192.0.2.2','ip route '+subnet+' 192.0.2.6','ip route '+subnet+' 192.0.2.10 210',
     'ipv6 route '+v6+' 2001:db8:1::2','ipv6 route '+v6+' 2001:db8:2::2','ipv6 route '+v6+' 2001:db8:3::2 210',
     'ip route '+subnet+' 192.0.2.2 vrf BLUE 190','ipv6 route '+v6+' 2001:db8:1::2 190 vrf BLUE')
 }
 return lines.join('\n')
}

const sameFrr=(raw:string)=>convert(raw,{source:'frr',target:'frr',confirmed:true})
const paths=(routes:Result['before']['routes'])=>routes.map(r=>[r.vrf??'global',r.prefix,r.nextHop,r.distance??1].join('|')).sort()
test('880 static paths remain associated with their VRF, IP family, ECMP members and floating backup on all six adapters',()=>{
  const raw=denseFrr()
  const expected:string[]=[]
  for (let n=0;n<110;n++) {
    for (const [dst,nh1,nh2,nh3] of [
      ['10.10.'+n+'.0/24','192.0.2.2','192.0.2.6','192.0.2.10'],
      ['2001:db8:'+(0x1000+n).toString(16)+'::/48','2001:db8:1::2','2001:db8:2::2','2001:db8:3::2']
    ]) {
      expected.push('global|'+dst+'|'+nh1+'|1','global|'+dst+'|'+nh2+'|1','global|'+dst+'|'+nh3+'|210','BLUE|'+dst+'|'+nh1+'|190')
    }
  }
  expected.sort()
  for (const target of ['ios','iosxe','nxos','eos','junos','frr'] as const) {
    const migrated=convert(raw,{source:'frr',target,confirmed:true})
    const rendered=candidate(migrated)
    assert.deepEqual(paths(migrated.before.routes),expected)
    assert.deepEqual(paths(migrated.after.routes),expected)
    const reverse=convert(rendered,{source:target,target:'frr',confirmed:true})
    const recovered=candidate(reverse)
    assert.deepEqual(paths(reverse.after.routes),expected)
    assert.equal(recovered.split('\n').filter(l=>/^(ip|ipv6) route /.test(l)).length,880)
    assert.ok(recovered.includes('ip route 10.10.109.0/24 192.0.2.2 190 vrf BLUE'))
    assert.ok(recovered.includes('ipv6 route 2001:db8:106d::/48 2001:db8:3::2 210'))
    if (target==='frr') assert.equal(recovered,rendered)
  }
})

test('FRR route attributes retain a constrained egress, dotted mask, tag and scoped distance',()=>{
  const raw=[
    'frr defaults datacenter','vrf BLUE',' ip route 198.51.100.0 255.255.255.0 192.0.2.2 eth1 180 tag 44','exit-vrf',
    'int eth1 vrf BLUE',' ip address 192.0.2.1/30',' ipv6 address 2001:db8:1::1/64','exit',
    'ipv6 route 2001:db8:2::/64 2001:db8:1::2 eth1 vrf BLUE tag 4294967295 204'
  ].join('\n')
  const cfg=candidate(convert(raw,{source:'frr',target:'frr',confirmed:true,mapping:{eth1:'eth3'}}))
  assert.match(cfg,/^frr defaults datacenter/m)
  assert.ok(cfg.includes('ip route 198.51.100.0/24 192.0.2.2 eth3 tag 44 180 vrf BLUE'))
  assert.ok(cfg.includes('ipv6 route 2001:db8:2::/64 2001:db8:1::2 eth3 tag 4294967295 204 vrf BLUE'))
  assert.equal(candidate(sameFrr(cfg)),cfg)
  blocked(sameFrr(raw.replace('tag 44','tag 0')),'FRR_ROUTE_TAG')
  blocked(sameFrr(raw.replace('255.255.255.0','255.0.255.0')),'FRR_ROUTE_MASK')
  blocked(sameFrr(raw.replace('vrf BLUE tag 4294967295 204','120 vrf BLUE 204')),'FRR_ROUTE_DISTANCE')
  blocked(sameFrr(raw.replace('eth1 180','hiddenToken 180')),'FRR_ROUTE_EGRESS')
  assert.doesNotMatch(JSON.stringify(sameFrr(raw.replace('eth1 180','hiddenToken 180'))),/hiddenToken/)
  blocked(sameFrr(raw.replace('180 tag 44','label 200')),'UNPARSED')
})

test('FRR silent drops survive the round trip but a reject route cannot be silently translated',()=>{
  const raw=frr+'\nip route 10.0.0.0/8 blackhole tag 19 199\nipv6 route 2001:db8:4::/64 Null0 210'
  const cfg=candidate(sameFrr(raw))
  assert.ok(cfg.includes('ip route 10.0.0.0/8 Null0 tag 19 199'))
  assert.ok(cfg.includes('ipv6 route 2001:db8:4::/64 Null0 210'))
  blocked(sameFrr(raw.replace('blackhole','reject')),'FRR_ROUTE_ATTRIBUTES')
  blocked(sameFrr(raw.replace('blackhole','192.0.2.2 nexthop-vrf BAD')),'FRR_ROUTE_ATTRIBUTES')
})

test('FRR static names are never turned into MPLS labels',()=>{
  const raw='hostname C1\ninterface GigabitEthernet0/0/1\n ip address 192.0.2.1 255.255.255.252\n!\nip route 198.51.100.0 255.255.255.0 GigabitEthernet0/0/1 192.0.2.2 190 name Demo tag 30'
  const result=convert(raw,{source:'iosxe',target:'frr',confirmed:true})
  const cfg=candidate(result)
  assert.match(cfg,/ip route 198\.51\.100\.0\/24 192\.0\.2\.2 eth\d+ tag 30 190/)
  assert.doesNotMatch(cfg,/label|Demo/)
  assert.deepEqual(result.findings.filter(f=>f.code==='ROUTE_LABEL_OMITTED').map(f=>f.lines),[[5]])
})

test('FRR prefix bounds work in either order and IPv6 prefix lists stay IPv6',()=>{
  const source=frr+'\nip prefix-list LAB seq 10 permit 10.0.0.0/8 le 32 ge 24\nipv6 prefix-list LAB6 seq 20 deny any'
  const cfg=candidate(sameFrr(source))
  assert.ok(cfg.includes('ip prefix-list LAB seq 10 permit 10.0.0.0/8 ge 24 le 32'))
  assert.ok(cfg.includes('ipv6 prefix-list LAB6 seq 20 deny ::/0 le 128'))
  blocked(sameFrr(source.replace('le 32 ge 24','ge 22 le 32 ge 24')),'FRR_PREFIX_RANGE')
  blocked(sameFrr(source.replace('deny any','deny 0.0.0.0/0')),'FRR_PREFIX_FAMILY')
})

test('OSPF passive defaults, per-port exceptions and unresolved members are kept distinct',()=>{
  const source=frr+'\nrouter ospf\n passive-interface default\n no passive-interface eth1\n network 192.0.2.0/30 area 0\n network 203.0.113.1/32 area 1\nexit'
  const result=sameFrr(source)
  candidate(result)
  assert.equal(result.after.ports.find(p=>p.name==='lo')!.passive,true)
  assert.equal(!!result.after.ports.find(p=>p.name==='eth1')!.passive,false)
  blocked(sameFrr(source.replace('no passive-interface eth1','no passive-interface eth9')),'FRR_OSPF_PASSIVE')
})

test('BGP retains administrative distances and scales source references across 1000 origins',()=>{
  const source=frr+'\nrouter bgp 65001\n bgp router-id 203.0.113.1\n address-family ipv4 unicast\n  distance bgp 25 190 198\n'+
    Array.from({length:1000},(_,n)=>'  network 10.'+Math.floor(n/256)+'.'+(n%256)+'.0/24').join('\n')+
    '\n exit-address-family\nexit'
  const result=sameFrr(source)
  const cfg=candidate(result)
  assert.ok(cfg.includes('  distance bgp 25 190 198'))
  assert.equal(result.after.bgp?.networks.length,1000)
  const stmt='  network 10.2.7.0/24'
  assert.deepEqual(result.output.find(o=>o.text===stmt)?.lines,[source.split('\n').indexOf(stmt)+1])
  const fromEos=candidate(toFrr(eos+'\nrouter bgp 65001\n   neighbor 192.0.2.2 remote-as 65002'))
  assert.ok(fromEos.includes('  distance bgp 200 200 200'))
  blocked(sameFrr(source.replace('25 190 198','0 190 198')),'FRR_BGP_DISTANCE')
})
