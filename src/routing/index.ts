import type { Finding, Model, Options, Port, Ref } from '../types.ts'
import { address, areaNumber, endpoint, hostKey, prefix, prefixKey, usable } from './ip.ts'
import type { Address, Prefix } from './ip.ts'

type Issue = (code: string, message: string, ref: Ref, severity?: Finding['severity']) => void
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

type Link = { subnet: Prefix; port: Port }

// A separate address space per (VRF, family). Sort subnets once to check
// overlaps and use binary search for next-hop resolution on large snapshots.
function connected(model: Model, issue: Issue) {
  const tables = new Map<string, Link[]>()
  const locals = new Set<string>()
  const key = (p: Address, vrf?: string) => defaultVrf(vrf) + '/' + p.bits
  for (const port of model.ports) {
    for (const cidr of port.addresses) {
      const p = prefix(cidr)
      if (!p || !usable(p) || !endpoint(p,p)) {
        issue('INTERFACE_ADDRESS', 'Check the interface address, prefix length and host bits.', port)
        continue
      }
      const table = key(p,port.vrf)
      const links = tables.get(table) ?? []
      links.push({subnet:p,port})
      tables.set(table, links)
      locals.add(table + '/' + p.value)
    }
  }
  for (const links of tables.values()) {
    links.sort((a,b) => a.subnet.first < b.subnet.first ? -1 : a.subnet.first > b.subnet.first ? 1 : 0)
    let active: Link | undefined
    for (const link of links) {
      if (active && link.subnet.first <= active.subnet.last) {
        issue('ADDRESS_OVERLAP', 'Overlapping interface prefixes in one routing table. Verify the prefix lengths and VRF membership.', mergeLines(active.port,link.port))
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
  return { lookup, isLocal:(ip:Address,vrf?:string) => locals.has(key(ip,vrf) + '/' + ip.value) }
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
  const crossesJunos = model.os === 'junos' || options.target === 'junos'
  if (crossesJunos && model.bgp && model.ospf) {
    issue('ROUTE_PREFERENCE', 'BGP and OSPF compete across different protocol preference defaults. Verify and translate preferences before export.', mergeLines(model.bgp,model.ospf))
  }
  const destinations = new Map<string, Ref>()
  for (const route of model.routes) {
    const p = network(route.prefix)
    const hop = address(route.nextHop)
    if (!p) issue('ROUTE_PREFIX', 'Static route destination must be an aligned IPv4 or IPv6 network prefix.', route)
    if (route.distance !== undefined && !integer(route.distance,1,254)) issue('ROUTE_DISTANCE', 'Static route preference is outside the portable range 1–254.', route)
    if (!hop || !usable(hop) || (p && p.bits !== hop.bits)) {
      issue('NEXT_HOP_FAMILY', 'Supply a unicast next hop in the destination address family.', route)
      continue
    }
    if (hop.bits === 128 && (hop.value >> 118n) === 0x3fan) {
      issue('NEXT_HOP_SCOPE','An IPv6 link-local next hop requires an explicit outgoing interface. Verify its scope before export.',route)
      continue
    }
    const link = links.lookup(hop, route.vrf)
    if (links.isLocal(hop,route.vrf)) {
      issue('NEXT_HOP_LOCAL', 'Next hop is a local address in this VRF. Specify the peer address.', route)
    } else if (!link || link.port.shutdown || !endpoint(hop,link.subnet) || link.port.kind === 'loopback') {
      issue('NEXT_HOP_UNRESOLVED', 'No active directly connected peer resolves this next hop in its VRF. Supply the link or verify recursive routing separately.', route)
    }
    const key = [defaultVrf(route.vrf), prefixKey(route.prefix)].join('|')
    const previous = destinations.get(key)
    if (previous && crossesJunos) issue('MULTIPATH_PREFERENCE', 'Multiple next hops for the same prefix require explicit load-sharing and preference review for Junos.', mergeLines(previous,route))
    destinations.set(key,route)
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
      if (name !== undefined && !acls.has(name)) issue('ACL_UNDEFINED', 'Missing ' + direction + ' ACL ' + label(name) + '. Restore its ordered rules before activating the interface.', port)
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
    if ([rule.metric,rule.localPref].some(n => n !== undefined && !integer(n,0,4294967295))) {
      issue('POLICY_ACTION','Route policy metric or local preference is outside the supported range.',rule)
    }
  }
  for (const peer of model.bgp?.peers ?? []) {
    for (const dir of ['in','out'] as const) {
      const name = peer[dir]
      if (name === undefined) continue
      const absent = missing.get(name)
      if (!policies.has(name) || absent) {
        const suffix = absent ? ' depends on missing prefix list ' + label(absent.name) : ' is undefined'
        issue('PEER_POLICY_UNRESOLVED','Neighbor ' + label(peer.ip) + ' ' + dir + ' policy ' + label(name) + suffix + '. Restore the complete policy before export.',absent ? mergeLines(absent.ref,peer) : peer)
      }
    }
  }
}

function validateBgp(model: Model, links: ReturnType<typeof connected>, issue: Issue) {
  const bgp = model.bgp
  if (!bgp) return
  if (!asn(bgp.asn)) issue('BGP_ASN', 'Local BGP AS must be a valid decimal AS number.',bgp)
  if (bgp.routerId !== undefined && !validRouterId(bgp.routerId)) issue('BGP_ID','BGP router ID must be a nonzero IPv4 identifier.',bgp)
  if (bgp.maximumPaths !== undefined && !integer(bgp.maximumPaths,1,65535)) issue('BGP_PATHS','Invalid BGP path limit.',bgp)
  if (bgp.networks.some(s => network(s)?.bits !== 32)) issue('BGP_NETWORK','Only aligned IPv4 unicast BGP network statements are modeled.',bgp)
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
      if (local ? !links.isLocal(local) : !port || port.vrf !== undefined || port.shutdown || !port.addresses.some(s => prefix(s)?.bits === 32)) {
        issue('BGP_UPDATE_SOURCE','Resolve the BGP update source to an active local IPv4 interface in the default routing table.',peer)
      }
    }
  }
}

// Compare effective membership, even when one platform uses a network
// selector and the other emits an interface-level area.
function ospfMembership(model: Model, issue?: Issue) {
  const result = new Map<string,number>()
  const selectors = new Map<string, {area:number; matched:boolean}>()
  const ospf = model.ospf
  if (ospf) {
    if (ospf.routerId !== undefined && !validRouterId(ospf.routerId)) issue?.('OSPF_ID','OSPF router ID must be a nonzero IPv4 identifier.',ospf)
    for (const net of ospf.networks) {
      const p = prefix(net.prefix)
      const area = areaNumber(net.area)
      if (!p || p.bits !== 32 || area === undefined) {
        issue?.('OSPF_NETWORK','Check the IPv4 network selector and 32-bit OSPF area ID.',ospf)
        continue
      }
      const key = p.first + '/' + p.length
      if (selectors.has(key) && selectors.get(key)?.area !== area) issue?.('OSPF_CONFLICT','One OSPF network selector maps to conflicting areas.',ospf)
      selectors.set(key,{area,matched:false})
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
  if (ospf && [...selectors.values()].some(s => !s.matched)) issue?.('OSPF_NO_MATCH','An OSPF selector matches no imported link. Supply the missing interface or resolve the inactive selector.',ospf)
  return result
}

export function validateRouting(model: Model, options: Options, findings: Finding[]): void {
  let count = 0
  const issue: Issue = (code,message,ref,severity='error') => {
    // One repeated address block can otherwise produce quadratic diagnostics.
    if (++count === 501) {
      findings.push({code:'ROUTING_LIMIT',severity:'error',lines:[],message:'Routing diagnostic limit reached. Fix the first findings and retry.'})
    }
    if (count <= 500) findings.push({code,message,lines:ref.lines.length>128 ? ref.lines.slice(0,128) : ref.lines,severity})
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
}

// Compare semantic facts. The key identifies a service, the values describe
// its behavior. Only semantically unordered collections are sorted by value.
interface Fact extends Ref {
  kind:string
  values:string[]
}

function facts(model:Model, issue?:Issue): Map<string,Fact> {
  const all = new Map<string,Fact>()
  function record(kind:string, key:string, ref:Ref, value:unknown) {
    const id = kind + '|' + key
    let fact = all.get(id)
    if (!fact) {
      fact = {kind,lines:[],values:[]}
      all.set(id,fact)
    }
    for (const line of ref.lines) fact.lines.push(line)
    fact.values.push(JSON.stringify(value))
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
    const key = defaultVrf(r.vrf) + '|' + prefixKey(r.prefix)
    record('STATIC_ROUTE',key,r,[hostKey(r.nextHop),r.distance])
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
    record('BGP','global',b,[b.asn,b.routerId,b.maximumPaths,b.networks.map(prefixKey).sort()])
    for (const peer of b.peers) {
      // Adapters resolve group inheritance before building effective peers.
      record('BGP_PEER',hostKey(peer.ip),peer,[peer.remoteAs,peer.in,peer.out,peer.updateSource,peer.community,!!peer.shutdown])
    }
  }
  for (const fact of all.values()) if (fact.kind === 'STATIC_ROUTE') fact.values.sort()
  return all
}

const guidance:Record<string,string> = {
  VRF:'Check the set of defined routing tables.',
  VRF_BINDING:'An interface changed routing tables. Restore VRF isolation.',
  STATIC_ROUTE:'Check the static route, next hop, distance and routing table.',
  ACL_BINDING:'Restore the correct ingress and egress filters on the mapped port.',
  ACL:'Review ordered ACL actions, protocols, source and destination ranges and ports.',
  PREFIX_LIST:'Review the prefix list order, exact networks and accepted length bounds.',
  POLICY:'Check action order, prefix-list dependencies and changed BGP attributes.',
  OSPF:'Check the OSPF router ID and connected redistribution.',
  OSPF_INTERFACE:'Review OSPF area and passive state on the mapped port.',
  BGP:'Review the local AS, router ID, path limit and originated networks.',
  BGP_PEER:'Verify the peer, remote AS, import and export policies, community propagation, update source and admin state.'
}

export function compareRouting(mapped:Model, reparsed:Model, findings:Finding[]): void {
  // Renumbering is safe only if every resulting rule keeps a distinct index.
  // Likewise an added invalid OSPF selector may leave active members unchanged.
  const targetIssue:Issue = (code,message,ref) => {
    const suffix = ref.lines.length ? ' at output line ' + ref.lines[0] : ''
    findings.push({code:'TARGET_' + code, severity:'error', lines:[], message:'Invalid target' + suffix + '. ' + message})
  }
  validateFilters(reparsed,targetIssue)
  const source = facts(mapped)
  const target = facts(reparsed,targetIssue)
  for (const key of new Set([...source.keys(), ...target.keys()])) {
    const before = source.get(key)
    const after = target.get(key)
    if (JSON.stringify(before?.values) === JSON.stringify(after?.values)) continue
    const kind = (before ?? after)!.kind
    const message = !before ? 'Unexpected target configuration.' : !after ? 'Target configuration missing.' : 'Target behavior changed.'
    findings.push({code:'COMPARE_' + kind,severity:'error',message:message + ' ' + guidance[kind],
      lines:[...new Set(before?.lines ?? [])].sort((a,b)=>a-b)})
  }
}
