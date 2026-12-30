// Rebuild the deterministic synthetic scale fixtures with node test-pack/scale/generate.mjs.
// All topology and expected values below are authored independently of the converter.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { isIP } from 'node:net'

const hex=n=>n.toString(16)
const mask=len=>[0,8,16,24].map(offset=>256-2**(8-Math.min(8,Math.max(0,len-offset)))).join('.')
const physical=(name,description,addresses,vrf)=>({name,description,addresses,shutdown:false,vrf})
const loop=(name,v4,v6)=>physical(name,'Router identity',v6?[v4+'/32',v6+'/128']:[v4+'/32'])
const route=(prefix,nextHop,vrf,distance)=>({prefix,nextHop,vrf,distance})
const via=(ip,nextHop,vrf,failedHop)=>({ip,nextHop,vrf,failedHop})
const iosxe={source:'iosxe',sourceModel:'ASR-920-24SZ-IM',sourceVersion:'17.x'}
const anchors={}

// The generator emits source syntax from this lab's address plan. No production
// parser, model helper, renderer, defaults or inventory are imported.
function cisco({hostname,ports,routes}){
  const lines=['version 17.6','hostname '+hostname,'ip routing']
  if(ports.some(p=>p.addresses.some(a=>a.includes(':'))))lines.push('ipv6 unicast-routing')
  for(const p of ports){
    lines.push('!','interface '+p.name,' description '+p.description)
    if(!p.addresses.length)lines.push(' no ip address')
    for(const cidr of p.addresses){
      const [ip,len]=cidr.split('/')
      lines.push(ip.includes(':')?' ipv6 address '+cidr:` ip address ${ip} ${mask(+len)}`)
    }
    if(!p.name.startsWith('Loopback'))lines.push(p.shutdown?' shutdown':' no shutdown')
    if(p.aclIn)lines.push(' ip access-group '+p.aclIn+' in')
  }
  lines.push('!')
  for(const r of routes){
    const [ip,len]=r.prefix.split('/')
    const prefix=ip.includes(':')?'ipv6 route '+r.prefix:`ip route ${ip} ${mask(+len)}`
    lines.push(prefix+' '+r.nextHop+(r.distance?' '+r.distance:''))
  }
  return lines
}

function edge(){
  // All branch CPEs share an Ethernet transport. Voice gateways are pooled in
  // groups of 21 branches. Probe hosts take a distinct pair of collectors.
  const ports=[
    loop('Loopback0','10.255.0.1','2001:db8:ffff::1'),
    physical('GigabitEthernet0/0/1','Branch metro handoff',['192.0.2.1/24','2001:db8:ff00::1/64']),
    {...physical('GigabitEthernet0/0/2','Reserved disaster recovery circuit',[]),shutdown:true},
  ]
  const routes=[route('0.0.0.0/0','192.0.2.254'),route('::/0','2001:db8:ff00::fe')]
  for(let i=0;i<165;i++){
    const region=16+Math.floor(i/16), block=(i%16)*16
    const voice=173+Math.floor(i/21)
    const net=`10.${region}.`, v6='2001:db8:'+hex(0x1000+i)
    routes.push(
      route(net+block+'.0/20','192.0.2.'+(i+2)),
      route(net+(block+12)+'.0/24','192.0.2.'+voice),
      route(net+(block+15)+'.251/32','192.0.2.'+(190+i%2)),
      route(v6+'::/56','2001:db8:ff00::'+hex(i+2)),
      route(v6+':c::/64','2001:db8:ff00::'+hex(voice))
    )
  }
  const expected={...iosxe,file:'X01-iosxe-edge.cfg',hostname:'METRO-EDGE',ports,vrfs:[],routes,
    probes:[via('10.16.2.37','192.0.2.2'),via('10.16.12.3','192.0.2.173'),
      via('10.16.15.251','192.0.2.190'),via('10.16.15.250','192.0.2.2'),
      via('10.26.65.2','192.0.2.166'),via('198.51.100.5','192.0.2.254'),
      via('2001:db8:10a4:c::42','2001:db8:ff00::b4'),via('2001:db8:7777::5','2001:db8:ff00::fe')]}
  return [expected,[...cisco(expected),'end']]
}

