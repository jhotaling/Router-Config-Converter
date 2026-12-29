import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { emptyModel } from '../../common.ts'
import { prepare } from '../../import/index.ts'
import { compareRouting, validateRouting } from '../../routing/index.ts'
import type { Finding, Model, Options, OS } from '../../types.ts'
import { parse, render } from './index.ts'
import * as eos from '../eos/index.ts'

const fixture=(name:string)=>readFileSync(new URL('../../../test-pack/'+name, import.meta.url),'utf8')
function read(raw:string,os:OS='iosxe') {
  const {lines,findings}=prepare(raw)
  const model=emptyModel(os)
  const unmatched=new Set(lines.filter(l=>!l.skip).map(l=>l.n))
  const adapter=os==='eos'?eos:{parse}
  adapter.parse({model,os,lines,mark(n){unmatched.delete(n)},omit(n){unmatched.delete(n)},
    issue(n,code,message,severity='error'){unmatched.delete(n);findings.push({severity,code,message,lines:[n]})}})
  return {model,unmatched:[...unmatched],findings}
}
function checked(raw:string,os:OS='iosxe'){
  const {model,unmatched,findings}=read(raw,os)
  assert.deepEqual(unmatched,[])
  validateRouting(model,{source:os,target:os==='eos'?'iosxe':'eos'},findings)
  assert.deepEqual(findings.filter(f=>f.severity==='error'),[])
  return model
}
function roundTrip(m:Model) {
  const options:Options={source:m.os,target:'iosxe',confirmed:true}
  const output:string[]=[],findings:Finding[]=[]
  render(m,t=>output.push(t),options,findings)
  assert.deepEqual(findings.filter(f=>f.severity==='error'),[])
  const result=checked(output.join('\n'))
  compareRouting(m,result,findings)
  assert.deepEqual(findings.filter(f=>f.severity==='error'),[])
  assert.deepEqual(result.ports.map(p=>[p.name,p.addresses,p.shutdown]),m.ports.map(p=>[p.name,p.addresses,p.shutdown]))
  return output.join('\n')
}

test('Cisco S01 and L01 preserve source masks, shutdown, loopback and active next hop',()=>{
  const simple=checked(fixture('examples/S01-asr920-static.cfg'))
  assert.deepEqual(simple.ports.map(p=>p.addresses),[['203.0.113.9/32'],['192.0.2.1/30'],[]])
  assert.equal(simple.ports[2].shutdown,true)
  assert.match(roundTrip(simple),/^ip route 0.0.0.0 0.0.0.0 192.0.2.2$/m)
  const lab=checked(fixture('public-lab/L01-ios-static.cfg'),'ios')
  assert.equal(lab.routes[0].prefix,'192.168.2.0/24')
  assert.equal(lab.routes[0].nextHop,'10.1.11.2')
  roundTrip(lab)
})

test('Cisco C01 keeps first-match order, ACL direction and routing policy direction',()=>{
  const m=checked(fixture('examples/C01-asr920-bgp-acl.cfg'))
  assert.equal(m.ports[2].aclIn,'CLIENT-IN')
  assert.deepEqual(m.acls.map(r=>[r.seq,r.action,r.src,r.dst,r.port]),[
    [10,'permit','198.51.100.0/24','203.0.113.10/32','443'],
    [20,'deny','198.51.100.0/24','203.0.113.0/24',undefined],
    [30,'permit','any','any',undefined]
  ])
  assert.equal(m.bgp?.peers[0].in,'TRANSIT-IN')
  assert.equal(m.bgp?.peers[0].out,'TRANSIT-OUT')
  assert.deepEqual(m.bgp?.networks,['198.51.100.0/24','10.20.0.1/32'])
  roundTrip(m)
})

test('Cisco C02 and N01 retain individual tag stacks and bridge domains',()=>{
  const m=checked(fixture('examples/C02-asr920-evc.cfg'))
  const q=checked(fixture('examples/N01-asr920-qinq.cfg'))
  const summary=(m:Model)=>m.ports[0].services.map(s=>[s.id,s.outer,s.inner,s.pop,s.symmetric,s.bridge])
  assert.deepEqual(summary(m),[[17,310,undefined,1,true,77]])
  assert.deepEqual(summary(q),[[17,310,41,2,true,77],[18,310,42,2,true,78]])
  assert.deepEqual(q.ports.slice(1).map(p=>p.kind),['bdi','bdi'])
})

test('Cisco L02 resolves inheritance and blocks unmodeled redistribution risks',()=>{
  const {model:m,unmatched,findings}=read(fixture('public-lab/L02-ios-border.cfg'),'ios')
  assert.deepEqual(unmatched,[])
  for(const code of ['IOS_BGP_ADDPATH','IOS_BGP_DAMPENING','IOS_BGP_AGGREGATION','IOS_DUPLEX'])
    assert(findings.some(f=>f.code===code))
  assert.deepEqual(m.bgp?.peers.map(p=>[p.ip,p.remoteAs,p.community,p.updateSource]),[
    ['2.1.2.1','2','standard','Loopback0'],['2.1.2.2','2','standard','Loopback0']
  ])
  assert.deepEqual(m.ports.filter(p=>p.ospfArea==='1').map(p=>p.name),['Loopback0','GigabitEthernet1/0','GigabitEthernet2/0'])
  assert.equal(m.acls.find(r=>r.protocol==='tcp')?.port,'22')
  assert.equal(m.bgp?.maximumPaths,undefined)
})

