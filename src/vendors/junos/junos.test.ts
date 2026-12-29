import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {convert} from '../../engine.ts'
import type {OS} from '../../types.ts'

const dual=readFileSync(new URL('../../../test-pack/examples/S02-junos-dual-stack.set',import.meta.url),'utf8')
const hierarchy=`
system { host-name mx-branch; }
interfaces {
    ge-0/0/0 {
        description "Transit to lab";
        unit 0 {
            family inet { address 192.0.2.5/30; }
            family inet6 { address 2001:db8:10::1/64; }
        }
    }
}
routing-options {
    static { route 198.51.100.0/24 next-hop 192.0.2.6; }
    rib inet6.0 { static { route 2001:db8:20::/64 next-hop 2001:db8:10::2; } }
}`

function success(text:string,source:OS|'auto',target:OS) {
  const result=convert(text,{source,target,confirmed:true})
  if (!result.candidate) assert.fail(JSON.stringify(result.findings))
  assert.equal(result.status,'candidate ready for lab')
  assert(!result.statements.some(s=>s.status==='unparsed'))
  return result.candidate
}
for (const os of ['eos','iosxe'] as const) {
  test('Junos set and hierarchy preserve dual stack on '+os,()=>{
    const native=success(dual,'auto',os)
    assert.equal(success(hierarchy,'auto',os),native)
    assert.match(native,/ipv6 address 2001:db8:10::1\/64/i)
    assert.match(native,/ipv6 route 2001:db8:20::\/64 2001:db8:10::2/i)
    assert.doesNotMatch(native,/\bvlan\b/i)
    const back=success(native,os,'junos')
    for (const line of dual.trim().split(/\r?\n/)) assert(back.split('\n').includes(line),line)
  })
  test('Junos routing instances remain isolated on '+os,()=>{
    const input=['RED','BLUE'].map((vrf,i)=>[
      'set routing-instances '+vrf+' instance-type virtual-router',
      'set routing-instances '+vrf+' interface ge-0/0/'+i+'.0',
      'set interfaces ge-0/0/'+i+' unit 0 family inet address 192.0.2.1/29',
      'set interfaces ge-0/0/'+i+' unit 0 family inet6 address 2001:db8:10::1/64',
      'set routing-instances '+vrf+' routing-options rib '+vrf+'.inet6.0 static route 2001:db8:20::/64 next-hop 2001:db8:10::'+(i+2),
      'set routing-instances '+vrf+' routing-options static route 198.51.100.0/24 next-hop 192.0.2.'+(i+2)
    ].join('\n')).join('\n')
    const native=success(input,'junos',os)
    assert.match(native,/ip route vrf RED .*192.0.2.2/)
    assert.match(native,/ip route vrf BLUE .*192.0.2.3/)
    const back=success(native,os,'junos')
    assert.match(back,/routing-instances RED interface ge-0\/0\/0\.0/)
    assert.match(back,/routing-instances BLUE interface ge-0\/0\/1\.0/)
    assert.match(back,/routing-instances RED routing-options rib RED\.inet6\.0 .*next-hop 2001:db8:10::2/)
    assert.match(back,/routing-instances BLUE routing-options rib BLUE\.inet6\.0 .*next-hop 2001:db8:10::3/)
  })
  test('Junos OSPF area and passive LAN on '+os,()=>{
    const input=[
      'set routing-options router-id 192.0.2.1',
      'set interfaces ge-0/0/0 unit 0 family inet address 192.0.2.1/30',
      'set interfaces ge-0/0/1 unit 0 family inet address 198.51.100.1/24',
      'set protocols ospf area 0.0.0.0 interface ge-0/0/0.0',
      'set protocols ospf area 0.0.0.7 interface ge-0/0/1.0 passive',
    ].join('\n')
    const native=success(input,'junos',os)
    const back=success(native,os,'junos')
    for (const line of input.split('\n')) assert(back.split('\n').includes(line),line)
  })
  test('Junos preserves terminating BGP policies via '+os,()=>{
    const input=`
set interfaces ge-0/0/0 unit 0 family inet address 192.0.2.1/30
set routing-options autonomous-system 65001
set routing-options router-id 192.0.2.1
set policy-options prefix-list ALLOWED 203.0.113.0/24
set policy-options policy-statement IMPORT term match from prefix-list ALLOWED
set policy-options policy-statement IMPORT term match then accept
set policy-options policy-statement IMPORT term default then reject
set policy-options policy-statement EXPORT term match from protocol bgp
set policy-options policy-statement EXPORT term match from prefix-list ALLOWED
set policy-options policy-statement EXPORT term match then accept
set policy-options policy-statement EXPORT term default then reject
set protocols bgp group EDGE type external
set protocols bgp group EDGE peer-as 65002
set protocols bgp group EDGE import IMPORT
set protocols bgp group EDGE export EXPORT
set protocols bgp group EDGE neighbor 192.0.2.2`
    const native=success(input,'junos',os)
    assert.match(native,/neighbor 192\.0\.2\.2 route-map IMPORT in/)
    assert.match(native,/neighbor 192\.0\.2\.2 route-map EXPORT out/)
    const back=success(native,os,'junos')
    assert.match(back,/from protocol bgp/)
    assert.match(back,/then reject/)
    const broad=input.replace('set policy-options policy-statement EXPORT term match from protocol bgp','')
    assert.equal(convert(broad,{source:'junos',target:os,confirmed:true}).candidate,null)
  })
}

