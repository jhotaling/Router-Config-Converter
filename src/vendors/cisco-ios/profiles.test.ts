import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { convert } from '../../engine.ts'
import type { Options, OS } from '../../types.ts'

const fixture=(name:string)=>readFileSync(new URL('../../../test-pack/'+name,import.meta.url),'utf8')
const targets=['ios','iosxe'] as const
function ready(raw:string,source:Options['source'],target:OS,more:Partial<Options>={}) {
  const result=convert(raw,{source,target,confirmed:true,...more})
  assert.equal(result.status,'candidate ready for lab',JSON.stringify(result.findings.slice(0,4)))
  assert(result.candidate)
  return {...result,candidate:result.candidate}
}

test('IOSv preserves eligible source ports and maps the edge of its inventory',()=>{
  const raw=fixture('public-lab/L01-ios-static.cfg')
  const self=ready(raw,'ios','ios')
  assert.match(self.candidate,/^interface GigabitEthernet0\/1$/m)
  const changed=ready(raw,'ios','ios',{mapping:{'GigabitEthernet0/1':'GigabitEthernet0/15'}})
  assert.match(changed.candidate,/^interface GigabitEthernet0\/15$/m)
  assert.equal(changed.after.routes[0].nextHop,'10.1.11.2')
  const invalid=convert(raw,{source:'ios',target:'ios',confirmed:true,mapping:{'GigabitEthernet0/1':'GigabitEthernet0/16'}})
  assert.equal(invalid.status,'blocked')
  assert.equal(invalid.candidate,null)
})

test('Cisco profile detection consumes the UDI but withholds hardware identity and serial from audit and output',()=>{
  const raw=['version 17.6','hostname EDGE','license udi pid ASR-920-24SZ-IM sn FAKESERIAL999',
    'boot-start-marker','boot system bootflash:source-image.bin','boot-end-marker',
    'service timestamps log datetime msec','ip cef','interface Gi0/0/1',' ip address 192.0.2.1 255.255.255.252','end'].join('\n')
  const result=ready(raw,'auto','ios')
  assert.equal(result.detection.model,'ASR-920-24SZ-IM')
  assert.equal(result.detection.modelLine,3)
  assert.equal(result.statements[2].status,'intentionally omitted')
  assert.equal(result.statements[2].text,'[omitted]')
  assert(result.findings.some(f=>f.code==='OMITTED_SETTING'&&f.lines[0]===3))
  assert(!/FAKESERIAL999|source-image/.test(JSON.stringify(result)))
})

test('Cisco VRF route aliases, explicit egress, label, tag, discard and standard ACL survive both directions',()=>{
  const initial=['version 15.7','hostname BRANCH','ipv6 unicast-routing','vrf definition RED',
    ' address-family ipv4',' exit-address-family',' address-family ipv6',' exit-address-family',
    'int Gi0/1',' desc Transit',' vrf forwarding RED',' ip add 192.0.2.1 255.255.255.252',
    ' ipv6 addr 2001:db8:12::1/64',' no sh',' ip access-group 20 in',
    'access-list 20 permit 192.0.2.0 0.0.0.3','access-list 20 deny any',
    'ip route vrf RED 10.1.0.0 255.255.0.0 GigabitEthernet 0/1 192.0.2.2 200 name TEST tag 42',
    'ipv6 route vrf RED 2001:db8:42::/64 Gi0/1 2001:db8:12::2 120 tag 42 name V6',
    'ip route vrf RED 10.2.0.0 255.255.0.0 Null0 222','end'].join('\n')
  const xe=ready(initial,'ios','iosxe',{targetModel:'ISR 4331',mapping:{'GigabitEthernet0/1':'GigabitEthernet0/0/2'}})
  assert.match(xe.candidate,/^ip route vrf RED 10\.1\.0\.0 255\.255\.0\.0 GigabitEthernet0\/0\/2 192\.0\.2\.2 200 name TEST tag 42$/m)
  const ios=ready(xe.candidate,'iosxe','ios',{sourceModel:'ISR 4331',mapping:{'GigabitEthernet0/0/2':'GigabitEthernet0/7'}})
  for(const r of [xe,ios]){
    const p=r.after.ports[0]
    assert.equal(p.description,'Transit')
    assert.equal(p.aclIn,'20')
    assert.match(r.candidate,/^ip access-list standard 20$/m)
    assert.deepEqual(r.after.routes.map(v=>[v.vrf,v.nextHop,v.egress,v.label,v.tag,v.distance]),[
      ['RED','192.0.2.2',p.name,'TEST',42,200],
      ['RED','2001:db8:12::2',p.name,'V6',42,120],
      ['RED','','Null0',undefined,undefined,222]
    ])
  }
})