function regional(){
  // A managed-service router hosts two isolated tenants with overlapping
  // service ranges. Both sides use the same link addresses, but distinct peers.
  const vrfs=['CLINIC','FREIGHT'], hostname='REGIONAL-A'
  const ports=[loop('lo0','10.255.0.2','2001:db8:ffff::2'),
    ...vrfs.map((vrf,i)=>physical('ge-0/0/'+i,vrf+' transit',['198.51.100.1/24','2001:db8:ff10::1/64'],vrf))]
  const lines=['set system host-name '+hostname], routes=[]
  for(const {name,description,addresses} of ports){
    lines.push(`set interfaces ${name} description "${description}"`)
    for(const a of addresses)lines.push(`set interfaces ${name} unit 0 family ${a.includes(':')?'inet6':'inet'} address ${a}`)
  }
  for(const [i,vrf] of vrfs.entries()){
    const scope='set routing-instances '+vrf
    lines.push(scope+' instance-type virtual-router',scope+' interface ge-0/0/'+i+'.0')
    for(let n=0;n<102;n++){
      const block=(n%32)*8
      const v4='172.'+(16+Math.floor(n/32))+'.', v6='2001:db8:'+hex(0x2000+n)
      const pe=2+i*110+n, relay=230+i*10+n%5
      routes.push(
        route(v4+block+'.0/21','198.51.100.'+pe,vrf),
        route(v4+(block+3)+'.192/26','198.51.100.'+relay,vrf),
        route(v6+':1000::/52','2001:db8:ff10::'+hex(pe),vrf),
        route(v6+':1011::/64','2001:db8:ff10::'+hex(relay),vrf)
      )
    }
    for(const r of routes.filter(r=>r.vrf===vrf)){
      const table=r.prefix.includes(':')?`rib ${vrf}.inet6.0 `:''
      lines.push(`${scope} routing-options ${table}static route ${r.prefix} next-hop ${r.nextHop}`)
    }
  }
  const probes=[via('172.16.1.1','198.51.100.2','CLINIC'),via('172.16.1.1','198.51.100.112','FREIGHT'),
    via('172.16.3.193','198.51.100.230','CLINIC'),via('172.16.3.193','198.51.100.240','FREIGHT'),
    via('2001:db8:2065:1011::1','2001:db8:ff10::e7','CLINIC'),via('2001:db8:2065:1011::1','2001:db8:ff10::f1','FREIGHT'),
    via('172.16.1.1',null),via('2001:db8:2000:1000::8',null)]
  return [{source:'junos',sourceModel:'vMX',sourceVersion:'22.x',file:'X02-junos-regional.set',hostname,ports,vrfs,routes,probes},lines]
}

function core(){
  // 70 active/active cache pools and 140 stateful service pools. Stateful
  // services alternate preferred uplinks, with a floating path on the other.
  const hostname='DUAL-CORE'
  const ports=[loop('Loopback0','10.255.0.3','2001:db8:ffff::3'),
    physical('Ethernet1','North backbone',['192.0.2.1/30','2001:db8:ff21::1/126']),
    physical('Ethernet2','South backbone',['192.0.2.5/30','2001:db8:ff22::1/126'])]
  const lines=['hostname '+hostname,'ip routing','ipv6 unicast-routing']
  for(const p of ports){
    lines.push('!','interface '+p.name,'   description '+p.description)
    if(p.name.startsWith('Ethernet'))lines.push('   no switchport')
    for(const a of p.addresses)lines.push((a.includes(':')?'   ipv6':'   ip')+' address '+a)
    if(p.name.startsWith('Ethernet'))lines.push('   no shutdown')
  }
  lines.push('!')
  const routes=[],v4=['192.0.2.2','192.0.2.6'],v6=['2001:db8:ff21::2','2001:db8:ff22::2']
  for(let i=0;i<210;i++){
    const p=i%2, backup=i<70?undefined:180
    for(const [prefix,hops] of [[`10.80.${i}.0/24`,v4],['2001:db8:'+hex(0x3000+i)+'::/48',v6]]){
      routes.push(route(prefix,hops[p]),route(prefix,hops[1-p],undefined,backup))
    }
  }
  for(const r of routes){
    lines.push((r.prefix.includes(':')?'ipv6':'ip')+` route ${r.prefix} ${r.nextHop}`+(r.distance?' '+r.distance:''))
  }
  lines.push('end')
  const probes=[via('10.80.0.8',v4),via('10.80.69.50',v4),via('10.80.70.8',v4[0]),
    via('10.80.70.8',v4[1],undefined,v4[0]),via('10.80.71.8',v4[1]),
    via('2001:db8:3000::8',v6),via('2001:db8:30d1::42',v6[1]),via('2001:db8:30d1::42',v6[0],undefined,v6[1]),
    via('198.51.100.8',null)]
  return [{source:'eos',sourceModel:'7020SR-24C2',sourceVersion:'4.x',file:'X03-eos-core.cfg',hostname,ports,vrfs:[],routes,probes},lines]
}

