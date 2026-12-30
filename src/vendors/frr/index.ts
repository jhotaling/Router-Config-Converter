import { getPort, maskToLength } from '../../common.ts'
import type { Emit, Finding, InputLine, Model, Options, ParseContext, Policy, Port, PrefixRule } from '../../types.ts'
import { BgpReader, renderBgp } from './bgp.ts'

type Scope = {port:Port} | {policy:Policy} | {vrf:string} | 'bgp' | 'ospf' | undefined
const hostChecks='Linux must provide the intended links, VRF devices, table IDs, link membership, loopback devices, MTUs and administrative states. Verify IPv4 and IPv6 kernel forwarding, host firewall rules and reverse paths separately.'

function interfaceLine(ctx:ParseContext,p:Port,n:number,s:string) {
  let m:RegExpExecArray|null
  if ((m=/^description (.+)$/.exec(s))) p.description=m[1]
  else if (s==='no description') delete p.description
  else if (/^(no )?shutdown$/.test(s)) p.shutdown=s==='shutdown'
  else if ((m=/^(no )?(ip|ipv6) address ([\dA-Fa-f.:]+\/\d+)$/.exec(s))) {
    if ((m[2]==='ipv6')!==m[3].includes(':')) {
      ctx.issue(n,'FRR_ADDRESS_FAMILY','The address does not match the address family on this interface.')
      return
    }
    if (m[1]) p.addresses=p.addresses.filter(a=>a!==m![3])
    else if (!p.addresses.includes(m[3])) p.addresses.push(m[3])
  } else if ((m=/^ip ospf area ([\d.]+)$/.exec(s))) p.ospfArea=m[1]
  else if (/^(no )?ip ospf passive$/.test(s)) p.passive=!s.startsWith('no ')
  else return
  p.lines.push(n)
  ctx.mark(n,p.name)
}

function policyLine(ctx:ParseContext,p:Policy,n:number,s:string) {
  let m:RegExpExecArray|null
  if ((m=/^match ip address prefix-list ([\w.-]+)$/.exec(s))) {
    if (p.prefixList && p.prefixList!==m[1]) {
      ctx.issue(n,'FRR_MULTI_MATCH','Multiple prefix matches in one route-map sequence require manual review.')
      return
    }
    p.prefixList=m[1]
  } else if ((m=/^set local-preference (\d+)$/.exec(s))) p.localPref=Number(m[1])
  else if ((m=/^set metric (\d+)$/.exec(s))) p.metric=Number(m[1])
  else return
  p.lines.push(n)
  ctx.mark(n,p.name)
}

// FRR accepts either CIDR or an IPv4 network and dotted mask. Keep every
// individual path, including equal-cost peers and higher-distance backups.
function staticRoute(ctx:ParseContext,n:number,s:string,indent:number,links:Set<string>,inherited?:string) {
  const m=/^(ip|ipv6) route ([\da-fA-F:.]+\/\d+|[\d.]+ [\d.]+) ([\da-fA-F:.]+|Null0|blackhole)(?: (.+))?$/.exec(s)
  if (!m) return false
  const [,family,destination,hop,tail]=m
  const discard=hop==='Null0'||hop==='blackhole'
  const nextHop=discard?'':hop
  const extra=tail?tail.split(' '):[]
  let egress=discard?'Null0':undefined,explicitVrf:string|undefined,tag:number|undefined,distance:number|undefined
  if (!discard && extra.length && /^[A-Za-z_][\w.-]{0,14}$/.test(extra[0]) &&
      !/^(?:tag|vrf|nexthop-vrf|label|table|onlink|bfd|color|segments|Null0|blackhole|reject)$/.test(extra[0])) {
    // Never treat an unfamiliar trailing directive as a user-visible port.
    // The shared validator checks reachability and remaps the declared link.
    if (!links.has(extra[0])) {
      ctx.issue(n,'FRR_ROUTE_EGRESS','The static route specifies an unknown link or unsupported attribute. Check its egress and route options.')
      return true
    }
    egress=extra.shift()
  }
  for (let i=0;i<extra.length;i++) {
    const item=extra[i]
    if (/^\d+$/.test(item)) {
      if (distance!==undefined) {
        ctx.issue(n,'FRR_ROUTE_DISTANCE','Use one administrative distance per static next hop.')
        return true
      }
      distance=Number(item)
    } else if (item==='vrf' && !explicitVrf && /^[\w.-]+$/.test(extra[i+1]??'')) {
      explicitVrf=extra[++i]
    } else if (item==='tag' && tag===undefined && /^\d+$/.test(extra[i+1]??'')) {
      tag=Number(extra[++i])
      if (tag<1 || tag>4294967295) {
        ctx.issue(n,'FRR_ROUTE_TAG','A static route tag must be in the range 1 through 4294967295.')
        return true
      }
    } else return false
  }
  const [address,mask]=destination.split(' ')
  const length=mask?maskToLength(mask):undefined
  if (length===-1) {
    ctx.issue(n,'FRR_ROUTE_MASK','The static route needs a contiguous IPv4 mask. Check the original prefix.')
  } else if ((family==='ipv6')!==address.includes(':') || (!discard && address.includes(':')!==nextHop.includes(':'))) {
    ctx.issue(n,'FRR_ROUTE_FAMILY','Static route and next hop must use the declared IP family.')
  } else if (inherited && (explicitVrf || !indent)) {
    ctx.issue(n,'FRR_ROUTE_SCOPE','Close the preceding VRF or express its static routes as an indented VRF block.')
  } else {
    const prefix=mask?address+'/'+length:address
    ctx.model.routes.push({prefix,nextHop,vrf:explicitVrf??inherited,distance,egress,tag,lines:[n]})
    ctx.mark(n,prefix,discard?'Retain the explicit silent discard action.':'Preserve the prefix, next hop, distance and routing table.')
  }
  return true
}

