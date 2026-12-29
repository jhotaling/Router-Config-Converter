// All inputs and assertions are defined from test requirements, with no RouteShift imports.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
export const base = fileURLToPath(new URL('.', import.meta.url))
export const root = fileURLToPath(new URL('../../', import.meta.url))
const cases = []
const links = {
  iosxe: ['GigabitEthernet0/0/1', 'GigabitEthernet0/0/2', 'Loopback0'],
  ios: ['GigabitEthernet0/1', 'GigabitEthernet0/2', 'Loopback0'],
  eos: ['Ethernet1', 'Ethernet2', 'Loopback0'],
  junos: ['ge-0/0/0', 'ge-0/0/1', 'lo0'],
  nxos: ['Ethernet1/1', 'Ethernet1/2', 'loopback0'],
  frr: ['eth1', 'eth2', 'lo']
}

function sample(os, complex) {
  const [wan, spare, loop] = links[os]
  if (os === 'junos') {
    return [
      'set system host-name qa-edge',
      'set interfaces '+wan+' description "West handoff"',
      'set interfaces '+wan+' unit 0 family inet address 192.0.2.1/30',
      'set routing-options static route 198.51.100.0/24 next-hop 192.0.2.2',
      ...(complex ? [
        'set interfaces '+wan+' unit 0 family inet6 address 2001:db8:1::1/64',
        'set interfaces '+loop+' unit 0 family inet address 10.77.0.1/32',
        'set interfaces '+spare+' description "Cold spare"',
        'set interfaces '+spare+' disable',
        'set routing-options rib inet6.0 static route 2001:db8:2::/64 next-hop 2001:db8:1::2'
      ] : []), ''
    ].join('\n')
  }
  const ios = os.startsWith('ios')
  const sw = ['nxos','eos'].includes(os)
  return [
    'hostname qa-edge',
    ...(os === 'eos' ? ['ip routing'] : []),
    ...(complex && (ios || os === 'eos') ? ['ipv6 unicast-routing'] : []),
    'interface '+wan,
    ' description West handoff',
    ...(sw ? [' no switchport'] : []),
    ' ip address 192.0.2.1'+(ios?' 255.255.255.252':'/30'),
    ...(complex ? [' ipv6 address 2001:db8:1::1/64'] : []),
    ' no shutdown', '!',
    ...(complex ? [
      'interface '+loop, ' ip address 10.77.0.1'+(ios?' 255.255.255.255':'/32'), '!',
      'interface '+spare, ' description Cold spare', ...(sw ? [' no switchport'] : []), ' shutdown', '!'
    ] : []),
    'ip route 198.51.100.0'+(ios?' 255.255.255.0':'/24')+' 192.0.2.2',
    ...(complex ? ['ipv6 route 2001:db8:2::/64 2001:db8:1::2'] : []),
    'end',''
  ].join('\n')
}

