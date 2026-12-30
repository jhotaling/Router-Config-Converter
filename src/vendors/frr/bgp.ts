import type { ParseContext, Peer, Bgp, Emit, Finding, InputLine, OS } from '../../types.ts'
import { maskToLength } from '../../common.ts'

interface Neighbor extends Partial<Peer> {
  lines:number[]
  isGroup?:boolean
  active?:boolean
  // Membership of standard, extended and large sets can be overridden independently.
  communityBits?:number
  changedBits?:number
}

const bits = { standard:1, extended:2, both:3, large:4, all:7 }
const propagation:Partial<Record<number,Peer['community']>> = {
  1:'standard', 2:'extended', 3:'both', 7:'all'
}
function ipv4(value:string) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(value) && value.split('.').every(part=>Number(part)<=255)
}

export class BgpReader {
  readonly peers = new Map<string,Neighbor>()
  defaultIpv4 = true
  requirePolicy = true
  family: 'none'|'ipv4'|'unsupported' = 'none'
  importCheck = true

  // Return false for anything outside the supported subset. The engine masks
  // unidentified statements and prevents the entire candidate from exporting.
  read(ctx:ParseContext,b:Bgp,n:number,s:string):boolean {
    let m:RegExpExecArray|null
    const mark = () => { b.lines.push(n); ctx.mark(n,'BGP '+b.asn); return true }
    if (/^address-family /.test(s)) {
      if (this.family !== 'none') ctx.issue(n,'FRR_AF_NESTING','Close the previous BGP address family before entering another.')
      if (/^address-family ipv4(?: unicast)?$/.test(s)) {
        this.family = 'ipv4'
        return mark()
      }
      this.family = 'unsupported'
      ctx.issue(n,'FRR_AF','Only BGP IPv4 unicast is modeled. Review all neighbors and policies in this address family.')
      return true
    }
    if (s === 'exit-address-family') {
      if (this.family==='none') ctx.issue(n,'FRR_AF_EXIT','An address family terminator has no matching block.')
      this.family = 'none'
      return mark()
    }
    if (this.family === 'unsupported') return false
    if ((m=/^bgp router-id ([\d.]+)$/.exec(s))) b.routerId=m[1]
    else if (/^(no )?bgp default ipv4-unicast$/.test(s)) this.defaultIpv4=!s.startsWith('no ')
    else if (/^(no )?bgp ebgp-requires-policy$/.test(s)) this.requirePolicy=!s.startsWith('no ')
    else if (/^(no )?bgp network import-check$/.test(s)) this.importCheck=!s.startsWith('no ')
    else if ((m=/^network ([\d.]+\/\d+)$/.exec(s))) {
      if (!b.networks.includes(m[1])) b.networks.push(m[1])
    } else if ((m=/^distance bgp (\d+) (\d+) (\d+)$/.exec(s))) {
      b.distance=[Number(m[1]),Number(m[2]),Number(m[3])]
      if (b.distance.some(v=>v<1 || v>255)) ctx.issue(n,'FRR_BGP_DISTANCE','BGP distances must be in the range 1 through 255.')
    } else if ((m=/^maximum-paths (\d+)$/.exec(s))) b.maximumPaths=Number(m[1])
    else if ((m=/^(no )?neighbor ([\w.-]+) (.+)$/.exec(s))) {
      const [,no,name,statement]=m
      const p:Neighbor = this.peers.get(name) ?? {lines:[]}
      if (!no && statement==='peer-group') p.isGroup=true
      else if (!no && (m=/^peer-group ([\w.-]+)$/.exec(statement))) p.group=m[1]
      else if (!no && (m=/^remote-as (\d+)$/.exec(statement))) p.remoteAs=m[1]
      else if (!no && (m=/^update-source ([\w.-]+)$/.exec(statement))) p.updateSource=m[1]
      else if (!no && (m=/^route-map ([\w.-]+) (in|out)$/.exec(statement))) {
        p[m[2] as 'in'|'out']=m[1]
      } else if ((m=/^send-community(?: (all|both|extended|standard|large))?$/.exec(statement))) {
        const mask=bits[(m[1]??'standard') as keyof typeof bits]
        p.changedBits=(p.changedBits??0)|mask
        p.communityBits=no? ((p.communityBits??7)&~mask) : ((p.communityBits??7)|mask)
      } else if (statement==='activate') p.active=!no
      else if (statement==='shutdown') p.shutdown=!no
      else if (!no && /^description .+/.test(statement)) {
        ctx.omit(n,'BGP neighbor description omitted. Recreate the label separately.','setting')
        return true
      } else return false
      p.lines.push(n)
      this.peers.set(name,p)
      ctx.mark(n,'BGP neighbor '+name,'Resolve neighbor inheritance and route policy')
      return true
    } else if (/^(no )?bgp log-neighbor-changes$/.test(s)) {
      ctx.omit(n,'BGP neighbor change logging was not copied. Review logging on the target.','setting')
      return true
    } else return false
    return mark()
  }

