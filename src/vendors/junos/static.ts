import {address,prefix,prefixKey,hostKey} from '../../routing/ip.ts'
import type {Emit,Finding,Model,ParseContext,Route} from '../../types.ts'
import {identifier} from './policy.ts'
import type {Leaf} from './syntax.ts'

const destination=(r:{vrf?:string;prefix:string})=>(r.vrf??'')+'|'+prefixKey(r.prefix)
const validPreference=(value:string)=>/^[1-9]\d{0,2}$/.test(value) && Number(value)<=254
const validTag=(value:string)=>/^\d{1,10}$/.test(value) && Number(value)<=4294967295

interface StaticGroup {
  preference?:{value:number; lines:number[]}
  tag?:{value:number; lines:number[]}
  paths:Map<string,{route:Route;qualified:boolean}>
}

// Route-level preference can be declared after the next hops. Resolve the
// whole group first. Per-hop overrides belong only to that qualified hop.
export function parseStatic(ctx:ParseContext,leaves:Leaf[]):void {
  const groups=new Map<string,StaticGroup>()
  const issue=(n:number,message:string)=>ctx.issue(n,'JUNOS_STATIC',message)
  for (const {n,lines,words} of leaves) {
    const vrf=words[0]==='routing-instances'?words[1]:undefined
    const start=vrf?3:1
    const rib=words[start]==='rib'?words[start+1]:undefined
    const [key,route,cidr,option,value,...extra]=words.slice(start+(rib?2:0))
    const network=prefix(cidr)
    const v6=network?.bits===128
    const expected=(vrf?vrf+'.':'')+(v6?'inet6.0':'inet.0')
    if (key!=='static' || route!=='route' || !network || (rib!==undefined || v6) && rib!==expected) {
      issue(n,'Check the static destination and the IPv4 or IPv6 table for this routing instance.')
      continue
    }
    const id=destination({prefix:cidr,vrf})
    const group:StaticGroup=groups.get(id)??{paths:new Map()}
    groups.set(id,group)
    const qualified=option==='qualified-next-hop'
    const discard=option==='discard'
    const fieldOnly=option==='preference' || option==='tag'
    const attributes=fieldOnly?[option,value,...extra]:discard && value!==undefined?[value,...extra]:extra
    if (qualified && attributes.length && !(attributes.length===2 && attributes[0]==='preference' && validPreference(attributes[1])) ||
        !fieldOnly && !discard && ((!qualified && option!=='next-hop') || address(value)?.bits!==network.bits)) {
      issue(n,'Use a next hop in the destination family or a qualified next hop with a portable preference. Other qualifiers need separate review.')
      continue
    }
    if (!qualified) {
      for (let i=0;i<attributes.length;i+=2) {
        const attr=attributes[i], raw=attributes[i+1]
        if (!(attr==='tag' && validTag(raw) || attr==='preference' && validPreference(raw))) {
          issue(n,'Use a numeric tag or a route preference between 1 and 254. Review any additional modifiers.')
          break
        }
        if (group[attr] && group[attr].value!==Number(raw)) {
          issue(n,'Route tags or preferences conflict. Supply the effective destination configuration.')
          break
        }
        group[attr]={value:Number(raw),lines}
      }
      if (fieldOnly) {
        ctx.mark(n,'Static route attributes')
        continue
      }
    }
    const nextHop=discard?'discard':hostKey(value)
    const distance=qualified && extra.length?Number(extra[1]):undefined
    if (group.paths.size && group.paths.has('discard')!==discard) {
      issue(n,'A discard route and a forwarding route cannot share the same Junos destination.')
      continue
    }
    const existing=group.paths.get(nextHop)
    if (existing) {
      if (existing.qualified!==qualified || existing.route.distance!==distance) {
        issue(n,'The same next hop has conflicting qualifications or preferences in this routing table.')
        continue
      }
      existing.route.lines.push(...lines)
    } else {
      const route:Route={prefix:cidr,nextHop:discard?'':value,vrf,distance,lines:[...lines]}
      if (discard) route.egress='Null0'
      group.paths.set(nextHop,{route,qualified})
    }
    ctx.mark(n,discard?'Discard route':qualified?'Qualified static next hop':'Static route')
    if (v6) ctx.model.ipv6Routing=true
  }
  for (const {paths,preference,tag} of groups.values()) {
    const attr=preference??tag
    if (!paths.size && attr) issue(attr.lines.at(-1)!,'A static route attribute has no active next hop.')
    for (const {route} of paths.values()) {
      if (preference && route.distance==null) {
        route.distance=preference.value
        route.lines.push(...preference.lines)
      }
      if (tag) {
        route.tag=tag.value
        route.lines.push(...tag.lines)
      }
      route.lines=[...new Set(route.lines)].sort((a,b)=>a-b)
      ctx.model.routes.push(route)
    }
  }
}