test('Cisco peer-group prefix-list filters become terminating route maps without collisions or policy loss',()=>{
  const raw=['interface Gi0/1',' ip address 192.0.2.1 255.255.255.252',
    'ip prefix-list ACCEPT seq 10 deny 10.0.0.0/8 le 32','ip prefix-list ACCEPT seq 20 permit 0.0.0.0/0 le 32',
    'ipv6 prefix-list IPv6-TEST seq 10 permit 2001:db8::/32 le 64',
    'route-map RS_PREFIX_1 deny 10','router bgp 64512',' neighbor EDGE peer-group',' neighbor EDGE remote-as 64513',
    ' neighbor EDGE prefix-list ACCEPT in',' neighbor 192.0.2.2 peer-group EDGE',' distance bgp 25 201 202','end'].join('\n')
  for(const target of targets){
    const r=ready(raw,'ios',target)
    const peer=r.after.bgp!.peers[0]
    assert.equal(peer.remoteAs,'64513')
    assert.equal(peer.in,'RS_PREFIX_2')
    assert.equal(r.after.policies.find(p=>p.name===peer.in)?.prefixList,'ACCEPT')
    assert.deepEqual(r.after.bgp!.distance,[25,201,202])
    assert.equal(r.after.prefixes.length,3)
    const missing=convert(raw.replace('prefix-list ACCEPT in','prefix-list ABSENT in'),{source:'ios',target,confirmed:true})
    assert.equal(missing.candidate,null)
    assert(missing.findings.some(f=>f.code==='PEER_POLICY_UNRESOLVED'))
  }
})

test('Cisco export refuses tracked routes and unresolvable static egress instead of changing failover',()=>{
  const base='interface Gi0/1\n ip address 192.0.2.1 255.255.255.252\nip route 10.0.0.0 255.0.0.0 '
  for(const suffix of ['192.0.2.2 track 8','Gi0/2 192.0.2.2','Null0 192.0.2.2','192.0.2.2 permanent','192.0.2.2 tag 4294967296']){
    const result=convert(base+suffix,{source:'ios',target:'iosxe',confirmed:true})
    assert.equal(result.status,'blocked')
    assert.equal(result.candidate,null)
    assert(result.findings.some(f=>f.severity==='error'&&f.lines.includes(3)))
  }
})

test('Cisco targets retain the lab spine peer count and preserve EOS path selection distance',()=>{
  for (const target of targets) {
    const r=ready(fixture('public-lab/L03-veos-spine.cfg'),'eos',target)
    assert.deepEqual(r.after.bgp!.distance,[200,200,200])
    assert.equal(r.after.bgp!.peers.length,5)
    assert.equal(r.after.bgp!.maximumPaths,4)
  }
})

test('Cisco enables VRF-only forwarding with an isolation warning and refuses conflicting default-table intent',()=>{
  const vrf=['vrf instance RED','no ip routing','no ipv6 unicast-routing',
    'ip routing vrf RED','ipv6 unicast-routing vrf RED','interface Ethernet1','   no switchport','   vrf RED',
    '   ip address 192.0.2.1/30','   ipv6 address 2001:db8:1::1/64',
    'ip route vrf RED 198.51.100.0/24 192.0.2.2','ipv6 route vrf RED 2001:db8:20::/64 2001:db8:1::2'].join('\n')
  for(const target of targets) {
    const r=ready(vrf,'eos',target)
    assert.equal(r.after.ipRouting,true)
    assert.equal(r.after.ipv6Routing,true)
    assert.deepEqual(r.findings.filter(f=>f.code==='IOS_VRF_FORWARDING').map(f=>f.primaryLine),[2,3])
    assert(r.after.ports.every(p=>p.vrf==='RED'))
    assert(r.after.routes.every(route=>route.vrf==='RED'))
    for(const extra of ['ip address 203.0.113.1/24','ipv6 address 2001:db8:2::1/64']){
      const conflict=convert(vrf+'\ninterface Ethernet2\n   no switchport\n   '+extra,{source:'eos',target,confirmed:true})
      assert.equal(conflict.candidate,null)
      assert(conflict.findings.some(f=>f.code==='IOS_VRF_FORWARDING'&&f.severity==='error'))
    }
  }
})

test('Cisco targets preserve branch and backup route tiers across the four large routed samples',()=>{
  const samples:[string,OS,number][]=[
    ['X01-iosxe-edge.cfg','iosxe',827],['X02-junos-regional.set','junos',816],
    ['X03-eos-core.cfg','eos',840],['X04-iosxe-policy.cfg','iosxe',160]
  ]
  for (const [name,source,count] of samples) for (const target of targets) {
    const r=ready(fixture('examples/'+name),source,target)
    assert.equal(r.after.routes.length,count)
    assert.equal(r.before.routes.length,count)
    if(name.startsWith('X02')) assert.deepEqual(r.after.vrfs.map(v=>v.name).sort(),['CLINIC','FREIGHT'])
    if(name.startsWith('X03')){
      assert.equal(r.after.routes.filter(route=>route.distance===180).length,280)
      assert.equal(r.after.routes.filter(route=>route.distance===undefined).length,560)
    }
    if(name.startsWith('X04')){
      assert.equal(r.after.bgp!.networks.length,160)
      assert.equal(r.after.bgp!.peers[0].out,'IX-OUT')
      assert.equal(r.after.acls.length,r.before.acls.length)
      assert.equal(r.after.acls.length,481)
    }
  }
})
