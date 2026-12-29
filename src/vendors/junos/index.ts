import type {Emit,Finding,Model,Options,ParseContext,Port} from '../../types.ts'
import {getPort} from '../../common.ts'
import {statements} from './syntax.ts'
import type {Leaf} from './syntax.ts'
import {parseBgp,renderBgp,identifier} from './policy.ts'

const physical=/^(?:ge|xe|et|fe)-\d+\/\d+\/\d+(?::\d+)?$/
const management=/^(?:em|fxp|me)\d+$/
const address=/^[\da-fA-F.:]+\/\d{1,3}$/
const ipv4=/^(?:\d{1,3}\.){3}\d{1,3}$/
const ip=/^[a-fA-F\d.:]+$/
const base=(name:string)=>name.replace(/\.0$/,'')
function areaId(value:string):number {
  if (/^\d+$/.test(value) && Number(value)<=4294967295) return Number(value)
  if (ipv4.test(value) && value.split('.').every(v=>Number(v)<256)) {
    return value.split('.').reduce((a,v)=>a*256+Number(v),0)
  }
  return -1
}

export function parse(input:ParseContext):void {
  const leaves=statements(input)
  // Never preview unrecognized or inactive parent paths. Only expose the
  // hierarchy which led to a successfully parsed setting.
  const parents=new Map<number,number[]>()
  for (const leaf of leaves) if (leaf.lines.length>1) parents.set(leaf.n,leaf.lines)
  const ctx:ParseContext={...input,mark(n,object,reason) {
    for (const row of parents.get(n)??[]) {
      if (row!==n && !input.lines[row-1].text.includes(';')) input.mark(row,'Junos hierarchy','Block context')
    }
    input.mark(n,object,reason)
  }}
  const model=ctx.model
  const portsByName=new Map<string,Port>()
  const instances=new Map<string,{declared:boolean;lines:number[]}>()
  const bindings:{name:string;vrf?:string;area?:string;passive?:boolean;leaf:Leaf}[]=[]
  const policies:Leaf[]=[]
  let routerId:string|undefined
  const routerLines:number[]=[]
  const unsupported=(n:number,why:string)=>ctx.issue(n,'JUNOS_UNSUPPORTED',why)
  model.ipRouting=true
  for (const leaf of leaves) {
    const {n,lines,words}=leaf
    const [top,a,b]=words
    if (top==='version' && words.length===2 && /^[0-9][0-9A-Za-z.\-]+$/.test(a)) {
      ctx.omit(n,'Source release marker')
    } else if (top==='system' && a==='host-name' && identifier(b) && words.length===3) {
      if (model.hostname && model.hostname!==b) ctx.issue(n,'JUNOS_OVERRIDE','Conflicting hostnames. Export the resolved configuration.')
      model.hostname=b
      model.hostnameLines.push(...lines)
      ctx.mark(n,'Hostname')
    } else if (top==='interfaces' && (physical.test(a) || a==='lo0' || management.test(a))) {
      const unit=b==='unit'
      if (unit && words[3]!=='0') {
        unsupported(n,'Only unit 0 is mapped. Additional logical units require an explicit encapsulation and port plan.')
        continue
      }
      const rest=words.slice(unit?4:2)
      const [key,value,detail,prefix]=rest
      const port=portsByName.get(a) ?? getPort(model,a,n,a==='lo0'?'loopback':management.test(a)?'management':'physical')
      portsByName.set(a,port)
      port.lines.push(...lines)
      port.unit=0
      port.mode='routed'
      if (key==='description' && rest.length===2 && value.length>0) {
        if (port.description && port.description!==value) ctx.issue(n,'JUNOS_OVERRIDE','Physical and unit descriptions differ. Choose which to preserve.')
        port.description=value
      } else if (key==='disable' && rest.length===1) {
        port.shutdown=true
      } else if (unit && key==='family' && (value==='inet' || value==='inet6')) {
        if (value==='inet6') model.ipv6Routing=true
        if (detail==='address' && rest.length===4 && address.test(prefix) && prefix.includes(':')===(value==='inet6')) {
          if (!port.addresses.includes(prefix)) port.addresses.push(prefix)
        } else if (rest.length!==2) {
          unsupported(n,'Verify interface address family, filter, MTU or address modifiers before converting this unit.')
          continue
        }
      } else {
        unsupported(n,'Review the interface setting. Tagged units, link-layer attributes and service filters need an explicit translation.')
        continue
      }
      ctx.mark(n,a)
    } else if (top==='routing-options' && a==='router-id' && words.length===3 && ipv4.test(b)) {
      if (routerId && routerId!==b) ctx.issue(n,'JUNOS_OVERRIDE','Conflicting router IDs.')
      routerId=b
      routerLines.push(...lines)
      ctx.mark(n,'Router ID')
    } else if ((top==='routing-options' && a==='autonomous-system') || top==='policy-options' || (top==='protocols' && a==='bgp')) {
      policies.push(leaf)
    } else if (top==='protocols' && a==='ospf' && b==='area' && words[4]==='interface' &&
      (words.length===6 || words.length===7 && words[6]==='passive') && areaId(words[3])>=0) {
      const ospf=model.ospf ??= {process:'1',networks:[],lines:[]}
      ospf.lines.push(...lines)
      bindings.push({name:base(words[5]),area:String(areaId(words[3])),passive:words[6]==='passive',leaf})
      ctx.mark(n,'OSPF interface')
    } else if (top==='routing-options' || top==='routing-instances' && identifier(a)) {
      const vrf=top==='routing-instances'?a:undefined
      if (vrf) {
        let instance=instances.get(vrf)
        if (!instance) {
          instance={declared:false,lines:[]}
          instances.set(vrf,instance)
          model.vrfs.push({name:vrf,lines:instance.lines})
        }
        instance.lines.push(...lines)
        if (b==='instance-type' && words.length===4 && words[3]==='virtual-router') {
          instance.declared=true
          ctx.mark(n,vrf)
          continue
        }
        if (b==='interface' && words.length===4) {
          bindings.push({name:base(words[3]),vrf,leaf})
          ctx.mark(n,vrf)
          continue
        }
        if (b!=='routing-options') {
          unsupported(n,'Only isolated virtual-router instances are modeled. Do not merge VPNs, route targets or protocols into global routing.')
          continue
        }
      }
      const start=vrf?3:1
      const rib=words[start]==='rib'?words[start+1]:undefined
      const [key,route,prefix,next,nextHop,...extra]=words.slice(start+(rib?2:0))
      const isV6=prefix?.includes(':')
      const expectedRib=(vrf?vrf+'.':'')+(isV6?'inet6.0':'inet.0')
      if (key!=='static' || route!=='route' || !address.test(prefix) || next!=='next-hop' || !ip.test(nextHop) ||
        nextHop.includes(':')!==isV6 || extra.length || (rib || isV6) && rib!==expectedRib) {
        unsupported(n,'Only unqualified next-hop static routes in the matching IPv4 or IPv6 routing table are supported.')
        continue
      }
      if (isV6) model.ipv6Routing=true
      model.routes.push({prefix,nextHop,vrf,lines})
      ctx.mark(n,'Static route')
    } else {
      unsupported(n,'Unrecognized Junos configuration path. Review this statement before export.')
    }
  }
  for (const instance of instances.values()) if (!instance.declared) {
    ctx.issue(instance.lines[0],'JUNOS_INSTANCE','Each routing instance must explicitly specify instance-type virtual-router.')
  }
  for (const {name,leaf,vrf,area,passive} of bindings) {
    const port=portsByName.get(name)
    if (!port) {
      ctx.issue(leaf.n,'JUNOS_BINDING','A referenced interface or logical unit is missing or unsupported.')
      continue
    }
    port.lines.push(...leaf.lines)
    if (vrf) {
      if (port.vrf && port.vrf!==vrf) ctx.issue(leaf.n,'JUNOS_BINDING','The interface has conflicting routing instances.')
      port.vrf=vrf
    } else {
      if (port.ospfArea && port.ospfArea!==area) ctx.issue(leaf.n,'JUNOS_BINDING','The interface has conflicting OSPF areas.')
      port.ospfArea=area
      port.passive=port.passive || passive
    }
  }
  for (const port of model.ports) {
    port.lines=[...new Set(port.lines)].sort((a,b)=>a-b)
    if (port.ospfArea && port.vrf) ctx.issue(port.lines[0],'JUNOS_BINDING','A global OSPF interface cannot belong to a separate routing instance.')
  }
  if (model.ospf && routerId) {
    model.ospf.routerId=routerId
    model.ospf.lines.push(...routerLines)
  }
  parseBgp(ctx,policies,routerId,routerLines)
  if (routerId && !model.ospf && !model.bgp) {
    ctx.issue(routerLines.at(-1)!,'JUNOS_ROUTER_ID','A standalone router ID has no supported routing process. Review it before migrating.','warning')
  }
}

