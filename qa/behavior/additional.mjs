// Independent extra test cases, authored before integrated output. All synthetic.
// Two VRFs intentionally overlap. A third prefix exists only in BLUE.
const vrfs=['BLUE','GREEN']
const eNames=['Ethernet1','Ethernet2']
const xNames=['GigabitEthernet0/0/1','GigabitEthernet0/0/2']
const jNames=['ge-0/0/0','ge-0/0/1']
const nNames=['Ethernet1/1','Ethernet1/2']
const fNames=['eth1','eth2']
function vrfText(type,names){
  const eos=type==='eos'
  const lines=['hostname STORE']
  if(eos)lines.push('ip routing')
  for(const [i,v] of vrfs.entries()){
    if(eos)lines.push('vrf instance '+v,'ip routing vrf '+v)
    else lines.push('vrf definition '+v,' address-family ipv4',' exit-address-family','!')
    lines.push('interface '+names[i])
    if(eos)lines.push('   no switchport')
    lines.push(' '+(eos?'vrf ':'vrf forwarding ')+v,' ip address 192.0.2.1'+(eos?'/29':' 255.255.255.248'),' no shutdown','!')
    lines.push('ip route vrf '+v+' 203.0.113.0'+(eos?'/24':' 255.255.255.0')+' 192.0.2.'+(2+i))
    if(i===0)lines.push('ip route vrf BLUE 198.51.100.0'+(eos?'/24':' 255.255.255.0')+' 192.0.2.2')
  }
  return lines.join('\n')+'\nend\n'
}
const jVrf=[
  'set system host-name STORE',
  ...vrfs.flatMap((v,i)=>[
    'set interfaces '+jNames[i]+' unit 0 family inet address 192.0.2.1/29',
    'set routing-instances '+v+' instance-type virtual-router',
    'set routing-instances '+v+' interface '+jNames[i]+'.0',
    'set routing-instances '+v+' routing-options static route 203.0.113.0/24 next-hop 192.0.2.'+(i+2)
  ]),
  'set routing-instances BLUE routing-options static route 198.51.100.0/24 next-hop 192.0.2.2'
].join('\n')+'\n'
const l2Text=(nx,names)=>[
  'hostname ACCESS',
  ...(nx?['feature lacp','feature interface-vlan']:['ip routing']),
  'vlan 10',' name USERS','vlan 20',' name DATA',
  'interface '+(nx?'port-channel':'Port-Channel')+'7',' switchport',' switchport mode trunk',
  ' switchport trunk native vlan 10',' switchport trunk allowed vlan 10,20',' no shutdown','!',
  ...names.flatMap(p=>['interface '+p,' switchport',' switchport mode trunk',' switchport trunk native vlan 10',' switchport trunk allowed vlan 10,20',' channel-group 7 mode active',' no shutdown','!']),
  'interface Vlan10',' ip address 192.0.2.1/24',' no shutdown','!',
  'interface Vlan20',' ip address 198.51.100.1/24',' no shutdown','!','end'
].join('\n')+'\n'
function routeText(frr,names){
  return [
    ...(frr?['frr version 10.0','frr defaults traditional']:[]),
    'hostname EDGE-EXT','ip routing',
    ...names.flatMap((p,i)=>['interface '+p,...(frr?[]:[' no switchport']),' ip address '+(i?'198.51.100.1/24':'192.0.2.1/30'),' no shutdown','!']),
    'ip prefix-list IN seq 5 deny 203.0.113.0/25',
    'ip prefix-list IN seq 10 permit 203.0.113.0/24',
    'ip prefix-list OUT seq 10 permit 198.51.100.0/24',
    'route-map IMPORT permit 10',' match ip address prefix-list IN','!',
    'route-map EXPORT permit 10',' match ip address prefix-list OUT','!',
    'router bgp 65010',' '+(frr?'bgp ':'')+'router-id 192.0.2.1',' neighbor 192.0.2.2 remote-as 65020',
    ...(frr?[' address-family ipv4 unicast']:[]),
    '  network 198.51.100.0/24','  neighbor 192.0.2.2 route-map IMPORT in','  neighbor 192.0.2.2 route-map EXPORT out',
    ...(frr?[' exit-address-family']:[]),'!'
  ].join('\n')+'\n'
}
const ospfText=[
  'hostname CORE',
  'interface GigabitEthernet0/0/1',' ip address 192.0.2.1 255.255.255.252',' ip ospf 1 area 0',' no shutdown','!',
  'interface GigabitEthernet0/0/2',' ip address 198.51.100.1 255.255.255.0',' ip ospf 1 area 1',' no shutdown','!',
  'router ospf 1',' router-id 192.0.2.1',' passive-interface GigabitEthernet0/0/2','!','end'
].join('\n')+'\n'
const jOspf=[
  'set system host-name CORE',
  'set interfaces ge-0/0/0 unit 0 family inet address 192.0.2.1/30',
  'set interfaces ge-0/0/1 unit 0 family inet address 198.51.100.1/24',
  'set routing-options router-id 192.0.2.1',
  'set protocols ospf area 0.0.0.0 interface ge-0/0/0.0',
  'set protocols ospf area 0.0.0.1 interface ge-0/0/1.0 passive'
].join('\n')+'\n'

export const supplemental=[
  ['VRF-XJ','iosxe','junos',xNames,jNames,vrfText('iosxe',xNames)],
  ['VRF-JX','junos','iosxe',jNames,xNames,jVrf],
  ['VRF-EJ','eos','junos',eNames,jNames,vrfText('eos',eNames)],
  ['VRF-JE','junos','eos',jNames,eNames,jVrf],
  ['LAG-NE','nxos','eos',nNames,eNames,l2Text(true,nNames)],
  ['LAG-EN','eos','nxos',eNames,nNames,l2Text(false,eNames)],
  ['BGP-FE','frr','eos',fNames,eNames,routeText(true,fNames)],
  ['BGP-EF','eos','frr',eNames,fNames,routeText(false,eNames)],
  ['OSPF-XJ','iosxe','junos',xNames,jNames,ospfText],
  ['OSPF-JX','junos','iosxe',jNames,xNames,jOspf]
]
export const additionalExpected={
  VRF:{next:['192.0.2.2','192.0.2.3'],blueOnly:[true,false],afterBlueDown:[false,true],global:false},
  LAG:{members:2,active:2,untagged:'192.0.2.1/24',tag20:'198.51.100.1/24',tag30:null,afterOneFailure:true,afterBothFailures:false},
  BGP:{local:65010,peer:65020,accepted:['203.0.113.0/24'],advertised:['198.51.100.0/24'],via:'192.0.2.2',withdrawn:false},
  OSPF:{areas:[0,1],activeTransit:true,passiveLan:true,prefixes:['192.0.2.1/30','198.51.100.1/24'],neighborsAfterFailure:0}
}
