// Deliberately small independent reader. Every active source and target command
// in the large acceptance inputs must be consumed, including non-route settings.
import assert from 'node:assert/strict'
import { isIP } from 'node:net'
import { isDeepStrictEqual } from 'node:util'

const sort = values => [...values].sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))
const rows = text=>text.replace(/^\uFEFF/,'').trimEnd().split(/\r?\n/).map(s=>s.trim())
const relevant = s => s && !/^[!#]|^(?:exit(?:-address-family|-vrf)?|end|(?:frr )?version .+)$/i.test(s)
const loop = name=>/^(?:loopback0|lo0?|lo0\.0)$/i.test(name)
const logical = name=>/^(?:vlan|port-channel)\d+$/i.test(name)
const ios = os=>os==='ios'||os==='iosxe'
function expect(value,message){ if(!value)throw new Error(message) }
function equal(a,b,why){
  if(!isDeepStrictEqual(a,b)){
    let suffix=''
    if(Array.isArray(a)&&Array.isArray(b)){
      const i=a.findIndex((t,i)=>!isDeepStrictEqual(t,b[i]))
      suffix=i<0?' excess items':(' at '+(i+1)+' expected '+JSON.stringify(a[i])+' got '+JSON.stringify(b[i]))
    }
    throw new Error(why+suffix)
  }
}
function dotted(value,wildcard=false) {
  expect(isIP(value)===4,'Missing dotted mask')
  const bits=value.split('.').map(n=>(Number(n)^(wildcard?255:0)).toString(2).padStart(8,'0')).join('')
  expect(/^1*0*$/.test(bits),'Noncontiguous mask')
  return bits.replace(/0+$/,'').length
}
function address(value,version) {
  const family=isIP(value)
  expect(family&&(!version||version===family),'Unexpected address family')
  return family===4?value:new URL('http://['+value+']/').hostname.slice(1,-1)
}
function prefix(raw,version,mask){
  const [host,len,extra]=raw.split('/')
  const cidr=mask?dotted(mask):Number(len)
  const ip=address(host,version)
  expect(extra===undefined&&Number.isInteger(cidr)&&cidr>=0&&cidr<=(isIP(ip)===6?128:32),'Invalid CIDR length')
  return ip+'/'+cidr
}
function endpoint(tokens){
  const value=tokens.shift()
  if(value==='any')return 'any'
  if(value==='host')return address(tokens.shift(),4)+'/32'
  if(value.includes('/'))return prefix(value,4)
  return address(value,4)+'/'+dotted(tokens.shift(),true)
}
function route(state,vrf,destination,hop,rawDistance,version,n){
  const distance=rawDistance===undefined?null:Number(rawDistance)
  expect(distance===null||Number.isInteger(distance)&&distance>=1&&distance<=255,'Unexpected static distance')
  state.routes.push([vrf,prefix(destination,version),address(hop,version),distance])
  state.routeRows.push(n)
}
function port(state,name){
  const p=state.ports[name]??={addresses:[],description:'',disabled:false,vrf:'',routed:false,acl:[]}
  return p
}
function junos(state,line,n){
  let m
  if((m=line.match(/^set policy-options policy-statement (\S+) term (\S+) (from protocol static|then load-balance per-packet)$/))){
    state.ecmpTerms.push([m[1],m[2],m[3]])
    return
  }
  if((m=line.match(/^set routing-options forwarding-table export (\S+)$/))){state.ecmpExport=m[1];return}
  if((m=line.match(/^set system host-name (\S+)$/))){state.host=m[1];return}
  if((m=line.match(/^set interfaces (\S+) (?:unit 0 )?(.+)$/))){
    const p=port(state,m[1]),setting=m[2]
    if((m=setting.match(/^family (inet6?) address (\S+)$/)))p.addresses.push(prefix(m[2],m[1]==='inet'?4:6))
    else if((m=setting.match(/^description ("[^"]*"|\S+)$/)))p.description=m[1].replace(/^"|"$/g,'')
    else if(setting==='disable')p.disabled=true
    else throw Error('Unrecognized Junos interface clause, row '+n)
    return
  }
  if((m=line.match(/^set routing-instances (\S+) instance-type virtual-router$/))){state.vrfs.add(m[1]);return}
  if((m=line.match(/^set routing-instances (\S+) interface (\S+)\.0$/))){port(state,m[2]).vrf=m[1];return}
  if((m=line.match(/^set (?:routing-instances (\S+) )?routing-options (?:rib (\S+) )?static route (\S+) (qualified-next-hop|next-hop) (\S+)(?: preference (\d+))?$/))){
    const [,vrf='',rib,dst,selector,hop,weight]=m
    if(rib)expect(rib===(vrf?vrf+'.':'')+'inet6.0','Route in incorrect Junos RIB on line '+n)
    expect(!weight||selector==='qualified-next-hop','Preference must apply to the intended next hop')
    route(state,vrf,dst,hop,weight,rib?6:4,n)
    return
  }
  throw Error('Unrecognized Junos command on line '+n)
}
export function inspectFile(text,os) {
  const state={os,host:'',ports:{},vrfs:new Set(),routes:[],routeRows:[],v4:new Set(),v6:new Set(),vrfFamilies:{},
    rules:[],prefixes:[],terms:[],networks:[],peers:[],bgp:null,routerId:'',active:0,
    vlans:{},ospfId:'',ecmpTerms:[],ecmpExport:'',communities:[],activate:[],explicit:false}
  let current,scope='',policy='',acl='',list='',inBGP=false,inVRF=false,vlan='',ospf=false
  const lines=rows(text)
  for(const [i,line] of lines.entries()){
    const n=i+1
    if(!relevant(line)){
      if(/^(?:!|exit|exit-vrf)$/.test(line)){current=undefined;scope='';inVRF=false}
      continue
    }
    state.active++
    if(os==='junos'){junos(state,line,n);continue}
    let m
    if((m=line.match(/^hostname (\S+)$/))){state.host=m[1];continue}
    if((m=line.match(/^(ip routing|ipv6 unicast-routing)(?: vrf (\S+))?$/))){
      const versions=m[1]==='ip routing'?state.v4:state.v6
      versions.add(m[2]??''); continue
    }
    if(/^frr defaults (?:traditional|datacenter)$/.test(line)&&os==='frr')continue
    if(os==='nxos'&&/^feature (?:lacp|interface-vlan)$/.test(line))continue
    if((m=line.match(/^vlan (\d+)$/))){vlan=m[1];current=undefined;continue}
    if(vlan&&(m=line.match(/^name (\S+)$/))){state.vlans[vlan]=m[1];vlan='';continue}
    if((m=line.match(/^vrf(?: definition| context| instance)? (\S+)$/))&&(!current||line.startsWith('vrf context '))){
      current=undefined
      state.vrfs.add(m[1]);inVRF=true
      scope=os==='nxos'||os==='frr'?m[1]:''
      continue
    }
    if((m=line.match(/^interface (\S+)(?: vrf (\S+))?$/))){
      current=port(state,m[1]);current.vrf=m[2]??'';scope='';inVRF=false;continue
    }
    if(current){
      if((m=line.match(/^description (.+)$/))){current.description=m[1];continue}
      if(/^(?:no )?shutdown$/.test(line)){current.disabled=line==='shutdown';continue}
      if(line==='no switchport'){current.routed=true;continue}
      if(line==='switchport')continue
      if((m=line.match(/^switchport mode (access|trunk)$/))){current.mode=m[1];continue}
      if((m=line.match(/^switchport (access|trunk native|trunk allowed) vlan ([0-9,-]+)$/))){current[m[1]]=m[2];continue}
      if((m=line.match(/^channel-group (\d+) mode (active|passive)$/))){current.bundle=m[1]+' '+m[2];continue}
      if((m=line.match(/^ip ospf area (\S+)$/))){current.area=m[1];continue}
      if(line==='ip ospf passive'){current.passive=true;continue}
      if(line==='no ip address'){expect(!current.addresses.length,'Unexpected address removal');continue}
      if((m=line.match(/^(?:ip )?vrf(?: member| forwarding)? (\S+)$/))){
        expect(!current.addresses.length,'VRF must precede interface addressing')
        current.vrf=m[1]; continue
      }
      if((m=line.match(/^(ip|ipv6) address (\S+)(?: (\S+))?$/))){
        const version=m[1]==='ip'?4:6
        expect(Boolean(m[3])===(ios(os)&&version===4),'Unexpected address mask syntax line '+n)
        current.addresses.push(prefix(m[2],version,m[3]));continue
      }
      if((m=line.match(/^ip access-group (\S+) (in|out)$/))){current.acl.push([m[1],m[2]]);continue}
    }
    if((m=line.match(/^(ip|ipv6) route (.+)$/))){
      const version=m[1]==='ip'?4:6,fields=m[2].split(/\s+/)
      let vrf=scope
      if(fields[0]==='vrf'){fields.shift();vrf=fields.shift()}
      if(fields.at(-2)==='vrf'){vrf=fields.pop();fields.pop()}
      const dst=fields.shift()
      const dest=prefix(dst,version,ios(os)&&version===4?fields.shift():undefined)
      expect(fields.length===1||fields.length===2,'Unexpected route arguments line '+n)
      route(state,vrf,dest,fields[0],fields[1],version,n)
      continue
    }
    if((m=line.match(/^ip access-list (?:extended )?(\S+)$/))){acl=m[1];current=undefined;continue}
    if((m=line.match(/^(\d+) (permit|deny) (tcp|udp|ip) (.+)$/))){
      const rest=m[4].split(/\s+/),from=endpoint(rest),to=endpoint(rest)
      expect(acl&&(!rest.length||(rest.length===2&&rest[0]==='eq')),'Unsupported ACL shape')
      state.rules.push([acl,Number(m[1]),m[2],m[3],from,to,rest[1]??'']);continue
    }
    if((m=line.match(/^ip prefix-list (\S+)(?: (.+))?$/))){
      list=m[1]
      if(!m[2])continue
    }
    if((m=line.match(/^(?:ip prefix-list \S+ )?seq (\d+) (permit|deny) (\S+)$/))){
      state.prefixes.push([list,Number(m[1]),m[2],prefix(m[3],4)]);continue
    }
    if((m=line.match(/^route-map (\S+) (permit|deny) (\d+)$/))){
      policy=[m[1],m[2],Number(m[3])]
      state.terms.push([policy,'declare'])
      continue
    }
    if((m=line.match(/^(match ip address prefix-list|set local-preference|set metric) (\S+)$/))){state.terms.push([policy,m[1],m[2]]);continue}
    if(/^router ospf(?: \d+)?$/.test(line)){current=undefined;ospf=true;continue}
    if(ospf&&(m=line.match(/^(?:ospf )?router-id (\S+)$/))){state.ospfId=m[1];continue}
    if(ospf&&(m=line.match(/^passive-interface (\S+)$/))){port(state,m[1]).passive=true;continue}
    if((m=line.match(/^router bgp (\d+)$/))){state.bgp=Number(m[1]);inBGP=true;ospf=false;continue}
    if((m=line.match(/^address-family (ipv4|ipv6)(?: unicast)?$/))){
      if(inVRF&&!inBGP)(state.vrfFamilies[[...state.vrfs].at(-1)]??=[]).push(m[1])
      else expect(inBGP,'Unexpected address-family declaration')
      continue
    }
    if(inBGP){
      if(os==='eos' && line==='distance bgp 20 200 200'){state.bgpDistance=[20,200,200];continue}
      if(line==='no bgp default ipv4-unicast'){state.explicit=true;continue}
      if(os==='frr'&&line==='bgp ebgp-requires-policy'){state.requirePolicy=true;continue}
      if(os==='frr'&&line==='bgp network import-check'){state.requireRoute=true;continue}
      if((m=line.match(/^neighbor (\S+) send-community$/))){state.communities.push(m[1]);continue}
      if((m=line.match(/^(?:bgp )?router-id (\S+)$/))){state.routerId=m[1];continue}
      if((m=line.match(/^neighbor (\S+) (remote-as \d+|route-map \S+ (?:in|out)|activate)$/))){
        if(m[2]!=='activate')state.peers.push([m[1],m[2]])
        else state.activate.push(m[1])
        continue
      }
      if((m=line.match(/^network (\S+)(?: mask (\S+))?$/))){state.networks.push(prefix(m[1],4,m[2]));continue}
    }
    throw Error(os+' command outside independent reader on line '+n+' ('+line.split(/\s+/).slice(0,2).join(' ')+')')
  }
  expect(state.host,'No hostname')
  return state
}

export function summarize(s){
  const groups=new Map()
  for(const [vrf,prefix,,distance] of s.routes){
    const name=vrf+' '+prefix
    if(!groups.has(name))groups.set(name,[])
    groups.get(name).push(distance)
  }
  const all=[...groups.values()]
  return {hostname:s.host,active:s.active,interfaces:Object.keys(s.ports).length,
    addresses:Object.values(s.ports).reduce((n,p)=>n+p.addresses.length,0),
    vrfs:[...s.vrfs],routes:s.routes.length,ipv6:s.routes.filter(r=>r[1].includes(':')).length,
    equalCost:all.filter(values=>values.length===2&&values[0]===values[1]).length,
    floating:all.filter(values=>values.includes(null)&&values.includes(180)).length,
    acl:s.rules.length,bgpNetworks:s.networks.length,prefixRules:s.prefixes.length,localAS:s.bgp,
    vlans:Object.keys(s.vlans).length,passive:Object.values(s.ports).filter(p=>p.passive).length,
    ospf:Object.values(s.ports).filter(p=>p.area).length,bundleMembers:Object.values(s.ports).filter(p=>p.bundle).length}
}
export function qualify(id,source){
  const facts=summarize(source)
  expect(facts.active>=800,'Input below 800 active statements')
  expect(facts.interfaces>=3&&facts.addresses>=3,'Too few physical/logical interfaces')
  if(id==='X01'){
    expect(facts.routes===827&&facts.ipv6===331,'Expected branch routes and dual-stack defaults')
    expect(source.routes.filter(r=>r[1].endsWith('/32')).length===165,'Missing branch exceptions')
    expect(Object.values(source.ports).some(p=>p.disabled),'Missing spare')
  }else if(id==='X02'){
    expect(facts.routes===816&&facts.ipv6===408&&facts.vrfs.length===2,'Missing shared-address tenant routes')
    const subnets = vrf=>sort(source.routes.filter(r=>r[0]===vrf).map(r=>r[1]))
    equal(subnets('CLINIC'),subnets('FREIGHT'),'Expected overlapping tenants')
  }else if(id==='X03'){
    expect(facts.routes===840&&facts.equalCost===140&&facts.floating===280,'Wrong active/floating split')
  }else if(id==='X04'){
    expect(facts.routes===160&&facts.bgpNetworks===160&&facts.prefixRules===320&&facts.acl===481,'Missing policy controls')
    expect(source.peers.length===3&&source.terms.length===6,'Missing BGP peer or policy actions')
  }else if(id==='X05'){
    expect(facts.interfaces===116&&facts.vlans===100&&facts.vrfs.length===4&&facts.bundleMembers===8&&facts.routes===8,'Campus features missing')
  }else if(id==='X06'){
    expect(facts.ospf===8&&facts.passive===6&&facts.routes===256&&source.peers.length===12&&facts.bgpNetworks===256&&facts.prefixRules===512,'Fabric routing or policy missing')
  }
}
export function checkAudit(input,audit){
  const source=rows(input)
  expect(audit.statements.length===source.length,'Source line accounting mismatch')
  const bad=audit.statements.find((s,i)=>s.line!==i+1||relevant(source[i])&&!['transformed','preserved'].includes(s.status))
  expect(!bad,'Unexplained source status '+bad?.line+' '+bad?.status)
  const findings=audit.findings.filter(f=>/UNPARSED|UNSUPPORTED|OMITTED_SETTING|CREDENTIAL|WITHHELD/.test(f.code))
  expect(!findings.length,'Omitted or unsupported setting')
  const direct=audit.statements.filter(s=>/^(?:(?:ip|ipv6) route |set .*static route |(?:ip|ipv6) address |set interfaces .*family inet6? address )/.test(source[s.line-1]))
  const missing=direct.find(s=>!s.targets.some(t=>audit.output[t-1]?.lines.includes(s.line)))
  expect(!missing,'Missing link from source line '+missing?.line)
}

export function submitChecks(src,dst,mapping,category){
  const configured=Object.keys(src.ports)
  const physical=configured.filter(p=>!loop(p)&&!logical(p))
  const actualPorts=Object.keys(dst.ports)
  const names=new Map(configured.map(name=>[name,loop(name)?actualPorts.find(loop):
    logical(name)?actualPorts.find(p=>p.toLowerCase()===name.toLowerCase()):mapping[name]]))
  if(category==='identity'){
    expect(src.host===dst.host,'Hostname mismatch')
    const forms={ios:/^GigabitEthernet0\/\d+$/,iosxe:/^GigabitEthernet0\/0\/\d+$/,junos:/^ge-0\/0\/\d+$/,frr:/^eth\d+$/,eos:/^Ethernet\d+$/,nxos:/^Ethernet1\/\d+$/}
    for(const name of actualPorts)if(!loop(name)&&!logical(name))expect(forms[dst.os].test(name),'Unexpected port syntax '+name)
    if(dst.os==='eos'){
      for(const vrf of ['',...dst.vrfs]){
        if(dst.routes.some(r=>r[0]===vrf&&!r[1].includes(':')))expect(dst.v4.has(vrf),'Missing EOS IPv4 routing '+vrf)
        if(dst.routes.some(r=>r[0]===vrf&&r[1].includes(':')))expect(dst.v6.has(vrf),'Missing EOS IPv6 routing '+vrf)
      }
    }
    if(ios(dst.os)&&dst.routes.some(r=>r[1].includes(':')))expect(dst.v6.has(''),'Missing IPv6 forwarding')
  }else if(category==='interfaces'){
    equal(sort(physical),sort(Object.keys(mapping)),'Unexpected physical ports in export map')
    expect(new Set(names.values()).size===configured.length,'Non-bijective port assignment')
    equal(sort([...names.values()]),sort(actualPorts),'Unexpected or missing target ports')
    for(const [original,target] of names){
      const a=src.ports[original],b=dst.ports[target]
      expect(b,'Missing port '+target)
      equal(sort(a.addresses),sort(b.addresses),'Wrong addresses on '+target)
      expect(a.disabled===b.disabled&&a.description===b.description,'Wrong admin state or description on '+target)
      equal(a.acl,b.acl,'Changed ACL binding on '+target)
      if(!loop(target)&&!logical(target)&&!a.mode&&['eos','nxos'].includes(dst.os))expect(b.routed,'Expected routed mode on '+target)
    }
  }else if(category==='vrfs'){
    equal(sort(src.vrfs),sort(dst.vrfs),'VRFs changed')
    for(const [original,target] of names)expect(src.ports[original].vrf===dst.ports[target]?.vrf,'VRF assignment changed '+target)
    if(ios(dst.os))for(const domain of dst.vrfs)equal(['ipv4','ipv6'],sort(dst.vrfFamilies[domain]??[]),'Missing VRF family '+domain)
  }else if(category==='routes'){
    equal(sort(src.routes),sort(dst.routes),'Route mismatch')
  }else{
    equal(src.vlans,dst.vlans,'VLAN or name changed')
    for(const [original,target] of names){
      for(const key of ['mode','access','trunk native','trunk allowed','bundle','area','passive']){
        expect(src.ports[original][key]===dst.ports[target]?.[key],key+' changed on '+target)
      }
    }
    expect(src.ospfId===dst.ospfId,'OSPF identity changed')
    if(src.bgp&&dst.os==='eos')equal([20,200,200],dst.bgpDistance,'BGP distances changed')
    if(src.requirePolicy){
      for(const [peer,operation] of dst.peers)if(operation.startsWith('remote-as')){
        for(const direction of ['in','out']){
          const policies=dst.peers.filter(([id,policy])=>id===peer&&policy.endsWith(' '+direction))
          expect(policies.length===1,'Missing unique directed policy for '+peer)
          const name=policies[0][1].split(' ')[1]
          const sequence=dst.terms.filter(([[id],action])=>id===name&&action==='declare')
          equal(sequence.map(([[,action,number]])=>[action,number]),[['permit',10],['deny',100]],'Wrong sequence for '+name)
        }
      }
    }
    if(src.requireRoute){
      const staticRoutes=new Set(dst.routes.filter(([instance])=>!instance).map(([,dest])=>dest))
      for(const net of dst.networks)expect(staticRoutes.has(net),'Unbacked network statement '+net)
    }
    for(const data of [src,dst])if(data.explicit){
      equal(sort(data.peers.filter(p=>p[1].startsWith('remote-as')).map(p=>p[0])),sort(data.activate),'Missing neighbor activation')
    }
    if(src.os==='frr')equal(sort(src.activate),sort(dst.communities),'Community propagation changed')
    else equal(sort(src.communities),sort(dst.communities),'Unexpected community propagation')
    if(dst.os==='junos'&&summarize(src).equalCost){
      expect(dst.ecmpExport&&dst.ecmpTerms.length===2&&dst.ecmpTerms.every(t=>t[0]===dst.ecmpExport&&t[1]===dst.ecmpTerms[0][1]),'No matching ECMP install policy')
      equal(sort(dst.ecmpTerms.map(t=>t[2])),['from protocol static','then load-balance per-packet'],'ECMP policy changed')
    }else expect(!dst.ecmpExport&&!dst.ecmpTerms.length,'Unexpected forwarding policy')
    equal(src.rules,dst.rules,'ACL rule or order mismatch')
    equal(sort(src.prefixes),sort(dst.prefixes),'Prefix-list mismatch')
    equal(sort(src.terms),sort(dst.terms),'Policy mismatch')
    equal(sort(src.networks),sort(dst.networks),'Originations changed')
    equal(sort(src.peers),sort(dst.peers),'BGP peer or in/out policy changed')
    expect(src.bgp===dst.bgp&&src.routerId===dst.routerId,'BGP identity changed')
  }
}

export function mutationChecks(src,text,os,map){
  // Disposable in-memory copies. Ensure the reader detects plausible omissions.
  const view=inspectFile(text,os)
  const raw=text.trimEnd().split(/\r?\n/)
  const checks=[]
  function refuse(name,variant,category){
    assert.notEqual(variant,text,'Mutation unavailable: '+name)
    let detected=false
    try{submitChecks(src,inspectFile(variant,os),map,category)}
    catch{detected=true}
    expect(detected,'Missed mutation '+name)
    checks.push(name)
  }
  refuse('drop last route',raw.filter((_s,i)=>i+1!==view.routeRows.at(-1)).join('\n'),'routes')
  refuse('change description',text.replace(src.host==='CAMPUS-DIST'?'RESEARCH distribution':'Router identity','Unexpected identity'),'interfaces')
  if(src.vrfs.size)refuse('rename tenant',text.replaceAll([...src.vrfs][0],'PUBLIC'),'vrfs')
  if(src.routes.some(r=>r[3]===180))refuse('alter fallback',text.replace(/ 180\s*$/m,' 170'),'routes')
  if(src.rules.length)refuse('widen filter',text.replace('deny ip','permit ip'),'extra')
  if(src.bgp){
    refuse('change policy metric',text.replace(/set metric \d+/,'set metric 991'),'extra')
    refuse('reverse import direction',text.replace(/(neighbor \S+ route-map \S+) in/,'$1 out'),'extra')
    refuse('change first prefix-list action',text.replace('seq 10 permit','seq 10 deny'),'extra')
    refuse('remove BGP preference',text.replace('distance bgp 20 200 200',''),'extra')
  }
  if(src.requirePolicy)refuse('move match under deny sequence',text.replace(/(   match ip address prefix-list IMPORT-1)([\s\S]*?route-map PARTNER-1-IN deny 100)/,'$2\n$1'),'extra')
  if(src.ospfId)refuse('drop OSPF passive',text.replace(/passive-interface \S+/,''),'extra')
  if(Object.keys(src.vlans).length)refuse('drop trunk member',text.replace('100-124','100-123'),'extra')
  if(view.ecmpExport)refuse('remove ECMP activation',text.replace(/^set routing-options forwarding-table export .*$/m,''),'extra')
  return checks
}
