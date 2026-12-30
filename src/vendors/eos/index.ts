import type {AclRule, ParseContext, Peer, Port, Policy, PrefixRule, Route} from '../../types.ts'
import {expandVlans, getPort, maskToLength, wildcardToLength} from '../../common.ts'
import {settingLine} from './locations.ts'
export {render} from './render.ts'

type Scope =
  | {type:'port'; port:Port}
  | {type:'vlan'; vlans: ParseContext['model']['vlans']}
  | {type:'acl'|'prefix'; name:string; line:number; ipv6?:boolean}
  | {type:'policy'; policy:Policy}
  | {type:'bgp'|'ospf'|'vrf'|'global'}

function interfaceName(raw:string):string {
  return raw.replace(/\s/g,'')
    .replace(/^(?:et|eth|ethernet)(?=\d)/i,'Ethernet')
    .replace(/^(?:po|port-channel)(?=\d)/i,'Port-Channel')
    .replace(/^(?:lo|loopback)(?=\d)/i,'Loopback')
    .replace(/^vlan(?=\d)/i,'Vlan').replace(/^(?:ma|management)(?=\d)/i,'Management')
}
function portKind(name:string):Port['kind'] {
  if (name.includes('.')) return 'subinterface'
  if (name.startsWith('Loopback')) return 'loopback'
  if (name.startsWith('Port-Channel')) return 'bundle'
  if (name.startsWith('Management')) return 'management'
  if (name.startsWith('Vlan')) return 'svi'
  return 'physical'
}
function staticRoute(t:string, n:number, ctx:ParseContext):void {
  const head=/^(ip|ipv6) route (?:vrf ([\w.-]+) )?([\da-f:.]+)(?:\/(\d+)| ([\d.]+)) (.+)$/i.exec(t)
  if (!head) return
  const [,family,vrf,network,cidr,mask,path]=head
  const ipv6=family.toLowerCase()==='ipv6'
  if (ipv6!==network.includes(':')||(ipv6&&mask)) return
  const length=mask?maskToLength(mask):Number(cidr)
  if (length<0||length>(ipv6?128:32)) {
    ctx.issue(n,'EOS_ROUTE_MASK','Supply a contiguous route mask or valid prefix length.')
    return
  }
  const route:Route={prefix:network+'/'+length,nextHop:'',vrf,lines:[n]}
  const parts=path.split(' ')
  // An interface-only path performs direct resolution. Keep it distinct
  // from an explicit gateway, a combined path, and the Null0 discard sink.
  if (/^(?:ethernet|et|eth|port-channel|po|vlan|null)$/i.test(parts[0]) && /^\d+(?:\/\d+)*$/.test(parts[1])) {
    parts.splice(0,2,parts[0]+parts[1])
  }
  if (/^null0$/i.test(parts[0])) {route.egress='Null0';parts.shift()}
  else if (/^(?:ethernet|et|eth|port-channel|po|vlan)\d+(?:\/\d+)*$/i.test(parts[0])) {
    route.egress=interfaceName(parts.shift()!)
  }
  if (parts[0]&&/^[\da-f:.]+$/i.test(parts[0])&&/[.:]/.test(parts[0])) {
    if (ipv6!==parts[0].includes(':')||route.egress==='Null0') return
    route.nextHop=parts.shift()!
  }
  if (!route.egress&&!route.nextHop) return
  if (/^\d+$/.test(parts[0])) route.distance=Number(parts.shift())
  if (/^tag$/i.test(parts[0])&&/^\d+$/.test(parts[1])) {
    route.tag=Number(parts[1]); parts.splice(0,2)
  }
  if (parts.length===2&&/^name$/i.test(parts[0])&&/^[\w.:-]+$/.test(parts[1])) {
    route.label=parts[1]; parts.splice(0,2)
  }
  if (parts.length) return
  ctx.model.routes.push(route)
  ctx.mark(n,route.prefix)
}
function parseInterface(p:Port, t:string, n:number, ctx:ParseContext):boolean {
  let x:RegExpExecArray|null
  if ((x=/^description\s+(.+)$/i.exec(t))) p.description=x[1]
  else if (/^no description$/i.test(t)) delete p.description
  else if (/^(no )?shutdown$/i.test(t)) p.shutdown=!/^no /i.test(t)
  else if (/^no switchport$/i.test(t)) p.mode='routed'
  else if (/^switchport(?: mode access)?$/i.test(t)) p.mode='access'
  else if (/^switchport mode trunk$/i.test(t)) p.mode='trunk'
  else if ((x=/^switchport access vlan (\d+)$/i.exec(t))) {
    p.access=Number(x[1])
    p.mode ??= 'access'
  } else if ((x=/^switchport trunk native vlan (\d+)$/i.exec(t))) p.native=Number(x[1])
  else if ((x=/^switchport trunk allowed vlan (?:(add|remove) )?([\d,-]+)$/i.exec(t))) {
    const ids=expandVlans(x[2])
    if (!ids.length) return false
    if (x[1] && !p.allowed) {
      ctx.issue(n,'EOS_TRUNK_BASE','A VLAN delta needs the initial allowed list.')
    } else if (x[1]?.toLowerCase()==='add') p.allowed=[...new Set([...p.allowed!,...ids])].sort((a,b)=>a-b)
    else if (x[1]) {
      const removed=new Set(ids)
      p.allowed=p.allowed!.filter(id=>!removed.has(id))
    }
    else p.allowed=ids
  } else if ((x=/^channel-group (\d+) mode (active|passive|on)$/i.exec(t))) {
    p.bundle=Number(x[1]); p.lacp=x[2].toLowerCase() as Port['lacp']
  } else if ((x=/^vrf (?:forwarding )?([\w.-]+)$/i.exec(t))) {
    if (p.addresses.length && p.vrf!==x[1]) ctx.issue(n,'EOS_VRF_ORDER','Changing an interface VRF can clear its addressing. Verify effective addresses.')
    p.vrf=x[1]
  } else if ((x=/^(ip|ipv6) address ([\da-f:.]+\/\d+)( secondary)?$/i.exec(t))) {
    const v6=x[1].toLowerCase()==='ipv6'
    if (v6!==x[2].includes(':')) return false
    if (!v6 && !x[3]) {
      const primary=p.addresses.findIndex(a=>!a.includes(':'))
      if (primary!==-1) {
        const previous=settingLine(p,ctx.lines,/^ip\s+address\s+[\d.]+\/\d+$/i)
        if (previous!==p.lines[0]) {
          ctx.omit(previous,'A later command replaces this primary IPv4 address. Verify the final value.','setting')
          p.lines=p.lines.filter(line=>line!==previous)
        }
        p.addresses[primary]=x[2]
      }
    }
    if (x[3] && !p.addresses.some(a=>!a.includes(':'))) ctx.issue(n,'EOS_SECONDARY','A secondary address has no primary IPv4 address.')
    if (!p.addresses.includes(x[2])) p.addresses.push(x[2])
  } else if ((x=/^no (ip|ipv6) address$/i.exec(t))) {
    p.addresses=p.addresses.filter(a=>a.includes(':')!==(x![1].toLowerCase()==='ipv6'))
  } else if ((x=/^ip access-group ([\w.-]+) (in|out)$/i.exec(t))) p[x[2].toLowerCase()==='in'?'aclIn':'aclOut']=x[1]
  else if ((x=/^ip ospf area ([\d.]+)$/i.exec(t))) p.ospfArea=x[1]
  else if ((x=/^mtu (\d+)$/i.exec(t))) p.mtu=Number(x[1])
  else if ((x=/^speed ((?:forced |auto )?(?:\d+[gm]?(?:full|half)?|auto))$/i.exec(t))) p.speed=x[1]
  else return false
  p.lines.push(n)
  ctx.mark(n,p.name)
  return true
}

