import type { AclRule, Emit, Finding, InputLine, Model, Options, Ref } from '../../types.ts'
import { lengthToMask, lengthToWildcard } from '../../common.ts'
export { parse } from './parse.ts'

function ipv4(prefix:string) {
  const [address,length]=prefix.split('/')
  if (!/^\d+$/.test(length) || Number(length)>32 || address.includes(':')) return undefined
  return {address, length:Number(length), mask:lengthToMask(Number(length))}
}
function endpoint(addr:string) {
  if (addr==='any') return 'any'
  const p=ipv4(addr)
  if (!p) return
  return p.length===32 ? 'host '+p.address : p.address+' '+lengthToWildcard(p.length)
}

// Index selectors once per protocol. Linking every network command to every
// other network in its process would grow the audit quadratically.
function networkLines(ref:Ref,input?:InputLine[]) {
  const byPrefix=new Map<string,number[]>()
  const context:number[]=[]
  for(const n of ref.lines) {
    const m=input?.[n-1]?.text.match(/^network\s+([0-9.]+)(?:\/|\s|$)/i)
    if (!m) {context.push(n);continue}
    const list=byPrefix.get(m[1])??[]
    list.push(n)
    byPrefix.set(m[1],list)
  }
  return (address:string)=>byPrefix.get(address)??context.slice(0,1)
}

