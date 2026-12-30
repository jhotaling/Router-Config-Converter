import type {Emit,Finding,InputLine,Model,Options,ParseContext,Port} from '../../types.ts'
import {getPort} from '../../common.ts'
import {statements} from './syntax.ts'
import type {Leaf} from './syntax.ts'
import {parseBgp,renderBgp,identifier} from './policy.ts'
import {parseForwarding,parseStatic,renderStatic} from './static.ts'
import {parseFilters,renderFilters} from './filters.ts'

const physical=/^(?:ge|xe|et|fe)-\d+\/\d+\/\d+(?::\d+)?$/
const management=/^(?:em|fxp|me)\d+$/
const address=/^[\da-fA-F.:]+\/\d{1,3}$/
const ipv4=/^(?:\d{1,3}\.){3}\d{1,3}$/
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
  const routes:Leaf[]=[]
  const filters:Leaf[]=[]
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
        } else if (value==='inet' && detail==='filter' && rest.length===5 && (prefix==='input' || prefix==='output') && identifier(rest[4])) {
          if (port.kind!=='physical') {
            unsupported(n,'A Junos control-plane or management filter needs a separately verified attachment point.')
            continue
          }
          const direction=prefix==='input'?'aclIn':'aclOut'
          if (port[direction] && port[direction]!==rest[4]) ctx.issue(n,'JUNOS_FILTER','Conflicting filters are bound in the same direction.')
          port[direction]=rest[4]
        } else if (rest.length!==2) {
          unsupported(n,'Verify interface address family, filter, MTU or address modifiers before converting this unit.')
          continue
        }
      } else {
        unsupported(n,'Review the interface setting. Tagged units, link-layer attributes and service filters need an explicit translation.')
        continue
      }
      ctx.mark(n,a)
    } else if (top==='firewall') {
      filters.push(leaf)
    } else if (top==='routing-options' && a==='router-id' && words.length===3 && ipv4.test(b)) {
      if (routerId && routerId!==b) ctx.issue(n,'JUNOS_OVERRIDE','Conflicting router IDs.')
      routerId=b
      routerLines.push(...lines)
      ctx.mark(n,'Router ID')
    } else if ((top==='routing-options' && (a==='autonomous-system'||a==='forwarding-table')) || top==='policy-options' || (top==='protocols' && a==='bgp')) {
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
        if (!instance.lines.length) instance.lines.push(...lines)
        if (b==='instance-type' && words.length===4 && words[3]==='virtual-router') {
          instance.declared=true
          instance.lines.splice(0,instance.lines.length,...lines)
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
      routes.push(leaf)
    } else {
      unsupported(n,'Unrecognized Junos configuration path. Review this statement before export.')
    }
  }
  for (const instance of instances.values()) if (!instance.declared) {
    ctx.issue(instance.lines.at(-1)!,'JUNOS_INSTANCE','Each routing instance must explicitly specify instance-type virtual-router.')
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
      if (port.ospfArea!=null) ctx.issue(leaf.n,'JUNOS_BINDING','A global OSPF interface cannot belong to a separate routing instance.')
      port.vrf=vrf
    } else {
      if (port.ospfArea && port.ospfArea!==area) ctx.issue(leaf.n,'JUNOS_BINDING','The interface has conflicting OSPF areas.')
      if (port.vrf) ctx.issue(leaf.n,'JUNOS_BINDING','A global OSPF interface cannot belong to a separate routing instance.')
      port.ospfArea=area
      port.passive=port.passive || passive
    }
  }
  for (const port of model.ports) {
    port.lines=[...new Set(port.lines)].sort((a,b)=>a-b)
  }
  if (model.ospf && routerId) {
    model.ospf.routerId=routerId
    model.ospf.lines.push(...routerLines)
  }
  parseStatic(ctx,routes)
  parseFilters(ctx,filters)
  parseBgp(ctx,parseForwarding(ctx,policies),routerId,routerLines)
  if (routerId && !model.ospf && !model.bgp) {
    ctx.issue(routerLines.at(-1)!,'JUNOS_ROUTER_ID','A standalone router ID has no supported routing process. Review it before migrating.','warning')
  }
}

