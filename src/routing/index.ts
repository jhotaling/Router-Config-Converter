import type { Finding, Model, Options, OS, OutputLine, Port, Ref, Route, Statement } from '../types.ts'
import { address, areaNumber, endpoint, hostKey, prefix, prefixKey, usable } from './ip.ts'
import type { Address, Prefix } from './ip.ts'
import { locator } from './locations.ts'
import type { Hint } from './locations.ts'
import { bgpDistance, supportsDistance, validatePreferences } from './preferences.ts'

type Issue = (code: string, message: string, ref: Ref, severity?: Finding['severity'], hint?:Hint) => void
const integer = (n: number, lo: number, hi: number) => Number.isInteger(n) && n >= lo && n <= hi
const validName = (s: string) => /^[A-Za-z0-9_.:@-]{1,128}$/.test(s)
const label = (s: string) => validName(s) ? s : '[invalid identifier]'
const defaultVrf = (name?: string) => name ?? ''
const mergeLines = (...refs: Ref[]) => ({ lines: [...new Set(refs.flatMap(r => r.lines.slice(0,32)))].sort((a,b) => a-b) })
const asn = (s: string) => /^\d{1,10}$/.test(s) && integer(+s, 1, 4294967294)
const validRouterId = (s: string) => {
  const id = address(s)
  return id?.bits === 32 && id.value !== 0n
}

function network(s: string) {
  const p = prefix(s)
  return p && p.first === p.value ? p : undefined
}

type Link = { subnet: Prefix; port: Port; cidr:string }
const linkLocal=(ip:Address)=>ip.bits===128 && (ip.value >> 118n)===0x3fan

// A separate address space per (VRF, family). Sort subnets once to check
// overlaps and use binary search for next-hop resolution on large snapshots.
function connected(model: Model, issue: Issue) {
  const tables = new Map<string, Link[]>()
  const locals = new Set<string>()
  const families=new Map<Port,Set<number>>()
  // Link-local scope is one link. Two ports in the same table can both use
  // fe80::1 without referring to the same host or overlapping global routes.
  const key = (p: Address, vrf?: string, scope?: string) => defaultVrf(vrf) + '/' + p.bits + (linkLocal(p)?'/'+scope:'')
  for (const port of model.ports) {
    for (const cidr of port.addresses) {
      const p = prefix(cidr)
      if (!p || !usable(p) || !endpoint(p,p)) {
        issue('INTERFACE_ADDRESS', 'Check the interface address, prefix length and host bits.', port, 'error', {value:cidr})
        continue
      }
      const table = key(p,port.vrf,port.name)
      const family=families.get(port)??new Set<number>()
      family.add(p.bits)
      families.set(port,family)
      const links = tables.get(table) ?? []
      links.push({subnet:p,port,cidr})
      tables.set(table, links)
      locals.add(table + '/' + p.value)
    }
  }
  for (const links of tables.values()) {
    links.sort((a,b) => a.subnet.first < b.subnet.first ? -1 : a.subnet.first > b.subnet.first ? 1 : 0)
    let active: Link | undefined
    for (const link of links) {
      if (active && link.subnet.first <= active.subnet.last) {
        issue('ADDRESS_OVERLAP', 'Overlapping interface prefixes in one routing table. Verify the prefix lengths and VRF membership.', mergeLines(active.port,link.port),'error',{value:link.cidr,related:active.cidr})
      }
      if (!active || link.subnet.last > active.subnet.last) active = link
    }
  }
  function lookup(ip: Address, vrf?: string) {
    const links = tables.get(key(ip,vrf)) ?? []
    let start = 0, end = links.length
    while (start < end) {
      const middle = Math.floor((start + end)/2)
      if (links[middle].subnet.first <= ip.value) start = middle + 1
      else end = middle
    }
    const link = links[start-1]
    if (link && ip.value <= link.subnet.last) return link
  }
  return { lookup, isLocal:(ip:Address,vrf?:string,scope?:string) => locals.has(key(ip,vrf,scope) + '/' + ip.value),
    supports:(port:Port,bits:number)=>!!families.get(port)?.has(bits) }
}