const dirs = [
  ['iosxe','eos'],['eos','iosxe'],['ios','eos'],
  ['junos','eos'],['eos','junos'],['iosxe','junos'],['junos','iosxe'],
  ['nxos','eos'],['eos','nxos'],['frr','eos'],['eos','frr']
]
for (const [src,dst] of dirs) for (const kind of ['simple','complex','conflict']) {
  const [a,b] = links[src], [x,y] = links[dst]
  const map = {[a]:x}
  if(kind !== 'simple') map[b] = kind === 'conflict' ? x : y
  cases.push({
    id:[src,dst,kind].join('-'), src,dst,kind,map,
    provenance:'Independent matrix, generated in qa/conversion/cases.mjs',
    input:sample(src,kind !== 'simple'),
    expect:kind === 'conflict' ? 'refuse' : 'candidate',
    facts:{
      host:'qa-edge',
      ports:[
        [x, ['192.0.2.1/30',...(kind === 'complex' ? ['2001:db8:1::1/64']:[])], false, 'West handoff'],
        ...(kind === 'complex' ? [[y,[],true,'Cold spare'],['loop',['10.77.0.1/32'],false]] : [])
      ],
      routes:[['198.51.100.0/24','192.0.2.2'],...(kind === 'complex' ? [['2001:db8:2::/64','2001:db8:1::2']]:[])]
    }
  })
}
const xeMap = {'GigabitEthernet0/0/1':'Ethernet1','GigabitEthernet0/0/2':'Ethernet2'}
const spineMap = Object.fromEntries([1,2,3,4,10].map((n,i)=>['Ethernet'+n,'GigabitEthernet0/0/'+(i+1)]))
const one = {'GigabitEthernet0/1':'Ethernet1'}
const dot = n => ({['GigabitEthernet0/0/'+n]:'Ethernet'+n})
const file = (id,src,dst,path,map,facts={},expect='candidate') => {
  const input = readFileSync(new URL(path,import.meta.url),'utf8')
  const entry={id,src,dst,kind:path.startsWith('holdouts')?'holdout':'starter',input,provenance:path,map,facts,expect}
  cases.push(entry)
  return entry
}
const pack = '../../test-pack/'
const example = pack+'examples/', lab = pack+'public-lab/'
const simple = file('S01','iosxe','eos',example+'S01-asr920-static.cfg',xeMap,{
  host:'EDGE-SIMPLE',
  ports:[['Ethernet1',['192.0.2.1/30'],false,'WAN handoff'], ['Ethernet2',[],true,'Spare'], ['loop',['203.0.113.9/32'],false]],
  routes:[['0.0.0.0/0','192.0.2.2']]
})
for(const dst of ['eos','iosxe']) {
  const transit=links[dst][0]
  file('S02-'+dst,'junos',dst,example+'S02-junos-dual-stack.set',{'ge-0/0/0':transit},{
    host:'mx-branch',ports:[[transit,['192.0.2.5/30','2001:db8:10::1/64'],false,'Transit to lab']],
    routes:[['198.51.100.0/24','192.0.2.6'],['2001:db8:20::/64','2001:db8:10::2']]
  })
}
const bgp=file('C01','iosxe','eos',example+'C01-asr920-bgp-acl.cfg',xeMap,{
  host:'EDGE-POLICY',
  ports:[['Ethernet1',['192.0.2.1/30'],false],['Ethernet2',['198.51.100.1/24'],false],['loop',['10.20.0.1/32'],false]],
  routes:[],asn:65010, peers:[['192.0.2.2',65020]],networks:['198.51.100.0/24','10.20.0.1/32'],acl:true
})
file('C02','iosxe','eos',example+'C02-asr920-evc.cfg',dot(3),{},'refuse')
file('N01','iosxe','eos',example+'N01-asr920-qinq.cfg',dot(3),{},'refuse')
file('L01','ios','eos',lab+'L01-ios-static.cfg',one,{
  host:'BR1',ports:[['Ethernet1',['10.1.11.1/30'],false]],routes:[['192.168.2.0/24','10.1.11.2']]
})
file('L02','ios','eos',lab+'L02-ios-border.cfg',{
  'GigabitEthernet0/0':'Ethernet1','GigabitEthernet1/0':'Ethernet2','GigabitEthernet2/0':'Ethernet3','Ethernet0/0':'Ethernet4'
},{},'partial')
function spine(n){
  const ranges = [1,2,3,4,10].map(i=>i===10?99+n:n*10+i)
  return {
    host:'spine'+n, ports:[...ranges.map((r,i)=>['GigabitEthernet0/0/'+(i+1),['10.10.'+r+'.1/24'],false]),['loop',['1.1.1.'+n+'/32'],false],['Loopback123',['192.168.123.'+n+'/32'],false]],
    routes:[],asn:65000,peers:ranges.map((r,i)=>['10.10.'+r+'.2',[65001,65001,65002,65002,65100][i]]),
    networks:['1.1.1.'+n+'/32','192.168.123.'+n+'/32']
  }
}
const l03=file('L03','eos','iosxe',lab+'L03-veos-spine.cfg',spineMap,{...spine(1),multipath:true},'mixed')
file('H-IOS','ios','eos','holdouts/ios-br2.cfg',one,{
  host:'BR2',ports:[['Ethernet1',['10.1.12.1/30'],false]],routes:[['192.168.2.0/24','10.1.12.2']]
})
file('H-EOS','eos','iosxe','holdouts/eos-spine2.cfg',spineMap,spine(2))
file('H-IOS-ACL','ios','eos','holdouts/ios-as2dept1.cfg',{'GigabitEthernet2/0':'Ethernet1','GigabitEthernet3/0':'Ethernet2'},{
  host:'as2dept1',ports:[['loop',['2.1.1.2/32'],false],['Ethernet1',['2.128.0.1/24'],false],['Ethernet2',['2.128.1.1/24'],false]],routes:[],
  aclName:'RESTRICT_HOST_TRAFFIC_IN',orderedActions:['permit ip','deny ip','permit icmp']
})
file('H-JUN','junos','eos','holdouts/junos-r1.set',{'ge-0/0/0':'Ethernet1'},{
  host:'r1',ports:[['Ethernet1',['10.1.0.0/31'],false],['loop',['10.0.0.1/32'],false]],routes:[['10.0.0.2/32','10.1.0.1']]
})
file('H-NX','nxos','eos','holdouts/nxos-r1.cfg',{'Ethernet1/1':'Ethernet1'},{
  host:'r1',ports:[['Ethernet1',['10.0.3.1/24'],false,'r2:Ethernet1/1'],['loop',['10.0.4.1/32'],false,'vtep']],routes:[['10.0.4.2/32','10.0.3.2']]
})
const frrActive=file('H-FRR','frr','eos','holdouts/frr-active.conf',{swp1:'Ethernet1'},{
  ports:[['Ethernet1',['10.1.1.1/24'],false],['loop',['1.1.1.1/32'],false]],asn:1,peers:[['10.1.1.5',5]],routes:[]
})
const routerA=file('H-XE','iosxe','eos','holdouts/iosxe-router-a.cfg',{'GigabitEthernet0/0/1':'Ethernet1','GigabitEthernet0/0/0':'Ethernet2'},{
  ports:[['Ethernet1',['172.16.10.1/24'],false],['Ethernet2',['172.17.0.1/24'],false]],asn:40000,peers:[['172.16.10.2',45000]],routes:[]
})

