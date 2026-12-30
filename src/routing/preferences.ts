import type { Model, OS, Policy, PrefixRule, Ref } from '../types.ts'
import { prefix } from './ip.ts'
import type { Prefix } from './ip.ts'

type Distance = [number,number,number]
type Issue = (code:string, message:string, ref:Ref)=>void

// External, internal and locally originated BGP. See the vendor references
// in README.md. Only the first two can be imported from a neighbor.
export const supportsDistance=(os:OS)=>os!=='junos'
function defaults(os:OS):Distance {
  if (os==='junos') return [170,170,170]
  if (os==='eos') return [200,200,200]
  if (os==='nxos') return [20,200,220]
  return [20,200,200]
}
export const bgpDistance=(m:Model):Distance=>m.bgp?.distance??defaults(m.os)
const ospf=(os:OS)=>os==='junos' ? [10,150] : [110,110]

function ordered<T extends PrefixRule|Policy>(rules:T[]) {
  const groups=new Map<string,T[]>()
  for (const r of rules.toSorted((a,b)=>a.seq-b.seq)) {
    const group=groups.get(r.name)??[]
    group.push(r)
    groups.set(r.name,group)
  }
  return groups
}

// For a candidate static prefix, answer only whether a given class of peer
// could also advertise it into the local table after inbound filtering.
// A prefix-list deny means "this match failed" and does not itself reject a
// route at the route-map level. Unknowns must never prove a route impossible.
function imports(model:Model) {
  const policies=ordered(model.policies)
  const prefixes=ordered(model.prefixes)
  const peers=[new Set<string|undefined>(),new Set<string|undefined>()]
  const bgp=model.bgp
  for (const peer of bgp?.peers??[]) {
    if (!peer.shutdown) peers[peer.remoteAs===bgp!.asn ? 1 : 0].add(peer.in)
  }
  // Limit work even for large sets of unrelated policies and overlapping
  // prefixes. Exhaustion leaves the competition unresolved and blocks it.
  let budget=200_000
  function permits(name:string, p:Prefix):boolean {
    const list=prefixes.get(name)
    if (!list) return true
    for (const rule of list) {
      if (--budget<0) return true
      const base=prefix(rule.prefix)
      if (!base || base.bits!==32) return true
      const min=rule.ge??base.length
      const max=rule.le??(rule.ge===undefined?base.length:base.bits)
      if (base.first<=p.first && p.last<=base.last && p.length>=min && p.length<=max) return rule.action==='permit'
    }
    return false
  }
  return (kind:number,p?:Prefix)=>{
    for (const name of peers[kind]) {
      if (!name || --budget<0) return true
      const terms=policies.get(name)
      if (!terms) return true
      for (const term of terms) {
        if (--budget<0) return true
        if (term.prefixList) {
          if (!p) {
            if (term.action==='permit') return true
            continue
          }
          const matches=permits(term.prefixList,p)
          if (budget<0) return true
          if (!matches) continue
        }
        if (term.action==='permit') return true
        break
      }
    }
    return false
  }
}

export function validatePreferences(model:Model, target:OS, issue:Issue) {
  const b=model.bgp, o=model.ospf
  if (b?.distance?.some(d=>!Number.isInteger(d)||d<1||d>255)) {
    issue('BGP_DISTANCE','BGP administrative distances must be whole numbers from 1 to 255.',b)
  }
  if (model.os===target || (!b && !o)) return
  const sourceBgp=bgpDistance(model)
  // The distance-capable renderers emit the source tuple explicitly
  // when crossing unlike defaults. Reparse verifies the actual values.
  const destBgp=supportsDistance(model.os) && supportsDistance(target) ? sourceBgp : defaults(target)
  if (b?.distance && b.distance.some((d,i)=>d!==destBgp[i])) {
    issue('BGP_DISTANCE','The target profile cannot reproduce the explicit BGP route preferences. Verify the protocol distances before migration.',b)
  }
  const sourceOspf=ospf(model.os), destOspf=ospf(target)
  if (sourceBgp.every((d,i)=>d===destBgp[i]) && sourceOspf[0]===destOspf[0]) return
  const mayImport=imports(model)
  const changed=(a:number,b:number,c:number,d:number)=>Math.sign(a-b)!==Math.sign(c-d)
  if (o && b && [0,1].some(k=>sourceOspf.some((d,i)=>changed(d,sourceBgp[k],destOspf[i],destBgp[k])) && mayImport(k))) {
    issue('ROUTE_PREFERENCE','The relative order of OSPF and imported BGP routes can change. Resolve protocol preferences before migration.',
      {lines:[...o.lines.slice(0,16),...b.lines.slice(0,16)]})
  }
  for (const route of model.routes) {
    // The current protocol model only carries IPv4 in the default table.
    if (route.vrf || route.distance===undefined || route.prefix.includes(':')) continue
    const p=prefix(route.prefix)
    if (!p) continue
    const distance=route.distance
    const conflict=(a:number,d:number)=>changed(distance,a,distance,d)
    if ((o && sourceOspf.some((d,i)=>conflict(d,destOspf[i]))) ||
        (b && [0,1].some(k=>conflict(sourceBgp[k],destBgp[k]) && mayImport(k,p)))) {
      issue('STATIC_PROTOCOL_PREFERENCE','An explicit static distance changes rank against a possible dynamic route. Verify the primary and backup paths.',route)
    }
  }
}