function policy(){
  const ports=[loop('Loopback0','10.255.0.4'),
    physical('GigabitEthernet0/0/1','Transit AS 65020',['192.0.2.1/30']),
    {...physical('GigabitEthernet0/0/2','Branch concentrator',['198.51.100.1/30']),aclIn:'BRANCH-IN'}]
  const routes=[],acls=[],prefixes=[],networks=[]
  const policies=[
    {name:'IX-IN',seq:10,action:'permit',prefixList:'FROM-IX',localPref:220},
    {name:'IX-OUT',seq:10,action:'permit',prefixList:'TO-IX',metric:30}
  ]
  const peer={ip:'192.0.2.2',remoteAs:'65020',in:'IX-IN',out:'IX-OUT'}
  const bgp={asn:'65010',routerId:'10.255.0.4',peers:[peer],networks}
  const expected={...iosxe,file:'X04-iosxe-policy.cfg',hostname:'BRANCH-EXCHANGE',ports,vrfs:[],routes,
    probes:[via('10.100.159.14','198.51.100.2'),via('10.100.160.14',null)],acls,prefixes,policies,bgp}
  const rules=[],acl='BRANCH-IN'
  for(let i=0;i<160;i++){
    const site='10.100.'+i+'.0', pool='10.120.'+i+'.0', base=i*30
    routes.push(route(site+'/24','198.51.100.2'))
    networks.push(site+'/24')
    prefixes.push({name:'FROM-IX',seq:10*(i+1),action:'permit',prefix:pool+'/24'},
      {name:'TO-IX',seq:10*(i+1),action:'permit',prefix:site+'/24'})
    // Each branch can reach its own HTTPS portal and time server, but is
    // denied any other access to the shared service block.
    for(const [protocol,host,port,offset] of [['tcp',10,'443',10],['udp',11,'123',20]]){
      const dst='10.120.'+i+'.'+host
      acls.push({name:acl,seq:base+offset,action:'permit',protocol,src:site+'/24',dst:dst+'/32',port})
      rules.push(` ${base+offset} permit ${protocol} ${site} 0.0.0.255 host ${dst} eq ${port}`)
    }
    acls.push({name:acl,seq:base+30,action:'deny',protocol:'ip',src:site+'/24',dst:'10.120.0.0/16'})
    rules.push(` ${base+30} deny ip ${site} 0.0.0.255 10.120.0.0 0.0.255.255`)
  }
  acls.push({name:acl,seq:5000,action:'permit',protocol:'ip',src:'any',dst:'any'})
  const lines=[...cisco(expected),'!','ip access-list extended '+acl,...rules,' 5000 permit ip any any','!']
  for(const name of ['FROM-IX','TO-IX']){
    for(const p of prefixes.filter(p=>p.name===name))lines.push(`ip prefix-list ${name} seq ${p.seq} permit ${p.prefix}`)
  }
  for(const p of policies){
    lines.push('!',`route-map ${p.name} permit 10`,' match ip address prefix-list '+p.prefixList,
      p.localPref?' set local-preference '+p.localPref:' set metric '+p.metric)
  }
  lines.push('!','router bgp '+bgp.asn,' bgp router-id '+bgp.routerId,
    ` neighbor ${peer.ip} remote-as ${peer.remoteAs}`,' address-family ipv4')
  for(const n of networks)lines.push('  network '+n.split('/')[0]+' mask 255.255.255.0')
  lines.push(`  neighbor ${peer.ip} activate`,`  neighbor ${peer.ip} route-map IX-IN in`,
    `  neighbor ${peer.ip} route-map IX-OUT out`,' exit-address-family','end')
  return [expected,lines]
}