export function render(m:Model,emit:Emit,options:Options,findings:Finding[],input?:InputLine[]) {
  const classic=options.target==='ios'
  const platform=classic?'IOSv':'IOS XE'
  const matching=(ref:Ref,command:RegExp)=>ref.lines.filter(n=>{
    const line=input?.[n-1]
    return line && !line.skip && command.test(line.text)
  })
  const error=(ref:Ref,code:string,message:string,command?:RegExp)=>{
    const primaryLine=(command && matching(ref,command).at(-1)) || (ref.lines.length===1 ? ref.lines[0] : undefined)
    findings.push({severity:'error',code:'IOS_'+code,message,lines:ref.lines,primaryLine})
  }
  const separator=()=>emit('!',[],'Cisco configuration section boundary')
  if (m.hostname) emit('hostname '+m.hostname,m.hostnameLines)
  for (const ipv6 of [false,true]) {
    const command=ipv6?'ipv6 unicast-routing':'ip routing'
    const family=ipv6?'IPv6':'IPv4'
    const state=ipv6?m.ipv6Routing:m.ipRouting
    const affected=[
      ...m.ports.filter(p=>p.addresses.some(a=>a.includes(':')===ipv6)),
      ...m.routes.filter(r=>r.prefix.includes(':')===ipv6)
    ]
    const inVrf=affected.filter(entry=>entry.vrf)
    // EOS has independent global and VRF forwarding controls. A Cisco global
    // prerequisite cannot safely override a populated, disabled global table.
    if (m.os==='eos' && state!==true && inVrf.length) {
      const activeDefault=affected.some(entry=>!entry.vrf) || !ipv6 && !!(m.bgp || m.ospf)
      const global=input?.findLast(l=>!l.skip && l.text.toLowerCase()==='no '+command)?.n
      const lines=[...(global?[global]:[]),...m.vrfs.flatMap(v=>v.lines),...inVrf[0].lines]
      if (activeDefault) {
        error({lines},'VRF_FORWARDING','Cannot enable '+family+' forwarding for a VRF while the source default table has disabled forwarding and configured addresses or routes.')
      } else {
        const message=platform+' needs global '+family+' forwarding for these VRFs. Keep the default table isolated and verify it contains no '+family+' interfaces or routes on the clean target.'
        findings.push({severity:'warning',code:'IOS_VRF_FORWARDING',lines,primaryLine:global,message})
        emit(command,lines,message)
      }
    } else if(state===false) emit('no '+command,[],'Keep '+family+' forwarding disabled')
    else if(!ipv6 || state || affected.length) emit(command,[],'Enable '+family+' forwarding for routed ports and routes')
  }
  for (const v of m.vrfs) {
    separator()
    emit('vrf definition '+v.name,v.lines)
    const ports=m.ports.filter(p=>p.vrf===v.name)
    const addresses=[...ports.flatMap(p=>p.addresses),...m.routes.filter(r=>r.vrf===v.name).map(r=>r.prefix)]
    for(const ipv6 of [false,true]) {
      if(!addresses.some(a=>a.includes(':')===ipv6) && (addresses.length || ipv6)) continue
      emit(' address-family '+(ipv6?'ipv6':'ipv4'),v.lines,'Create the forwarding table before binding an interface')
      emit(' exit-address-family',v.lines)
    }
    emit('exit',v.lines)
  }
  for (const v of m.vlans) error(v,'VLAN','Switch VLANs require an explicit bridge-domain design for this router profile.',/^vlan\s+/i)
  const acls=new Map<string,AclRule[]>()
  for (const r of m.acls) {
    if (!acls.has(r.name)) acls.set(r.name,[])
    acls.get(r.name)!.push(r)
  }
  for (const [name,entries] of acls) {
    const standard=/^\d+$/.test(name) && (+name>=1 && +name<=99 || +name>=1300 && +name<=1999)
    if(standard && entries.some(r=>r.protocol!=='ip'||r.dst!=='any'||r.port!==undefined)) {
      error(entries[0],'ACL_NUMBER','Use an extended ACL number or name for protocol and destination matches. A standard list cannot preserve those conditions.')
      continue
    }
    if(!standard && /^\d+$/.test(name) && !(+name>=100 && +name<=199 || +name>=2000 && +name<=2699)) {
      error(entries[0],'ACL_NUMBER','Use a supported IPv4 ACL number or a non-numeric name on the Cisco target.')
      continue
    }
    separator()
    emit('ip access-list '+(standard?'standard ':'extended ')+name,entries[0].lines,'Build the ordered filter before attaching it')
    for(const r of entries.slice().sort((a,b)=>a.seq-b.seq)) {
      const src=endpoint(r.src),dst=endpoint(r.dst)
      if(!src || !dst || (r.port!==undefined && !/^\d+$/.test(r.port))) {
        error(r,'ACL_ENDPOINT','The ACL cannot be expressed with an IPv4 wildcard or a single numeric destination port.',/^(?:\d+\s+)?(?:permit|deny)\s/i)
        continue
      }
      const match=standard?src:r.protocol+' '+src+' '+dst+(r.port?' eq '+r.port:'')
      emit(' '+r.seq+' '+r.action+' '+match,r.lines,'Preserve first-match order and convert CIDRs to Cisco wildcards')
    }
    emit('exit',entries.at(-1)!.lines)
  }
  for(const p of m.prefixes) {
    emit((p.prefix.includes(':')?'ipv6':'ip')+' prefix-list '+p.name+' seq '+p.seq+' '+p.action+' '+p.prefix+
      (p.ge!==undefined?' ge '+p.ge:'')+(p.le!==undefined?' le '+p.le:''),p.lines)
  }
  for(const p of m.policies) {
    separator()
    emit('route-map '+p.name+' '+p.action+' '+p.seq,p.lines)
    if (p.prefixList) emit(' match ip address prefix-list '+p.prefixList,p.lines)
    if (p.localPref!==undefined) emit(' set local-preference '+p.localPref,p.lines)
    if (p.metric!==undefined) emit(' set metric '+p.metric,p.lines)
    emit('exit',p.lines)
  }
  const ospfHeader=m.ospf?.lines.slice(0,1)??[]
  const sourceInterfaces=new Map<string,string>()
  for(const p of m.ports) {
    const primary=p.addresses.find(a=>!a.includes(':'))
    if (primary&&!p.shutdown&&!p.vrf) sourceInterfaces.set(primary.split('/')[0],p.name)
    if (p.mode==='access' || p.mode==='trunk' || p.kind==='bundle' || p.bundle!==undefined || p.kind==='svi' || p.kind==='bdi' || p.services.length) {
      error(p,'LAYER2','Switching, bundling or bridging needs a validated '+platform+' service design. No routed fallback was generated.',/^(?:switchport|channel-group|service instance|interface (?:port-channel|vlan|bdi))/i)
      continue
    }
    if(p.kind==='physical' && classic && !/^GigabitEthernet0\/(?:[0-9]|1[0-5])$/.test(p.name)) {
      error(p,'PORT_NAME','Map this routed interface to an available IOSv port from GigabitEthernet0/0 through GigabitEthernet0/15.',/^(?:interface |int |set interfaces )/i)
      continue
    }
    if(p.kind==='subinterface' && p.unit!==0) {
      error(p,'SUBINTERFACE','A routed subinterface requires a validated encapsulation and parent binding.',/^(?:interface\s+|set interfaces \S+ unit )/i)
      continue
    }
    if(p.kind==='management') {
      error(p,'MANAGEMENT','Map management separately from the data plane, including its dedicated VRF.',/^(?:interface\s+|set interfaces )/i)
      continue
    }
    const omitted=new Set<number>()
    for(const [field,pattern] of [
      ['speed',/^(?:set interfaces \S+ )?speed\s+/i],
      ['media',/^(?:set interfaces \S+ )?(?:media(?:-type)?|transceiver)\s+/i]
    ] as const) {
      if(p[field]===undefined) continue
      const commands=matching(p,pattern)
      const message='Interface '+field+' was omitted. Verify the '+platform+' port and negotiation with the peer before enabling this link.'
      if(!commands.length) findings.push({severity:'warning',code:'OMITTED_SETTING',lines:p.lines,message})
      for(const n of commands) {
        omitted.add(n)
        findings.push({severity:'warning',code:'OMITTED_SETTING',lines:[n],primaryLine:n,message})
      }
    }
    const lines=p.lines.filter(n=>!omitted.has(n))
    separator()
    emit('interface '+p.name,lines,'Use the confirmed destination interface')
    if(p.description) emit(' description '+p.description,lines)
    if(p.vrf) emit(' vrf forwarding '+p.vrf,lines,'Bind the VRF before setting addresses')
    if(p.mtu!==undefined) emit(' mtu '+p.mtu,lines)
    let primarySet=false
    for(const a of p.addresses) {
      if (a.includes(':')) {emit(' ipv6 address '+a,lines);continue}
      const parts=ipv4(a)
      if(!parts) {error(p,'ADDRESS','Unrepresentable IPv4 prefix length.',/^(?:ip address |set interfaces .* family inet address )/i);continue}
      emit(' ip address '+parts.address+' '+parts.mask+(primarySet?' secondary':''),lines,'Convert prefix length to a contiguous mask')
      primarySet=true
    }
    if (!primarySet && p.kind==='physical') emit(' no ip address',lines,'Keep the physical port unnumbered for IPv4')
    if (p.aclIn) emit(' ip access-group '+p.aclIn+' in',lines)
    if (p.aclOut) emit(' ip access-group '+p.aclOut+' out',lines)
    if (p.ospfArea && m.ospf) emit(' ip ospf '+m.ospf.process+' area '+p.ospfArea,[...lines,...ospfHeader])
    emit(p.shutdown?' shutdown':' no shutdown',lines,'Preserve administrative state on a clean target')
    emit('exit',lines)
  }
  for (const r of m.routes) {
    const vrf=r.vrf?'vrf '+r.vrf+' ':''
    if(!r.egress&&!r.nextHop || r.egress==='Null0'&&r.nextHop) {
      error(r,'STATIC_NEXT_HOP','Supply an outgoing interface or a next hop. Discard routes cannot forward to a peer.')
      continue
    }
    if(r.label!==undefined && !/^[\w.:-]{1,32}$/.test(r.label)) {
      error(r,'STATIC_LABEL','Use a Cisco route name of at most 32 letters, numbers or supported punctuation.')
      continue
    }
    const label=r.label?' name '+r.label:''
    const tag=r.tag!==undefined?' tag '+r.tag:''
    const suffix=(r.egress?' '+r.egress:'')+(r.nextHop?' '+r.nextHop:'')+(r.distance!==undefined?' '+r.distance:'')
    if (r.prefix.includes(':')) emit('ipv6 route '+vrf+r.prefix+suffix+tag+label,r.lines)
    else {
      const parts=ipv4(r.prefix)
      if(!parts){error(r,'STATIC_MASK','Invalid IPv4 route mask.');continue}
      emit('ip route '+vrf+parts.address+' '+parts.mask+suffix+label+tag,r.lines)
    }
  }
  if (m.ospf) {
    const o=m.ospf
    const networks=networkLines(o,input)
    separator()
    if (!/^\d+$/.test(o.process) || +o.process<1 || +o.process>65535)
      error(o,'OSPF_ID','Choose a valid numeric '+platform+' OSPF process ID.',/^router ospf /i)
    emit('router ospf '+o.process,o.lines)
    if (o.routerId) emit(' router-id '+o.routerId,o.lines)
    for(const net of o.networks) {
      const p=ipv4(net.prefix)
      if (!p){error(o,'OSPF_MASK','OSPFv2 network statements require IPv4 prefixes.',/^network /i);continue}
      emit(' network '+p.address+' '+lengthToWildcard(p.length)+' area '+net.area,networks(p.address))
    }
    for(const p of m.ports.filter(p=>p.passive && p.ospfArea))
      emit(' passive-interface '+p.name,[...p.lines,...ospfHeader])
    if (o.redistributeConnected) emit(' redistribute connected subnets',o.lines)
    emit('exit',o.lines)
  }
  if (m.bgp) {
    const b=m.bgp
    const networks=networkLines(b,input)
    const distance=b.distance??(m.os==='eos'?[200,200,200]:m.os==='nxos'?[20,200,220]:undefined)
    separator()
    emit('router bgp '+b.asn,b.lines)
    if (b.routerId) emit(' bgp router-id '+b.routerId,b.lines)
    emit(' no bgp default ipv4-unicast',b.lines,'Activate only modeled IPv4 unicast peers')
    for(const p of b.peers) {
      if (p.ip.includes(':')) {error(p,'BGP_IPV6','IPv6 peers require a separate BGP address-family review.',/^neighbor \S+ remote-as /i);continue}
      emit(' neighbor '+p.ip+' remote-as '+p.remoteAs,p.lines)
      if (p.updateSource) {
        const source=/^[\d.]+$/.test(p.updateSource)?sourceInterfaces.get(p.updateSource):p.updateSource
        if(!source) error(p,'BGP_SOURCE','Map the BGP update source to an enabled primary IPv4 interface in the global table.',/update-source/i)
        else emit(' neighbor '+p.ip+' update-source '+source,p.lines)
      }
      if (p.shutdown) emit(' neighbor '+p.ip+' shutdown',p.lines)
    }
    emit(' address-family ipv4',b.lines)
    if(distance) {
      if(distance.length!==3||distance.some(n=>!Number.isInteger(n)||n<1||n>255))
        error(b,'BGP_DISTANCE','Require external, internal and local BGP distances in the range 1–255.',/^distance bgp /i)
      else emit('  distance bgp '+distance.join(' '),b.lines,'Preserve external, internal and local route preference across Cisco and source defaults')
    }
    for (const network of b.networks) {
      const parts=ipv4(network)
      if (!parts) {error(b,'BGP_NETWORK','Only IPv4 unicast network statements are supported.',/^network \S*:/i);continue}
      emit('  network '+parts.address+' mask '+parts.mask,networks(parts.address))
    }
    for(const p of b.peers) {
      if (p.ip.includes(':')) continue
      const neighbor='  neighbor '+p.ip+' '
      emit(neighbor+'activate',p.lines)
      if (p.in) emit(neighbor+'route-map '+p.in+' in',p.lines)
      if (p.out) emit(neighbor+'route-map '+p.out+' out',p.lines)
      if (p.community==='all') error(p,'COMMUNITY','Confirm supported BGP community families. Do not drop large communities.',/^neighbor \S+ send-community\b/i)
      else if(p.community) emit(neighbor+'send-community '+p.community,p.lines)
    }
    if (b.ecmpLimit!==undefined&&b.ecmpLimit!==b.maximumPaths)
      error(b,'ECMP_LIMIT','Independent control-plane and forwarding path counts need a separate Cisco forwarding design.',/^maximum-paths /i)
    if (b.maximumPaths!==undefined) {
      if (m.os!=='ios' && m.os!=='iosxe' && b.peers.some(p=>p.remoteAs===b.asn)) error(b,'IBGP_MULTIPATH','Mixed or iBGP multipath needs separate platform-specific path selection settings.',/^maximum-paths /i)
      else if (!Number.isInteger(b.maximumPaths) || b.maximumPaths<1 || b.maximumPaths>32) error(b,'EBGP_PATH_COUNT','Confirm the supported eBGP ECMP scale on this model.',/^maximum-paths /i)
      else {
        emit('  maximum-paths '+b.maximumPaths,b.lines,'Preserve the eBGP path count. Confirm ECMP eligibility and hardware limits in the lab.')
        findings.push({severity:'info',code:'IOS_ECMP_LAB',message:'Test equal-cost path eligibility, AS-path rules and installed next-hop count on the selected '+platform+' platform.',lines:b.lines,primaryLine:matching(b,/^maximum-paths /i).at(-1)})
      }
    }
    emit(' exit-address-family',b.lines)
    emit('exit',b.lines)
  }
  emit('end',[],'End Cisco configuration mode')
}
