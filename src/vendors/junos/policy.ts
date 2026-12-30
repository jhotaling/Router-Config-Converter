import type {Emit,Model,ParseContext,Policy} from '../../types.ts'
import type {Leaf} from './syntax.ts'

export const identifier=(value:string|undefined):value is string =>
  typeof value==='string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,62}$/.test(value)
const asn=(value:string)=>/^\d{1,10}$/.test(value) && Number(value)>0 && Number(value)<4294967295
const v4=/^(?:\d{1,3}\.){3}\d{1,3}$/
const prefix=/^(?:\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/

type PeerSettings = {lines:number[]; as?:string; in?:string; out?:string}
type Group = PeerSettings & {type?:'internal'|'external'; neighbors:Map<string,PeerSettings>}
type Term = {lines:number[]; action?:Policy['action']; list?:string; localPref?:number; bgp?:boolean}

// Restrict translation to terminating policies with exact-match lists. Junos
// falls through to protocol defaults, while route maps have an implicit deny.
export function parseBgp(ctx:ParseContext,leaves:Leaf[],routerId?:string,routerLines:number[]=[]):void {
  const m=ctx.model
  const groups=new Map<string,Group>()
  const terms=new Map<string,Map<string,Term>>()
  const seq=new Map<string,number>()
  const block=(n:number,msg:string)=>ctx.issue(n,'JUNOS_POLICY',msg)
  let local:string|undefined
  const bgpLines:number[]=[]
  for (const {words:w,lines,n} of leaves) {
    if (w[0]==='routing-options' && w.length===3 && asn(w[2])) {
      if (local && local!==w[2]) block(n,'Conflicting local autonomous systems.')
      local=w[2]
      bgpLines.push(...lines)
      ctx.mark(n,'Autonomous system')
    } else if (w[0]==='protocols' && w[2]==='group' && identifier(w[3])) {
      const group:Group=groups.get(w[3]) ?? {lines:[],neighbors:new Map()}
      groups.set(w[3],group)
      const neighbor=w[4]==='neighbor'
      const [key,value,...extra]=w.slice(neighbor?6:4)
      let settings:PeerSettings=group
      if (neighbor) {
        if (!v4.test(w[5])) {block(n,'Only IPv4 unicast BGP peer addresses are supported.');continue}
        settings=group.neighbors.get(w[5]) ?? {lines:[]}
        group.neighbors.set(w[5],settings)
      }
      if (extra.length) {block(n,'Multiple policies or additional peer settings require explicit validation.');continue}
      if (key==='type' && !neighbor && (value==='internal'||value==='external')) {
        if (group.type && group.type!==value) block(n,'Conflicting BGP group types.')
        group.type=value
      } else if (key==='peer-as' && asn(value)) {
        if (settings.as && settings.as!==value) block(n,'Conflicting peer AS declarations.')
        settings.as=value
      } else if ((key==='import'||key==='export') && identifier(value)) {
        const direction=key==='import'?'in':'out'
        if (settings[direction] && settings[direction]!==value) block(n,'A BGP policy chain needs manual evaluation.')
        settings[direction]=value
      } else if (!neighbor || key!=null) {
        block(n,'Unsupported Junos BGP option. Resolve before enabling the session.')
        continue
      }
      settings.lines.push(...lines)
      bgpLines.push(...lines)
      ctx.mark(n,'BGP group')
    } else if (w[0]==='policy-options' && w[1]==='prefix-list' && w.length===4 && identifier(w[2]) && prefix.test(w[3])) {
      const next=(seq.get(w[2])??0)+5
      seq.set(w[2],next)
      m.prefixes.push({name:w[2],seq:next,prefix:w[3],action:'permit',lines})
      ctx.mark(n,w[2])
    } else if (w[0]==='policy-options' && w[1]==='policy-statement' && identifier(w[2]) && w[3]==='term' && identifier(w[4])) {
      const byName=terms.get(w[2]) ?? new Map<string,Term>()
      terms.set(w[2],byName)
      const term:Term=byName.get(w[4]) ?? {lines:[]}
      byName.set(w[4],term)
      const [section,key,value,modifier,...more]=w.slice(5)
      if (!more.length && section==='from' && identifier(value) &&
         (key==='prefix-list' && !modifier || key==='prefix-list-filter' && modifier==='exact')) {
        if (term.list && term.list!==value) block(n,'Multiple prefix matches in one policy term are unsupported.')
        term.list=value
      } else if (w.length===8 && section==='from' && key==='protocol' && value==='bgp') {
        term.bgp=true
      } else if (w.length===7 && section==='then' && (key==='accept'||key==='reject')) {
        if (term.action) block(n,'A term has multiple final actions.')
        term.action=key==='accept'?'permit':'deny'
      } else if (w.length===8 && section==='then' && key==='local-preference' && /^\d+$/.test(value)) {
        term.localPref=Number(value)
      } else {
        block(n,'Translate only exact prefix-list matches, local preference and terminal accept or reject actions.')
        continue
      }
      term.lines.push(...lines)
      ctx.mark(n,w[2])
    } else block(n,'Unsupported policy or BGP option. Review group inheritance and routing defaults.')
  }
  if (groups.size) {
    if (!local) block(bgpLines[0],'Specify a global autonomous system for Junos BGP.')
    const bgp=m.bgp={asn:local??'',routerId,lines:[...new Set([...bgpLines,...routerLines])],peers:[],networks:[]} as NonNullable<Model['bgp']>
    for (const group of groups.values()) {
      if (!group.neighbors.size) block(group.lines[0],'BGP group has no peer.')
      for (const [ip,peer] of group.neighbors) {
        const remoteAs=peer.as ?? group.as ?? (group.type==='internal'?local:undefined)
        if (!remoteAs || group.type && (group.type==='internal')!==(remoteAs===local)) {
          block(peer.lines.at(-1)!,'Specify the peer AS and resolve the BGP group type.')
          continue
        }
        bgp.peers.push({ip,remoteAs,in:peer.in??group.in,out:peer.out??group.out,community:'both',
          lines:[...new Set([...group.lines,...peer.lines])]})
      }
    }
  } else if (local) block(bgpLines[0],'An autonomous system without a BGP group needs manual review.')
  const out=new Set(m.bgp?.peers.map(p=>p.out))
  for (const [name,ordered] of terms) {
    let seq=0
    const last=[...ordered.values()].at(-1)!
    if (!last.action || last.list || last.bgp && !out.has(name)) {
      block(last.lines.at(-1)??1,'Add an explicit terminal action. Junos policy fall-through may differ from a route map.')
    }
    for (const [termName,t] of ordered) {
      if (!t.action) {block(t.lines.at(-1)??1,'Each active policy term must terminate.');continue}
      if (out.has(name) && t.action==='permit' && !t.bgp) {
        block(t.lines.at(-1)!,'This export can originate non-BGP routes. Verify eligible local prefixes before converting.')
      }
      if (t===last && termName==='RS-DEFAULT' && t.action==='deny' && !t.list && !t.bgp && !t.localPref) continue
      seq+=10
      m.policies.push({name,seq,action:t.action,prefixList:t.list,localPref:t.localPref,lines:t.lines})
    }
  }
}

export function renderBgp(m:Model,emit:Emit,block:(lines:number[],message:string,pattern?:RegExp)=>void):void {
  const bgp=m.bgp
  const outbound=new Set(bgp?.peers.map(p=>p.out))
  for (const p of m.prefixes) {
    if (p.action!=='permit' || p.ge!=null || p.le!=null || !identifier(p.name) || !prefix.test(p.prefix)) {
      block(p.lines,'Junos prefix-list translation supports exact IPv4 permits. Ranges and deny sequences need ordered route filters.')
      continue
    }
    emit('set policy-options prefix-list '+p.name+' '+p.prefix,p.lines)
  }
  const grouped=new Map<string,Policy[]>()
  for (const p of m.policies) {
    if (p.metric!=null) {
      block(p.lines,'An explicit route-map metric needs a verified Junos policy action in the attached protocol.',/^set\s+metric\b/i)
      continue
    }
    if (!identifier(p.name) || p.prefixList && !identifier(p.prefixList)) {
      block(p.lines,'Review the policy name or referenced prefix list.',/^(?:route-map|match)\b/i)
      continue
    }
    const rules=grouped.get(p.name)??[]
    rules.push(p)
    grouped.set(p.name,rules)
  }
  for (const [name,rules] of grouped) {
    const stem='set policy-options policy-statement '+name+' term '
    for (const p of rules.sort((a,b)=>a.seq-b.seq)) {
      const term=stem+'T'+p.seq+' '
      if (outbound.has(name) && p.action==='permit') emit(term+'from protocol bgp',p.lines,'Prevent unrequested local origination on export')
      if (p.prefixList) emit(term+'from prefix-list '+p.prefixList,p.lines)
      if (p.localPref!=null) emit(term+'then local-preference '+p.localPref,p.lines)
      emit(term+'then '+(p.action==='permit'?'accept':'reject'),p.lines)
    }
    const last=rules.at(-1)!
    if (last.prefixList || outbound.has(name) && last.action==='permit') {
      emit(stem+'RS-DEFAULT then reject',last.lines,'Make the route map implicit deny explicit')
    }
  }
  if (!bgp) return
  if (!asn(bgp.asn)) {block(bgp.lines,'Check the local BGP AS number.',/^router\s+bgp\b/i);return}
  if (bgp.networks.length) block(bgp.lines,'Network origination requires a separately verified Junos export policy.',/^network\s+/i)
  if (bgp.maximumPaths!=null) block(bgp.lines,'Multipath requires a separately verified Junos path-selection policy.',/^maximum-paths\s+/i)
  emit('set routing-options autonomous-system '+bgp.asn,bgp.lines)
  for (const [i,p] of bgp.peers.entries()) {
    if (p.community!=='both' && p.community!=='all') {
      block(p.lines,'Junos can propagate communities that this source peer does not send. Verify an explicit community policy before migration.',
        /^neighbor\s+\S+\s+(?:send-community|remote-as)\b/i)
    }
    if (!v4.test(p.ip) || !asn(p.remoteAs) || p.in && !identifier(p.in) || p.out && !identifier(p.out) ||
        p.shutdown || p.updateSource) {
      block(p.lines,'Verify the BGP peer family, policy identifiers, update source and shutdown state.',
        /^neighbor\s+\S+\s+(?:update-source|shutdown|remote-as)\b/i)
      continue
    }
    const group='set protocols bgp group PEER-'+(i+1)+' '
    emit(group+'type '+(p.remoteAs===bgp.asn?'internal':'external'),p.lines)
    if (p.remoteAs!==bgp.asn) emit(group+'peer-as '+p.remoteAs,p.lines)
    if (p.in) emit(group+'import '+p.in,p.lines)
    if (p.out) emit(group+'export '+p.out,p.lines)
    emit(group+'neighbor '+p.ip,p.lines)
  }
}