function validateTables(model: Model, options: Options, links: ReturnType<typeof connected>, issue: Issue) {
  const vrfs = new Set<string>()
  for (const vrf of model.vrfs) {
    if (!validName(vrf.name) || vrfs.has(vrf.name)) issue('VRF_NAME', 'VRF name is invalid or duplicated. Resolve the routing-table identity.', vrf)
    vrfs.add(vrf.name)
  }
  for (const ref of [...model.ports, ...model.routes]) {
    if (ref.vrf !== undefined && !vrfs.has(ref.vrf)) issue('VRF_UNDEFINED', 'Define VRF ' + label(ref.vrf) + ' before using it. Global fallback is disabled.', ref)
  }
  // Connected networks can forward between one another without static routes.
  // EOS enables each named VRF separately. Its adapter checks those flags.
  const global = (entry: {vrf?:string}) => model.os !== 'eos' || !entry.vrf
  const transit = (p:Port) => global(p) && !['management','loopback'].includes(p.kind)
  const v4Intent = model.routes.find(r => global(r) && !r.prefix.includes(':')) ?? model.bgp ?? model.ospf ??
    model.ports.find(p => transit(p) && p.addresses.some(a => !a.includes(':')))
  const v6Intent = model.routes.find(r => global(r) && r.prefix.includes(':')) ??
    model.ports.find(p => transit(p) && p.addresses.some(a => a.includes(':')))
  if (v4Intent && (model.ipRouting === false || (model.os === 'eos' && !model.ipRouting))) {
    issue('IP_FORWARDING', 'IPv4 routing is disabled or missing on the source. Verify the forwarding state before conversion.', v4Intent)
  }
  if (v6Intent && (model.ipv6Routing === false || (['eos','ios','iosxe'].includes(model.os) && !model.ipv6Routing))) {
    issue('IPV6_FORWARDING', 'IPv6 forwarding is disabled or missing on the source. Verify the forwarding state before conversion.', v6Intent)
  }
  const crossesJunos = (model.os === 'junos') !== (options.target === 'junos')
  validatePreferences(model,options.target,issue)
  // A preference comparison is meaningful only for the exact same prefix
  // in the same VRF. Implicit distances stay implicit across OSes. Explicit
  // distances keep their numeric values, which can invert a mixed pair.
  const destinations = new Map<string, {implicit?: Route; nearDefault?: Route}>()
  const eosPaths = new Map<string,Route>()
  const exits = new Map(model.ports.map(p=>[p.name,p]))
  for (const route of model.routes) {
    const p = network(route.prefix)
    const hop = address(route.nextHop)
    if (!p) issue('ROUTE_PREFIX', 'Static route destination must be an aligned IPv4 or IPv6 network prefix.', route)
    if (route.distance !== undefined && !integer(route.distance,1,254)) issue('ROUTE_DISTANCE', 'Static route preference is outside the portable range 1–254.', route)
    if (route.tag!==undefined && !integer(route.tag,0,4294967295)) issue('ROUTE_TAG','Check the unsigned 32-bit static route tag.',route)
    const key = defaultVrf(route.vrf) + '|' + prefixKey(route.prefix)
    if (model.os==='eos' || options.target==='eos') {
      const tier=key+'|'+(route.distance??1)
      const other=eosPaths.get(tier)
      if (!other) eosPaths.set(tier,route)
      else if ((other.tag??0)!==(route.tag??0)) {
        issue('STATIC_ECMP_TAG','EOS uses a shared tag for all equal-cost paths. Resolve conflicting route tags before conversion.',mergeLines(other,route))
      }
    }
    if (crossesJunos && p && (route.distance === undefined || route.distance <= 5)) {
      const group = destinations.get(key) ?? {}
      const other = route.distance===undefined ? group.nearDefault : group.implicit
      if (other) issue('MULTIPATH_PREFERENCE', 'The static default changes between 1 and 5. Set explicit preferences to preserve the order and ties of these paths.', mergeLines(other,route))
      if (route.distance===undefined) group.implicit ??= route
      else group.nearDefault ??= route
      destinations.set(key,group)
    }
    if (route.egress !== undefined) {
      const port=exits.get(route.egress)
      const discard=/^null0$/i.test(route.egress)
      if (discard ? !!route.nextHop : !port || port.shutdown || port.vrf!==route.vrf || port.kind==='loopback' || port.kind==='management' ||
          !p || !links.supports(port,p.bits)) {
        issue('ROUTE_EGRESS','Select an enabled egress in this VRF and address family. A discard route cannot also have a gateway.',route)
        continue
      }
      if (route.nextHop==='') continue
    }
    if (!hop || !usable(hop) || (p && p.bits !== hop.bits)) {
      issue('NEXT_HOP_FAMILY', 'Supply a unicast next hop in the destination address family.', route)
      continue
    }
    if (linkLocal(hop)) {
      if (!route.egress || (hop.value >> 64n)!==0xfe80000000000000n) {
        issue('NEXT_HOP_SCOPE','An IPv6 link-local gateway must be in fe80::/64 and have an explicit outgoing interface.',route)
      } else if (links.isLocal(hop,route.vrf,route.egress)) {
        issue('NEXT_HOP_LOCAL','The gateway is the local link-local address on this egress. Specify the peer address.',route)
      } else {
        issue('NEXT_HOP_LINK_LOCAL','Verify the IPv6 neighbor and its link-local address on the mapped outgoing interface.',route,'info')
      }
      continue
    }
    const link = links.lookup(hop, route.vrf)
    if (links.isLocal(hop,route.vrf)) {
      issue('NEXT_HOP_LOCAL', 'Next hop is a local address in this VRF. Specify the peer address.', route)
    } else if (!link || link.port.shutdown || !endpoint(hop,link.subnet) || link.port.kind === 'loopback' ||
        (route.egress!==undefined && route.egress!==link.port.name)) {
      issue('NEXT_HOP_UNRESOLVED', 'No active directly connected peer resolves this next hop in its VRF. Supply the link or verify recursive routing separately.', route)
    }
  }
  if (model.os==='junos' && options.target!=='junos' && model.staticEcmp!=='per-flow') {
    const ecmp = equalCostPaths(model)
    if (ecmp) issue('STATIC_ECMP_MODE','Junos selects a single forwarding path by default. Verify the installed paths and supply an equivalent static forwarding policy before translating to load sharing.',ecmp)
  }
}

