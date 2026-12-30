import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyModel, getPort } from '../common.ts'
import type { Model, OS, Finding } from '../types.ts'
import { compareRouting, validateRouting } from './index.ts'
import { bgpDistance } from './preferences.ts'

function validate(m:Model,target:OS) {
  const result:Finding[]=[]
  validateRouting(m,{source:m.os,target},result)
  return result.filter(f=>f.severity==='error').map(f=>f.code)
}
function compare(m:Model,t:Model,findings:Finding[]=[]) {
  compareRouting(m,t,findings)
  return findings.filter(f=>f.severity==='error').map(f=>f.code)
}
function edge(os:OS='iosxe') {
  const m=emptyModel(os)
  m.ipRouting=m.ipv6Routing=true
  getPort(m,'Transit',3).addresses=['192.0.2.1/29','2001:db8:1::1/64']
  m.routes=[{prefix:'203.0.113.0/24',nextHop:'192.0.2.2',lines:[4]},
    {prefix:'203.0.113.0/24',nextHop:'192.0.2.3',distance:180,lines:[5]}]
  return m
}

test('all 36 model pairs preserve 880 interleaved VRF paths, equal-cost tiers and floating backups',()=>{
  const systems:OS[]=['ios','iosxe','eos','junos','nxos','frr']
  const m=emptyModel('ios')
  m.ipRouting=m.ipv6Routing=true
  for (const vrf of ['RED','BLUE']) {
    m.vrfs.push({name:vrf,ipRouting:true,ipv6Routing:true,lines:[1]})
    const p=getPort(m,vrf+'-Transit',2)
    p.vrf=vrf
    p.addresses=['192.0.2.1/29','2001:db8:1::1/64']
    for (let i=0;i<110;i++) for (const v6 of [true,false]) for(const hop of [2,3]) {
      const prefix=v6?'2001:db8:'+(i+10).toString(16)+'::/48':'10.1.'+i+'.0/24'
      const nextHop=(v6?'2001:db8:1::':'192.0.2.')+hop
      m.routes.push({vrf,prefix,nextHop,lines:[m.routes.length+3],distance:hop===3 && i%2 ? 180 : undefined})
    }
  }
  const t=structuredClone(m)
  t.routes.reverse()
  assert.equal(t.routes.length,880)
  for (const from of systems) for (const to of systems) {
    m.os=from
    t.os=to
    m.staticEcmp=from==='junos'?'per-flow':undefined
    t.staticEcmp=to==='junos'?'per-flow':undefined
    assert.deepEqual(validate(m,to),[],from+' to '+to)
    assert.deepEqual(compare(m,t),[],from+' to '+to)
  }
})

test('static preferences block rank changes near an implicit default in either direction',()=>{
  for(const os of ['junos','ios'] as const) {
    const m=edge(os)
    const target=os==='junos'?'ios':'junos'
    m.staticEcmp='per-flow'
    for (const distance of [1,2,3,4,5,6,180,254]) {
      m.routes[1].distance=distance
      assert.deepEqual(validate(m,target),distance<=5?['MULTIPATH_PREFERENCE']:[])
      assert.deepEqual(validate(m,os),[])
    }
    m.routes[0].distance=1
    m.routes[1].distance=5
    assert.deepEqual(validate(m,target),[])
    m.routes[1].distance=255
    assert.deepEqual(validate(m,target),['ROUTE_DISTANCE'])
  }
})

test('static path associations, FIB mode and shared ECMP tags survive reordering',()=>{
  const m=edge('eos')
  m.routes[1].distance=undefined
  m.routes[0].tag=10
  assert.deepEqual(validate(m,'iosxe'),['STATIC_ECMP_TAG'])
  m.routes[1].tag=10
  assert.deepEqual(validate(m,'junos'),[])
  const t=structuredClone(m)
  t.os='junos'
  t.routes.reverse()
  t.staticEcmp='single'
  assert.deepEqual(compare(m,t),['COMPARE_STATIC_ECMP'])
  assert.deepEqual(validate(t,'eos'),['STATIC_ECMP_MODE'])
  t.staticEcmp='per-flow'
  assert.deepEqual(compare(m,t),[])
  t.routes[0].tag=11
  assert.deepEqual(compare(m,t),['COMPARE_STATIC_ROUTE'])
  t.routes[0].tag=10
  t.routes[0].distance=180
  assert.deepEqual(compare(m,t),['COMPARE_STATIC_ROUTE'])
})