/** Only unified FRR configuration is supported. Unknown statements remain
 * unmarked so the engine can hide private content and block export. */
export function parse(ctx:ParseContext):void {
  const model=ctx.model
  let scope:Scope
  const bgp=new BgpReader()
  const sequences=new Map<string,number>()
  const passive=new Map<string,{line:number; value:boolean}>()
  const links=new Set<string>()
  for (const line of ctx.lines) {
    const match=!line.skip && /^(?:interface|int)\s+([\w.-]+)(?:\s+vrf\s+[\w.-]+)?$/.exec(line.text)
    if (match) links.add(match[1])
  }
  const first=ctx.lines.find(l=>!l.skip)
  if (first) ctx.issue(first.n,'FRR_HOST_STATE',hostChecks,'info')
  for (const {n,text,indent,skip} of ctx.lines) {
    if (skip) continue
    const s=text.startsWith('description ')?text:text.replace(/\s+/g,' ')
    let m:RegExpExecArray|null
    if (s==='exit'||s==='exit-vrf'||s==='end') {
      ctx.omit(n,'End of configuration scope.')
      scope=undefined
      continue
    }
    if ((m=/^frr version (\d+)(?:\.\d+)*(?:[-+~_][\w.~+-]+)?$/.exec(s))) {
      if (+m[1]<8 || +m[1]>10) ctx.issue(n,'FRR_VERSION','This FRR version is outside the 8.x–10.x profiles. Verify defaults and syntax before translation.')
      else ctx.omit(n,'FRR version header. Profile syntax and original release are recorded separately.')
      continue
    }
    if ((m=/^frr defaults (traditional|datacenter)$/.exec(s))) {
      if (model.bgp) ctx.issue(n,'FRR_DEFAULT_ORDER','The FRR default profile must precede BGP initialization.')
      else {
        bgp.requirePolicy=m[1]==='traditional'
        ctx.mark(n,'FRR profile','Resolve the eBGP policy requirement using the FRR defaults profile.')
        if (m[1]==='datacenter') ctx.issue(n,'FRR_TIMERS','The datacenter profile changes protocol timers. Compare convergence timers on the target.','info')
      }
      continue
    }
    if (/^(?:service integrated-vtysh-config|service password-encryption|line vty|log (?:syslog|stdout)(?: [a-z]+)?)$/.test(s)) {
      ctx.omit(n,'Local FRR service setting omitted. Review persistence, terminal and logging preferences on the target.','setting')
      continue
    }
    if ((m=/^hostname ([\w.-]+)$/.exec(s))) {
      model.hostname=m[1]; model.hostnameLines.push(n); ctx.mark(n,'Hostname'); scope=undefined
      continue
    }
    if ((m=/^(no )?(ip|ipv6) forwarding$/.exec(s))) {
      if (m[2]==='ip') model.ipRouting=!m[1]
      else model.ipv6Routing=!m[1]
      if (m[1]) ctx.issue(n,'FRR_FORWARDING_OFF','Kernel forwarding is explicitly disabled. Verify the intended host role before enabling routing on a switch.')
      else ctx.mark(n,'Kernel forwarding')
      scope=undefined
      continue
    }
    if ((m=/^vrf ([\w.-]+)$/.exec(s))) {
      const name=m[1]
      const vrf=model.vrfs.find(v=>v.name===name)
      if (vrf) vrf.lines.push(n)
      else model.vrfs.push({name,lines:[n]})
      scope={vrf:name}
      ctx.mark(n,name,'Map the Linux routing table to a dedicated VRF.')
      continue
    }
    if ((m=/^(?:interface|int) ([\w.-]+)(?: vrf ([\w.-]+))?$/.exec(s))) {
      const port=getPort(model,m[1],n)
      if (port.lines.length>1 && port.vrf!==m[2]) ctx.issue(n,'FRR_LINK_VRF','This Linux link appears in conflicting routing contexts.')
      port.mode='routed'
      if (m[2]) {
        port.vrf=m[2]
        if (!model.vrfs.some(v=>v.name===port.vrf)) model.vrfs.push({name:port.vrf,lines:[n]})
      }
      scope={port}
      ctx.mark(n,port.name,'Map a Linux link or loopback to the selected interface.')
      continue
    }
    if (/^(?:ip|ipv6) route /.test(s)) {
      const inherited=scope && typeof scope==='object' && 'vrf' in scope?scope.vrf:undefined
      if (!staticRoute(ctx,n,s,indent,links,inherited) && / (?:nexthop-vrf|onlink|blackhole|reject|Null0|table|from|bfd)(?: |$)/.test(s)) {
        ctx.issue(n,'FRR_ROUTE_ATTRIBUTES','Review the original route action, table, next-hop scope or tracking. A bare IP next hop cannot preserve these settings.')
      }
      if (!inherited) scope=undefined
      continue
    }
    if ((m=/^(ip|ipv6) prefix-list ([\w.-]+)(?: seq (\d+))? (permit|deny) ([\da-fA-F:.]+\/\d+|any)(?: ge (\d+))?(?: le (\d+)(?: ge (\d+))?)?$/.exec(s))) {
      const [,family,name,seqText,action,prefix,firstGe,le,lastGe]=m
      const ipv6=family==='ipv6',ge=firstGe??lastGe
      if (firstGe && lastGe) {ctx.issue(n,'FRR_PREFIX_RANGE','Remove duplicate lower bounds on this prefix-list entry.'); continue}
      if (prefix!=='any' && ipv6!==prefix.includes(':')) {ctx.issue(n,'FRR_PREFIX_FAMILY','The prefix must match its configured address family.'); continue}
      const key=family+' '+name
      const max=sequences.get(key)??0
      const seq=seqText?Number(seqText):(Math.floor(max/5)+1)*5
      sequences.set(key,Math.max(max,seq))
      if (prefix==='any' && (ge||le)) {ctx.issue(n,'FRR_PREFIX_ANY','Prefix length bounds are invalid on an any entry.'); continue}
      const rule:PrefixRule={name,seq,action:action as PrefixRule['action'],prefix:prefix==='any'?(ipv6?'::/0':'0.0.0.0/0'):prefix,lines:[n]}
      if (ge) rule.ge=Number(ge)
      if (le || prefix==='any') rule.le=Number(le??(ipv6?128:32))
      model.prefixes.push(rule)
      ctx.mark(n,name,'Preserve ordered prefix-list matching.')
      scope=undefined
      continue
    }
    if (/^(?:ip|ipv6) prefix-list [\w.-]+ description .+/.test(s)) {
      ctx.omit(n,'Prefix list annotation omitted. Restore the description separately.','setting')
      scope=undefined
      continue
    }
    if ((m=/^route-map ([\w.-]+) (permit|deny) (\d+)$/.exec(s))) {
      const policy:Policy={name:m[1],action:m[2] as Policy['action'],seq:Number(m[3]),lines:[n]}
      model.policies.push(policy)
      scope={policy}
      ctx.mark(n,policy.name,'Preserve route-map sequence and verdict.')
      continue
    }
    if ((m=/^router bgp (\d+)$/.exec(s))) {
      if (model.bgp && model.bgp.asn!==m[1]) ctx.issue(n,'FRR_MULTI_AS','Multiple BGP instances require a separate routing context.')
      model.bgp??={asn:m[1],lines:[],peers:[],networks:[]}
      model.bgp.lines.push(n)
      scope='bgp'
      ctx.mark(n,'BGP '+m[1])
      continue
    }
    if (s==='router ospf') {
      model.ospf??={process:'1',lines:[],networks:[]}
      model.ospf.lines.push(n)
      scope='ospf'
      ctx.mark(n,'OSPF')
      continue
    }
    if (scope==='bgp' && model.bgp) bgp.read(ctx,model.bgp,n,s)
    else if (scope==='ospf' && model.ospf) {
      if ((m=/^ospf router-id ([\d.]+)$/.exec(s))) model.ospf.routerId=m[1]
      else if ((m=/^network ([\d.]+\/\d+) area ([\d.]+)$/.exec(s))) model.ospf.networks.push({prefix:m[1],area:m[2]})
      else if ((m=/^(no )?passive-interface ([\w.-]+)$/.exec(s))) passive.set(m[2],{line:n,value:!m[1]})
      else if (s==='redistribute connected') model.ospf.redistributeConnected=true
      else continue
      model.ospf.lines.push(n)
      ctx.mark(n,'OSPF')
    } else if (scope && typeof scope==='object' && 'port' in scope) interfaceLine(ctx,scope.port,n,s)
    else if (scope && typeof scope==='object' && 'policy' in scope) policyLine(ctx,scope.policy,n,s)
  }
  if (model.bgp) bgp.finish(ctx,model.bgp)
  for (const port of model.ports) {
    const setting=passive.get(port.name)??(port.vrf?undefined:passive.get('default'))
    if (!setting) continue
    if (passive.has(port.name) && (port.vrf || port.passive!==undefined && setting.value!==port.passive)) {
      ctx.issue(setting.line,'FRR_OSPF_PASSIVE','Resolve conflicting or VRF-scoped passive-interface settings.')
    } else if (port.passive===undefined) {
      port.passive=setting.value
      port.lines.push(setting.line)
    }
  }
  for (const [name,setting] of passive) {
    if (name!=='default' && !model.ports.some(p=>p.name===name)) ctx.issue(setting.line,'FRR_OSPF_PASSIVE','This passive-interface entry references a missing Linux link.')
  }
  if (model.ospf?.networks.length && model.ports.some(p=>p.ospfArea!==undefined)) {
    ctx.issue(model.ospf.lines[0],'FRR_OSPF_MIX','Use either FRR network selectors or interface areas in a single OSPF process.')
  }
}

