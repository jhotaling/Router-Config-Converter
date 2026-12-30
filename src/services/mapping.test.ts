import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {emptyModel,getPort} from '../common.ts'
import {profiles} from '../profiles.ts'
import type {Finding,Model,Options,OS} from '../types.ts'
import {inventoryFor,mapPorts} from './index.ts'
import {convert} from '../engine.ts'

function check(input:Model,target:OS,opts:Partial<Options>={}){
  const model=structuredClone(input), findings:Finding[]=[]
  const mappings=mapPorts(model,{source:model.os,target,confirmed:true,...opts},findings)
  return {model,mappings,targets:mappings.map(row=>row.target),codes:findings.map(f=>f.code)}
}
const all=Object.keys(profiles) as OS[]
const axes=all.flatMap(os=>profiles[os].models.flatMap(model=>profiles[os].versions.map(version=>({os,model,version}))))
const dataNames=(os:OS,model?:string)=>inventoryFor(os,model).filter(p=>!p.reserved&&!p.management&&!p.breakout).map(p=>p.name)

test('all 400 OS/model/release combinations keep physical assignments, routing context and scoped references consistent',()=>{
  assert.equal(axes.length,20)
  for(const src of axes){
    const ports=dataNames(src.os,src.model)
    // Source order differs from native inventory order and includes a nondefault VRF.
    const source=emptyModel(src.os), names=[ports[2],ports[0],ports[1]]
    source.vrfs.push({name:'BLUE',lines:[1]})
    getPort(source,names[0],2).addresses=['192.0.2.1/30','2001:db8:12::1/64']
    Object.assign(getPort(source,names[1],3),{vrf:'BLUE',addresses:['192.0.2.1/30']})
    getPort(source,names[2],4).shutdown=true
    source.routes.push({prefix:'203.0.113.0/24',egress:names[1],nextHop:'192.0.2.2',vrf:'BLUE',lines:[5]})
    source.bgp={asn:'65000',lines:[6],networks:[],peers:[{ip:'192.0.2.2',remoteAs:'65001',lines:[7],updateSource:names[0]}]}
    for(const dst of axes){
      const r=check(source,dst.os,{sourceVersion:src.version,targetVersion:dst.version,sourceModel:src.model,targetModel:dst.model})
      const expected=src.os===dst.os?names:dataNames(dst.os,dst.model).slice(0,3)
      assert.deepEqual(r.codes,[])
      assert.deepEqual(r.targets,expected)
      assert.equal(r.model.bgp!.peers[0].updateSource,expected[0])
      assert.equal(r.model.routes[0].egress,expected[1])
      assert.equal(r.model.routes[0].vrf,'BLUE')
      assert.equal(r.model.ports[1].vrf,'BLUE')
      assert.deepEqual(r.model.ports[0].addresses,source.ports[0].addresses)
      assert.ok(r.model.ports[2].shutdown)
    }
  }
})

test('IOSv uses the 16 L3 ports in slot 0, with Gi mapping aliases and a hard capacity limit',()=>{
  const source=emptyModel('eos')
  for(let n=1;n<=16;n++)getPort(source,'Ethernet'+n,n)
  const expected=Array.from({length:16},(_,i)=>'GigabitEthernet0/'+i)
  assert.deepEqual(check(source,'ios').targets,expected)
  const reverse=Object.fromEntries(source.ports.map((p,i)=>[p.name,'Gi0/'+(15-i)]))
  assert.deepEqual(check(source,'ios',{mapping:reverse}).targets,expected.reverse())
  getPort(source,'Ethernet17',17)
  assert.deepEqual(check(source,'ios').codes,['MAP_MISSING'])
  for(const name of ['GigabitEthernet0/16','GigabitEthernet1/0','GigabitEthernet0/0/1'])
    assert.ok(check(source,'ios',{inventory:[{name}]}).codes.includes('INVENTORY_INVALID'))
})

test('same-OS migration reserves compatible identities before remapping an out-of-range port',()=>{
  const source=emptyModel('iosxe')
  for(const i of [8,0,1])getPort(source,'GigabitEthernet0/0/'+i,i+1)
  const options={sourceModel:'ASR-920-24SZ-IM',targetModel:'ISR 4331'}
  const r=check(source,'iosxe',options)
  assert.deepEqual(r.targets,['GigabitEthernet0/0/2','GigabitEthernet0/0/0','GigabitEthernet0/0/1'])
  assert.deepEqual(r.codes,[])
  const custom=check(source,'iosxe',{...options,mapping:{'Gi0/0/8':'Gi0/0/0','Gi0/0/0':'Gi0/0/1','Gi0/0/1':'Gi0/0/2'}})
  assert.deepEqual(custom.targets,['GigabitEthernet0/0/0','GigabitEthernet0/0/1','GigabitEthernet0/0/2'])
  assert.deepEqual(custom.codes,[])
})