test('egress must resolve to the actual interface and VRF, discard cannot acquire a gateway',()=>{
  const m=edge()
  m.routes[0].egress='Transit'
  m.routes[1]={prefix:'10.12.0.0/16',egress:'Null0',nextHop:'',tag:100,lines:[5]}
  assert.deepEqual(validate(m,'ios'),[])
  const other=getPort(m,'Other',9)
  other.addresses=['198.51.100.1/30']
  m.routes[0].egress='Other'
  assert.deepEqual(validate(m,'ios'),['NEXT_HOP_UNRESOLVED'])
  m.routes[0].nextHop=''
  assert.deepEqual(validate(m,'ios'),[])
  m.vrfs=[{name:'BLUE',lines:[1]}]
  other.vrf='BLUE'
  m.routes[1].nextHop='192.0.2.3'
  assert.deepEqual(validate(m,'ios'),['ROUTE_EGRESS','ROUTE_EGRESS'])
})

test('route metadata drift blocks export except for explicitly reported cosmetic omissions',()=>{
  const m=edge()
  m.routes[0].label='unused-description'
  const t=structuredClone(m)
  t.os='frr'
  delete t.routes[0].label
  assert.deepEqual(compare(m,t),['COMPARE_STATIC_ROUTE'])
  const warning:Finding={code:'ROUTE_LABEL_OMITTED',severity:'warning',message:'Omitted',lines:[4]}
  assert.deepEqual(compare(m,t,[warning]),[])
  t.routes[0].tag=12
  assert.deepEqual(compare(m,t,[warning]),['COMPARE_STATIC_ROUTE'])
})

test('a link-local IPv6 gateway is scoped to its numbered outgoing interface',()=>{
  const m=edge()
  m.ports[0].addresses.push('fe80::1/64')
  const alt=getPort(m,'Other',7)
  alt.addresses=['2001:db8:2::1/64','fe80::2/64']
  const route={prefix:'::/0',nextHop:'fe80::2',egress:'Transit',lines:[10]}
  m.routes=[route]
  const findings:Finding[]=[]
  validateRouting(m,{source:m.os,target:'eos'},findings)
  assert.deepEqual(findings.map(f=>[f.severity,f.code]),[['info','NEXT_HOP_LINK_LOCAL']])
  const t=structuredClone(m)
  t.routes[0].egress='Other'
  assert.deepEqual(compare(m,t),['COMPARE_STATIC_ROUTE'])
  assert.deepEqual(validate(t,'ios'),['NEXT_HOP_LOCAL'])
  route.nextHop='fe81::2'
  assert.deepEqual(validate(m,'ios'),['NEXT_HOP_SCOPE'])
  route.nextHop='fe80::2'
  m.ports[0].addresses=['192.0.2.1/31']
  assert.deepEqual(validate(m,'ios'),['ROUTE_EGRESS'])
})

function dynamic() {
  const m=edge()
  m.bgp={asn:'65000',peers:[{remoteAs:'65001',ip:'192.0.2.5',lines:[8]}],networks:[],lines:[7]}
  return m
}