function mutate(entry,id,changes){
  cases.push({...entry,kind:'regression',id,provenance:'Derived from '+entry.id,expect:'refuse',...changes})
}
mutate(frrActive,'H-FRR-datacenter',{input:'frr defaults datacenter\n'+frrActive.input,expect:'candidate'})
mutate(routerA,'H-XE-BFD',{input:routerA.input.replace('!\ninterface GigabitEthernet0/0/0',' bfd interval 200 min_rx 200 multiplier 5\n!\ninterface GigabitEthernet0/0/0').replace(/\nend/,'\n neighbor 172.16.10.2 fall-over bfd\nend')})
mutate(simple,'BOM',{input:'\ufeff'+simple.input.replace(/\r?\n/g,'\r\n'),expect:'candidate'})
mutate(simple,'invalid-mask',{input:simple.input.replace('255.255.255.252','255.255.0.252')})
mutate(simple,'reserved-port',{map:{...xeMap,'GigabitEthernet0/0/1':'Ethernet999'}})
mutate(simple,'no-confirm',{confirm:false,expect:'review'})
mutate(l03,'missing-port',{map:Object.fromEntries(Object.entries(spineMap).slice(0,4))})
mutate(bgp,'dangling-policy',{input:bgp.input.replace(/^ip prefix-list TO-TRANSIT .*\r?\n/m,'')})
mutate(bgp,'truncated-af',{input:bgp.input.split('  neighbor 192.0.2.2 route-map TRANSIT-OUT')[0]})
mutate(bgp,'dangling-acl',{input:bgp.input.replace('ip access-group CLIENT-IN in','ip access-group MISSING in')})
mutate(simple,'network-next-hop',{input:simple.input.replace('192.0.2.2','192.0.2.0')})
mutate(simple,'local-next-hop',{input:simple.input.replace('192.0.2.2','192.0.2.1')})
mutate(simple,'broadcast-next-hop',{input:simple.input.replace('192.0.2.2','192.0.2.3')})
mutate(simple,'unsupported-nested',{input:simple.input.replace(' description WAN handoff',' service-policy input TEST-POLICY')})
const junos=cases.find(c=>c.id==='S02-eos')
mutate(junos,'inactive-transit',{input:junos.input+'deactivate interfaces ge-0/0/0\n'})
mutate(junos,'hierarchy',{input:[
  'system { host-name mx-branch; }',
  'interfaces { ge-0/0/0 { description "Transit to lab"; unit 0 {',
  ' family inet { address 192.0.2.5/30; }',
  ' family inet6 { address 2001:db8:10::1/64; }',
  '} } }',
  'routing-options {',
  ' static { route 198.51.100.0/24 next-hop 192.0.2.6; }',
  ' rib inet6.0 { static { route 2001:db8:20::/64 next-hop 2001:db8:10::2; } }',
  '}',''
].join('\n'),expect:'candidate'})
mutate(simple,'marker-known',{input:simple.input.replace('hostname','username testrunner secret 0 FAKE_MARKER_T11\nhostname')})
mutate(simple,'marker-unknown',{input:simple.input.replace(' description Spare',' opaque-binding FAKE_MARKER_T11')})
mutate(simple,'oversize',{input:'!'.repeat(5*1024*1024)+'\n'+simple.input,expect:'oversize'})
export {cases}