function campus(){
  // The native VLAN is local to each building, allowed only on its LACP trunk.
  // There is no gateway in these parking VLANs and no routed path between VRFs.
  const hostname='CAMPUS-DIST',vrfs=['RESEARCH','OPERATIONS','TRAINING','VOICE']
  const ports=[],routes=[],vlans=[],probes=[]
  const lines=['version 10.3(4a)','hostname '+hostname,'feature lacp','feature interface-vlan']
  for(const [i,vrf] of vrfs.entries()){
    const base=100*(i+1)
    vlans.push({id:base,name:vrf+'-PARK'})
    for(let j=1;j<=24;j++)vlans.push({id:base+j,name:vrf+'-FLOOR-'+j})
  }
  for(const {id,name} of vlans)lines.push('vlan '+id,'  name '+name)
  for(const [i,vrf] of vrfs.entries()){
    const n=i+1,base=100*n,group=10*n
    const network=`192.0.2.${i*4+2}`,network6=`2001:db8:ff3${n}::2`
    routes.push(route('0.0.0.0/0',network,vrf),route('::/0',network6,vrf))
    probes.push(via('203.0.113.27',network,vrf),via('2001:db8:ffff::77',network6,vrf))
    lines.push('vrf context '+vrf,'  ip route 0.0.0.0/0 '+network,'  ipv6 route ::/0 '+network6)
    const switched={mode:'trunk',native:base,allowed:Array.from({length:25},(_,j)=>base+j)}
    const trunk=['  switchport','  switchport mode trunk',`  switchport trunk native vlan ${base}`,
      `  switchport trunk allowed vlan ${base}-${base+24}`]
    const po={...physical('Port-Channel'+group,vrf+' distribution',[]),...switched}
    ports.push(po)
    lines.push('interface port-channel'+group,'  description '+po.description,...trunk,'  no shutdown')
    for(let j=0;j<2;j++){
      const p={...physical('Ethernet1/'+(2*i+j+1),vrf+' leg '+(j+1),[]),...switched,bundle:group,lacp:'active'}
      ports.push(p)
      lines.push('interface '+p.name,'  description '+p.description,...trunk,
        `  channel-group ${group} mode active`,'  no shutdown')
    }
    const access={...physical('Ethernet1/'+(9+i),vrf+' help desk',[]),mode:'access',access:base+1}
    ports.push(access)
    lines.push('interface '+access.name,'  description '+access.description,'  switchport',
      '  switchport mode access','  switchport access vlan '+access.access,'  no shutdown')
    const uplink=physical('Ethernet1/'+(13+i),vrf+' upstream',
      [`192.0.2.${i*4+1}/30`,`2001:db8:ff3${n}::1/126`],vrf)
    ports.push(uplink)
    lines.push('interface '+uplink.name,'  description '+uplink.description,'  no switchport','  vrf member '+vrf,
      '  ip address '+uplink.addresses[0],'  ipv6 address '+uplink.addresses[1],'  no shutdown')
    for(let j=1;j<=24;j++){
      const svi=physical('Vlan'+(base+j),vrf+' floor '+j,
        [`10.${40+i}.${j}.1/24`,`2001:db8:${4000+n}:${hex(j)}::1/64`],vrf)
      ports.push(svi)
      lines.push('interface '+svi.name,'  description '+svi.description,'  vrf member '+vrf,
        '  ip address '+svi.addresses[0],'  ipv6 address '+svi.addresses[1],'  no shutdown')
    }
  }
  return [{source:'nxos',sourceModel:'N9K-C93180YC-EX',sourceVersion:'10.x',
    file:'X05-nxos-campus.cfg',hostname,ports,vlans,vrfs,routes,probes},lines]
}