// Include floating tiers. Backup paths may share traffic after a failure.
function equalCostPaths(model:Model):Ref|undefined {
  const groups=new Map<string,Route>()
  for (const route of model.routes) {
    const distance=route.distance ?? (model.os==='junos' ? 5 : 1)
    const key=[defaultVrf(route.vrf),prefixKey(route.prefix),distance].join('|')
    const first=groups.get(key)
    if (!first) groups.set(key,route)
    else if (hostKey(first.nextHop)!==hostKey(route.nextHop) || first.egress!==route.egress) return mergeLines(first,route)
  }
}

function validateFilters(model: Model, issue: Issue) {
  for (const rules of [model.prefixes,model.policies,model.acls]) {
    const seen = new Set<string>()
    for (const rule of rules) {
      const key = rule.name + '/' + rule.seq
      if (!validName(rule.name) || !integer(rule.seq,0,4294967295) || seen.has(key)) {
        issue('RULE_ID', 'Invalid filter identifier or repeated rule sequence. Resolve the effective order before conversion.', rule)
      }
      seen.add(key)
    }
  }
  const acls = new Set(model.acls.map(a => a.name))
  for (const port of model.ports) {
    for (const [direction,name] of [['ingress',port.aclIn],['egress',port.aclOut]] as const) {
      if (name !== undefined && !acls.has(name)) issue('ACL_UNDEFINED', 'Missing ' + direction + ' ACL ' + label(name) + '. Restore its ordered rules before activating the interface.', port,'error',{value:direction==='ingress'?'in':'out'})
    }
  }
  for (const rule of model.acls) {
    const protocol = rule.protocol.toLowerCase()
    if ([rule.src,rule.dst].some(s => s !== 'any' && network(s)?.bits !== 32)) {
      issue('ACL_ADDRESS', 'ACL endpoint needs an aligned IPv4 prefix or any. Non-contiguous wildcards require manual review.',rule)
    }
    if (rule.port !== undefined && (!['tcp','udp'].includes(protocol) || !/^\d{1,5}$/.test(rule.port) || !integer(+rule.port,0,65535))) {
      issue('ACL_PORT', 'Match a numeric destination port with TCP or UDP. Resolve service aliases before translation.',rule)
    }
  }
  const lists = new Set<string>()
  const ipv6 = new Set<string>()
  for (const rule of model.prefixes) {
    lists.add(rule.name)
    const p = network(rule.prefix)
    if (p?.bits === 128) ipv6.add(rule.name)
    if (!p || (rule.ge !== undefined && !integer(rule.ge,p.length+1,p.bits)) ||
        (rule.le !== undefined && !integer(rule.le,rule.ge ?? p.length+1,p.bits))) {
      issue('PREFIX_RANGE', 'Check network alignment and the ge/le length bounds of prefix list ' + label(rule.name) + '.',rule)
    }
  }
  const policies = new Set<string>()
  const missing = new Map<string, {name:string;ref:Ref}>()
  for (const rule of model.policies) {
    policies.add(rule.name)
    if (rule.prefixList !== undefined && !lists.has(rule.prefixList)) {
      missing.set(rule.name,{name:rule.prefixList,ref:rule})
      issue('PREFIX_LIST_UNDEFINED','Policy ' + label(rule.name) + ' references missing prefix list ' + label(rule.prefixList) + '. Restore the list or remove the entire dependency.',rule)
    }
    if (rule.prefixList !== undefined && ipv6.has(rule.prefixList)) {
      issue('POLICY_AF','An IPv4 route policy cannot reference an IPv6 prefix list. Review the address family and policy binding.',rule)
    }
    for(const n of [rule.metric,rule.localPref]){
      if(n!==undefined&&!integer(n,0,4294967295))
        issue('POLICY_ACTION','Route policy metric or local preference is outside the supported range.',rule,'error',{value:String(n)})
    }
  }
  for (const peer of model.bgp?.peers ?? []) {
    for (const dir of ['in','out'] as const) {
      const name = peer[dir]
      if (name === undefined) continue
      const absent = missing.get(name)
      if (!policies.has(name) || absent) {
        const suffix = absent ? ' depends on missing prefix list ' + label(absent.name) : ' is undefined'
        issue('PEER_POLICY_UNRESOLVED','Neighbor ' + label(peer.ip) + ' ' + dir + ' policy ' + label(name) + suffix + '. Restore the complete policy before export.',absent ? mergeLines(absent.ref,peer) : peer,'error',{value:dir})
      }
    }
  }
}