test('Junos inactive paths, comments and punctuation are inert',()=>{
  const text=`
  interfaces {
    inactive: ge-0/0/1 { unit 0 { family inet { address 198.51.100.48/24; } } }
    ge-0/0/0 {
      description "Transit; { lab }";
      unit 0 { family inet { /* note
      */ address 192.0.2.1/30; } }
    }
  }`
  const native=success(text,'junos','eos')
  assert.match(native,/description Transit; \{ lab \}/)
  assert.doesNotMatch(native,/198\.51\.100/)
  const flat=success(dual+'\ndeactivate routing-options static','junos','eos')
  assert.doesNotMatch(flat,/198\.51\.100/)
})

test('Inline comments, unknown blocks and inactive paths stay out of previews',()=>{
  const markers=['/* PRIVATE_MARKER */','# PRIVATE_MARKER']
  for (const marker of markers) {
    const result=convert(dual.trim()+' '+marker,{source:'junos',target:'eos',confirmed:true})
    assert(result.candidate)
    assert(!JSON.stringify(result).includes('PRIVATE_MARKER'))
  }
  for (const head of ['inactive: private PRIVATE_MARKER','unrecognized PRIVATE_MARKER']) {
    const result=convert(hierarchy+'\n'+head+' {\n  value;\n}',{source:'junos',target:'eos',confirmed:true})
    assert(!JSON.stringify(result).includes('PRIVATE_MARKER'))
    assert.equal(!!result.candidate,head.startsWith('inactive:'))
  }
})

test('Junos refuses unsupported semantics and incomplete input',()=>{
  for (const text of [
    hierarchy.slice(0,-1), dual.replace('unit 0','unit 10'),dual.replace('inet6.0','inet.0'),
    hierarchy+'\nunknown { }',
    dual+'\nset routing-instances RED instance-type vrf',
    dual+'\nset protocols ospf area 0 interface ge-0/0/7.0',
    dual+'\nset policy-options policy-statement IN term ONE from prefix-list NET',
    dual+'\nset interfaces ge-0/0/0 description "broken',
    dual+'\nset interfaces ge-0/0/0 unit 0 family inet filter input MY-FILTER',
    hierarchy+'\nprotocols { bgp { inactive: group test { type external; } unsupported true; } }',
  ]) {
    const result=convert(text,{source:'junos',target:'eos',confirmed:true})
    assert.equal(result.status,'blocked')
    assert.equal(result.candidate,null)
    assert(!result.findings.some(f=>f.code==='SOURCE_PARSE' || f.code==='TRANSLATION_STOPPED'))
  }
})

test('Junos speed and media omissions identify the original commands without tracing them to unrelated output',()=>{
  for(const source of ['eos','iosxe'] as const) {
    const commands=[
      'ip routing',
      source==='eos'?'interface Ethernet1':'interface GigabitEthernet0/0/1',
      ' description Transit',
      ' no switchport',
      source==='eos'?' ip address 192.0.2.1/30':' ip address 192.0.2.1 255.255.255.252',
      ' speed 1000',
      ...(source==='iosxe'?[' media-type sfp']:[]),
      ' no shutdown'
    ]
    const r=convert(commands.join('\n'),{source,target:'junos',confirmed:true})
    assert(r.candidate,JSON.stringify(r.findings))
    const warnings=r.findings.filter(f=>f.code==='OMITTED_SETTING')
    assert.deepEqual(warnings.map(f=>f.primaryLine),source==='iosxe'?[6,7]:[6])
    for (const warning of warnings) {
      const n=warning.primaryLine!
      assert.equal(warning.severity,'warning')
      assert.deepEqual(warning.lines,[n])
      assert.equal(r.statements[n-1].text.trim(),commands[n-1].trim())
      assert.deepEqual(r.statements[n-1].targets,[])
      assert(!r.output.some(o=>o.lines.includes(n)))
    }
    const address=r.output.find(o=>o.text.includes(' address '))!
    assert(address.lines.includes(5) && !address.lines.includes(3))
    const description=r.output.find(o=>o.text.includes(' description '))!
    assert(description.lines.includes(3) && !description.lines.includes(5))
  }
})

test('Junos forwarding and platform errors point to the exact cause',()=>{
  const commands=[
    'hostname TEST','no ip routing','no ipv6 unicast-routing','interface Ethernet1',
    ' no switchport',' ip address 192.0.2.1/30',' ipv6 address 2001:db8::1/64',
    ' mtu 9000','router bgp 65000',' network 192.0.2.0/30',' maximum-paths 2'
  ]
  const r=convert(commands.join('\n'),{source:'eos',target:'junos',confirmed:true})
  assert.equal(r.candidate,null)
  for (const n of [2,3,8,10,11]) {
    const problem=r.findings.find(f=>f.code==='JUNOS_TARGET' && f.primaryLine===n)
    assert(problem,commands[n-1])
    assert.deepEqual(problem.lines,[n])
  }
})
