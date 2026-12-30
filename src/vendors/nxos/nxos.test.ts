import test from 'node:test'
import assert from 'node:assert/strict'
import { parse,render } from './index.ts'
import { emptyModel } from '../../common.ts'
import { prepare } from '../../import/index.ts'
import { convert } from '../../engine.ts'
import type { Model,Finding } from '../../types.ts'

function read(raw:string) {
  const model=emptyModel('nxos')
  const {lines,findings}=prepare(raw)
  const missing=new Set(lines.filter(x=>!x.skip).map(x=>x.n))
  parse({
    os:'nxos',model,lines,
    mark:n=>{missing.delete(n)},omit:n=>{missing.delete(n)},
    issue:(n,code,message,severity='error')=>{
      missing.delete(n)
      findings.push({severity,code,message,lines:[n]})
    }
  })
  return {model,errors:findings.filter(f=>f.severity==='error').map(f=>f.code),missing:[...missing]}
}
function write(model:Model) {
  const findings:Finding[]=[]
  const output:string[]=[]
  render(model,(text,lines)=>{assert.ok(lines.length);output.push(text)},{source:'eos',target:'nxos'},findings)
  return {raw:output.join('\n'),errors:findings.filter(f=>f.severity==='error').map(f=>f.code)}
}
const routed=[
  'version 10.4(2)F','hostname nx-lab','interface Ethernet1/1','  description Core uplink',
  '  no switchport','  ip address 192.0.2.1/30','  ipv6 address 2001:db8:1::1/64',
  '  no shutdown','interface Ethernet1/2','  shutdown','interface loopback0',
  '  ip address 10.0.0.1/32','ip route 198.51.100.0/24 192.0.2.2','ipv6 route 2001:db8:3::/64 2001:db8:1::2'
].join('\n')
const trunk=[
  'hostname nx-lab','feature lacp','feature interface-vlan',
  'vlan 10,20','vlan 10','  name Native','vlan 20','  name Client',
  'interface port-channel10','  switchport','  switchport mode trunk',
  '  switchport trunk native vlan 10','  switchport trunk allowed vlan 10,20-21',
  '  switchport trunk allowed vlan remove 21','  no shutdown',
  'interface Ethernet1/1','  switchport','  channel-group 10 mode active','  no shutdown',
  'interface Ethernet1/2','  channel-group 10 mode active','  no shutdown',
  'interface Ethernet1/3','  switchport','  switchport mode access','  switchport access vlan 20','  no shutdown',
  'interface vlan10','  ip address 192.0.2.1/24','  no shutdown',
  'interface vlan20','  ip address 198.51.100.1/24','  no shutdown'
].join('\n')
test('NX-OS dual stack, default EX port mode, shutdown and loopback',()=>{
  const src=read(routed)
  assert.deepEqual(src.missing,[])
  assert.deepEqual(src.errors,[])
  assert.deepEqual(src.model.ports.map(p=>[p.name,p.shutdown,p.mode]),[
    ['Ethernet1/1',false,'routed'],['Ethernet1/2',true,'routed'],['Loopback0',false,undefined]
  ])
  assert.deepEqual(src.model.ports[0].addresses,['192.0.2.1/30','2001:db8:1::1/64'])
  const out=write(src.model)
  assert.deepEqual(out.errors,[])
  assert.match(out.raw,/ip route 198\.51\.100\.0\/24 192\.0\.2\.2/)
  assert.match(out.raw,/ipv6 route 2001:db8:3::\/64 2001:db8:1::2/)
  assert.deepEqual(read(out.raw).errors,[])
  assert.equal(write(read(out.raw).model).raw,out.raw)
})
test('NX-OS scoped VRF routes stay out of the default table',()=>{
  const src=read([
    'vrf context BLUE','  ip route 0.0.0.0/0 192.0.2.2 3','interface Ethernet1/1','  no switchport',
    '  vrf member BLUE','  ip address 192.0.2.1/30','  no shutdown','ip route 10.0.0.0/8 10.30.1.1'
  ].join('\n'))
  assert.deepEqual(src.missing,[])
  assert.deepEqual(src.errors,[])
  const out=write(src.model)
  assert.deepEqual(read(out.raw).model.routes.map(r=>[r.vrf,r.distance]),[['BLUE',3],[undefined,undefined]])
  assert.ok(out.raw.indexOf('vrf member BLUE')<out.raw.indexOf('ip address'))
})
test('NX-OS channel group members inherit the bounded trunk and SVIs retain VLAN membership',()=>{
  const src=read(trunk)
  assert.deepEqual(src.errors,[])
  assert.deepEqual(src.missing,[])
  assert.deepEqual(src.model.vlans.map(v=>[v.id,v.name]),[[10,'Native'],[20,'Client']])
  assert.deepEqual(src.model.ports[0].allowed,[10,20])
  const out=write(src.model)
  assert.deepEqual(out.errors,[])
  assert.ok(out.raw.indexOf('feature lacp')<out.raw.indexOf('channel-group'))
  assert.ok(out.raw.indexOf('feature interface-vlan')<out.raw.indexOf('interface Vlan'))
  assert.equal(out.raw.match(/switchport trunk allowed vlan 10,20/g)?.length,3)
  const imported=read(out.raw)
  assert.deepEqual(imported.missing,[])
  assert.deepEqual(imported.errors,[])
  assert.equal(imported.model.ports.filter(p=>p.bundle===10&&p.lacp==='active').length,2)
  assert.equal(imported.model.ports.find(p=>p.name==='Ethernet1/3')?.access,20)
  assert.equal(imported.model.ports.filter(p=>p.kind==='svi').length,2)
  assert.equal(write(imported.model).raw,out.raw)
})
test('NX-OS unsafe conversions are rejected with concrete causes',()=>{
  for (const [source,code] of [
    [trunk+'\nvpc domain 21','NX_VPC'],
    [trunk.replace('feature lacp',''),'NX_LACP_FEATURE'],
    [trunk.replace('feature interface-vlan',''),'NX_SVI_FEATURE'],
    [trunk.replace('10,20-21','none'),'NX_EMPTY_TRUNK'],
    [trunk.replace('10,20-21','add 10,20-21'),'NX_VLAN_BASE'],
    [trunk.replace('channel-group 10','channel-group 42'),'NX_BUNDLE'],
    [trunk.replace('port-channel10','port-channel4097'),'NX_GROUP_ID'],
    [trunk.replace('channel-group 10','switchport mode access\n  channel-group 10'),'NX_CONFLICT'],
    [routed.replace('192.0.2.1/30','192.0.2.1/33'),'NX_ADDRESS'],
    ['vlan 4000','NX_RESERVED_VLAN'],
    ['vlan 501-10','NX_VLAN_RANGE'],
    ['interface Ethernet1/1\n  vrf member MISSING','NX_VRF'],
    ['interface Ethernet1/1\n  switchport mode trunk','NX_OPEN_TRUNK']
  ]) assert.ok(read(source).errors.includes(code),code)
  const source=read(routed+'\n  custom-sensitive-command')
  assert.deepEqual(source.missing,[15])
  source.model.ports[0].aclIn='EXAMPLE'
  assert.ok(write(source.model).errors.includes('NX_INTERFACE'))
})
test('NX-OS to EOS preserves a restricted VLAN trunk with LACP and two gateways',()=>{
  const result=convert(trunk,{source:'nxos',target:'eos',confirmed:true})
  assert.equal(result.status,'candidate ready for lab',JSON.stringify(result.findings))
  assert.match(result.candidate!,/interface Port-Channel10[\s\S]*switchport trunk native vlan 10/)
  assert.match(result.candidate!,/switchport trunk allowed vlan 10,20/)
  assert.equal(result.candidate!.match(/channel-group 10 mode active/g)?.length,2)
  assert.equal(result.candidate!.match(/interface Vlan\d+/g)?.length,2)
  assert.equal(convert(trunk+'\nvpc domain 45',{source:'nxos',target:'eos',confirmed:true}).candidate,null)
})
test('EOS to NX-OS emits native dependencies, member settings and per-VRF routes',()=>{
  const eos=[
    'hostname LAB-SPINE','vrf instance BLUE','ip routing vrf BLUE',
    'vlan 110','   name CARRIER','vlan 120','   name CUSTOMERS',
    'interface Port-Channel20','   switchport mode trunk',
    '   switchport trunk native vlan 110','   switchport trunk allowed vlan 110,120',
    'interface Ethernet1','   channel-group 20 mode passive',
    'interface Ethernet2','   channel-group 20 mode passive',
    'interface Vlan110','   vrf BLUE','   ip address 10.1.0.1/30',
    'interface Vlan120','   vrf BLUE','   ip address 10.1.0.5/30',
    'ip route vrf BLUE 192.0.2.0/24 10.1.0.2'
  ].join('\n')
  const result=convert(eos,{source:'eos',target:'nxos',confirmed:true})
  assert.equal(result.status,'candidate ready for lab',JSON.stringify(result.findings))
  const raw=result.candidate!
  assert.match(raw,/feature lacp\nfeature interface-vlan/)
  assert.match(raw,/vrf context BLUE\n  ip route 192.0.2.0\/24 10.1.0.2/)
  assert.equal(raw.match(/channel-group 20 mode passive/g)?.length,2)
  assert.equal(raw.match(/switchport trunk allowed vlan 110,120/g)?.length,3)
  assert.equal(raw.match(/vrf member BLUE/g)?.length,2)
  assert.equal(convert(eos.replace('110,120','110,4000'),{source:'eos',target:'nxos',confirmed:true}).candidate,null)
})
test('unsupported NX-OS policy groups and attachments retain every affected source command',()=>{
  const raw=[
    'hostname TEST','ip routing','interface Ethernet1','   description retain','   no switchport','   ip address 192.0.2.1/30',
    '   ip access-group EDGE in','   ip access-group ADMIN out','   ip ospf area 0',
    'ip access-list EDGE','   10 permit ip any any','   20 deny ip any any',
    'ip access-list ADMIN','   10 deny ip any any',
    'ip prefix-list ROUTES','   seq 10 permit 192.0.2.0/24','   seq 20 deny 0.0.0.0/0 le 32',
    'route-map ACCEPT permit 10','   match ip address prefix-list ROUTES','route-map ACCEPT deny 20',
    'router bgp 65000','   maximum-paths 65 ecmp 65','   neighbor 192.0.2.2 remote-as 65001','   neighbor 192.0.2.2 route-map ACCEPT in',
    'router ospf 1','   router-id 192.0.2.1','   passive-interface Ethernet1','   redistribute connected'
  ].join('\n').replaceAll('EDGE','EDGE'+'A'.repeat(61)).replaceAll('ADMIN','ADMIN'+'B'.repeat(60))
    .replaceAll('ROUTES','ROUTES'+'C'.repeat(58))
  const result=convert(raw,{source:'eos',target:'nxos',confirmed:true})
  assert.equal(result.candidate,null)
  const lines=(code:string)=>result.findings.filter(f=>f.code===code).map(f=>f.lines)
  assert.deepEqual(lines('NX_INTERFACE'),[[7],[8],[9]])
  assert.deepEqual(lines('NX_ACL'),[[10,11,12],[13,14]])
  assert.deepEqual(lines('NX_PREFIX'),[[15,16,17]])
  assert.deepEqual(lines('NX_ROUTING_POLICY'),[[18,19,20]])
  assert.deepEqual(lines('NX_BGP'),[[21,22,23,24]])
  assert.deepEqual(lines('NX_OSPF'),[[25,26,27,28]])
  assert.ok(result.statements.slice(0,6).every(s=>s.status==='withheld'))
  assert.ok(result.statements.slice(6).every(s=>s.status==='needs input'))
})
test('NX-OS omissions distinguish settings from headers and effective feature dependencies',()=>{
  const raw=['version 10.4(2)F','feature lacp','system default switchport','vlan 10','  state active',
    'interface Ethernet1/1','  switchport access vlan 10','  no shutdown','exit'].join('\n')
  const result=convert(raw,{source:'nxos',target:'eos',confirmed:true})
  assert.equal(result.status,'candidate ready for lab')
  assert.deepEqual(result.findings.filter(f=>f.code==='OMITTED_SETTING').map(f=>f.lines[0]).sort(),[2,3])
  assert.ok(result.statements[4].targets.length)
  const used=convert(trunk,{source:'nxos',target:'eos',confirmed:true})
  assert.ok(used.statements[1].targets.length)
  assert.ok(used.statements[2].targets.length)
  assert.ok(!used.findings.some(f=>f.code==='OMITTED_SETTING'))
})
test('NX-OS tagged handoff, secondary address and forwarding errors identify their own settings',()=>{
  const port=['interface Ethernet1','  description Transit','  no switchport','  ip address 192.0.2.1/30','  ip address 198.51.100.1/24 secondary']
  const raw=['no ip routing',...port,'  ipv6 address 2001:db8::1/64','ip route 10.0.0.0/8 192.0.2.2'].join('\n')
  const result=convert(raw,{source:'eos',target:'nxos',confirmed:true})
  const unsupported=read('interface Ethernet1/1\n  no switchport\n  ip address 192.0.2.1/24 secondary')
  assert.ok(unsupported.errors.includes('NX_SECONDARY'))
  const valid=convert(raw.replace('no ip routing','ip routing\nipv6 unicast-routing'),{source:'eos',target:'nxos',confirmed:true})
  assert.match(valid.candidate!,/ip address 192\.0\.2\.1\/30\n  ip address 198\.51\.100\.1\/24 secondary/)
  assert.deepEqual(result.findings.find(f=>f.code==='NX_FORWARDING')?.lines,[1,5,6,8])
  const invalid=convert(trunk.replace('10,20-21','4000,20-21'),{source:'nxos',target:'eos',confirmed:true})
  assert.equal(invalid.candidate,null)
  assert.deepEqual(invalid.findings.find(f=>f.code==='NX_RESERVED_VLAN')?.lines,[13])
})
