import type { Emit, Finding, InputLine, Model, ParseContext, Peer, Policy, PrefixRule } from '../../types.ts'
import { bgpDistance, supportsDistance } from '../../routing/preferences.ts'

const nameOk=(s:string)=>/^[\w.-]{1,63}$/.test(s)
const validPrefix=(r:PrefixRule)=>nameOk(r.name)&&!r.prefix.includes(':')&&r.seq>=1&&r.seq<=4294967294
const validPolicy=(r:Policy)=>nameOk(r.name)&&r.seq>=1&&r.seq<=65535&&(!r.prefixList||nameOk(r.prefixList))
const unique=(lines:number[])=>[...new Set(lines)].sort((a,b)=>a-b)

// A BGP speaker's IPv4 unicast block and a neighbor's IPv4 unicast block
// are different scopes. Never attach a route map across an indentation change.
export function routingReader(ctx:ParseContext, normalize:(s:string)=>string|undefined) {
  const {model:m,issue,mark,omit}=ctx
  let policy:{rule:Policy;indent:number}|undefined
  let router:number|undefined,af:number|undefined
  let neighbor:{peer:Peer;indent:number}|undefined
  const activated=new Set<Peer>()
  const networks=new Set<string>()
  let feature:number|undefined
  function consume(line:string,n:number,indent:number):boolean {
    let a:RegExpExecArray|null
    if (policy && indent<=policy.indent) policy=undefined
    if (router!==undefined && indent<=router) {router=undefined;neighbor=undefined;af=undefined}
    if (neighbor&&indent<=neighbor.indent) neighbor=undefined
    if (af!==undefined && indent<=af) af=undefined
    if (policy) {
      const p=policy.rule
      if (/^exit$/i.test(line)) {policy=undefined;omit(n,'Route-map boundary');return true}
      if ((a=/^match ip address prefix-list ([\w.-]+)$/i.exec(line))&&!p.prefixList) p.prefixList=a[1]
      else if ((a=/^set local-preference (\d+)$/i.exec(line))&&p.localPref===undefined) p.localPref=+a[1]
      else if ((a=/^set metric (\d+)$/i.exec(line))&&p.metric===undefined) p.metric=+a[1]
      else {issue(n,'NX_ROUTING_POLICY','Review the route map. Only one prefix-list match, local preference and metric per term are modeled.');return true}
      p.lines.push(n);mark(n,p.name);return true
    }
    if (router!==undefined&&m.bgp) {
      const b=m.bgp
      const p=neighbor?.peer
      if (/^exit(?:-address-family)?$/i.test(line)) {
        // Native running configurations use indentation. Explicit exits in
        // generated scripts are aligned with their corresponding headers.
        omit(n,'BGP mode boundary');return true
      }
      if (af!==undefined) {
        if (p) {
          if ((a=/^route-map ([\w.-]{1,63}) (in|out)$/i.exec(line))) {
            const direction=a[2].toLowerCase() as 'in'|'out'
            if (p[direction]&&p[direction]!==a[1]) issue(n,'NX_BGP_POLICY','Conflicting route maps for one neighbor direction require review.')
            else p[direction]=a[1]
          } else if ((a=/^send-community(?: (both|standard|extended))?$/i.exec(line))) {
            const mode=(a[1]?.toLowerCase()??'standard') as Peer['community']
            p.community=p.community && p.community!==mode?'both':mode
          } else {issue(n,'NX_BGP_NEIGHBOR_AF','Unsupported neighbor address-family setting. Check filtering, path attributes and community propagation.');return true}
        } else if ((a=/^network ([\d.]+\/\d+)$/i.exec(line))) {
          if (!networks.has(a[1])) {networks.add(a[1]);b.networks.push(a[1])}
        } else if ((a=/^distance (\d+) (\d+) (\d+)$/i.exec(line))&&!b.distance) b.distance=[+a[1],+a[2],+a[3]]
        else if ((a=/^maximum-paths (\d+)$/i.exec(line))&&b.maximumPaths===undefined) b.maximumPaths=+a[1]
        else {issue(n,'NX_BGP_AF','Only IPv4 unicast network origination, distances and compatible eBGP path limits are modeled.');return true}
      } else if (/^address-family ipv4 unicast$/i.test(line)) {
        af=indent
        if (p) activated.add(p)
      } else if (p) {
        if ((a=/^remote-as (\d+)$/i.exec(line))&&!p.remoteAs) p.remoteAs=a[1]
        else if ((a=/^update-source (.+)$/i.exec(line))&&normalize(a[1])) p.updateSource=normalize(a[1])
        else if (/^(no )?shutdown$/i.test(line)) p.shutdown=!/^no /i.test(line)
        else {issue(n,'NX_BGP_NEIGHBOR','Review the BGP neighbor scope. A concrete remote AS and supported IPv4 unicast settings are required.');return true}
      } else if ((a=/^neighbor ([\d.]+)(?: remote-as (\d+))?$/i.exec(line))) {
        const peer:Peer={ip:a[1],remoteAs:a[2]??'',lines:[n]}
        b.peers.push(peer);neighbor={peer,indent};mark(n,'BGP neighbor '+peer.ip);return true
      } else if ((a=/^router-id ([\d.]+)$/i.exec(line))) b.routerId=a[1]
      else if (/^(?:no )?log-neighbor-changes$/i.test(line)) {
        omit(n,'BGP neighbor change logging omitted. Review logging on the target.','setting');return true
      } else {issue(n,'NX_BGP','Only the default routing table with IPv4 unicast and explicit neighbor settings is supported.');return true}
      const scope=p??b
      scope.lines.push(n);mark(n,p?'BGP neighbor '+p.ip:'BGP');return true
    }
    if (/^feature bgp$/i.test(line)) {
      if (feature) omit(feature,'Duplicate BGP feature enable command.')
      feature=n;mark(n,'BGP');return true
    }
    if ((a=/^router bgp (\d+)$/i.exec(line))) {
      if (m.bgp && m.bgp.asn!==a[1]) {issue(n,'NX_BGP','Multiple BGP processes cannot be combined.');return true}
      m.bgp??={asn:a[1],lines:[],networks:[],peers:[]}
      m.bgp.lines.push(n);router=indent;mark(n,'BGP');return true
    }
    if ((a=/^ip prefix-list ([\w.-]+) seq (\d+) (permit|deny) ([\d.]+\/\d+)(?: ge (\d+))?(?: le (\d+))?$/i.exec(line))) {
      const rule:PrefixRule={name:a[1],seq:+a[2],action:a[3].toLowerCase() as PrefixRule['action'],prefix:a[4],lines:[n]}
      if (a[5]) rule.ge=+a[5]
      if (a[6]) rule.le=+a[6]
      if (!validPrefix(rule)) issue(n,'NX_PREFIX','Review the IPv4 prefix-list name and sequence number.')
      else {m.prefixes.push(rule);mark(n,rule.name)}
      return true
    }
    if ((a=/^route-map ([\w.-]+) (permit|deny)(?: (\d+))?$/i.exec(line))) {
      const rule:Policy={name:a[1],action:a[2].toLowerCase() as Policy['action'],seq:a[3]?+a[3]:10,lines:[n]}
      if (!validPolicy(rule)) issue(n,'NX_ROUTING_POLICY','Review the route-map name and sequence number.')
      else {m.policies.push(rule);policy={rule,indent};mark(n,rule.name)}
      return true
    }
    return false
  }
  function finish() {
    if (!m.bgp) {
      if (feature) omit(feature,'The BGP feature has no associated routing process. Verify feature enablement separately.','setting')
      return
    }
    if (!feature) issue(m.bgp.lines[0],'NX_BGP_FEATURE','Confirm the source BGP feature is enabled.')
    else m.bgp.lines.push(feature)
    for (const peer of m.bgp.peers) if (!activated.has(peer)) {
      issue(peer.lines[0],'NX_BGP_ACTIVATION','A neighbor without an explicit IPv4 unicast address family cannot be activated implicitly.')
    }
    if (m.bgp.maximumPaths!==undefined && (m.bgp.maximumPaths>64 || m.bgp.peers.some(p=>p.remoteAs===m.bgp!.asn))) {
      issue(m.bgp.lines[0],'NX_BGP_PATHS','Separate iBGP and eBGP path limits or more than 64 paths require a verified profile.')
    }
  }
  return {consume,finish}
}