export function render(m:Model,emit:Emit,_options:Options,findings:Finding[],input:InputLine[]=[]):void {
  const match=(lines:number[],pattern:RegExp)=>lines.filter(n=>pattern.test(input[n-1]?.text??''))
  const refs=(lines:number[],pattern:RegExp)=>{
    const exact=match(lines,pattern)
    return exact.length?exact:lines
  }
  const blockers=new Map<string,Set<number>>()
  const block=(scope:number[],message:string,pattern?:RegExp)=>{
    const related=blockers.get(message)??new Set<number>()
    for (const n of pattern?refs(scope,pattern):scope) related.add(n)
    blockers.set(message,related)
  }
  if (m.hostname && identifier(m.hostname)) emit('set system host-name '+m.hostname,m.hostnameLines)
  else if (m.hostname) block(m.hostnameLines,'Rename the hostname for Junos.')
  for (const family of ['IPv4','IPv6'] as const) {
    const v6=family==='IPv6'
    if ((v6?m.ipv6Routing:m.ipRouting)!==false) continue
    const disabled=v6?/^no\s+ipv6\s+unicast-routing$/i:/^no\s+ip\s+routing$/i
    const setting=input.findLast(l=>!l.skip && disabled.test(l.text))
    const affected=(item:{vrf?:string})=>m.os!=='eos' || !item.vrf
    const related=m.ports.filter(p=>affected(p) && p.addresses.some(a=>a.includes(':')===v6)).flatMap(p=>p.lines)
    if (!related.length && !m.routes.some(r=>affected(r) && r.prefix.includes(':')===v6) && (v6 || !m.ospf && !m.bgp)) {
      if (setting) findings.push({code:'OMITTED_SETTING',severity:'warning',lines:[setting.n],primaryLine:setting.n,
        message:'The global '+family+' forwarding disable command has no direct Junos equivalent. Keep this address family out of the default table until isolation is verified.'})
      continue
    }
    const fallback=refs(related,v6?/^ipv6\s+address\b/i:/^ip\s+address\b/i)
    block(setting?[setting.n]:fallback,'Disabled '+family+' forwarding needs an explicit Junos isolation plan.')
  }
  renderFilters(m,emit,block)
  for (const vlan of m.vlans) block(vlan.lines,'VLANs require a separate bridge-domain design on this MX profile.')
  for (const vrf of m.vrfs) {
    for (const v6 of [false,true]) {
      if ((v6?vrf.ipv6Routing:vrf.ipRouting)!==false) continue
      const disabled=refs(vrf.lines,v6?/^no\s+ipv6\s+unicast-routing\s+vrf\b/i:/^no\s+ip\s+routing\s+vrf\b/i)
      if (m.ports.some(p=>p.vrf===vrf.name && p.addresses.some(a=>a.includes(':')===v6)) ||
          m.routes.some(r=>r.vrf===vrf.name && r.prefix.includes(':')===v6)) {
        block(disabled,'Do not enable forwarding on a disabled source routing table. Verify the affected instance and address family.')
      } else findings.push({code:'OMITTED_SETTING',severity:'warning',lines:disabled,
        message:'This disabled VRF address family is unused. Keep it unconfigured on the Junos target.'})
    }
    if (!identifier(vrf.name)) block(vrf.lines,'Routing instance name is invalid on the target.')
    else emit('set routing-instances '+vrf.name+' instance-type virtual-router',vrf.lines,'Isolate this VRF without MPLS VPN import or export')
  }
  const ospfCommands:{command:string;lines:number[]}[]=[]
  for (const p of m.ports) {
    const {name}=p
    // Link settings are used for compatibility checks but have no direct
    // equivalent in this profile. Do not trace them to an address or description.
    const omitted=new Set<number>()
    for (const [setting,value,pattern] of [
      ['speed',p.speed,/^speed\s+/i],['media-type',p.media,/^media(?:-type)?\s+/i]
    ] as const) {
      if (value==null) continue
      const exact=match(p.lines,pattern)
      for (const n of exact) omitted.add(n)
      const message='The '+setting+' command was omitted. Verify link speed, optics and negotiation on the mapped Junos port.'
      if (!exact.length) findings.push({code:'OMITTED_SETTING',severity:'warning',object:name,lines:p.lines,message})
      for (const n of exact) findings.push({code:'OMITTED_SETTING',severity:'warning',object:name,lines:[n],primaryLine:n,message})
    }
    const lines=p.lines.filter(n=>!omitted.has(n))
    if (!(physical.test(name) || name==='lo0') || !['physical','loopback'].includes(p.kind) || p.unit && p.unit!==0 ||
        p.bundle!=null || p.lacp || p.mode && p.mode!=='routed' || p.services.length) {
      block(lines,'Only routed physical interfaces and lo0 unit 0 can be emitted for this Junos target.',
        /^(?:channel-group|switchport|service\s+instance)\b/i)
      continue
    }
    if (p.mtu!=null) block(lines,'Compare link and protocol MTU before migrating an explicit MTU setting.',/^mtu\s+/i)
    const root='set interfaces '+name+' '
    const headers=match(lines,/^interface\s+/i)
    const bySetting=(pattern:RegExp)=>{
      const exact=match(lines,pattern)
      return exact.length?[...headers,...exact]:lines
    }
    if (p.description) {
      if (/[\x00-\x1f\x7f]/.test(p.description)) block(lines,'Remove control characters from the interface description.',/^description\s+/i)
      else emit(root+'description '+JSON.stringify(p.description),bySetting(/^description\s+/i))
    }
    if (p.shutdown) emit(root+'disable',bySetting(/^shut(?:down)?$/i))
    if (!p.addresses.length && !p.shutdown) emit(root+'unit 0 family inet',lines,'Routed interface without an assigned address')
    const modeRefs=match(lines,/^no\s+(?:shut(?:down)?|switchport)$/i)
    const addresses=new Map<string,number[]>()
    for (const n of lines) {
      const addr=/^(?:ip|ipv6)\s+address\s+([\da-f:.]+)/i.exec(input[n-1]?.text??'')?.[1]?.toLowerCase()
      if (!addr) continue
      const origin=addresses.get(addr)??[]
      origin.push(n)
      addresses.set(addr,origin)
    }
    for (const a of p.addresses) {
      const exact=addresses.get(a.split('/')[0].toLowerCase())
      if (!address.test(a)) block(exact??lines,'Check the interface prefix before emitting Junos syntax.')
      else emit(root+'unit 0 family '+(a.includes(':')?'inet6':'inet')+' address '+a,exact?[...headers,...modeRefs,...exact]:lines)
    }
    for (const [direction,filter] of [['input',p.aclIn],['output',p.aclOut]] as const) {
      if (!filter) continue
      const source=bySetting(direction==='input'?/^ip\s+access-group\s+\S+\s+in$/i:/^ip\s+access-group\s+\S+\s+out$/i)
      if (!identifier(filter) || p.kind!=='physical' || !p.addresses.some(a=>!a.includes(':'))) {
        block(source,'Bind a named IPv4 filter to a routed IPv4 data link. Loopback control-plane filters require a separate design.')
      } else emit(root+'unit 0 family inet filter '+direction+' '+filter,source,'Keep the IPv4 filter on the same traffic direction')
    }
    if (p.vrf) {
      if (!identifier(p.vrf) || !m.vrfs.some(v=>v.name===p.vrf)) block(lines,'Define a valid routing instance before assigning its interface.',/^(?:ip\s+)?vrf\s+/i)
      else if (p.shutdown) block(lines,'Review disabled routing-instance members and their dependencies on the target release.',/^shut(?:down)?$/i)
      else emit('set routing-instances '+p.vrf+' interface '+name+'.0',bySetting(/^(?:ip\s+)?vrf\s+/i))
    }
    if (p.ospfArea!=null) {
      const id=areaId(p.ospfArea)
      if (id<0 || p.vrf) block(lines,'Verify the area ID and instance scope of this OSPF interface.',/^ip\s+ospf\s+/i)
      else {
        const dotted=[24,16,8,0].map(n=>id>>>n&255).join('.')
        ospfCommands.push({command:'set protocols ospf area '+dotted+' interface '+name+'.0'+(p.passive?' passive':''),lines})
      }
    }
  }
  renderStatic(m,emit,findings)
  const rid=m.ospf?.routerId ?? m.bgp?.routerId
  if (rid) {
    const lines=[...m.ospf?.lines??[],...m.bgp?.lines??[]]
    if (!ipv4.test(rid) || m.bgp?.routerId && m.ospf?.routerId && m.bgp.routerId!==m.ospf.routerId) {
      block(lines,'Junos needs a consistent router ID across BGP and OSPF.',/^(?:bgp\s+)?router-id\s+/i)
    } else emit('set routing-options router-id '+rid,refs(lines,/^(?:bgp\s+)?router-id\s+/i))
  }
  if (m.ospf?.redistributeConnected) block(m.ospf.lines,'Redistribution needs an explicit Junos OSPF export policy.',/^redistribute\s+connected\b/i)
  if (m.ospf && !ospfCommands.length) block(m.ospf.lines,'Resolve the OSPF network statements to at least one interface.',/^network\s+/i)
  for (const {command,lines} of ospfCommands) emit(command,lines)
  renderBgp(m,emit,block)
  for (const [message,related] of blockers) {
    const lines=[...related]
    findings.push({lines,message,severity:'error',code:'JUNOS_TARGET',primaryLine:lines.length===1?lines[0]:undefined})
  }
}