function validateBgp(model: Model, links: ReturnType<typeof connected>, issue: Issue) {
  const bgp = model.bgp
  if (!bgp) return
  if (!asn(bgp.asn)) issue('BGP_ASN', 'Local BGP AS must be a valid decimal AS number.',bgp)
  if (bgp.routerId !== undefined && !validRouterId(bgp.routerId)) issue('BGP_ID','BGP router ID must be a nonzero IPv4 identifier.',bgp)
  if (bgp.maximumPaths !== undefined && !integer(bgp.maximumPaths,1,65535) ||
      bgp.ecmpLimit !== undefined && !integer(bgp.ecmpLimit,bgp.maximumPaths??1,65535)) {
    issue('BGP_PATHS','Invalid BGP path or ECMP limit.',bgp)
  }
  for(const value of bgp.networks)if(network(value)?.bits!==32)
    issue('BGP_NETWORK','Only aligned IPv4 unicast BGP network statements are modeled.',bgp,'error',{value})
  const peers = new Set<string>()
  const ports = new Map(model.ports.map(p => [p.name,p]))
  for (const peer of bgp.peers) {
    const remote = address(peer.ip)
    if (!remote || remote.bits !== 32 || !usable(remote) || links.isLocal(remote)) {
      issue('BGP_PEER','Specify a distinct IPv4 unicast neighbor. Other address families require manual policy review.',peer)
    } else {
      const link = links.lookup(remote)
      if (link && (!endpoint(remote,link.subnet) || link.port.shutdown) && !peer.shutdown) {
        issue('BGP_LINK','Active neighbor has an unusable endpoint or disabled connected link.',peer)
      } else if (!link && !peer.shutdown) {
        issue('BGP_REACHABILITY','Verify the route and return path to the non-connected neighbor in the lab.',peer,'info')
      }
    }
    if (!asn(peer.remoteAs)) issue('BGP_REMOTE_AS','Resolve the remote AS, including any peer group inheritance.',peer)
    if (peers.has(peer.ip)) issue('BGP_DUPLICATE','Multiple definitions of one peer remain unresolved.',peer)
    peers.add(peer.ip)
    if (peer.updateSource !== undefined) {
      const local = address(peer.updateSource)
      const port = ports.get(peer.updateSource)
      if (local ? local.bits!==32 || !links.isLocal(local) || links.lookup(local)?.port.shutdown :
          !port || port.vrf !== undefined || port.shutdown || !links.supports(port,32)) {
        issue('BGP_UPDATE_SOURCE','Resolve the BGP update source to an active local IPv4 interface in the default routing table.',peer)
      }
    }
  }
}