function groups<T extends {name:string;seq:number}>(rules:T[]) {
  const result=new Map<string,T[]>()
  for(const r of rules.toSorted((a,b)=>a.seq-b.seq)) {
    const entries=result.get(r.name)??[]
    entries.push(r);result.set(r.name,entries)
  }
  return result
}
export function emitPolicies(m:Model,emit:Emit,findings:Finding[]) {
  const seen=new Map<string,string>()
  for(const [name,rules] of groups(m.prefixes)) {
    const key=name.toLowerCase()
    if (rules.some(r=>!validPrefix(r)) || seen.has(key)) {
      findings.push({severity:'error',code:'NX_PREFIX',object:name,lines:unique(rules.flatMap(r=>r.lines)),
        message:'Verify unique case-insensitive names, IPv4 address family and supported prefix-list sequences.'})
      continue
    }
    seen.set(key,name)
    for(const r of rules) {
      const fields=['ip prefix-list',name,'seq',String(r.seq),r.action,r.prefix]
      if (r.ge!==undefined) fields.push('ge',String(r.ge))
      if (r.le!==undefined) fields.push('le',String(r.le))
      emit(fields.join(' '),r.lines,'Preserve prefix order and exact permitted length bounds.')
    }
  }
  for(const [name,rules] of groups(m.policies)) {
    if (rules.some(r=>!validPolicy(r) || (r.prefixList && seen.get(r.prefixList.toLowerCase())!==r.prefixList))) {
      findings.push({severity:'error',code:'NX_ROUTING_POLICY',object:name,lines:unique(rules.flatMap(r=>r.lines)),
        message:'Verify the route-map sequence, identifier and each referenced IPv4 prefix list.'})
      continue
    }
    for(const r of rules) {
      emit('route-map '+name+' '+r.action+' '+r.seq,r.lines)
      if (r.prefixList) emit('  match ip address prefix-list '+r.prefixList,r.lines)
      if (r.localPref!==undefined) emit('  set local-preference '+r.localPref,r.lines)
      if (r.metric!==undefined) emit('  set metric '+r.metric,r.lines)
      emit('exit',r.lines)
    }
  }
}