function parseAcl(t:string, name:string, seq:number, lines:number[]):AclRule|undefined {
  const m=/^(?:(\d+) )?(permit|deny) (tcp|udp|icmp|ip) (any|host [\d.]+|[\d.]+\/\d+) (any|host [\d.]+|[\d.]+\/\d+)(?: eq (\d+|ssh|www|https|domain))?$/i.exec(t)
  if (!m || (m[6]&&!/^(tcp|udp)$/i.test(m[3]))) return
  const endpoint=(s:string)=>s.toLowerCase().replace(/^host (.+)$/,'$1/32')
  const wellKnown:Record<string,string>={ssh:'22',www:'80',https:'443',domain:'53'}
  return {lines,name,seq:m[1]?Number(m[1]):seq,action:m[2].toLowerCase() as AclRule['action'],protocol:m[3].toLowerCase(),
    src:endpoint(m[4]),dst:endpoint(m[5]),port:wellKnown[m[6]?.toLowerCase()]??m[6]}
}

function parsePrefix(t:string,name:string,seq:number,lines:number[],v6:boolean):PrefixRule|undefined {
  const m=/^(?:seq (\d+) )?(permit|deny) ([\da-f:.]+\/\d+)(?: ge (\d+))?(?: le (\d+))?$/i.exec(t)
  if (!m || v6!==m[3].includes(':')) return
  return {name,seq:m[1]?Number(m[1]):seq,action:m[2].toLowerCase() as PrefixRule['action'],prefix:m[3],lines,
    ge:m[4]?Number(m[4]):undefined,le:m[5]?Number(m[5]):undefined}
}