test('Cisco destination L03 retains domains, five peers, both origins and path cap',()=>{
  const m=checked(fixture('public-lab/L03-veos-spine.cfg'),'eos')
  let i=0
  for (const p of m.ports) if(p.kind==='physical') p.name='GigabitEthernet0/0/'+(++i)
  const out=roundTrip(m)
  assert.equal(out.match(/remote-as /g)?.length,5)
  assert.equal(out.match(/send-community extended/g)?.length,5)
  assert.equal(out.match(/network .+ mask/g)?.length,2)
  assert.match(out,/maximum-paths 4/)
})

test('Cisco dual-stack VRF and OSPF default passive exceptions are resolved separately',()=>{
  const m=checked([
    'hostname Branch','ipv6 unicast-routing','vrf definition BLUE',' address-family ipv4',' exit-address-family',' address-family ipv6',' exit-address-family',
    'interface GigabitEthernet0/0/1',' vrf forwarding BLUE',' ip address 192.0.2.1 255.255.255.252',' ipv6 address 2001:db8::1/64',
    'ip route vrf BLUE 10.0.0.0 255.0.0.0 192.0.2.2','ipv6 route vrf BLUE 2001:db8:20::/64 2001:db8::2',
    'interface GigabitEthernet0/0/2',' ip address 10.10.0.1 255.255.255.252',
    'interface GigabitEthernet0/0/3',' ip address 10.20.0.1 255.255.255.252',
    'router ospf 1',' network 10.10.0.0 0.0.0.3 area 0',' network 10.20.0.0 0.0.0.3 area 1',
    ' passive-interface default',' no passive-interface GigabitEthernet0/0/2','end'
  ].join('\n'))
  assert.deepEqual(m.ports.map(p=>p.passive),[undefined,false,true])
  const out=roundTrip(m)
  assert.match(out,/vrf forwarding BLUE[\s\S]+ip address 192/)
  assert.match(out,/ipv6 route vrf BLUE 2001:db8:20::\/64 2001:db8::2/)
})

test('Cisco malformed masks, non-contiguous ACLs and inactive peering cannot silently translate',()=>{
  const {findings}=read([
    'interface Gi0/0/0',' ip address 10.0.0.1 255.0.255.0','ip access-list extended Test',
    ' permit ip 192.0.2.0 0.255.0.255 any','router bgp 65510',' no bgp default ipv4-unicast',' neighbor 10.0.0.2 remote-as 65520'
  ].join('\n'))
  assert.deepEqual(findings.map(f=>f.code),['IOS_MASK','IOS_ACL_RULE','IOS_BGP_INACTIVE'])
})

test('Cisco incomplete IPv4 address family blocks lost outbound policy, including before another top-level command',()=>{
  const raw=fixture('examples/C01-asr920-bgp-acl.cfg').split('  neighbor 192.0.2.2 route-map TRANSIT-OUT out')[0]
  const line=raw.split('\n').findIndex(s=>s.includes('address-family ipv4'))+1
  for(const suffix of ['', 'end', 'interface Loopback1\n shutdown']) {
    const {findings}=read(raw+suffix)
    assert.deepEqual(findings.find(f=>f.code==='IOS_TRUNCATED_AF')?.lines,[line])
  }
})

test('Cisco command-reference formatting with flattened BGP and legacy defaults',()=>{
  const raw=[
    'interface GigabitEthernet 0/0/1','ip address 192.0.2.1 255.255.255.252',
    'router bgp 64512','neighbor 192.0.2.2 remote-as 64513','address-family ipv4',
    'no auto-summary','no synchronization','neighbor 192.0.2.2 activate','exit-address-family'
  ].join('\n')
  assert.equal(checked(raw).bgp?.peers[0].remoteAs,'64513')
})

test('Cisco renderer identifies omitted speed and media without linking either to an emitted interface command',()=>{
  const raw=['interface Ethernet1','   no switchport','   speed 1000','   ip address 192.0.2.1/30','ip routing'].join('\n')
  const m=checked(raw,'eos')
  const p=m.ports[0]
  p.name='GigabitEthernet0/0/1'
  const findings:Finding[]=[], refs:number[]=[]
  render(m,(_,lines)=>refs.push(...lines),{source:'eos',target:'iosxe'},findings,prepare(raw).lines)
  assert.deepEqual(findings.map(f=>[f.code,f.severity,f.lines,f.primaryLine]),[['OMITTED_SETTING','warning',[3],3]])
  assert(!refs.includes(3))
  assert(refs.includes(4))
  // Exercise mapped media metadata without requiring EOS to accept another dialect's command.
  p.media='sfp'
  p.lines.push(6)
  findings.length=0
  render(m,()=>{}, {source:'eos',target:'iosxe'},findings,prepare(raw+'\n media-type sfp').lines)
  assert.deepEqual(findings.map(f=>[f.code,f.lines,f.primaryLine]),[['OMITTED_SETTING',[3],3],['OMITTED_SETTING',[6],6]])
  findings.length=0
  render(m,()=>{}, {source:'eos',target:'iosxe'},findings)
  assert.deepEqual(findings.map(f=>f.lines),[p.lines,p.lines])
})

test('Cisco renderer highlights original multipath and send-community commands on blocked translations',()=>{
  const raw=[
    'ip routing','router bgp 65001','   maximum-paths 4 ecmp 4',
    '   neighbor 192.0.2.2 remote-as 65001','   neighbor 192.0.2.2 send-community'
  ].join('\n')
  const m=checked(raw,'eos')
  const findings:Finding[]=[]
  render(m,()=>{}, {source:'eos',target:'iosxe'},findings,prepare(raw).lines)
  assert.deepEqual(findings.map(f=>[f.code,f.primaryLine]),[['IOS_COMMUNITY',5],['IOS_IBGP_MULTIPATH',3]])
  for (const f of findings) assert(f.lines.includes(f.primaryLine!))
})