export function emitBgp(m:Model,emit:Emit,findings:Finding[],input:InputLine[]) {
  const b=m.bgp
  if (!b) return
  const lines=unique([...b.lines,...b.peers.flatMap(p=>p.lines)])
  if ((b.maximumPaths!==undefined && (b.maximumPaths>64 || b.peers.some(p=>p.remoteAs===b.asn))) ||
      (b.ecmpLimit!==undefined && b.ecmpLimit!==b.maximumPaths)) {
    findings.push({severity:'error',code:'NX_BGP',lines,
      message:'Separate iBGP and eBGP path limits, unequal ECMP limits or more than 64 paths require a verified profile.'})
    return
  }
  const refs=(pattern:RegExp)=>b.lines.filter(n=>pattern.test(input[n-1]?.text.trim()??''))
  const headers=refs(/^(?:feature bgp|router bgp\s)/i)
  if (!headers.length)headers.push(b.lines[0])
  const origin=(pattern:RegExp)=>{
    const matches=refs(pattern)
    return matches.length?matches:headers
  }
  const networks=new Map<string,number[]>()
  for (const line of b.lines) {
    const addr=/^network\s+([\d.]+)/i.exec(input[line-1]?.text.trim()??'')?.[1]
    if (addr) {
      const group=networks.get(addr)??[]
      group.push(line);networks.set(addr,group)
    }
  }
  emit('router bgp '+b.asn,headers)
  if (b.routerId) emit('  router-id '+b.routerId,origin(/^(?:bgp )?router-id\s/i))
  emit('  address-family ipv4 unicast',origin(/^address-family ipv4/i))
  if (b.distance || (supportsDistance(m.os)&&m.os!=='nxos')) {
    emit('    distance '+bgpDistance(m).join(' '),origin(/^distance\s/i),'Keep BGP route preferences across OS defaults.')
  }
  if (b.maximumPaths!==undefined) emit('    maximum-paths '+b.maximumPaths,origin(/^maximum-paths\s/i))
  for(const prefix of b.networks) emit('    network '+prefix,networks.get(prefix.split('/')[0])??headers)
  emit('  exit',headers)
  for(const p of b.peers) {
    if (p.community==='all' || (p.updateSource&&!/^(?:Ethernet\d+\/\d+|Loopback\d+|Vlan\d+|Port-Channel\d+)$/i.test(p.updateSource))) {
      findings.push({severity:'error',code:'NX_BGP_NEIGHBOR',lines:unique(p.lines),object:p.ip,
        message:p.community==='all'?'Large-community propagation is unverified. Standard and extended communities alone are insufficient.':
          'A BGP update source must map to a supported interface.'})
      continue
    }
    emit('  neighbor '+p.ip+' remote-as '+p.remoteAs,p.lines)
    if (p.shutdown) emit('    shutdown',p.lines)
    if (p.updateSource) emit('    update-source '+p.updateSource,p.lines)
    emit('    address-family ipv4 unicast',p.lines)
    if (p.community) emit('      send-community '+p.community,p.lines)
    if (p.in) emit('      route-map '+p.in+' in',p.lines)
    if (p.out) emit('      route-map '+p.out+' out',p.lines)
    emit('    exit',p.lines)
    emit('  exit',p.lines)
  }
  emit('exit',headers)
}