function fabric(){
  // Four external partners receive disjoint sets of service announcements.
  // The local OSPF domain stays internal, without redistribution into BGP.
  const hostname='FABRIC-BORDER',routerId='10.255.0.6'
  const ports=[loop('lo',routerId)],routes=[],prefixes=[],policies=[],peers=[],networks=[]
  const ospf={process:'1',routerId,networks:[]},bgp={asn:'65060',routerId,peers,networks}
  for(let i=0;i<4;i++){
    const partner=i+1,inName='PARTNER-'+partner+'-IN',outName='PARTNER-'+partner+'-OUT'
    const ip='192.0.2.'+(i*4+2)
    ports.push(physical('eth'+i,'Partner '+partner,['192.0.2.'+(i*4+1)+'/30']))
    peers.push({ip,remoteAs:String(65101+i),in:inName,out:outName,community:'all'})
    policies.push({name:inName,seq:10,action:'permit',prefixList:'IMPORT-'+partner,localPref:200-i*10},
      {name:inName,seq:100,action:'deny'},
      {name:outName,seq:10,action:'permit',prefixList:'EXPORT-'+partner,metric:30+i*5},
      {name:outName,seq:100,action:'deny'})
    for(let j=0;j<64;j++){
      const prefix=`10.${150+i}.${j}.0/24`,remote=`10.${170+i}.${j}.0/24`
      const seq=(j+1)*10
      networks.push(prefix)
      routes.push(route(prefix,'198.51.100.'+(2+i*4+j%4)))
      prefixes.push({name:'IMPORT-'+partner,seq,action:'permit',prefix:remote},
        {name:'EXPORT-'+partner,seq,action:'permit',prefix})
    }
  }
  ports.push(physical('eth4','Service gateway pool',['198.51.100.1/27']))
  for(let i=0;i<2;i++)ports.push({...physical('eth'+(i+5),'OSPF backbone '+(i+1),
    ['203.0.113.'+(i*4+1)+'/30']),ospfArea:'0'})
  for(let i=0;i<6;i++)ports.push({...physical('eth'+(i+7),'Internal rack '+(i+1),
    [`10.190.${i}.1/24`]),ospfArea:'0',passive:true})
  const lines=['frr version 10.0','frr defaults traditional','hostname '+hostname]
  for(const p of ports){
    lines.push('interface '+p.name,' description '+p.description,' ip address '+p.addresses[0])
    if(p.ospfArea)lines.push(' ip ospf area '+p.ospfArea)
    if(p.passive)lines.push(' ip ospf passive')
    lines.push('exit')
  }
  for(const r of routes)lines.push(`ip route ${r.prefix} ${r.nextHop}`)
  for(const p of prefixes)lines.push(`ip prefix-list ${p.name} seq ${p.seq} permit ${p.prefix}`)
  for(const p of policies){
    lines.push(`route-map ${p.name} ${p.action} ${p.seq}`)
    if(p.prefixList)lines.push(' match ip address prefix-list '+p.prefixList)
    if(p.localPref)lines.push(' set local-preference '+p.localPref)
    if(p.metric)lines.push(' set metric '+p.metric)
    lines.push('exit')
  }
  lines.push('router ospf',' ospf router-id '+routerId,'exit','router bgp '+bgp.asn,
    ' bgp router-id '+routerId,' no bgp default ipv4-unicast',' bgp ebgp-requires-policy',' bgp network import-check')
  for(const p of peers)lines.push(` neighbor ${p.ip} remote-as ${p.remoteAs}`)
  lines.push(' address-family ipv4 unicast')
  for(const prefix of networks)lines.push('  network '+prefix)
  for(const p of peers)lines.push(`  neighbor ${p.ip} activate`,`  neighbor ${p.ip} route-map ${p.in} in`,`  neighbor ${p.ip} route-map ${p.out} out`)
  lines.push(' exit-address-family','exit')
  const probes=[via('10.150.0.14','198.51.100.2'),via('10.153.63.17','198.51.100.17'),via('10.150.64.15',null)]
  return [{source:'frr',sourceModel:'Linux',sourceVersion:'10.x',
    file:'X06-frr-fabric.cfg',hostname,ports,vrfs:[],routes,probes,prefixes,policies,ospf,bgp},lines]
}