export function render(model:Model,emit:Emit,options:Options,findings:Finding[],input?:InputLine[]):void {
  // Narrow a field failure to its own command. Never copy source values into a diagnostic.
  const error=(code:string,message:string,refs:number[],field?:RegExp)=>{
    const matches=field && input ? refs.filter(n=>field.test(input[n-1]?.text??'')) : []
    const lines=matches.length ? matches : refs
    findings.push({severity:'error',code,message,lines,primaryLine:lines.length===1?lines[0]:undefined})
  }
  const daemons=['zebra',model.routes.length?'staticd':'',model.bgp?'bgpd':'',model.ospf?'ospfd':''].filter(Boolean)
  findings.push({severity:'info',code:'FRR_HOST_PREREQUISITES',message:hostChecks+' Confirm FRR '+(options.targetVersion??'10.x')+' integrated configuration and daemons '+daemons.join(', ')+'.',lines:[]})
  const profile=model.os==='frr'?input?.findLast(l=>!l.skip && /^frr\s+defaults\s+(?:traditional|datacenter)$/.test(l.text)):undefined
  emit('frr defaults '+(profile?.text.endsWith('datacenter')?'datacenter':'traditional'),profile?[profile.n]:[],'Use an explicit FRR default profile.')
  if (model.hostname) emit('hostname '+model.hostname,model.hostnameLines)
  if (model.acls.length) error('FRR_PACKET_FILTER','FRR route filters do not enforce transit ACLs. Translate and validate the Linux firewall separately.',[...new Set(model.acls.flatMap(a=>a.lines))],/^ip\s+access-list\s/i)
  if (model.vlans.length) error('FRR_VLANS','Linux bridge and VLAN membership require an independent host configuration.',model.vlans.flatMap(v=>v.lines),/^vlan\s/i)
  for (const v of model.vrfs) {
    emit('vrf '+v.name,v.lines)
    emit('exit-vrf',v.lines)
  }
  for (const p of model.ports) {
    if (!/^[A-Za-z0-9_][\w.-]{0,14}$/.test(p.name)) error('FRR_LINK_NAME','Select a Linux link name of at most 15 ASCII characters.',p.lines,/^interface\s/i)
    if (p.aclIn||p.aclOut) error('FRR_ACL_BINDING','A Linux packet filter must replace this interface ACL before forwarding.',p.lines,/^ip\s+access-group\s/i)
    if (p.mtu || p.media || p.speed) error('FRR_PHYSICAL','Verify link speed, media and MTU independently on the Linux host.',p.lines,/^(?:mtu|media-type|media|speed)\s/i)
    if (!['physical','loopback'].includes(p.kind)||p.services.length||p.mode==='trunk'||p.mode==='access'||p.bundle!=null) {
      const mode=/^(?:switchport(?:\s|$)|channel-group\s|service\s+instance\s)/i
      const explicit=p.lines.some(n=>mode.test(input?.[n-1]?.text??''))
      error('FRR_LINK_MODE','Switch ports, services and bundles require independent Linux link configuration.',p.lines,explicit?mode:/^interface\s/i)
      continue
    }
    const out=(s:string)=>emit(s,p.lines,'Routed Linux interface. Verify link creation on the host.')
    out('interface '+p.name+(p.vrf?' vrf '+p.vrf:''))
    if (p.description) out(' description '+p.description)
    for (const addr of p.addresses) out((addr.includes(':')?' ipv6':' ip')+' address '+addr)
    // FRR rejects mixed network and interface area commands. The shared
    // validator resolves each matching source selector onto its routed links.
    if (p.ospfArea!==undefined) {
      const refs=[...p.lines,...(model.ospf?.lines??[])]
      emit(' ip ospf area '+p.ospfArea,refs,'Preserve effective OSPF membership using interface areas.')
    }
    if (p.passive) out(' ip ospf passive')
    out(p.shutdown?' shutdown':' no shutdown')
    out('exit')
  }
  for (const r of model.routes) {
    const family=r.prefix.includes(':')?'ipv6':'ip'
    const discard=r.egress==='Null0' && !r.nextHop
    if (!discard && !/^[\da-fA-F:.]+$/.test(r.nextHop)) {
      error('FRR_NEXT_HOP','This FRR profile only supports static routes via explicit IP next hops.',r.lines)
      continue
    }
    if (r.tag!==undefined && (!Number.isInteger(r.tag) || r.tag<1 || r.tag>4294967295)) {
      error('FRR_ROUTE_TAG','FRR requires numeric static route tags in the range 1 through 4294967295.',r.lines)
      continue
    }
    if (r.label!==undefined) {
      // FRR "label" configures MPLS forwarding, not a route description.
      findings.push({severity:'warning',code:'ROUTE_LABEL_OMITTED',lines:r.lines,
        message:'FRR has no equivalent static route name. The descriptive name is omitted. Keep it in the migration record.'})
    }
    const via=discard?'Null0':r.nextHop+(r.egress?' '+r.egress:'')
    const suffix=(r.tag!==undefined?' tag '+r.tag:'')+
      (r.distance!=null?' '+r.distance:'')+(r.vrf?' vrf '+r.vrf:'')
    emit(family+' route '+r.prefix+' '+via+suffix,r.lines)
  }
  for (const r of model.prefixes) {
    const family=r.prefix.includes(':')?'ipv6':'ip'
    emit(family+' prefix-list '+r.name+' seq '+r.seq+' '+r.action+' '+r.prefix+(r.ge!=null?' ge '+r.ge:'')+(r.le!=null?' le '+r.le:''),r.lines)
  }
  for (const p of model.policies) {
    emit('route-map '+p.name+' '+p.action+' '+p.seq,p.lines)
    if (p.prefixList) emit(' match ip address prefix-list '+p.prefixList,p.lines)
    if (p.localPref!=null) emit(' set local-preference '+p.localPref,p.lines)
    if (p.metric!=null) emit(' set metric '+p.metric,p.lines)
    emit('exit',p.lines)
  }
  if (model.ospf) {
    const o=model.ospf
    const add=(s:string)=>emit(s,o.lines,'OSPFv2 default routing instance')
    add('router ospf')
    if (o.routerId) add(' ospf router-id '+o.routerId)
    if (o.redistributeConnected) add(' redistribute connected')
    if (o.networks.length && !model.ports.some(p=>p.ospfArea!==undefined)) {
      error('FRR_OSPF_SCOPE','Resolve OSPF selectors onto the target interface inventory before translation.',o.lines,/^network\s/i)
    }
    add('exit')
  }
  if (model.bgp) renderBgp(model.bgp,emit,findings,model.os,input)
}