// Compare effective membership, even when one platform uses a network
// selector and the other emits an interface-level area.
function ospfMembership(model: Model, issue?: Issue) {
  const result = new Map<string,number>()
  const selectors = new Map<string, {area:number; matched:boolean; prefix:string}>()
  const ospf = model.ospf
  if (ospf) {
    if (ospf.routerId !== undefined && !validRouterId(ospf.routerId)) issue?.('OSPF_ID','OSPF router ID must be a nonzero IPv4 identifier.',ospf)
    for (const net of ospf.networks) {
      const p = prefix(net.prefix)
      const area = areaNumber(net.area)
      if (!p || p.bits !== 32 || area === undefined) {
        issue?.('OSPF_NETWORK','Check the IPv4 network selector and 32-bit OSPF area ID.',ospf,'error',{value:net.prefix})
        continue
      }
      const key = p.first + '/' + p.length
      if (selectors.has(key) && selectors.get(key)?.area !== area) issue?.('OSPF_CONFLICT','One OSPF network selector maps to conflicting areas.',ospf,'error',{value:net.prefix})
      selectors.set(key,{area,matched:false,prefix:net.prefix})
    }
  }
  for (const port of model.ports) {
    const areas = new Set<number>()
    if (port.ospfArea !== undefined) {
      const id = areaNumber(port.ospfArea)
      if (id === undefined || port.vrf !== undefined || !port.addresses.some(a => prefix(a)?.bits === 32)) {
        issue?.('OSPF_INTERFACE','OSPF requires a valid area and an IPv4 address in the modeled default routing table.',port)
      } else areas.add(id)
    }
    if (selectors.size && port.vrf === undefined) {
      for (const cidr of port.addresses) {
        const p = prefix(cidr)
        if (p?.bits !== 32) continue
        for (let len = 32; len >= 0; len--) {
          const shift = BigInt(32-len)
          const selector = selectors.get(((p.value >> shift) << shift) + '/' + len)
          if (selector) {
            selector.matched = true
            areas.add(selector.area)
          }
        }
      }
    }
    if (areas.size > 1) issue?.('OSPF_CONFLICT','Conflicting OSPF areas match an interface. Resolve the effective area explicitly.',port)
    if (areas.size && !ospf) issue?.('OSPF_PROCESS','An interface belongs to an OSPF area without a defined routing process.',port)
    if (areas.size === 1) result.set(port.name,[...areas][0])
  }
  if(ospf)for(const selector of selectors.values())if(!selector.matched)
    issue?.('OSPF_NO_MATCH','An OSPF selector matches no imported link. Supply the missing interface or resolve the inactive selector.',ospf,'error',{value:selector.prefix})
  return result
}

