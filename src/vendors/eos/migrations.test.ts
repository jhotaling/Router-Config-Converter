import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {convert} from '../../engine.ts'
import type {Options,Route} from '../../types.ts'

const example=(name:string)=>readFileSync(new URL('../../../test-pack/examples/'+name,import.meta.url),'utf8')
function eos(raw:string,options:Partial<Options>={}) {
  const result=convert(raw,{source:'eos',target:'eos',confirmed:true,...options})
  assert.equal(result.status,'candidate ready for lab',result.findings.map(f=>f.code).join(', '))
  assert.ok(result.candidate)
  return result
}
const paths=(routes:Route[])=>routes.map(r=>[r.vrf,r.prefix,r.nextHop,r.distance,r.egress,r.tag,r.label])

test('X03 retains all 840 dual-stack paths, including 280 floating backups',()=>{
  const raw=example('X03-eos-core.cfg')
  const result=eos(raw)
  const routes=result.after.routes
  assert.equal(routes.length,840)
  assert.equal(routes.filter(r=>r.prefix.includes(':')).length,420)
  assert.equal(routes.filter(r=>r.distance===180).length,280)
  assert.deepEqual(routes.filter(r=>r.prefix==='10.80.0.0/24').map(r=>r.nextHop),['192.0.2.2','192.0.2.6'])
  assert.deepEqual(paths(routes),paths(result.before.routes))
  assert.equal(eos(result.candidate!).candidate,result.candidate)
})

test('X04 policy keeps ordered ACLs, directional filters, distances and exact origin locations',()=>{
  const raw=example('X04-iosxe-policy.cfg')
  const {after,output}=eos(raw,{source:'iosxe'})
  assert.equal(after.routes.length,160)
  assert.equal(after.acls.length,481)
  assert.equal(after.prefixes.length,320)
  assert.equal(after.bgp?.networks.length,160)
  assert.deepEqual(after.bgp?.distance,[20,200,200])
  assert.deepEqual(after.acls.slice(0,3).map(r=>r.action),['permit','permit','deny'])
  assert.deepEqual(after.policies.map(r=>[r.name,r.prefixList,r.localPref,r.metric]),[
    ['IX-IN','FROM-IX',220,undefined],['IX-OUT','TO-IX',undefined,30]
  ])
  const peer=after.bgp!.peers[0]
  assert.deepEqual([peer.in,peer.out],['IX-IN','IX-OUT'])
  const lines=raw.split(/\r?\n/)
  const net=output.find(line=>line.text.trim()==='network 10.100.41.0/24')
  assert.equal(net?.lines.length,1)
  assert.equal(lines[net!.lines[0]-1].trim(),'network 10.100.41.0 mask 255.255.255.0')
})

test('EOS source references remain local for 1,000 BGP networks, 1,000 prefix-list entries and 1,000 secondary addresses',()=>{
  const indexes=Array.from({length:1000},(_,i)=>Math.floor(i/256)+'.'+i%256)
  const raw=[
    'ip routing','interface Ethernet4','   no switchport','   ip address 192.0.2.1/30',
    ...indexes.map(subnet=>'   ip address 10.'+subnet+'.1/24 secondary'),
    'ip prefix-list BRANCHES',
    ...indexes.map((subnet,i)=>'   seq '+(i+1)+' permit 10.'+subnet+'.0/24'),
    'route-map EXPORT permit 10','   match ip address prefix-list BRANCHES',
    'router bgp 65000','   neighbor 192.0.2.2 remote-as 65001','   neighbor 192.0.2.2 route-map EXPORT out',
    ...indexes.map(subnet=>'   network 10.'+subnet+'.0/24')
  ].join('\n')
  const result=eos(raw)
  assert.equal(result.after.ports[0].addresses.length,1001)
  assert.equal(result.after.bgp?.networks.length,1000)
  assert.equal(result.after.prefixes.length,1000)
  assert.ok(result.output.reduce((count,r)=>count+r.lines.length,0)<10000)
  for (const ref of result.output.filter(o=>/^   (network|ip address) /.test(o.text))) {
    assert.equal(ref.lines.length,1)
    assert.equal(result.statements[ref.lines[0]-1].text.trim(),ref.text.trim())
  }
})