  finish(ctx:ParseContext,b:Bgp) {
    if (!this.importCheck && b.networks.length) {
      ctx.issue(b.lines[0],'FRR_IMPORT_CHECK','BGP can originate networks absent from the routing table. Verify the equivalent origin behavior before conversion.')
    }
    if (this.family!=='none') ctx.issue(b.lines[0],'FRR_AF_OPEN','BGP address family is incomplete. Export a complete integrated configuration.')
    let denyName='RS_FRR_DENY'
    const used=new Set(ctx.model.policies.map(p=>p.name))
    const attached=new Set<string>()
    // Never fill an unresolved reference with a generated policy.
    for (const p of this.peers.values()) {
      if (p.in) used.add(p.in)
      if (p.out) used.add(p.out)
      if (p.group) attached.add(p.group)
    }
    for (let i=1; used.has(denyName); i++) denyName='RS_FRR_DENY_'+i
    let created=false
    for (const [name,p] of this.peers) {
      const n=p.lines[0]
      if (p.isGroup) {
        if (p.group || ipv4(name)) ctx.issue(n,'FRR_GROUP','Nested or IP-named peer groups require manual verification.')
        if (!attached.has(name)) ctx.issue(n,'FRR_GROUP_UNUSED','An unbound peer group would be lost. Remove it or supply its members before translation.')
        continue
      }
      const base=p.group?this.peers.get(p.group):undefined
      const remoteAs=p.remoteAs??base?.remoteAs
      if (!ipv4(name) || !remoteAs || (p.group && !base?.isGroup)) {
        ctx.issue(n,'FRR_PEER','Each IPv4 neighbor needs a concrete remote AS and a defined peer group if referenced.')
        continue
      }
      if (!(p.active??base?.active??this.defaultIpv4)) {
        ctx.issue(n,'FRR_PEER_INACTIVE','An inactive IPv4 unicast neighbor must not be activated implicitly on the target.')
      }
      const state={...base,...p}
      const peer:Peer={
        ip:name,remoteAs,lines:[...base?.lines??[],...p.lines]
      }
      if (state.in) peer.in=state.in
      if (state.out) peer.out=state.out
      if (state.updateSource) peer.updateSource=state.updateSource
      if (state.shutdown) peer.shutdown=true
      const mask=p.changedBits??0
      const community=((base?.communityBits??7)&~mask)|((p.communityBits??7)&mask)
      if (community && !propagation[community]) ctx.issue(n,'FRR_COMMUNITY','This combination of BGP community types cannot be represented on the destination.')
      if (community) peer.community=propagation[community]
      if (this.requirePolicy && remoteAs!==b.asn && (!state.in||!state.out)) {
        if (!created) {
          ctx.model.policies.push({name:denyName,seq:10,action:'deny',lines:[n]})
          created=true
        }
        peer.in??=denyName
        peer.out??=denyName
        ctx.issue(n,'FRR_POLICY_DEFAULT','FRR requires an eBGP policy. Directions missing a policy are mapped to an explicit deny rule.','info')
      }
      b.peers.push(peer)
    }
  }
}