test('physical limits and narrow hardware assignments survive custom inventory updates',()=>{
  const source=emptyModel('eos')
  getPort(source,'Ethernet1',1)
  getPort(source,'Ethernet2',2).speed='forced 1000full'
  getPort(source,'Ethernet3',3).speed='forced 10gfull'
  const inventory=[{name:'Ethernet1',speed:'1000'},{name:'Ethernet2',speed:'10G'},{name:'Ethernet3',speed:'10G'}]
  const r=check(source,'eos',{inventory,sourceModel:'7020SR-24C2'})
  assert.deepEqual(r.codes,[])
  assert.deepEqual(r.targets,['Ethernet2','Ethernet1','Ethernet3'])
  const wrong=check(source,'eos',{inventory,mapping:{Ethernet1:'Ethernet1',Ethernet2:'Ethernet2',Ethernet3:'Ethernet3'}})
  assert.deepEqual(wrong.codes,['SPEED_MISMATCH'])
  const bypass=check(source,'eos',{inventory:[{name:'Ethernet1',speed:'1/100G'}]})
  assert.ok(bypass.codes.includes('INVENTORY_INVALID'))
  const xe=check(source,'iosxe',{inventory:[{name:'GigabitEthernet0/0/0',speed:'auto'},{name:'GigabitEthernet0/0/1'},{name:'GigabitEthernet0/0/2'}]})
  assert.ok(xe.codes.includes('SPEED_MISMATCH'))
})

test('same virtual OS can retain detected names, but cannot bypass reserved ports or duplicate a virtual NIC',()=>{
  const linux=emptyModel('frr')
  getPort(linux,'ens18',1)
  getPort(linux,'swp1',2)
  getPort(linux,'lo',3)
  assert.deepEqual(check(linux,'frr').targets,['ens18','swp1','lo'])
  assert.deepEqual(check(linux,'frr',{inventory:[{name:'eth3'},{name:'ens18',reserved:true}]}).codes,['MAP_MISSING'])
  const vmx=emptyModel('junos')
  getPort(vmx,'xe-0/0/5',1).unit=0
  assert.deepEqual(check(vmx,'junos').targets,['xe-0/0/5'])
  assert.ok(check(vmx,'junos',{inventory:[{name:'ge-0/0/5'},{name:'xe-0/0/5'}]}).codes.includes('INVENTORY_INVALID'))
})

test('route egress must resolve and discard cannot consume a physical link',()=>{
  const source=emptyModel('iosxe')
  getPort(source,'GigabitEthernet0/0/1',1)
  const route={prefix:'192.0.2.0/24',nextHop:'',lines:[2],egress:'Null0'}
  source.routes.push(route)
  for(const os of all){
    const r=check(source,os)
    assert.deepEqual(r.codes,[])
    assert.equal(r.model.routes[0].egress,'Null0')
    assert.equal(r.mappings.length,1)
  }
  route.nextHop='192.0.2.1'
  assert.ok(check(source,'ios').codes.includes('DISCARD_CONFLICT'))
  route.nextHop=''
  route.egress='Gi0/0/1'
  assert.equal(check(source,'eos').model.routes[0].egress,'Ethernet1')
  route.egress='Gi0/0/7'
  assert.ok(check(source,'ios').codes.includes('EGRESS_UNRESOLVED'))
})

test('native conversion preserves scoped forwarding and distinct discard and holds an unresolved link',()=>{
  const input=[
    'hostname ROUTED',
    'interface GigabitEthernet0/0/1',
    ' ip address 192.0.2.1 255.255.255.252',
    ' no shutdown',
    '!',
    'ip route 198.51.100.0 255.255.255.0 GigabitEthernet0/0/1 192.0.2.2',
    'ip route 203.0.113.0 255.255.255.0 Null0',
    'end'
  ].join('\n')
  for(const target of ['iosxe','ios','frr','eos','nxos'] as const){
    const result=convert(input,{source:'iosxe',target,confirmed:true})
    assert.ok(result.candidate,JSON.stringify(result.findings))
    assert.equal(result.after.routes.find(route=>route.nextHop==='192.0.2.2')?.egress,result.mappings[0].target)
    assert.equal(result.after.routes.find(route=>route.prefix==='203.0.113.0/24')?.egress,'Null0')
  }
  const absent=convert(input.replace('GigabitEthernet0/0/1 192.0.2.2','GigabitEthernet0/0/7 192.0.2.2'),
    {source:'iosxe',target:'ios',confirmed:true})
  assert.equal(absent.candidate,null)
  assert.equal(absent.findings.find(f=>f.code==='EGRESS_UNRESOLVED')?.primaryLine,6)
  const junos=convert(input.split('\n').filter(l=>!l.includes('198.51.100.0')).join('\n'),
    {source:'iosxe',target:'junos',confirmed:true})
  assert.ok(junos.candidate?.includes('203.0.113.0/24 discard'),JSON.stringify(junos.findings))
})

test('all target operating systems including IOS XE block unverified EVC/QinQ conversions',()=>{
  for(const [fixture,code,count] of [['C02-asr920-evc.cfg','EVC_UNVERIFIED',1],['N01-asr920-qinq.cfg','QINQ_UNVERIFIED',2]] as const){
    const raw=readFileSync(new URL('../../test-pack/examples/'+fixture,import.meta.url),'utf8')
    for(const target of all){
      const r=convert(raw,{source:'iosxe',target,confirmed:true})
      assert.equal(r.status,'blocked')
      assert.equal(r.candidate,null)
      assert.equal(r.findings.filter(f=>f.code===code).length,count)
    }
  }
})
