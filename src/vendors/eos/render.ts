import type {Model, Port, Finding, Options, Emit, Ref, InputLine} from '../../types.ts'
import {compressVlans} from '../../common.ts'
import {matchingLines} from './locations.ts'

function orderedGroups<T extends {name:string;seq:number}>(rules:T[]) {
  const groups=new Map<string,T[]>()
  for (const r of rules) {
    const group=groups.get(r.name)
    if (group) group.push(r)
    else groups.set(r.name,[r])
  }
  for (const g of groups.values()) g.sort((a,b)=>a.seq-b.seq)
  return groups
}

function endpoint(s:string) {
  return s.endsWith('/32')?'host '+s.slice(0,-3):s
}
function eosName(p:Port) {
  return p.kind==='physical'?/^Ethernet\d+(?:\/\d+)*$/i.test(p.name)
    :p.kind==='management'?/^Management\d+$/i.test(p.name)
    :p.kind==='loopback'?/^Loopback\d+$/i.test(p.name)
    :p.kind==='svi'?/^Vlan\d+$/i.test(p.name)
    :p.kind==='bundle'?/^Port-Channel\d+$/i.test(p.name):false
}

/** Produce EOS configuration for a clean isolated destination. Profiles do not certify hardware. */
export function render(m:Model,emit:Emit,options:Options,findings:Finding[],input:InputLine[]=[]):void {
  function fail(ref:Ref,code:string,message:string,field?:RegExp) {
    const known=field?matchingLines(ref,input,field):[]
    const lines=known.length?known:ref.lines.slice()
    findings.push({severity:'error',code:'EOS_'+code,message,lines,primaryLine:known.at(-1)??(lines.length===1?lines[0]:undefined)})
  }
  if (m.hostname) emit('hostname '+m.hostname,m.hostnameLines,'Preserve system name')
  for (const v of m.vrfs) emit('vrf instance '+v.name,v.lines,'Create an isolated routing table')
  for (const v of m.vlans) {
    emit('vlan '+v.id,v.lines,'Create VLAN before attaching members')
    if (v.name) emit('   name '+v.name,v.lines)
  }

  function needsForwarding(v6:boolean,vrf?:string) {
    return m.ports.some(p=>p.vrf===vrf && p.addresses.some(a=>a.includes(':')===v6))
      ||m.routes.some(r=>r.vrf===vrf&&r.prefix.includes(':')===v6)
      ||(!vrf&&!v6&&!!(m.bgp||m.ospf))
  }
  for (const v6 of [false,true]) {
    const enabled=v6?m.ipv6Routing:m.ipRouting
    const mode=v6?'ipv6 unicast-routing':'ip routing'
    if (enabled===false) emit('no '+mode,[],'Preserve disabled forwarding')
    else if (enabled||needsForwarding(v6)) emit(mode,[],'Enable EOS forwarding in the default table')
    for (const v of m.vrfs) if (needsForwarding(v6,v.name)) {
      emit(mode+' vrf '+v.name,v.lines,'Enable EOS forwarding separately inside this VRF')
    }
  }

  for (const [name,rules] of orderedGroups(m.acls)) {
    emit('ip access-list '+name,rules[0].lines,'Create an ordered IPv4 access list')
    for (const r of rules) {
      if (r.src.includes(':')||r.dst.includes(':')||!/^(ip|tcp|udp|icmp)$/.test(r.protocol)
        ||(r.port&&(!/^\d+$/.test(r.port)||!/^(tcp|udp)$/.test(r.protocol)))) {
        fail(r,'ACL_FORM','This filter term cannot be expressed by the supported IPv4 ACL profile.',/^(?:\d+\s+)?(?:permit|deny)\s/i)
        continue
      }
      const fields=[String(r.seq),r.action,r.protocol,endpoint(r.src),endpoint(r.dst)]
      if (r.port) fields.push('eq',r.port)
      emit('   '+fields.join(' '),r.lines,'Preserve first-match order, address set and destination service')
    }
  }
  for (const [name,rules] of orderedGroups(m.prefixes)) {
    const ipv6=rules[0].prefix.includes(':')
    emit((ipv6?'ipv6':'ip')+' prefix-list '+name,rules[0].lines,'Create a route prefix filter')
    for (const r of rules) {
      if (r.prefix.includes(':')!==ipv6) {fail(r,'PREFIX_FAMILY','Separate IPv4 and IPv6 prefix-list names.',/\b(?:permit|deny)\s/i);continue}
      if (r.seq>65535) {fail(r,'PREFIX_SEQ','Prefix sequence number exceeds the supported EOS range.',/\bseq\s+\d+/i);continue}
      const fields=['seq',String(r.seq),r.action,r.prefix]
      if (r.ge!==undefined) fields.push('ge',String(r.ge))
      if (r.le!==undefined) fields.push('le',String(r.le))
      emit('   '+fields.join(' '),r.lines,'Preserve exact prefix and length constraints')
    }
  }
  for (const [name,rules] of orderedGroups(m.policies)) for (const p of rules) {
    emit('route-map '+name+' '+p.action+' '+p.seq,p.lines,'Preserve policy evaluation order')
    if (p.prefixList) {
      if (m.prefixes.some(r=>r.name===p.prefixList&&r.prefix.includes(':'))) {
        fail(p,'POLICY_FAMILY','IPv6 policy binding needs a verified address-family profile.',/^match\s+/i)
      }
      emit('   match ip address prefix-list '+p.prefixList,p.lines,'Bind the original IPv4 prefix filter')
    }
    if (p.localPref!==undefined) emit('   set local-preference '+p.localPref,p.lines)
    if (p.metric!==undefined) emit('   set metric '+p.metric,p.lines)
  }

  // Declare channel settings before members to avoid transient inheritance from a new empty bundle.
  const interfaces=m.ports.slice().sort((a,b)=>Number(b.kind==='bundle')-Number(a.kind==='bundle'))
  const portRefs=new Map<Port,number[]>()
  for (const p of interfaces) {
    if (p.kind==='bdi'||p.services.length) {
      if (!findings.some(f=>f.severity==='error'&&f.lines.some(n=>p.lines.includes(n)))) {
        fail(p,'SERVICE','A carrier Ethernet service needs proof of classification, tag rewrite and BDI parity before conversion.')
      }
      continue
    }
    if (!eosName(p)) {fail(p,'PORT_NAME','Map this interface to a valid EOS port of the same kind.',/^interface\s+/i);continue}
    const omitted=new Set<number>()
    for (const [field,code,description] of [
      ['media','EOS_MEDIA','Media selection'],['speed','EOS_SPEED','Speed selection']
    ] as const) {
      if (!p[field]) continue
      const refs=matchingLines(p,input,field==='media'?/^media-type\s+/i:/^speed\s+/i)
      for (const n of refs) omitted.add(n)
      const kind=options.targetModel==='vEOS'?'virtual link':'EOS port'
      findings.push({severity:'warning',code,object:p.name,lines:refs.length?refs:p.lines.slice(),primaryLine:refs.at(-1),
        message:description+' was not copied to '+p.name+'. Verify speed, optics and negotiation on the mapped '+kind+'.'})
    }
    // Retain these lines on the source model for inventory checks, but never
    // suggest that a routed-mode or address command replaced an omitted optic.
    const refs=p.lines.filter(n=>!omitted.has(n))
    portRefs.set(p,refs)
    const line=(s:string,why?:string)=>emit('   '+s,refs,why)
    emit('interface '+p.name,refs,'Use the selected EOS port or logical interface')
    if (p.description) line('description '+p.description)
    if (p.shutdown) line('shutdown','Keep this interface administratively disabled')
    if (p.mode==='access'||p.mode==='trunk') {
      line('switchport mode '+p.mode)
      if (p.mode==='access') {
        if (p.access!==undefined) line('switchport access vlan '+p.access)
      } else {
        if (p.native!==undefined) line('switchport trunk native vlan '+p.native)
        if (p.allowed?.length) line('switchport trunk allowed vlan '+compressVlans(p.allowed),'Keep the exact allowed VLAN set')
        else fail(p,'TRUNK_SCOPE','Specify all permitted VLANs before creating the trunk.',/^switchport\s+(?:mode\s+trunk|trunk\s+allowed)/i)
      }
      if (p.addresses.length||p.vrf) fail(p,'SWITCHED_IP','A switched port cannot also carry routed interface settings.',/^(?:(?:ip|ipv6)\s+address|vrf)\s+/i)
    } else if ((p.kind==='physical'||p.kind==='bundle')&&p.bundle===undefined) {
      line('no switchport','Make the EOS port routed before applying IP settings')
    }
    if (p.bundle!==undefined) {
      if (!p.lacp) fail(p,'LACP_MODE','Select a verified channel mode for this member.',/^channel-group\s+/i)
      else line('channel-group '+p.bundle+' mode '+p.lacp,'Preserve channel membership and negotiation')
    }
    if (p.mtu!==undefined) line('mtu '+p.mtu)
    if (p.vrf) line('vrf '+p.vrf,'Assign VRF before configuring addresses')
    let ipv4=0
    for (const a of p.addresses) {
      if (a.includes(':')) line('ipv6 address '+a)
      else line('ip address '+a+(ipv4++>0?' secondary':''),'Keep the host address and CIDR prefix length')
    }
    if (p.aclIn) line('ip access-group '+p.aclIn+' in','Apply inbound traffic filter')
    if (p.aclOut) line('ip access-group '+p.aclOut+' out','Apply outbound traffic filter')
    if (p.ospfArea!==undefined) line('ip ospf area '+p.ospfArea)
    if (!p.shutdown && p.kind!=='loopback') line('no shutdown','Enable the configured interface on the clean target')
  }
  for (const r of m.routes) {
    const route=(r.prefix.includes(':')?'ipv6':'ip')+' route '+(r.vrf?'vrf '+r.vrf+' ':'')+r.prefix+' '+r.nextHop
    emit(route+(r.distance!==undefined?' '+r.distance:''),r.lines,'Preserve routing table, next hop and prefix')
  }
  if (m.ospf) {
    const o=m.ospf
    emit('router ospf '+o.process,o.lines)
    if (o.routerId) emit('   router-id '+o.routerId,o.lines)
    for (const net of o.networks) emit('   network '+net.prefix+' area '+net.area,o.lines,'Preserve network selection and area')
    for (const p of m.ports) if (p.passive) emit('   passive-interface '+p.name,portRefs.get(p)??p.lines,'Suppress OSPF adjacencies on the passive link')
    if (o.redistributeConnected) emit('   redistribute connected',o.lines)
  }
  if (m.bgp) {
    const b=m.bgp
    emit('router bgp '+b.asn,b.lines)
    if (b.routerId) emit('   router-id '+b.routerId,b.lines)
    if (b.maximumPaths!==undefined) emit('   maximum-paths '+b.maximumPaths+' ecmp '+b.maximumPaths,b.lines)
    for (const p of b.peers) {
      if (p.ip.includes(':')) {fail(p,'BGP_IPV6','The supported EOS peer profile is IPv4 unicast only.');continue}
      const neighbor=(cmd:string)=>emit('   neighbor '+p.ip+' '+cmd,p.lines,'Preserve effective BGP neighbor settings')
      neighbor('remote-as '+p.remoteAs)
      if (p.shutdown) neighbor('shutdown')
      if (p.updateSource) neighbor('update-source '+p.updateSource)
      if (p.community) neighbor('send-community'+(p.community==='all'?'':p.community==='both'?' standard extended':' '+p.community))
      if (p.in) neighbor('route-map '+p.in+' in')
      if (p.out) neighbor('route-map '+p.out+' out')
    }
    for (const prefix of b.networks) {
      if (prefix.includes(':')) fail(b,'BGP_IPV6','IPv6 BGP origination requires a verified address-family profile.')
      else emit('   network '+prefix,b.lines,'Originate the exact IPv4 network')
    }
  }
}
