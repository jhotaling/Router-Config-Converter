import type { Emit, Finding, InputLine, Model, Options, ParseContext, Port, Ref, Route } from '../../types.ts'
import { getPort, maskToLength, expandVlans, compressVlans } from '../../common.ts'
import { origin } from '../../services/location.ts'

type Vlan = Model['vlans'][number]
type Vrf = Model['vrfs'][number]
type Scope = { port?: Port; vlans?: Vlan[]; vrf?: Vrf; indent?:number }
type Problem = (line:number, code:string, message:string) => void

// The names in the shared model retain EOS-style logical interface casing.
function portName(s:string): [string, Port['kind']] | undefined {
  const m = /^(ethernet|eth|port-channel|po|vlan|loopback|lo|mgmt)\s*(\d+(?:\/\d+){0,2})$/i.exec(s)
  if (!m) return
  const id = m[2]
  if (/^eth/i.test(m[1])) {
    if (/^[1-9]\d*\/[1-9]\d*(?:\/[1-9]\d*)?$/.test(id)) return ['Ethernet'+id,'physical']
    return
  }
  if (id.includes('/')) return
  if (/^lo/i.test(m[1])) return ['Loopback'+id,'loopback']
  if (/^po/i.test(m[1])) return ['Port-Channel'+id,'bundle']
  if (/^vlan/i.test(m[1])) return ['Vlan'+id,'svi']
  return ['mgmt'+id,'management']
}

function vlanList(s:string): number[] | undefined {
  if (/^none$/i.test(s)) return []
  if (s.length>8192 || !/^\d{1,4}(?:-\d{1,4})?(?:,\d{1,4}(?:-\d{1,4})?)*$/.test(s)) return
  let count=0
  for (const item of s.split(',')) {
    const [lo,hi=lo] = item.split('-').map(Number)
    if (lo<1 || hi>4094 || lo>hi || (count+=hi-lo+1)>4094) return
  }
  return expandVlans(s)
}

function parseStatic(line:string, n:number, vrf:Vrf|undefined, m:Model, issue:Problem):boolean {
  const a = /^(ip|ipv6) route ([\da-f:.]+)(?:\/(\d{1,3})| ([\d.]+)) ([\da-f:.]+)(?: (\d{1,3}))?$/i.exec(line)
  if (!a) return false
  const v6 = a[1].toLowerCase()==='ipv6'
  const len = a[3] ? Number(a[3]) : maskToLength(a[4])
  if (len<0 || len>(v6?128:32) || a[2].includes(':')!==v6 || a[5].includes(':')!==v6 || (a[6] && (+a[6]>255 || +a[6]<1))) {
    issue(n,'NX_ROUTE','Invalid static route family, prefix length, or preference.')
    return true
  }
  const route:Route = {prefix:a[2]+'/'+len,nextHop:a[5],lines:[n]}
  if (vrf) route.vrf = vrf.name
  if (a[6]) route.distance=+a[6]
  m.routes.push(route)
  return true
}