export function validateRouting(model: Model, options: Options, findings: Finding[], statements:readonly Pick<Statement,'text'>[]=[]): void {
  const locate=locator(statements)
  let count = 0
  const overflow=new Map<string,{message:string;severity:Finding['severity'];lines:Set<number>}>()
  const issue: Issue = (code,message,ref,severity='error',hint) => {
    const position=locate(code,ref,hint)
    if(++count<=500){
      findings.push({code,message,...position,severity})
      return
    }
    // Repeated bad prefixes can generate quadratic output. Keep all distinct
    // affected locations while grouping further notices of the same kind.
    const key=severity+' '+code
    const group=overflow.get(key)??{message,severity,lines:new Set<number>()}
    if(group.message!==message)group.message='Additional '+code+' findings. Review the affected settings and dependencies.'
    for(const line of position.lines)group.lines.add(line)
    overflow.set(key,group)
  }
  const links = connected(model,issue)
  validateTables(model,options,links,issue)
  validateFilters(model,issue)
  validateBgp(model,links,issue)
  const members = ospfMembership(model,issue)
  for (const port of model.ports) {
    const area = members.get(port.name)
    if (area !== undefined && port.ospfArea === undefined) port.ospfArea = String(area)
  }
  if(overflow.size){
    // Grouping informational reachability checks is not a failed validation.
    // Preserve the most serious diagnostic without promoting advice to error.
    const severity=[...overflow.values()].some(g=>g.severity==='error')?'error':'info'
    findings.push({code:'ROUTING_LIMIT',severity,lines:[],
      message:'More than 500 routing findings. Additional findings are grouped by type and source line. Review the groups and rerun the checks.'})
    for(const [key,group] of overflow){
      const lines=[...group.lines].sort((a,b)=>a-b)
      for(let i=0;i<Math.max(1,lines.length);i+=128)
        findings.push({code:key.split(' ')[1],message:group.message,severity:group.severity,lines:lines.slice(i,i+128)})
    }
  }
}

// Compare semantic facts. The key identifies a service, the values describe
// its behavior. Only semantically unordered collections are sorted by value.
interface Fact {
  kind:string
  entries:{ref:Ref; value:string}[]
}