// Exercise the hand-written lookup probes against the intended prefixes.
// These checks concern the authored input only. Candidate testing is separate.
function bits(address){
  const family=isIP(address)
  assert.ok(family,'Invalid fixture address '+address)
  if(family===4)return address.split('.').map(n=>(+n).toString(2).padStart(8,'0')).join('')
  const [head,tail]=address.split('::')
  const left=head?head.split(':'):[]
  const right=tail?tail.split(':'):[]
  const fields=[...left,...Array(8-left.length-right.length).fill('0'),...right]
  return fields.map(n=>parseInt(n,16).toString(2).padStart(16,'0')).join('')
}
function validatePlan(expected){
  const {ports,vrfs,routes,probes,bgp}=expected
  const links=ports.filter(p=>!p.shutdown&&!/^(?:lo0?|Loopback0)$/.test(p.name)).flatMap(p=>
    p.addresses.map(a=>{
      const [ip,len]=a.split('/'), key=bits(ip)
      return {key,net:key.slice(0,+len),vrf:p.vrf}
    }))
  const paths=routes.map(r=>{
    const [ip,len]=r.prefix.split('/'), key=bits(ip), hop=bits(r.nextHop)
    assert.equal(hop.length,key.length)
    assert.ok(!r.vrf||vrfs.includes(r.vrf))
    assert.ok(+len<=key.length&&!key.slice(+len).includes('1'),'Unaligned prefix '+r.prefix)
    const adjacent=links.filter(l=>l.vrf===r.vrf&&l.key.length===hop.length&&hop.startsWith(l.net))
    assert.equal(adjacent.length,1,'Expected one active uplink for '+r.nextHop)
    assert.notEqual(adjacent[0].key,hop)
    return {...r,length:key.length,net:key.slice(0,+len)}
  })
  for(const {ip,nextHop,vrf,failedHop} of probes){
    const key=bits(ip)
    const matches=paths.filter(p=>p.vrf===vrf&&p.length===key.length&&key.startsWith(p.net)&&p.nextHop!==failedHop)
    const longest=Math.max(...matches.map(p=>p.net.length))
    const specific=matches.filter(p=>p.net.length===longest)
    const preference=Math.min(...specific.map(p=>p.distance??1))
    const eligible=specific.filter(p=>(p.distance??1)===preference).map(p=>p.nextHop)
    assert.deepEqual(eligible.sort(),[nextHop??[]].flat().sort(),'Lookup probe '+ip)
  }
  if(bgp){
    const prefixes=new Set(routes.map(r=>r.prefix))
    for(const network of bgp.networks)assert.ok(prefixes.has(network),'Unbacked advertisement '+network)
    for(const neighbor of bgp.peers)for(const direction of ['in','out']){
      const name=neighbor[direction]
      assert.ok(expected.policies.some(p=>p.name===name),'Missing peer policy '+name)
    }
  }
}

const check=process.argv.includes('--check')
function publish(relative,value){
  const file=new URL(relative,import.meta.url)
  if(check)assert.equal(readFileSync(file,'utf8'),value,relative+' differs from the generator')
  else writeFileSync(file,value)
}
for(const fn of [edge,regional,core,policy,campus,fabric]){
  const [expected,lines]=fn()
  const body=lines.join('\n')+'\n'
  const id=expected.file.slice(0,3)
  const commands=lines.filter(s=>s.trim()&&!/^(?:!|#|(?:frr )?version |end$|exit)/.test(s.trim())).length
  assert.ok(commands>=800)
  assert.equal(new Set(expected.routes.map(r=>JSON.stringify(r))).size,expected.routes.length)
  validatePlan(expected)
  publish('../examples/'+expected.file,body)
  anchors[id]={...expected,lines:lines.length,commands,sha256:createHash('sha256').update(body).digest('hex')}
  console.log(id,lines.length,'lines,',commands,'commands,',expected.routes.length,'routes')
}
publish('expected.json',JSON.stringify(anchors,null,2)+'\n')