function portSetting(line:string, port:Port, n:number, issue:Problem):boolean {
  const lower = line.toLowerCase()
  let a:RegExpExecArray|null
  if (/^(no )?shut(?:down)?$/i.test(line)) port.shutdown=!lower.startsWith('no ')
  else if ((a=/^description (.+)$/i.exec(line))) port.description=a[1]
  else if (lower==='no description') delete port.description
  else if ((a=/^vrf member ([\w.-]{1,32})$/i.exec(line))) {
    if (port.addresses.length && a[1]!==port.vrf) issue(n,'NX_VRF_ORDER','Selecting a VRF after addressing may clear the addresses. Place VRF membership first.')
    port.vrf=a[1]
  }
  else if ((a=/^(ip|ipv6) address ([\da-f:.]+)(?:\/(\d{1,3})| ([\d.]+))$/i.exec(line))) {
    const v6 = a[1].toLowerCase()==='ipv6'
    const len = a[3] ? Number(a[3]) : maskToLength(a[4])
    if (len<0 || len>(v6?128:32) || a[2].includes(':')!==v6) issue(n,'NX_ADDRESS','Verify address family and subnet mask.')
    else {
      const addr = a[2]+'/'+len
      if (port.addresses.some(x=>x.includes(':')===v6 && !v6 && x!==addr)) issue(n,'NX_SECONDARY','An additional IPv4 address requires explicit secondary semantics.')
      if (!port.addresses.includes(addr)) port.addresses.push(addr)
    }
  }
  else if (/^no (?:ip|ipv6) address$/i.test(line)) port.addresses=port.addresses.filter(x=>x.includes(':')!==(lower==='no ipv6 address'))
  else if (lower==='no switchport') {
    port.mode='routed'
    delete port.access
    delete port.allowed
    delete port.native
  }
  else if (lower==='switchport') port.mode=port.mode==='trunk' ? 'trunk' : 'access'
  else if (lower==='switchport mode access') port.mode='access'
  else if (lower==='switchport mode trunk') port.mode='trunk'
  else if ((a=/^switchport access vlan (\d+)$/i.exec(line))) port.access=+a[1]
  else if ((a=/^switchport trunk native vlan (\d+)$/i.exec(line))) port.native=+a[1]
  else if ((a=/^switchport trunk allowed vlan (?:(add|remove) )?(\S+)$/i.exec(line))) {
    const list=vlanList(a[2])
    if (!list) issue(n,'NX_VLAN_LIST','Supply an explicit, valid allowed VLAN list.')
    else if (!a[1]) port.allowed=list
    else if (!port.allowed) issue(n,'NX_VLAN_BASE','A relative VLAN change requires an earlier explicit allowed list.')
    else if (a[1].toLowerCase()==='add') port.allowed=[...new Set([...port.allowed,...list])].sort((x,y)=>x-y)
    else {const removed=new Set(list);port.allowed=port.allowed.filter(x=>!removed.has(x))}
  }
  else if ((a=/^channel-group (\d+)(?: mode (active|passive|on))?$/i.exec(line))) {
    port.bundle=+a[1]
    port.lacp=(a[2]?.toLowerCase() ?? 'on') as Port['lacp']
  }
  else if (lower==='no channel-group') {delete port.bundle;delete port.lacp}
  else if ((a=/^mtu (\d+)$/i.exec(line))) port.mtu=+a[1]
  else if ((a=/^speed (auto|\d+)$/i.exec(line))) port.speed=a[1]
  else return false
  return true
}