interface BgpState {
  neighbors:Map<string,Peer>
  groups:Map<string,Peer>
  origins:Set<string>
  defaultActive:boolean
  activation:Map<string,{active:boolean;line:number}>
}

function parseBgp(ctx:ParseContext,t:string,n:number,state:BgpState):boolean {
  const {neighbors,groups,origins}=state
  const bgp=ctx.model.bgp!
  let x:RegExpExecArray|null
  if ((x=/^router-id ([\d.]+)$/i.exec(t))) bgp.routerId=x[1]
  else if (/^(?:no )?bgp default ipv4-unicast$/i.test(t)) state.defaultActive=!/^no /i.test(t)
  else if ((x=/^network ([\d.]+\/\d+)$/i.exec(t))) {
    if (!origins.has(x[1])) {
      origins.add(x[1])
      bgp.networks.push(x[1])
    }
  } else if ((x=/^distance bgp (\d+)(?: (\d+) (\d+))?$/i.exec(t))) {
    bgp.distance=[Number(x[1]),Number(x[2]??x[1]),Number(x[3]??x[1])]
    if (bgp.distance.some(d=>d<1||d>255)) ctx.issue(n,'EOS_BGP_DISTANCE','Use a BGP administrative distance from 1 to 255 for each route class.')
  } else if (/^(?:no|default) distance bgp$/i.test(t)) {
    delete bgp.distance
  } else if ((x=/^maximum-paths (\d+)(?: ecmp (\d+))?$/i.exec(t))) {
    bgp.maximumPaths=Number(x[1])
    bgp.ecmpLimit=x[2]?Number(x[2]):undefined
    if (bgp.ecmpLimit!==undefined && (bgp.ecmpLimit<bgp.maximumPaths || bgp.ecmpLimit>65535)) {
      ctx.issue(n,'EOS_ECMP','The forwarding limit must be at least the BGP parallel path count and fit the target ECMP group.')
    } else if (ctx.target!=='eos'&&bgp.ecmpLimit!==undefined&&bgp.ecmpLimit!==bgp.maximumPaths) {
      ctx.issue(n,'EOS_ECMP','The selected profile cannot represent distinct BGP and forwarding path limits.')
    }
  } else if (/^(?:no|default) maximum-paths$/i.test(t)) {
    delete bgp.maximumPaths
    delete bgp.ecmpLimit
  } else if ((x=/^(no )?neighbor ([\w.-]+) (.+)$/i.exec(t))) {
    const [,negated,id,command]=x
    if (negated&&!/^(?:activate|shutdown)$/i.test(command)) return false
    const isGroup=!/^\d+\.\d+\.\d+\.\d+$/.test(id)
    const store=isGroup?groups:neighbors
    const peer:Peer=store.get(id)??{ip:id,remoteAs:'',lines:[]}
    if ((x=/^remote-as (\d+)$/i.exec(command))) peer.remoteAs=x[1]
    else if ((x=/^route-map ([\w.-]+) (in|out)$/i.exec(command))) peer[x[2].toLowerCase()==='in'?'in':'out']=x[1]
    else if ((x=/^update-source ([a-z-]+ ?[\d/.]+)$/i.exec(command))) peer.updateSource=interfaceName(x[1])
    else if ((x=/^send-community (extended|standard|extended standard|standard extended)$/i.exec(command))) {
      peer.community=x[1].includes(' ')?'both':x[1].toLowerCase() as Peer['community']
    } else if (/^send-community$/i.test(command)) peer.community='all'
    else if (/^send-community .*large.*$/i.test(command)) {
      ctx.issue(n,'EOS_LARGE_COMMUNITY','An explicit subset with large communities needs a verified representation on the target.')
    } else if (/^shutdown$/i.test(command)) peer.shutdown=!negated
    else if (/^activate$/i.test(command)) state.activation.set(id,{active:!negated,line:n})
    else if ((x=/^peer[ -]group ([\w.-]+)$/i.exec(command))&&!isGroup) peer.group=x[1]
    else if (!(isGroup&&/^peer[ -]group$/i.test(command))) return false
    peer.lines.push(n)
    store.set(id,peer)
    ctx.mark(n,'BGP '+id)
    return true
  } else if (!/^(?:address-family ipv4(?: unicast)?|exit-address-family)$/i.test(t)) return false
  bgp.lines.push(n); ctx.mark(n,'BGP')
  return true
}