test('Junos changes static and OSPF competition only for active peers and default-table IPv4 routes',()=>{
  const m=dynamic()
  m.ospf={process:'1',networks:[{prefix:'192.0.2.0/29',area:'0'}],lines:[9]}
  m.routes[1].distance=115
  assert.deepEqual(validate(m,'junos'),['ROUTE_PREFERENCE','STATIC_PROTOCOL_PREFERENCE'])
  assert.deepEqual(validate(m,'eos'),[])
  m.bgp!.peers[0].shutdown=true
  assert.deepEqual(validate(m,'junos'),['STATIC_PROTOCOL_PREFERENCE'])
  m.routes[1]={prefix:'::/0',nextHop:'2001:db8:1::2',distance:115,lines:[5]}
  m.vrfs=[{name:'BLUE',lines:[11]}]
  m.routes.push({prefix:'0.0.0.0/0',vrf:'BLUE',egress:'Null0',nextHop:'',distance:115,lines:[12]})
  assert.deepEqual(validate(m,'junos'),[])
  m.bgp!.peers[0].shutdown=false
  m.bgp!.peers[0].in='DENY'
  m.policies=[{name:'DENY',seq:10,action:'deny',lines:[13]}]
  assert.deepEqual(validate(m,'junos'),[])
})
test('BGP administrative distance and path limits compare by effective values',()=>{
  const m=dynamic()
  const t=structuredClone(m)
  t.os='eos'
  assert.deepEqual(bgpDistance(m),[20,200,200])
  assert.deepEqual(bgpDistance(t),[200,200,200])
  assert.deepEqual(compare(m,t),['COMPARE_BGP_DISTANCE'])
  t.bgp!.distance=[20,200,200]
  t.bgp!.maximumPaths=m.bgp!.maximumPaths=4
  t.bgp!.ecmpLimit=4
  assert.deepEqual(compare(m,t),[])
  t.bgp!.ecmpLimit=8
  assert.deepEqual(compare(m,t),['COMPARE_BGP'])
  t.bgp!.distance=[3,5,7]
  assert.deepEqual(validate(t,'junos'),['BGP_DISTANCE'])
  assert.deepEqual(bgpDistance(emptyModel('nxos')),[20,200,220])
  assert.deepEqual(bgpDistance(emptyModel('junos')),[170,170,170])
})

test('only potentially imported routes compete with the static backup preference',()=>{
  const m=dynamic()
  m.os='eos'
  assert.deepEqual(validate(m,'junos'),['STATIC_PROTOCOL_PREFERENCE'])
  m.bgp!.peers[0].in='ACCEPT'
  m.policies=[{name:'ACCEPT',action:'permit',seq:10,prefixList:'NETS',lines:[11]}]
  m.prefixes=[{name:'NETS',action:'permit',seq:10,prefix:'203.0.113.0/24',ge:25,lines:[13]}]
  assert.deepEqual(validate(m,'junos'),[])
  m.policies.push({name:'ACCEPT',action:'permit',seq:20,lines:[12]})
  assert.deepEqual(validate(m,'junos'),['STATIC_PROTOCOL_PREFERENCE'])
  // A prefix-list denial only skips the matching policy term.
  m.prefixes[0].action='deny'
  delete m.prefixes[0].ge
  assert.deepEqual(validate(m,'junos'),['STATIC_PROTOCOL_PREFERENCE'])
  m.routes[1].distance=220
  assert.deepEqual(validate(m,'junos'),[])
})

test('only unambiguous update sources compare by IP, and a down interface cannot source a peer',()=>{
  const m=dynamic()
  m.bgp!.peers[0].updateSource='Transit'
  const t=structuredClone(m)
  t.bgp!.peers[0].updateSource='192.0.2.1'
  assert.deepEqual(compare(m,t),[])
  m.ports[0].addresses.push('198.51.100.1/24')
  assert.deepEqual(compare(m,t),['COMPARE_BGP_PEER'])
  t.ports[0].shutdown=true
  assert(validate(t,'frr').includes('BGP_UPDATE_SOURCE'))
})

test('a large set of non-connected BGP peers groups advice without converting it to a failure',()=>{
  const m=dynamic()
  m.bgp!.peers=Array.from({length:850},(_,i)=>({remoteAs:'65000',ip:'10.'+Math.floor(i/250)+'.1.'+(i%250+1),lines:[i+20]}))
  const findings:Finding[]=[]
  validateRouting(m,{source:'iosxe',target:'ios'},findings)
  assert(findings.every(f=>f.severity==='info'))
  assert.equal(findings.filter(f=>f.code==='BGP_REACHABILITY').flatMap(f=>f.lines).length,850)
})
