import {test} from 'node:test'
import assert from 'node:assert/strict'
import {emptyModel,getPort} from '../common.ts'
import type {Finding, Model, Options} from '../types.ts'
import {inventoryFor,mapPorts,compareServices} from './index.ts'

function run(input:Model,overrides:Partial<Options>={}){
  const mapped=structuredClone(input), findings:Finding[]=[]
  const mappings=mapPorts(mapped,{source:input.os,target:'eos',confirmed:true,...overrides},findings)
  return {mapped,mappings,findings,codes:findings.map(f=>f.code)}
}

const edge=emptyModel('iosxe')
getPort(edge,'Loopback0',1).addresses=['203.0.113.9/32']
getPort(edge,'GigabitEthernet0/0/1',2).addresses=['192.0.2.1/30']
getPort(edge,'GigabitEthernet0/0/2',3).shutdown=true
const one='GigabitEthernet0/0/1',two='GigabitEthernet0/0/2'

test('S01 stable physical order, logical identities and state',()=>{
  const a=run(edge)
  assert.deepEqual(a.findings,[])
  assert.deepEqual(a.mappings.map(m=>m.target),['Loopback0','Ethernet1','Ethernet2'])
  assert.equal(a.mapped.ports[2].shutdown,true)
  assert.deepEqual(run(edge,{mapping:Object.fromEntries(a.mappings.map(m=>[m.source,m.target]))}).mapped,a.mapped)
  assert.deepEqual(run(edge),a)
})

test('collision names both sources, rejects missing, stale and injected mappings',()=>{
  const duplicate=run(edge,{mapping:{[one]:'Ethernet1',[two]:'ethernet1'}})
  assert.deepEqual(duplicate.codes,['MAP_DUPLICATE'])
  assert.deepEqual(duplicate.findings[0].lines,[2,3])
  assert.ok([one,two].every(name=>duplicate.findings[0].message.includes(name)))
  assert.ok(run(edge,{mapping:{[one]:'Ethernet1'}}).codes.includes('MAP_MISSING'))
  assert.ok(run(edge,{mapping:{bad:'Ethernet1'}}).codes.includes('MAP_STALE'))
  const injected=run(edge,{mapping:{[one]:'Ethernet1\nMUST_HIDE'}})
  assert.ok(injected.codes.includes('MAP_INVALID'))
  assert.ok(!JSON.stringify(injected).includes('MUST_HIDE'))
})

test('media, speed, management, reservation and breakout gates',()=>{
  const variant=structuredClone(edge), data=variant.ports[1]
  data.speed='1000'
  const mapping={[one]:'Ethernet1',[two]:'Ethernet2'}
  assert.deepEqual(run(variant,{mapping}).codes,[])
  const inventory=[{name:'Ethernet1',speed:'10G'},{name:'Ethernet2'}]
  assert.ok(run(variant,{mapping,inventory}).codes.includes('SPEED_MISMATCH'))
  data.media='RJ45'
  assert.ok(run(variant,{mapping}).codes.includes('MEDIA_MISMATCH'))
  assert.ok(run(edge,{mapping:{...mapping,[one]:'Management1'}}).codes.includes('MANAGEMENT_ISOLATION'))
  assert.ok(run(edge,{mapping:{...mapping,[one]:'Ethernet25'}}).codes.includes('BREAKOUT_UNVERIFIED'))
  assert.ok(run(edge,{mapping,inventory:[{name:'Ethernet1',reserved:true},{name:'Ethernet2'}]}).codes.includes('PORT_RESERVED'))
  assert.ok(run(edge,{inventory:[{name:'Ethernet1'},{name:'Ethernet1'}]}).codes.includes('INVENTORY_INVALID'))
  assert.ok(run(edge,{inventory:[{name:'Ethernet27'}]}).codes.includes('INVENTORY_INVALID'))
  assert.equal(inventoryFor('eos').filter(p=>!p.management&&!p.reserved).length,24)
})

test('Junos unit zero aliases and BGP update source are remapped together',()=>{
  const s=emptyModel('junos')
  getPort(s,'ge-0/0/0',1).unit=0
  getPort(s,'lo0',2).unit=0
  s.bgp={asn:'1',lines:[3],networks:[],peers:[{ip:'192.0.2.2',remoteAs:'2',lines:[4],updateSource:'lo0.0'}]}
  const r=run(s,{mapping:{'ge-0/0/0.0':'Ethernet2'}})
  assert.deepEqual(r.codes,[])
  assert.equal(r.mapped.bgp?.peers[0].updateSource,'Loopback0')
  assert.equal(r.mapped.ports[0].name,'Ethernet2')
  assert.equal(r.mapped.ports[0].unit,undefined)
  const reverse=run(edge,{target:'junos',mapping:{[one]:'ge-0/0/0.0',[two]:'ge-0/0/1.0'}})
  assert.deepEqual(reverse.codes,[])
  assert.deepEqual(reverse.mapped.ports.map(p=>p.name),['lo0','ge-0/0/0','ge-0/0/1'])
  assert.ok(reverse.mapped.ports.every(p=>p.unit===0))
})