function facts(model:Model, target:OS, omittedLabels:Set<number>, issue?:Issue): Map<string,Fact> {
  const all = new Map<string,Fact>()
  function record(kind:string, key:string, ref:Ref, value:unknown) {
    const id = kind + '|' + key
    let fact = all.get(id)
    if (!fact) {
      fact = {kind,entries:[]}
      all.set(id,fact)
    }
    fact.entries.push({ref,value:JSON.stringify(value)})
  }

  const areas = ospfMembership(model,issue)
  for (const vrf of model.vrfs) record('VRF',vrf.name,vrf,vrf.name)
  for (const p of model.ports) {
    if (p.vrf !== undefined) record('VRF_BINDING',p.name,p,p.vrf)
    if (p.aclIn || p.aclOut) record('ACL_BINDING',p.name,p,[p.aclIn,p.aclOut])
    // A passive default only affects interfaces that participate in this process.
    if (areas.has(p.name)) record('OSPF_INTERFACE',p.name,p,[areas.get(p.name),!!p.passive])
  }
  for (const r of model.routes) {
    // Key each path by its next hop so interleaved ECMP and backup paths can
    // be reordered without losing a tag, egress or preference association.
    const key = [defaultVrf(r.vrf),prefixKey(r.prefix),hostKey(r.nextHop)].join('|')
    const label = r.lines.some(n=>omittedLabels.has(n)) ? undefined : r.label
    record('STATIC_ROUTE',key,r,[r.distance ?? (target==='junos'?5:1),r.egress,r.tag,label])
  }
  for (const rule of model.acls.toSorted((a,b) => a.seq-b.seq)) {
    const selector = (s:string) => s === 'any' ? '32:0/0' : prefixKey(s)
    record('ACL',rule.name,rule,[rule.action,rule.protocol.toLowerCase(),selector(rule.src),selector(rule.dst),rule.port])
  }
  for (const rule of model.prefixes.toSorted((a,b) => a.seq-b.seq)) {
    record('PREFIX_LIST',rule.name,rule,[rule.action,prefixKey(rule.prefix),rule.ge,rule.le])
  }
  for (const rule of model.policies.toSorted((a,b) => a.seq-b.seq)) {
    record('POLICY',rule.name,rule,[rule.action,rule.prefixList,rule.localPref,rule.metric])
  }
  if (model.ospf) {
    // Process IDs are local identifiers. Router ID and redistribution are not.
    record('OSPF','global',model.ospf,[model.ospf.routerId,!!model.ospf.redistributeConnected])
  }
  if (model.bgp) {
    const b = model.bgp
    record('BGP','global',b,[b.asn,b.routerId,b.maximumPaths,b.networks.map(prefixKey).sort(),b.ecmpLimit??b.maximumPaths])
    // A Junos local-address and a source-interface command can select the
    // same address. Never infer a primary from multiple IPv4 addresses.
    const sources=new Map<string,string>()
    for (const port of model.ports) {
      if (port.vrf!==undefined || port.shutdown) continue
      const v4=port.addresses.filter(s=>prefix(s)?.bits===32)
      if (v4.length===1) sources.set(port.name,v4[0].split('/')[0])
    }
    for (const peer of b.peers) {
      // Adapters resolve group inheritance before building effective peers.
      const local=peer.updateSource
      record('BGP_PEER',hostKey(peer.ip),peer,[peer.remoteAs,peer.in,peer.out,local && (sources.get(local)??local),peer.community,!!peer.shutdown])
    }
  }
  for (const fact of all.values()) if (fact.kind === 'STATIC_ROUTE') {
    fact.entries.sort((a,b)=>a.value<b.value?-1:a.value>b.value?1:0)
  }
  return all
}

const guidance:Record<string,string> = {
  VRF:'Check the set of defined routing tables.',
  VRF_BINDING:'An interface changed routing tables. Restore VRF isolation.',
  STATIC_ROUTE:'Check the routing table, destination, next hop, egress, distance, tag and route name.',
  ACL_BINDING:'Restore the correct ingress and egress filters on the mapped port.',
  ACL:'Review ordered ACL actions, protocols, source and destination ranges and ports.',
  PREFIX_LIST:'Review the prefix list order, exact networks and accepted length bounds.',
  POLICY:'Check action order, prefix-list dependencies and changed BGP attributes.',
  OSPF:'Check the OSPF router ID and connected redistribution.',
  OSPF_INTERFACE:'Review OSPF area and passive state on the mapped port.',
  BGP:'Review the local AS, router ID, path limit and originated networks.',
  BGP_PEER:'Verify the peer, remote AS, import and export policies, community propagation, update source and admin state.'
}

// These positions match the semantic fields recorded in facts(). When a
// single value changes, select its own declaration inside the object scope.
const fields:Record<string,string[]> = {
  ACL_BINDING:['in','out'],
  OSPF_INTERFACE:['area','passive'],
  POLICY:['action','prefix-list','local-preference','metric'],
  OSPF:['router-id','redistribute'],
  BGP:['asn','router-id','maximum-paths','network','maximum-paths'],
  BGP_PEER:['remote-as','in','out','update-source','send-community','shutdown']
}

function changedField(kind:string, before?:string, after?:string):Hint|undefined {
  if (!fields[kind] || !before || !after) return
  const a=JSON.parse(before), b=JSON.parse(after)
  const field=fields[kind].find((_,i)=>JSON.stringify(a[i])!==JSON.stringify(b[i]))
  return {value:field}
}