// Check dependencies in either direction. A member with omitted switchport
// commands inherits its bundle settings. Contradictory explicit settings block.
function validate(m:Model, issue:Problem, input:InputLine[]) {
  const vlans=new Set([1,...m.vlans.map(v=>v.id)])
  const vrfs=new Set(m.vrfs.map(v=>v.name))
  const bundles=new Map(m.ports.filter(p=>p.kind==='bundle').map(p=>[Number(p.name.match(/\d+$/)?.[0]),p]))
  const checkVlan=(v:number,n:number,needDefinition=true)=>{
    if (!Number.isInteger(v)||v<1||v>3967) issue(n,'NX_RESERVED_VLAN','Use VLAN 1–3967 or supply a verified reserved VLAN profile.')
    else if (needDefinition && !vlans.has(v)) issue(n,'NX_MISSING_VLAN','Define the referenced VLAN before using it.')
  }
  for (const vlan of m.vlans) checkVlan(vlan.id,vlan.lines[0])
  for (const r of m.routes) if (r.vrf && !vrfs.has(r.vrf)) issue(r.lines[0],'NX_VRF','The static route references an undefined VRF.')
  for (const p of m.ports) {
    const n=p.lines[0]
    const at=(command:RegExp)=>origin(p,input,command).primaryLine??n
    const mode=at(/^(?:no\s+)?switchport(?:\s+mode\s|$)/i)
    const access=at(/^switchport\s+access\s+vlan\s/i)
    const native=at(/^switchport\s+trunk\s+native\s+vlan\s/i)
    const allowed=at(/^switchport\s+trunk\s+allowed\s+vlan\s/i)
    const channel=at(/^channel-group\s/i)
    const parent=p.bundle===undefined?undefined:bundles.get(p.bundle)
    if (p.kind==='svi') checkVlan(Number(p.name.slice(4)),n)
    if (p.vrf && !vrfs.has(p.vrf)) issue(at(/^vrf\s/i),'NX_VRF','Declare the interface VRF and review its routes.')
    if (p.kind==='management') issue(n,'NX_MANAGEMENT','Plan out-of-band management independently of data ports.')
    if (p.bundle!==undefined) {
      if (!parent || p.kind!=='physical' || !p.lacp || p.addresses.length || p.vrf) issue(channel,'NX_BUNDLE','A channel member requires a defined port channel, compatible mode, and no local L3 settings.')
      else {
        const conflict=(line:number,field:string)=>issue(line,'NX_CONFLICT','Align the member '+field+' with its port channel.')
        if (p.mode && p.mode!==parent.mode) conflict(mode,'mode')
        if (p.access!==undefined&&p.access!==(parent.access??1)) conflict(access,'access VLAN')
        if (p.native!==undefined&&p.native!==(parent.native??1)) conflict(native,'native VLAN')
        if (p.allowed!==undefined&&compressVlans(p.allowed)!==compressVlans(parent.allowed??[])) conflict(allowed,'allowed VLAN list')
      }
    }
    if (p.kind==='bundle' && (!/^Port-Channel[1-9]\d*$/i.test(p.name)||Number(p.name.slice(12))>4096)) {
      issue(n,'NX_GROUP_ID','Use a Nexus port-channel ID between 1 and 4096.')
    }
    if (p.access!==undefined) checkVlan(p.access,access)
    if (p.native!==undefined) checkVlan(p.native,native)
    const reserved=new Set(p.allowed?.filter(v=>!Number.isInteger(v)||v<1||v>3967))
    if (reserved.size) {
      // A subsequent remove or unrelated add is not the source of a bad ID.
      const locations=new Set<number>()
      for (let i=p.lines.length-1;i>=0&&reserved.size;i--) {
        const line=p.lines[i]
        const item=/^switchport\s+trunk\s+allowed\s+vlan\s+(?:add\s+)?([\d,-]+)$/i.exec(input[line-1]?.text.trim()??'')
        if (!item) continue
        for(const id of vlanList(item[1])??[]) if(reserved.delete(id))locations.add(line)
      }
      if (reserved.size) locations.add(allowed)
      for(const line of locations) issue(line,'NX_RESERVED_VLAN','A trunk permits a reserved VLAN. Review the target allocation.')
    }
    if (p.mode==='trunk' && !p.allowed && !parent) issue(mode,'NX_OPEN_TRUNK','Specify an explicit trunk allow list to preserve the VLAN boundary.')
    if (p.allowed && !p.allowed.length) issue(allowed,'NX_EMPTY_TRUNK','A trunk allowing no VLANs cannot be translated as an unrestricted trunk.')
    if ((p.mode==='access'||p.mode==='trunk') && (p.addresses.length||p.vrf)) issue(at(/^(?:(?:ip|ipv6)\s+address|vrf)\s/i),'NX_L2_L3','An L2 switchport cannot carry a routed address or VRF directly.')
    if ((p.mode!=='trunk' && (p.native!==undefined||p.allowed!==undefined)) || (p.mode!=='access'&&p.access!==undefined)) {
      issue(mode,'NX_MODE','Resolve contradictory active and inactive switchport settings.')
    }
  }
}