export function render(m:Model,emit:Emit,_options:Options,findings:Finding[]):void {
  const block=(lines:number[],message:string)=>findings.push({lines,message,severity:'error',code:'JUNOS_TARGET'})
  if (m.hostname && identifier(m.hostname)) emit('set system host-name '+m.hostname,m.hostnameLines)
  else if (m.hostname) block(m.hostnameLines,'Rename the hostname for Junos.')
  if (m.ipRouting===false || m.ipv6Routing===false && m.ports.some(p=>p.addresses.some(a=>a.includes(':')))) {
    block([],'Disabled global forwarding needs an explicit Junos isolation plan.')
  }
  for (const rule of m.acls) block(rule.lines,'Translate and validate the ordered IP ACL as a Junos firewall filter before enabling these interfaces.')
  for (const vlan of m.vlans) block(vlan.lines,'VLANs require a separate bridge-domain design on this MX profile.')
  for (const vrf of m.vrfs) {
    if (!identifier(vrf.name)) block(vrf.lines,'Routing instance name is invalid on the target.')
    else emit('set routing-instances '+vrf.name+' instance-type virtual-router',vrf.lines,'Isolate this VRF without MPLS VPN import or export')
  }
  const ospfCommands:{command:string;lines:number[]}[]=[]
  for (const p of m.ports) {
    const {lines,name}=p
    if (!(physical.test(name) || name==='lo0') || !['physical','loopback'].includes(p.kind) || p.unit && p.unit!==0 ||
        p.bundle!=null || p.lacp || p.mode && p.mode!=='routed' || p.services.length || p.aclIn || p.aclOut) {
      block(lines,'Only unfiltered routed physical interfaces and lo0 unit 0 can be emitted for this Junos target.')
      continue
    }
    if (p.mtu!=null) block(lines,'Compare link and protocol MTU before migrating an explicit MTU setting.')
    const root='set interfaces '+name+' '
    if (p.description) {
      if (/[\x00-\x1f\x7f]/.test(p.description)) block(lines,'Remove control characters from the interface description.')
      else emit(root+'description '+JSON.stringify(p.description),lines)
    }
    if (p.shutdown) emit(root+'disable',lines)
    if (!p.addresses.length && !p.shutdown) emit(root+'unit 0 family inet',lines,'Routed interface without an assigned address')
    for (const a of p.addresses) {
      if (!address.test(a)) block(lines,'Check the interface prefix before emitting Junos syntax.')
      else emit(root+'unit 0 family '+(a.includes(':')?'inet6':'inet')+' address '+a,lines)
    }
    if (p.vrf) {
      if (!identifier(p.vrf) || !m.vrfs.some(v=>v.name===p.vrf)) block(lines,'Define a valid routing instance before assigning its interface.')
      else if (p.shutdown) block(lines,'Review disabled routing-instance members and their dependencies on the target release.')
      else emit('set routing-instances '+p.vrf+' interface '+name+'.0',lines)
    }
    if (p.ospfArea!=null) {
      const id=areaId(p.ospfArea)
      if (id<0 || p.vrf) block(lines,'Verify the area ID and instance scope of this OSPF interface.')
      else {
        const dotted=[24,16,8,0].map(n=>id>>>n&255).join('.')
        ospfCommands.push({command:'set protocols ospf area '+dotted+' interface '+name+'.0'+(p.passive?' passive':''),lines})
      }
    }
  }
  for (const route of m.routes) {
    const {lines,vrf,prefix,nextHop}=route
    if (route.distance!=null || !address.test(prefix) || !ip.test(nextHop) || nextHop.includes(':')!==prefix.includes(':') ||
        vrf && (!identifier(vrf) || !m.vrfs.some(v=>v.name===vrf))) {
      block(lines,'Review static route preference, next-hop family or missing routing instance.')
      continue
    }
    const scope=vrf?'routing-instances '+vrf+' ':''
    const table=prefix.includes(':')?'rib '+(vrf?vrf+'.':'')+'inet6.0 ':''
    emit('set '+scope+'routing-options '+table+'static route '+prefix+' next-hop '+nextHop,lines)
  }
  const rid=m.ospf?.routerId ?? m.bgp?.routerId
  if (rid) {
    const lines=[...m.ospf?.lines??[],...m.bgp?.lines??[]]
    if (!ipv4.test(rid) || m.bgp?.routerId && m.ospf?.routerId && m.bgp.routerId!==m.ospf.routerId) {
      block(lines,'Junos needs a consistent router ID across BGP and OSPF.')
    } else emit('set routing-options router-id '+rid,lines)
  }
  if (m.ospf?.redistributeConnected) block(m.ospf.lines,'Redistribution needs an explicit Junos OSPF export policy.')
  if (m.ospf && !ospfCommands.length) block(m.ospf.lines,'Resolve the OSPF network statements to at least one interface.')
  for (const {command,lines} of ospfCommands) emit(command,lines)
  renderBgp(m,emit,block)
}