// Keep network provenance linear even when an address family has thousands
// of origins. IOS may use a dotted mask where FRR and EOS use CIDR.
function networkIndex(b:Bgp,input?:InputLine[]) {
  const origins=new Map<string,number[]>()
  const process:number[]=[]
  for (const line of b.lines) {
    const value=input?.[line-1]?.text??''
    const m=/^network\s+([\d.]+)(?:\/(\d+)|\s+mask\s+([\d.]+))?$/i.exec(value)
    if (!m) {process.push(line);continue}
    const prefix=m[1]+(m[2]?'/'+m[2]:m[3]?'/'+maskToLength(m[3]):'')
    if (!origins.has(prefix)) origins.set(prefix,[])
    origins.get(prefix)!.push(line)
  }
  const fallback=process.length?process:b.lines.slice(0,1)
  return {process:fallback,network:(prefix:string)=>origins.get(prefix)??origins.get(prefix.split('/')[0])??fallback.slice(0,1)}
}

export function renderBgp(b:Bgp,emit:Emit,findings:Finding[],source:OS,input?:InputLine[]) {
  const refs=networkIndex(b,input)
  const add=(s:string)=>emit(s,refs.process,'IPv4 unicast BGP process')
  const unfiltered=b.peers.filter(p=>p.remoteAs!==b.asn && (!p.in||!p.out))
  add('router bgp '+b.asn)
  if (b.routerId) add(' bgp router-id '+b.routerId)
  add(' no bgp default ipv4-unicast')
  add(' bgp network import-check')
  if (unfiltered.length) {
    add(' no bgp ebgp-requires-policy')
    findings.push({severity:'info',code:'FRR_POLICY_EXPLICIT',lines:unfiltered.flatMap(p=>p.lines),
      message:'Some source eBGP directions have no filter. FRR’s global policy requirement is disabled to preserve that behavior. Verify all directions before adding neighbors.'})
  } else add(' bgp ebgp-requires-policy')
  for (const p of b.peers) {
    if (!ipv4(p.ip) || !/^\d+$/.test(p.remoteAs)) {
      findings.push({severity:'error',code:'FRR_PEER_FAMILY',lines:p.lines,message:'This FRR profile expects IPv4 peers with a numeric remote AS.'})
      continue
    }
    const cmd=' neighbor '+p.ip+' '
    emit(cmd+'remote-as '+p.remoteAs,p.lines)
    if (p.updateSource) emit(cmd+'update-source '+p.updateSource,p.lines)
    if (p.shutdown) emit(cmd+'shutdown',p.lines)
  }
  add(' address-family ipv4 unicast')
  const distance=b.distance??(source==='eos'?[200,200,200]:source==='nxos'?[20,200,220]:undefined)
  if (distance) {
    if (distance.some(v=>!Number.isInteger(v)||v<1||v>255)) findings.push({severity:'error',code:'FRR_BGP_DISTANCE',lines:refs.process,message:'FRR BGP distances must be in the range 1 through 255.'})
    else add('  distance bgp '+distance.join(' '))
  }
  for (const network of b.networks) {
    if (network.includes(':')) findings.push({severity:'error',code:'FRR_BGP_V6',lines:refs.network(network),message:'IPv6 BGP origination requires a separate verified address family.'})
    else emit('  network '+network,refs.network(network),'Originate this IPv4 unicast prefix.')
  }
  if (b.ecmpLimit!==undefined && b.ecmpLimit!==b.maximumPaths) {
    findings.push({severity:'error',code:'FRR_BGP_ECMP',lines:refs.process,message:'A distinct forwarding path limit needs an independently checked Linux forwarding configuration.'})
  }
  if (b.maximumPaths!==undefined) add('  maximum-paths '+b.maximumPaths)
  for (const p of b.peers) {
    const cmd='neighbor '+p.ip+' '
    emit('  '+cmd+'activate',p.lines)
    if (p.in) emit('  '+cmd+'route-map '+p.in+' in',p.lines)
    if (p.out) emit('  '+cmd+'route-map '+p.out+' out',p.lines)
    // FRR enables all types by default. Disable unwanted types explicitly.
    if (p.community!=='all') {
      if (!p.community) emit('  no '+cmd+'send-community all',p.lines)
      else {
        emit('  no '+cmd+'send-community large',p.lines)
        if (p.community!=='both') emit('  no '+cmd+'send-community '+(p.community==='standard'?'extended':'standard'),p.lines)
      }
    }
  }
  add(' exit-address-family')
  add('exit')
}