export function parse(ctx:ParseContext) {
  const {model:m,mark,omit,issue}=ctx
  const features=new Map<string,number>()
  const explicitState=new Set<Port>()
  const bareSwitchports=new Set<Port>()
  const vlanMap=new Map<number,Vlan>()
  const vrfMap=new Map<string,Vrf>()
  let scope:Scope={}
  // The selected 93180YC-EX profile starts with routed Ethernet ports.
  let defaultMode:Port['mode']='routed'
  let defaultShut=false
  let vlanWork=0
  m.ipRouting=true
  for (const {n,text,indent,skip} of ctx.lines) {
    if (skip) continue
    const line=/^description\s/i.test(text)?text.trim():text.trim().replace(/\s+/g,' ')
    const lower=line.toLowerCase()
    let a:RegExpExecArray|null
    if (/^(?:!.*|end|exit|configure terminal)$/i.test(line)) {
      scope={};omit(n,'CLI mode boundary');continue
    }
    if (/^version [\dA-Za-z.()_-]+(?: bios: ?[\dA-Za-z.()_-]+)?$/i.test(line)) {
      omit(n,'Source software version belongs to the inventory.');continue
    }
    if (/^(?:feature vpc|vpc|peer-keepalive|peer-gateway|peer-switch)(?: |$)/i.test(line)) {
      issue(n,'NX_VPC','vPC needs a separate two-switch design including peer link, keepalive and failover. Automatic conversion is blocked.')
      scope={}
      continue
    }
    if ((a=/^interface (.+)$/i.exec(line))) {
      const ref=portName(a[1]);scope={}
      if (!ref) {issue(n,'NX_INTERFACE','Use one supported Nexus interface per block. Review ranges, subinterfaces and overlays separately.');continue}
      const port=getPort(m,ref[0],n,ref[1])
      scope={port,indent};mark(n,port.name);continue
    }
    if ((a=/^vlan ([\d,-]+)$/i.exec(line))) {
      scope={}
      const ids=vlanList(a[1])
      if (!ids || (vlanWork+=ids.length)>16384) {
        issue(n,'NX_VLAN_RANGE','Verify VLAN bounds and reduce overlapping ranges.');continue
      }
      const vlans = ids.map(id=>{
        const v:Vlan=vlanMap.get(id)??{id,lines:[]}
        if (!vlanMap.has(id)) {vlanMap.set(id,v);m.vlans.push(v)}
        v.lines.push(n);return v
      })
      scope={vlans,indent};mark(n,'VLAN database');continue
    }
    if ((a=/^vrf context ([\w.-]{1,32})$/i.exec(line))) {
      const vrf:Vrf=vrfMap.get(a[1])??{name:a[1],lines:[]}
      if (!vrfMap.has(vrf.name)) {vrfMap.set(vrf.name,vrf);m.vrfs.push(vrf)}
      vrf.lines.push(n);scope={vrf,indent};mark(n,vrf.name);continue
    }
    if ((a=/^(?:hostname|switchname) ([\w.-]+)$/i.exec(line))) {
      scope={};m.hostname=a[1];m.hostnameLines.push(n);mark(n,'hostname');continue
    }
    if ((a=/^feature (lacp|interface-vlan)$/i.exec(line))) {
      scope={}
      const id=a[1].toLowerCase()
      const previous=features.get(id)
      if (previous) omit(previous,'Duplicate feature enable command.')
      features.set(id,n)
      mark(n,'NX-OS feature','The target expresses this feature on interfaces.');continue
    }
    if ((a=/^(no )?system default switchport( shutdown)?$/i.exec(line))) {
      scope={}
      if (a[2]) {defaultShut=!a[1]; if (!a[1]) defaultMode='access'}
      else defaultMode=a[1]?'routed':'access'
      omit(n,'Global switchport default omitted. Only the effective mode and state of imported ports are translated. Review remaining ports separately.','setting');continue
    }
    if (lower==='ip routing' || lower==='ipv6 unicast-routing') {
      scope={}
      if (lower==='ip routing') m.ipRouting=true
      else m.ipv6Routing=true
      mark(n,'IP forwarding');continue
    }
    const nested=scope.vrf && indent>(scope.indent??0) ? scope.vrf : undefined
    if (parseStatic(line,n,nested,m,issue)) {
      if (!nested) scope={}
      mark(n,nested?.name??'Static routes');continue
    }
    if (scope.port && portSetting(line,scope.port,n,issue)) {
      if (/^(no )?shut(?:down)?$/i.test(line)) explicitState.add(scope.port)
      if (lower==='switchport') bareSwitchports.add(scope.port)
      else if (/^(?:no switchport|switchport mode )/.test(lower)) bareSwitchports.delete(scope.port)
      scope.port.lines.push(n);mark(n,scope.port.name);continue
    }
    if (scope.vlans) {
      if ((a=/^name ([\w.:-]{1,32})$/i.exec(line)) && scope.vlans.length===1) {
        const v=scope.vlans[0];v.name=a[1];v.lines.push(n);mark(n,'VLAN '+v.id);continue
      }
      if (/^(?:state active|no shutdown)$/i.test(line)) {
        if ((vlanWork+=scope.vlans.length)>16384) {
          issue(n,'NX_VLAN_RANGE','Reduce overlapping VLAN commands.');continue
        }
        for(const v of scope.vlans) v.lines.push(n)
        mark(n,'VLAN database','The VLAN remains active on the clean target.');continue
      }
    }
    // Leave all other commands unmarked for the engine's private unknown-line blocker.
    if (indent===0) scope={}
  }
  const bundles=new Map(m.ports.filter(p=>p.kind==='bundle').map(p=>[Number(p.name.slice(12)),p]))
  const usedFeatures=new Set<string>()
  for (const p of m.ports) {
    const parent=p.bundle!==undefined?bundles.get(p.bundle):undefined
    // A bare "switchport" selects L2 without explicitly requiring access mode.
    if (parent?.mode==='trunk' && bareSwitchports.has(p) && p.access===undefined) delete p.mode
    if (p.kind==='physical' || p.kind==='bundle') {
      p.mode??=p.bundle?undefined:defaultMode
    }
    if (!explicitState.has(p) && (p.kind==='physical'||p.kind==='svi')) {
      p.shutdown=p.kind==='svi'||(p.mode??parent?.mode??defaultMode)==='routed'||defaultShut
      issue(p.lines[0],'NX_DEFAULT_STATE','No explicit admin state. Check the Nexus system defaults before lab testing.','info')
    }
    const required=p.kind==='svi'?'interface-vlan':p.lacp && p.lacp!=='on'?'lacp':undefined
    if (required) {
      const enabled=features.get(required)
      if (enabled) {usedFeatures.add(required);p.lines.push(enabled)}
      else if (required==='interface-vlan') issue(p.lines[0],'NX_SVI_FEATURE','Confirm feature interface-vlan on the source before migrating an SVI.')
      else issue(origin(p,ctx.lines,/^channel-group\s/i).primaryLine??p.lines[0],'NX_LACP_FEATURE','Confirm feature lacp on the source before migrating active or passive members.')
    }
  }
  for(const [feature,n] of features) if(!usedFeatures.has(feature)) {
    omit(n,'The '+feature+' feature has no configured dependent interface. Review the unused feature on the target.','setting')
  }
  validate(m,issue,ctx.lines)
}