export function parse(ctx:ParseContext):void {
  const m=ctx.model
  let scope:Scope={type:'global'}
  const peers=new Map<string,Peer>(),groups=new Map<string,Peer>()
  const passive=new Map<string,{value:boolean;line:number}>()
  const seq=new Map<string,number>()
  const bgpState:BgpState={neighbors:peers,groups,origins:new Set(),defaultActive:true,activation:new Map()}
  const vrfByName=new Map<string,typeof m.vrfs[number]>()
  const forwarding=new Map<string,{enabled:boolean;line:number}>()
  const definedFilters=new Map<string,number>()
  const vlanMap=new Map<number,typeof m.vlans[number]>()
  let vlanWork=0
  let routedDefault=false
  let ended=false
  function addPrefix(text:string,name:string,n:number,header:number,ipv6:boolean) {
    const key='p:'+name
    const r=parsePrefix(text,name,(seq.get(key)??0)+10,header===n?[n]:[header,n],ipv6)
    if (r) {
      if (r.seq>65535) ctx.issue(n,'EOS_PREFIX_SEQ','EOS prefix-list sequence numbers must be in the range 0–65535.')
      seq.set(key,Math.max(r.seq,seq.get(key)??0))
      m.prefixes.push(r); ctx.mark(n,name)
    }
  }
  for (const {n,text,indent,skip} of ctx.lines) {
    if (skip) continue
    const t=text.trim().replace(/\s+/g,' ')
    if (!t || t.startsWith('!')) {ctx.omit(n,'Formatting or comment');continue}
    if (ended) {
      ctx.issue(n,'EOS_TRAILING','Commands after end may be a second configuration. Supply one complete export.')
      continue
    }
    if (/^(exit|end|configure terminal)$/i.test(t)) {
      ended=/^end$/i.test(t)
      ctx.omit(n,'EOS mode delimiter');scope={type:'global'};continue
    }
    let x:RegExpExecArray|null
    if (indent>0 && scope.type!=='global') {
      switch(scope.type) {
        case 'port':
          parseInterface(scope.port,/^description /i.test(t)?text.trim():t,n,ctx)
          break
        case 'vlan':
          if ((x=/^name ([\w.-]+)$/i.exec(t))&&scope.vlans.length===1) {
            const v=scope.vlans[0]; v.name=x[1];v.lines.push(n);ctx.mark(n,'VLAN '+v.id)
          }
          break
        case 'acl': {
          if (/^(?:\d+ )?remark(?: |$)/i.test(t)) {ctx.omit(n,'Non-executable ACL remark');break}
          const key='a:'+scope.name
          const rule=parseAcl(t,scope.name,(seq.get(key)??0)+10,[scope.line,n])
          if (rule) {
            seq.set(key,Math.max(rule.seq,seq.get(key)??0))
            m.acls.push(rule);ctx.mark(n,scope.name)
          }
          break
        }
        case 'prefix': addPrefix(t,scope.name,n,scope.line,!!scope.ipv6);break
        case 'policy': {
          const p=scope.policy
          if ((x=/^match ip address prefix-list ([\w.-]+)$/i.exec(t))) {
            if (p.prefixList&&p.prefixList!==x[1]) ctx.issue(n,'EOS_MULTIPLE_MATCH','Multiple prefix-list matches cannot be collapsed into one term.')
            p.prefixList=x[1]
          } else if ((x=/^set local-preference (\d+)$/i.exec(t))) p.localPref=Number(x[1])
          else if ((x=/^set metric (\d+)$/i.exec(t))) p.metric=Number(x[1])
          else break
          p.lines.push(n);ctx.mark(n,p.name);break
        }
        case 'bgp':parseBgp(ctx,t,n,bgpState);break
        case 'ospf': {
          const o=m.ospf!
          if ((x=/^router-id ([\d.]+)$/i.exec(t))) o.routerId=x[1]
          else if ((x=/^network ([\d.]+\/\d+) area ([\d.]+)$/i.exec(t))) o.networks.push({prefix:x[1],area:x[2]})
          else if ((x=/^network ([\d.]+) ([\d.]+) area ([\d.]+)$/i.exec(t))) {
            const length=wildcardToLength(x[2])
            if (length<0) {ctx.issue(n,'EOS_OSPF_MASK','OSPF wildcard does not form a CIDR prefix.');break}
            o.networks.push({prefix:x[1]+'/'+length,area:x[3]})
          } else if (/^redistribute connected$/i.test(t)) o.redistributeConnected=true
          else if ((x=/^(no )?passive-interface (default|[a-z-]+ ?[\d/.]+)$/i.exec(t))) {
            passive.set(/^default$/i.test(x[2])?'default':interfaceName(x[2]),{value:!x[1],line:n})
          } else break
          o.lines.push(n);ctx.mark(n,'OSPF');break
        }
      }
      continue
    }
    scope={type:'global'}
    if ((x=/^hostname ([\w.-]+)$/i.exec(t))) {
      m.hostname=x[1];m.hostnameLines.push(n);ctx.mark(n,'Hostname')
    } else if ((x=/^interface ((?:ethernet|eth|et|port-channel|po|loopback|lo|management|ma|vlan) ?\d+(?:\/\d+)*(?:\.\d+)?)$/i.exec(t))) {
      const name=interfaceName(x[1]),kind=portKind(name)
      const port=getPort(m,name,n,kind)
      scope={type:'port',port};ctx.mark(n,name)
      if (kind==='subinterface') ctx.issue(n,'EOS_SUBINTERFACE','Tag encapsulation on an EOS subinterface requires a verified target profile.')
    } else if ((x=/^switchport default mode (access|routed)$/i.exec(t))) {
      routedDefault=x[1].toLowerCase()==='routed'
      ctx.omit(n,'The default port mode is used for the listed interfaces only. Verify unlisted ports independently.','setting')
    } else if ((x=/^(no )?(ip routing|ipv6 unicast-routing)(?: vrf ([\w.-]+))?$/i.exec(t))) {
      const ipv6=x[2].toLowerCase().startsWith('ipv6')
      if (x[3]) {
        const key=(ipv6?'6:':'4:')+x[3]
        forwarding.set(key,{enabled:!x[1],line:n})
      } else m[ipv6?'ipv6Routing':'ipRouting']=!x[1]
      ctx.mark(n,ipv6?'IPv6 forwarding':'IPv4 forwarding')
    } else if ((x=/^vrf (?:instance|definition) ([\w.-]+)$/i.exec(t))) {
      scope={type:'vrf'}
      const v=vrfByName.get(x[1])??{name:x[1],lines:[]}
      if (!vrfByName.has(x[1])) {m.vrfs.push(v);vrfByName.set(x[1],v)}
      v.lines.push(n)
      ctx.mark(n,x[1])
    } else if ((x=/^vlan ([\d,-]+)$/i.exec(t))) {
      const ids=expandVlans(x[1])
      if (!ids.length || (vlanWork+=ids.length)>16384) {
        ctx.issue(n,'EOS_VLAN_RANGE','Supply bounded, valid VLAN ranges and reduce repeated definitions.')
        continue
      }
      const vlans=ids.map(id=>{
        const existing=vlanMap.get(id)
        if (existing) {existing.lines.push(n);return existing}
        const v={id,lines:[n]};m.vlans.push(v);vlanMap.set(id,v);return v
      })
      scope={type:'vlan',vlans};ctx.mark(n,'VLAN '+x[1])
    } else if (/^ip(?:v6)? route /i.test(t)) {
      staticRoute(t,n,ctx)
    } else if ((x=/^ip access-list ([\w.-]+)$/i.exec(t))) {
      definedFilters.set('a:'+x[1],n)
      scope={type:'acl',name:x[1],line:n};ctx.mark(n,x[1])
    } else if ((x=/^(ip|ipv6) prefix-list ([\w.-]+)(?: (.+))?$/i.exec(t))) {
      const ipv6=x[1].toLowerCase()==='ipv6'
      if (x[3]) addPrefix(x[3],x[2],n,n,ipv6)
      else {
        definedFilters.set('p:'+x[2],n)
        scope={type:'prefix',name:x[2],line:n,ipv6};ctx.mark(n,x[2])
      }
    } else if ((x=/^route-map ([\w.-]+)(?: (permit|deny))?(?: (\d+))?$/i.exec(t))) {
      const policy:Policy={name:x[1],action:(x[2]??'permit').toLowerCase() as Policy['action'],seq:Number(x[3]??10),lines:[n]}
      if (policy.seq<1||policy.seq>16777215) ctx.issue(n,'EOS_POLICY_SEQ','An EOS route-map term needs a sequence number from 1 to 16777215.')
      m.policies.push(policy);scope={type:'policy',policy};ctx.mark(n,policy.name)
    } else if ((x=/^router bgp (\d+)$/i.exec(t))) {
      if (m.bgp&&m.bgp.asn!==x[1]) {ctx.issue(n,'EOS_BGP_AS','Multiple BGP instances need independent translation.');continue}
      m.bgp??={asn:x[1],networks:[],peers:[],lines:[]}
      m.bgp.lines.push(n);scope={type:'bgp'};ctx.mark(n,'BGP')
    } else if ((x=/^router ospf (\d+)$/i.exec(t))) {
      if (m.ospf&&m.ospf.process!==x[1]) {ctx.issue(n,'EOS_OSPF_PROCESS','Multiple OSPF processes cannot be combined.');continue}
      m.ospf??={process:x[1],networks:[],lines:[]}
      m.ospf.lines.push(n);scope={type:'ospf'};ctx.mark(n,'OSPF')
    }
    // Unrecognized statements intentionally remain unmarked for the central blocking audit.
  }
  for (const [key,n] of definedFilters) {
    if (!seq.has(key)) ctx.issue(n,'EOS_EMPTY_FILTER','Supply the missing filter entries. Empty or truncated filters cannot be migrated safely.')
  }
  for (const [key,state] of forwarding) {
    const v=vrfByName.get(key.slice(2))
    if (!v) {ctx.issue(state.line,'EOS_VRF_UNDEFINED','The routing directive needs a defined VRF instance.');continue}
    v[key.startsWith('6:')?'ipv6Routing':'ipRouting']=state.enabled
    v.lines.push(state.line)
  }
  for (const p of m.ports) {
    if ((p.kind==='physical'||p.kind==='bundle')&&p.bundle===undefined) p.mode??=routedDefault?'routed':'access'
    const at=(pattern:RegExp)=>settingLine(p,ctx.lines,pattern)
    if (p.mode&&p.mode!=='routed'&&p.addresses.length) ctx.issue(at(/^(?:ip|ipv6)\s+address\s/i),'EOS_SWITCHED_IP','A switched interface has an IP address. Verify the routed-mode prerequisite.')
    if (p.mode==='trunk'&&!p.allowed?.length&&p.bundle===undefined) ctx.issue(at(/^switchport\s+(?:mode\s+trunk|trunk\s+allowed)/i),'EOS_OPEN_TRUNK','Supply an explicit nonempty list of VLANs for this trunk.')
    if (p.bundle===undefined&&((p.mode!=='trunk'&&(p.native!==undefined||p.allowed))||(p.mode!=='access'&&p.access!==undefined))) {
      const field=p.mode!=='access'&&p.access!==undefined?/^switchport\s+access\s+vlan/i:/^switchport\s+trunk\s+(?:native|allowed)/i
      ctx.issue(at(field),'EOS_PORT_MODE','Review inactive VLAN settings and explicitly select the intended switchport mode.')
    }
    if (p.vrf) for (const v6 of new Set(p.addresses.map(ip=>ip.includes(':')))) {
      if (!forwarding.get((v6?'6:':'4:')+p.vrf)?.enabled)
        ctx.issue(at(v6?/^ipv6\s+address\s/i:/^ip\s+address\s/i),'EOS_VRF_ROUTING','Confirm forwarding for this VRF and address family before migration.')
    }
    const state=passive.get(p.name)??passive.get('default')
    if (state) {
      p.passive=state.value
      if (!p.lines.includes(state.line)) p.lines.push(state.line)
    }
  }
  for (const r of m.routes) {
    if (r.vrf&&!forwarding.get((r.prefix.includes(':')?'6:':'4:')+r.vrf)?.enabled) {
      ctx.issue(r.lines[0],'EOS_VRF_ROUTING','Confirm forwarding for this VRF and address family before migrating a route.')
    }
  }
  for (const [name,state] of passive) {
    if (name!=='default'&&!m.ports.some(p=>p.name===name)) ctx.issue(state.line,'EOS_PASSIVE_PORT','OSPF passive-interface refers to an undefined interface.')
  }
  const usedGroups=new Set<string>()
  for (const p of peers.values()) {
    const base=p.group?groups.get(p.group):undefined
    if (p.group) usedGroups.add(p.group)
    if (p.group&&!base) ctx.issue(settingLine(p,ctx.lines,/^neighbor\s+\S+\s+peer[ -]group\s+/i),'EOS_PEER_GROUP','Define the referenced peer group before translation.')
    const af=bgpState.activation.get(p.ip)??(p.group?bgpState.activation.get(p.group):undefined)
    if (!(af?.active??bgpState.defaultActive)) {
      ctx.issue(af?.line??p.lines[0],'EOS_BGP_INACTIVE','An inactive IPv4 neighbor cannot be migrated as an active session. Review address-family activation.')
    }
    m.bgp!.peers.push(base?{...base,...p,remoteAs:p.remoteAs||base.remoteAs,lines:[...base.lines,...p.lines]}:p)
  }
  for (const group of groups.values()) {
    if (!usedGroups.has(group.ip)) ctx.issue(group.lines[0],'EOS_UNUSED_GROUP','Unattached BGP peer-group settings need separate review.')
  }
}