// Only consume the specific policy bound to the forwarding table. BGP
// policies are still parsed independently, and unmodeled filters block export.
export function parseForwarding(ctx:ParseContext,policies:Leaf[]):Leaf[] {
  ctx.model.staticEcmp='single'
  const declarations=policies.filter(({words})=>words[0]==='routing-options' && words[1]==='forwarding-table')
  if (!declarations.length) return policies
  const [bind]=declarations
  const name=bind.words[3]
  const rest=policies.filter(p=>p.words[0]!=='routing-options' || p.words[1]!=='forwarding-table')
  if (declarations.length!==1 || bind.words.length!==4 || bind.words[2]!=='export' || !identifier(name)) {
    for (const item of declarations) ctx.issue(item.n,'JUNOS_FIB','Review the forwarding-table policy chain. A single static-only ECMP export policy is supported.')
    return rest
  }
  const attached=({words:w}:Leaf)=>w[0]==='policy-options' && w[1]==='policy-statement' && w[2]===name
  const rules=rest.filter(attached)
  let term:string|undefined
  let staticMatch=false,loadBalance=false,valid=true
  for (const {words:w,n} of rules) {
    const current=w[3]==='term'?w[4]:''
    const body=w.slice(current?5:3)
    if (term!==undefined && current!==term || current && !identifier(current)) valid=false
    term=current
    if (body.length===3 && body[0]==='from' && body[1]==='protocol' && body[2]==='static') staticMatch=true
    else if (body.length===3 && body[0]==='then' && body[1]==='load-balance' && ['per-flow','per-packet'].includes(body[2])) loadBalance=true
    else {
      ctx.issue(n,'JUNOS_FIB','Cannot preserve this forwarding-table action or match. Review its impact on all routing tables.')
      valid=false
    }
  }
  if (!valid || !staticMatch || !loadBalance) {
    ctx.issue(bind.n,'JUNOS_FIB','Only a single forwarding term matching protocol static with per-flow load balancing is modeled.')
  } else {
    ctx.model.staticEcmp='per-flow'
    ctx.model.staticEcmpLines=[...new Set([...rules.flatMap(r=>r.lines),...bind.lines])]
    for (const item of [...rules,bind]) ctx.mark(item.n,'Static ECMP forwarding')
  }
  return rest.filter(p=>!attached(p))
}

export function renderStatic(m:Model,emit:Emit,findings:Finding[]):void {
  const groups=new Map<string,Route[]>()
  const vrfs=new Set(m.vrfs.map(v=>v.name))
  for (const route of m.routes) {
    const {lines,vrf,distance,nextHop,egress,tag}=route
    const network=prefix(route.prefix)
    if (route.label) findings.push({severity:'warning',code:'ROUTE_LABEL_OMITTED',lines,
      message:'The source route name has no verified Junos equivalent. Retain it in the migration documentation.'})
    if (egress && (egress!=='Null0' || nextHop)) {
      findings.push({severity:'error',code:'JUNOS_TARGET',lines,
        message:'An interface-constrained next hop requires a verified Junos link type and resolver. Do not remove the interface constraint.'})
      continue
    }
    if (!network || !egress && network.bits!==address(nextHop)?.bits || tag!=null && !validTag(String(tag)) ||
        distance!=null && !validPreference(String(distance)) || vrf && (!identifier(vrf) || !vrfs.has(vrf))) {
      findings.push({severity:'error',code:'JUNOS_TARGET',lines,message:'Review static route preference, next-hop family or missing routing instance.'})
      continue
    }
    const id=destination(route)
    const group=groups.get(id)??[]
    group.push(route)
    groups.set(id,group)
  }
  const multipath:number[]=[]
  for (const group of groups.values()) {
    const costs=new Map<number,Route[]>()
    for (const r of group) {
      const key=r.distance??5
      const paths=costs.get(key)??[]
      paths.push(r)
      costs.set(key,paths)
    }
    for (const paths of costs.values()) if (paths.length>1) {
      for (const path of paths) multipath.push(...path.lines)
    }
  }
  // Multiple next hops alone do not make Junos install all paths in the
  // forwarding table. Apply the generated policy to static routes only.
  if (m.staticEcmp==='per-flow' || m.os!=='junos' && multipath.length) {
    const used=new Set(m.policies.map(p=>p.name))
    let name='RS-STATIC-ECMP'
    for (let i=1;used.has(name);i++) name='RS-STATIC-ECMP-'+i
    const lines=[...new Set([...(m.staticEcmpLines??[]),...multipath])]
    const term='set policy-options policy-statement '+name+' term STATIC '
    emit(term+'from protocol static',lines,'Limit forwarding-table load balancing to static paths')
    emit(term+'then load-balance per-packet',lines,'Install equal-cost static next hops for flow-based forwarding on MX')
    emit('set routing-options forwarding-table export '+name,lines,'Enable the static forwarding-table policy on the clean target')
    findings.push({code:'JUNOS_ECMP_LAB',severity:'warning',lines,
      message:'Verify the forwarding-table export policy, active paths and hash behavior on the chosen Junos release before migration.'})
  }
  for (const group of groups.values()) {
    const {vrf,prefix:cidr}=group[0]
    const scope=vrf?'routing-instances '+vrf+' ':''
    const table=cidr.includes(':')?'rib '+(vrf?vrf+'.':'')+'inet6.0 ':''
    const command='set '+scope+'routing-options '+table+'static route '+cidr+' '
    if (group.some(r=>r.tag!==group[0].tag) || group.length>1 && group.some(r=>r.egress)) {
      findings.push({severity:'error',code:'JUNOS_TARGET',lines:group.flatMap(r=>r.lines),
        message:'This destination combines incompatible tags or a discard action with other paths. Junos requires a single destination-level decision.'})
      continue
    }
    const base=group.some(r=>r.distance==null)?undefined:Math.min(...group.map(r=>r.distance!))
    const plain=group.filter(r=>r.distance===base)
    for (const r of plain) emit(command+(r.egress==='Null0'?'discard':'next-hop '+r.nextHop),r.lines)
    if (base!==undefined) emit(command+'preference '+base,plain.flatMap(r=>r.lines),'Set the preference on the base static route')
    if (group[0].tag!=null) emit(command+'tag '+group[0].tag,group.flatMap(r=>r.lines),'Retain the numeric redistribution tag on the destination')
    for (const r of group) if (r.distance!==base) {
      emit(command+'qualified-next-hop '+r.nextHop+' preference '+r.distance,r.lines,'Keep the preference specific to this alternate next hop')
    }
  }
}