// Unsupported objects are reported by independent scope. A protocol or named
// policy is a whole blocked block, while an attachment is a single command.
function scopedLines(ref:Ref,input:InputLine[],field:RegExp) {
  const matching=ref.lines.filter(n=>field.test(input[n-1]?.text.trim()??''))
  return matching.length?matching:ref.lines
}

export function render(m:Model,emit:Emit,_options:Options,findings:Finding[],input:InputLine[]=[]) {
  const fail:Problem=(n,code,message)=>findings.push({severity:'error',lines:n?[n]:[],code,message})
  const block=(lines:number[],code:string,message:string,object?:string)=>{
    const refs=[...new Set(lines)].sort((a,b)=>a-b)
    findings.push({severity:'error',lines:refs,code,message,object})
  }
  const unsupported=(rules:(Ref&{name:string})[],code:string,label:string)=>{
    const scopes=new Map<string,number[]>()
    for(const rule of rules) {
      const group=scopes.get(rule.name)??[]
      for(const n of rule.lines)group.push(n)
      scopes.set(rule.name,group)
    }
    for(const [name,lines] of scopes) block(lines,code,label+' requires separate NX-OS translation. Review every term and its references.',name)
  }
  validate(m,fail,input)
  if(m.bgp) block([...m.bgp.lines,...m.bgp.peers.flatMap(peer=>peer.lines)],'NX_BGP',
    'BGP translation is unavailable in this NX-OS profile. Review the process, peers, advertised routes and policies.','BGP')
  if(m.ospf) block(m.ospf.lines,'NX_OSPF',
    'OSPF translation is unavailable in this NX-OS profile. Review areas, neighbor formation and redistribution.','OSPF')
  unsupported(m.acls,'NX_ACL','This access list')
  unsupported(m.prefixes,'NX_PREFIX','This prefix list')
  unsupported(m.policies,'NX_ROUTING_POLICY','This route map')
  for(const ipv6 of [false,true]) {
    if ((ipv6?m.ipv6Routing:m.ipRouting)!==false) continue
    const routes=m.routes.filter(r=>!r.vrf&&r.prefix.includes(':')===ipv6)
    const links=m.ports.filter(p=>!p.vrf&&p.addresses.some(a=>a.includes(':')===ipv6))
    if(!routes.length&&!links.length) continue
    const disabled=ipv6?/^no\s+ipv6\s+unicast-routing$/i:/^no\s+ip\s+routing$/i
    const command=input.findLast(l=>!l.skip&&disabled.test(l.text.trim()))
    const addresses=ipv6?/^ipv6\s+address\s/i:/^ip\s+address\s/i
    const refs=[...(command?[command.n]:[]),...routes.flatMap(r=>r.lines),...links.flatMap(p=>scopedLines(p,input,addresses))]
    block(refs,'NX_FORWARDING','Verify '+(ipv6?'IPv6':'IPv4')+' forwarding on the source. The destination must not enable unintended routing.')
  }
  if (m.hostname) emit('hostname '+m.hostname,m.hostnameLines)
  const lacp=m.ports.filter(p=>p.lacp && p.lacp!=='on')
  if (lacp.length) emit('feature lacp',lacp.flatMap(p=>scopedLines(p,input,/^channel-group\s/i)),'Enable LACP before adding members.')
  const svis=m.ports.filter(p=>p.kind==='svi')
  if (svis.length) emit('feature interface-vlan',svis.map(p=>p.lines[0]),'Enable VLAN interfaces before addressing them.')
  for (const v of m.vrfs) {
    if (!/^[\w.-]{1,32}$/.test(v.name)) fail(v.lines[0],'NX_VRF_NAME','Use a valid NX-OS VRF name.')
    emit('vrf context '+v.name,v.lines);emit('exit',v.lines)
  }
  for (const v of m.vlans) {
    if (v.name && !/^[\w.:-]{1,32}$/.test(v.name)) block(scopedLines(v,input,/^name\s/i),'NX_VLAN_NAME','Use a compatible VLAN name before exporting.')
    emit('vlan '+v.id,v.lines)
    if (v.name) emit('  name '+v.name,v.lines)
    emit('exit',v.lines)
  }
  const bundles=new Map(m.ports.filter(p=>p.kind==='bundle').map(p=>[Number(p.name.match(/\d+$/)?.[0]),p]))
  const ordered=[...m.ports].sort((a,b)=>Number(b.kind==='bundle')-Number(a.kind==='bundle'))
  for (const p of ordered) {
    const parent=p.bundle!==undefined?bundles.get(p.bundle):undefined
    const n=p.lines[0]
    const incompatible=portName(p.name)?.[1]!==p.kind
    if (incompatible) block(p.lines,'NX_INTERFACE','Map this unsupported interface type to a compatible target.',p.name)
    for(const service of p.services) block(service.lines.length?service.lines:p.lines,'NX_INTERFACE',
      'This Ethernet service needs separate verification on the NX-OS target.',p.name)
    if(p.aclIn) block(scopedLines(p,input,/^ip\s+access-group\s+\S+\s+in$/i),'NX_INTERFACE',
      'The inbound access list binding cannot be translated to this NX-OS profile.',p.name)
    if(p.aclOut) block(scopedLines(p,input,/^ip\s+access-group\s+\S+\s+out$/i),'NX_INTERFACE',
      'The outbound access list binding cannot be translated to this NX-OS profile.',p.name)
    if(p.ospfArea!==undefined) block(scopedLines(p,input,/^ip\s+ospf\s+area\s/i),'NX_INTERFACE',
      'The interface OSPF area requires separate NX-OS configuration.',p.name)
    const badSpeed=!!p.speed&&!/^(?:auto|\d+)$/i.test(p.speed)
    if (badSpeed) block(scopedLines(p,input,/^speed\s/i),'NX_SPEED','Verify this vendor-specific speed setting and negotiate a compatible link.',p.name)
    const secondary=p.addresses.filter(a=>!a.includes(':')).length>1
    if (secondary) block(scopedLines(p,input,/^ip\s+address\s/i),'NX_SECONDARY','Verify secondary addressing before exporting to NX-OS.',p.name)
    if(incompatible || p.services.length || p.aclIn || p.aclOut || p.ospfArea!==undefined || badSpeed || secondary)continue
    emit('interface '+p.name,p.lines)
    if (p.description) emit('  description '+p.description,p.lines)
    if (p.kind==='physical'||p.kind==='bundle') {
      const sw=parent??p
      const ref=parent?[...p.lines,...parent.lines]:p.lines
      if (sw.mode==='access'||sw.mode==='trunk') {
        emit('  switchport',ref)
        emit('  switchport mode '+sw.mode,ref)
        if (sw.mode==='trunk') {
          if (sw.native!==undefined) emit('  switchport trunk native vlan '+sw.native,ref)
          if (sw.allowed?.length) emit('  switchport trunk allowed vlan '+compressVlans(sw.allowed),ref)
        } else if (sw.access!==undefined) emit('  switchport access vlan '+sw.access,ref)
      } else if (sw.mode==='routed'||sw.addresses.length) emit('  no switchport',ref)
      else fail(n,'NX_PORT_MODE','Specify a physical or port-channel interface mode.')
    }
    if (p.speed) emit('  speed '+p.speed,p.lines)
    if (p.mtu!==undefined) emit('  mtu '+p.mtu,p.lines)
    if (p.vrf) emit('  vrf member '+p.vrf,p.lines)
    for (const addr of p.addresses) emit('  '+(addr.includes(':')?'ipv6':'ip')+' address '+addr,p.lines)
    if (p.bundle!==undefined) emit('  channel-group '+p.bundle+' mode '+(p.lacp??'on'),p.lines)
    emit('  '+(p.shutdown?'shutdown':'no shutdown'),p.lines)
    emit('exit',p.lines)
  }
  for (const r of m.routes) {
    if (r.vrf) emit('vrf context '+r.vrf,r.lines)
    emit((r.vrf?'  ':'')+(r.prefix.includes(':')?'ipv6':'ip')+' route '+r.prefix+' '+r.nextHop+(r.distance!==undefined?' '+r.distance:''),r.lines)
    if (r.vrf) emit('exit',r.lines)
  }
}
