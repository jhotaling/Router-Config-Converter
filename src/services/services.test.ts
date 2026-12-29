import {test} from 'node:test'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {emptyModel,getPort} from '../common.ts'
import type {Finding, Model, Options} from '../types.ts'
import {inventoryFor,mapPorts,compareServices} from './index.ts'
import {convert} from '../engine.ts'
import {prepare} from '../import/index.ts'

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
  assert.equal(duplicate.findings[0].primaryLine,3)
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
  // Without input text, use the service declarations themselves.
  assert.deepEqual(n.findings.map(f=>f.primaryLine),[4,10])
  assert.deepEqual(n.mapped.vlans,[])
})

test('C02 and N01 select the exact source classifier with distinct BDI dependencies',()=>{
  const read=(file:string)=>readFileSync(new URL('../../test-pack/examples/'+file,import.meta.url),'utf8')
  const opts:Options={source:'iosxe',target:'eos',confirmed:true}
  const c=convert(read('C02-asr920-evc.cfg'),opts).findings.find(f=>f.code==='EVC_UNVERIFIED')
  assert.equal(c?.primaryLine,8)
  const raw=read('N01-asr920-qinq.cfg')
  const n=convert(raw,opts).findings.filter(f=>f.code==='QINQ_UNVERIFIED')
  assert.deepEqual(n.map(f=>f.primaryLine),[8,13])
  assert.deepEqual(n.map(f=>[...f.lines].sort((a,b)=>a-b)),[
    [3,7,8,9,10,18,19,20],[3,12,13,14,15,22,23,24]
  ])
  const changed=raw.replace('  encapsulation dot1q 310 second-dot1q 41','  ! lab note\n\n  encapsulation dot1q 310 second-dot1q 41')
  const r=convert(changed,opts).findings.filter(f=>f.code==='QINQ_UNVERIFIED')
  assert.deepEqual(r.map(f=>f.primaryLine),[10,15])
  for(const f of r)assert.ok(f.primaryLine&&f.lines.includes(f.primaryLine))
})

test('mapping findings identify only the implicated interface and effective media/speed setting',()=>{
  const config=['hostname LAB','interface GigabitEthernet0/0/1',' description Transit',' speed 1000',' speed 100',
    ' media-type rj45',' no shutdown','interface GigabitEthernet0/0/2',' shutdown','end'].join('\n')
  const result=convert(config,{source:'iosxe',target:'eos',confirmed:true,mapping:{[one]:'Ethernet1',[two]:'Ethernet1'}})
  const find=(code:string)=>result.findings.find(f=>f.code===code)
  assert.equal(find('SPEED_MISMATCH')?.primaryLine,5)
  assert.equal(find('MEDIA_MISMATCH')?.primaryLine,6)
  assert.deepEqual(find('MAP_DUPLICATE')?.lines,[2,8])
  assert.equal(find('MAP_DUPLICATE')?.primaryLine,8)
})

test('L02 public lab media and missing update-source findings refer to original commands',()=>{
  const raw=readFileSync(new URL('../../test-pack/public-lab/L02-ios-border.cfg',import.meta.url),'utf8')
  const opts:Options={source:'ios',target:'eos',confirmed:true}
  const media=convert(raw,opts).findings.find(f=>f.code==='MEDIA_MISMATCH')
  assert.equal(media?.primaryLine,18)
  assert.deepEqual(media?.lines.slice().sort((a,b)=>a-b),[14,18])
  const missing=convert(raw.replace('update-source Loopback0','update-source Loopback99'),opts)
  assert.equal(missing.findings.find(f=>f.code==='UPDATE_SOURCE_MISSING')?.primaryLine,42)
})

test('inherited trunk drift and extra rendered VLANs never use target lines as source evidence',()=>{
  const source=emptyModel('eos'), parsed=emptyModel('nxos')
  const input=prepare('interface Port-Channel7\n switchport mode trunk\n switchport trunk native vlan 20\ninterface Ethernet1\n channel-group 7 mode active').lines
  Object.assign(getPort(source,'Port-Channel7',1),{mode:'trunk',native:20,lines:[1,2,3]})
  Object.assign(getPort(source,'Ethernet1/1',4),{bundle:7,lacp:'active',lines:[4,5]})
  Object.assign(getPort(parsed,'Port-Channel7',110),{mode:'trunk',native:20})
  Object.assign(getPort(parsed,'Ethernet1/1',120),{bundle:7,lacp:'active',native:30})
  parsed.vlans=[{id:40,lines:[100]}]
  const findings:Finding[]=[]
  compareServices(source,parsed,findings,input)
  assert.equal(findings[0].primaryLine,3)
  assert.deepEqual(findings[0].lines,[3,1,5,4])
  assert.deepEqual(findings[1].lines,[])
  assert.deepEqual(findings[1].targetLines,[100])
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