test('EOS rewires egress interfaces independently inside overlapping VRFs and keeps discard paths',()=>{
  const raw=[
    'hostname tenant','vrf instance BLUE','vrf instance RED','ip routing vrf BLUE',
    'no ipv6 unicast-routing vrf BLUE','ip routing vrf RED','ipv6 unicast-routing vrf RED',
    'interface Ethernet1','   no switchport','   vrf BLUE','   ip address 192.0.2.1/30',
    'interface Ethernet2','   no switchport','   vrf RED','   ip address 192.0.2.1/30','   ipv6 address 2001:db8::1/64',
    'ip route vrf BLUE 10.0.1.0 255.255.255.0 Ethernet1 192.0.2.2 tag 33 name CLINIC',
    'ip route vrf RED 10.0.1.0/24 Ethernet2 192.0.2.2 tag 34 name FREIGHT',
    'ipv6 route vrf RED 2001:db8:10::/48 Ethernet2 2001:db8::2 150 tag 123 name V6',
    'ipv6 route vrf RED 2001:db8:20::/48 Null0 200','ip route vrf RED 10.20.0.0/16 Null0 200'
  ].join('\n')
  const result=eos(raw,{mapping:{Ethernet1:'Ethernet7',Ethernet2:'Ethernet8'}})
  assert.deepEqual(result.after.routes.map(r=>r.egress),['Ethernet7','Ethernet8','Ethernet8','Null0','Null0'])
  assert.deepEqual(result.after.routes.map(r=>r.tag),[33,34,123,undefined,undefined])
  assert.equal(result.after.routes[3].nextHop,'')
  assert.equal(result.after.vrfs[0].ipv6Routing,false)
  assert.equal(result.after.vrfs[1].ipv6Routing,true)
  assert.equal(result.after.ipRouting,undefined)
  const crossed=convert(raw.replace('Ethernet1 192.0.2.2','Ethernet2 192.0.2.2'),{source:'eos',target:'eos',confirmed:true})
  assert.equal(crossed.candidate,null)
  assert.ok(crossed.findings.some(f=>f.code==='ROUTE_EGRESS'))
})

test('EOS native activation, ECMP limits and speed survive while unsupported equivalents block export',()=>{
  const raw=[
    'hostname site','ip routing','interface Ethernet3','   no switchport','   speed forced 1000full',
    '   ip address 192.0.2.1/30','router bgp 65000','   maximum-paths 2 ecmp 4',
    '   no bgp default ipv4-unicast','   neighbor EDGE peer group','   neighbor EDGE remote-as 65020',
    '   neighbor 192.0.2.2 peer group EDGE','   address-family ipv4','      neighbor EDGE activate'
  ].join('\n')
  const result=eos(raw)
  assert.equal(result.after.ports[0].speed,'forced 1000full')
  assert.deepEqual([result.after.bgp?.maximumPaths,result.after.bgp?.ecmpLimit],[2,4])
  assert.match(result.candidate!,/neighbor 192\.0\.2\.2 activate/)
  for (const [source,code,target] of [
    [raw,'EOS_ECMP','iosxe'],
    [raw.replace('neighbor EDGE activate','no neighbor EDGE activate'),'EOS_BGP_INACTIVE','eos'],
    [raw.replace('maximum-paths 2 ecmp 4','maximum-paths 4 ecmp 2'),'EOS_ECMP','eos'],
    [raw+'\nend\nip routing','EOS_TRAILING','eos']
  ] as const) {
    const check=convert(source,{source:'eos',target,confirmed:true})
    assert.equal(check.candidate,null)
    assert.ok(check.findings.some(f=>f.code===code),code)
  }
})