test('C02 and N01 preserve tag identities and BDI dependencies in blocked evidence',()=>{
  const evc=emptyModel('iosxe'), trunk=getPort(evc,'GigabitEthernet0/0/3',2)
  trunk.services=[{id:17,outer:310,pop:1,symmetric:true,bridge:77,lines:[4,5,6,7]}]
  getPort(evc,'BDI77',9).addresses=['198.51.100.1/24']
  const c=run(evc)
  assert.deepEqual(c.codes,['EVC_UNVERIFIED'])
  assert.equal(c.mappings[0].target,'Ethernet3')
  assert.match(c.findings[0].message,/service 17.*310.*BDI77.*ingress pop 1.*egress restore 1/)
  trunk.services[0].inner=41
  trunk.services[0].pop=2
  trunk.services.push({id:18,outer:310,inner:42,pop:2,symmetric:true,bridge:78,lines:[10,11]})
  getPort(evc,'BDI78',12).addresses=['203.0.113.1/24']
  const n=run(evc)
  assert.deepEqual(n.codes,['QINQ_UNVERIFIED','QINQ_UNVERIFIED'])
  assert.match(n.findings[0].message,/service 17.*310\/41.*BDI77.*egress restore 2/)
  assert.match(n.findings[1].message,/service 18.*310\/42.*BDI78.*egress restore 2/)
  assert.deepEqual(n.mapped.vlans,[])
})

test('L03 lab requires five usable ports and cannot consume management',()=>{
  const spine=emptyModel('eos')
  for(const id of [1,2,3,4,10])getPort(spine,'Ethernet'+id,id)
  assert.deepEqual(run(spine,{target:'iosxe'}).codes,[])
  assert.ok(run(spine,{target:'iosxe',targetModel:'ISR 4331'}).codes.includes('MAP_MISSING'))
  assert.ok(run(spine,{target:'iosxe',inventory:inventoryFor('iosxe').slice(0,4)}).codes.includes('MAP_MISSING'))
})

test('matching port numbers do not imply a compatible source template',()=>{
  const asr=structuredClone(edge)
  getPort(asr,'GigabitEthernet0/0/7',7)
  assert.ok(run(asr,{sourceModel:'ISR 4331'}).codes.includes('SOURCE_INVENTORY'))
  assert.deepEqual(run(asr,{sourceModel:'ASR-920-24SZ-IM'}).codes,[])
  asr.ports[1].speed='10000'
  assert.ok(run(asr,{sourceModel:'ASR-920-24SZ-IM'}).codes.includes('SOURCE_SPEED'))
  const mgmt=getPort(asr,'GigabitEthernet0',10)
  mgmt.shutdown=true
  assert.ok(run(asr).codes.includes('MANAGEMENT_ISOLATION'))
})

test('LACP and trunk allow re-ordering and inheritance, reject membership and native VLAN drift',()=>{
  const sw=emptyModel('nxos')
  sw.vlans=[{id:10,lines:[1]},{id:20,lines:[2]}]
  Object.assign(getPort(sw,'Port-Channel10',3),{mode:'trunk',allowed:[10,20],native:10})
  for(const n of [1,2])Object.assign(getPort(sw,'Ethernet1/'+n,3+n),{bundle:10,lacp:'active'})
  const {mapped,codes}=run(sw)
  assert.deepEqual(codes,[])
  const reparsed=structuredClone(mapped), findings:Finding[]=[]
  Object.assign(reparsed.ports[1],{mode:'trunk',allowed:[20,10],native:10})
  compareServices(mapped,reparsed,findings)
  assert.equal(findings.length,0)
  reparsed.ports[1].native=20
  reparsed.ports[2].lacp='on'
  compareServices(mapped,reparsed,findings)
  assert.deepEqual(findings.map(f=>f.code),['SERVICE_DRIFT','SERVICE_DRIFT'])
  sw.ports[1].bundle=20
  assert.ok(run(sw).codes.includes('BUNDLE_MISSING'))
})