export function compareRouting(mapped:Model, reparsed:Model, findings:Finding[],output:readonly OutputLine[]=[],statements:readonly Statement[]=[]): void {
  const locateSource=locator(statements)
  const locateTarget=locator(output)
  function origin(code:string, targetLines:number[], hint?:Hint) {
    const lines=new Set<number>()
    for (const n of targetLines) {
      for (const source of output[n-1]?.lines.slice(0,128) ?? []) {
        if (source > 0 && (!statements.length || source<=statements.length)) lines.add(source)
      }
      if (lines.size>=128) break
    }
    return locateSource(code,{lines:[...lines]},hint)
  }
  // Renumbering is safe only if every resulting rule keeps a distinct index.
  // Likewise an added invalid OSPF selector may leave active members unchanged.
  const targetIssue:Issue = (code,message,ref,_severity,hint) => {
    const target=locateTarget(code,ref,hint)
    const line=target.primaryLine ?? target.lines[0]
    const suffix = line ? ' at output line ' + line : ''
    findings.push({code:'TARGET_' + code, severity:'error', ...origin(code,target.lines,hint), targetLines:target.lines,
      message:'Invalid target' + suffix + '. ' + message})
  }
  validateFilters(reparsed,targetIssue)
  const omitted=new Set(findings.filter(f=>f.code==='ROUTE_LABEL_OMITTED' && f.severity==='warning' &&
    mapped.os!==reparsed.os && ['frr','junos'].includes(reparsed.os)).flatMap(f=>f.lines))
  const source = facts(mapped,reparsed.os,omitted)
  const target = facts(reparsed,reparsed.os,new Set(),targetIssue)
  if (mapped.os==='eos' && reparsed.os==='eos') {
    const tables=new Map(reparsed.vrfs.map(v=>[v.name,v]))
    for (const v of mapped.vrfs) {
      const out=tables.get(v.name)
      if (out && (v.ipRouting!==out.ipRouting || v.ipv6Routing!==out.ipv6Routing)) {
        findings.push({severity:'error',code:'COMPARE_VRF_FORWARDING',lines:v.lines,
          message:'Check changes to IPv4 or IPv6 forwarding in the named routing table.'})
      }
    }
  }
  if (mapped.os==='junos' || reparsed.os==='junos') {
    const ecmp=equalCostPaths(mapped)
    const mode=(m:Model)=>m.os==='junos'?m.staticEcmp??'single':'per-flow'
    if ((ecmp || mapped.staticEcmp==='per-flow') && mode(mapped)!==mode(reparsed)) {
      findings.push({severity:'error',code:'COMPARE_STATIC_ECMP',lines:mapped.staticEcmpLines??ecmp?.lines??[],
        message:'The installed static path selection would change. Check the forwarding-table load balancing policy.'})
    }
  }
  if (mapped.bgp && reparsed.bgp && (mapped.bgp.distance || reparsed.bgp.distance ||
      (supportsDistance(mapped.os) && supportsDistance(reparsed.os)))) {
    const actual=bgpDistance(reparsed)
    if (bgpDistance(mapped).some((d,i)=>d!==actual[i])) {
      findings.push({severity:'error',code:'COMPARE_BGP_DISTANCE',...locateSource('BGP_DISTANCE',mapped.bgp),
        message:'BGP route preferences changed. Preserve the external, internal and local administrative distances.'})
    }
  }
  for (const key of new Set([...source.keys(), ...target.keys()])) {
    const before = source.get(key)
    const after = target.get(key)
    // A changed ACL rule must not implicate every other entry in that ACL.
    const a=before?.entries ?? [], b=after?.entries ?? []
    let i=0
    while(i<a.length && i<b.length && a[i].value===b[i].value) i++
    if (i===a.length && i===b.length) continue
    const kind = (before ?? after)!.kind
    const message = !before ? 'Unexpected target configuration.' : !after ? 'Target configuration missing.' : 'Target behavior changed.'
    const hint=changedField(kind,a[i]?.value,b[i]?.value)
    const targetLines = b[i] ? locateTarget(kind,b[i].ref,hint).lines : []
    const refs = a[i] ? locateSource(kind,a[i].ref,hint) : origin(kind,targetLines,hint)
    findings.push({code:'COMPARE_' + kind,severity:'error',message:message + ' ' + guidance[kind], ...refs,
      ...(targetLines.length ? {targetLines} : {})})
  }
}
