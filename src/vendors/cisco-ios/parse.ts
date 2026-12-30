import { getPort, maskToLength, wildcardToLength } from '../../common.ts'
import { address, prefix as parsePrefix } from '../../routing/ip.ts'
import type { AclRule, Bgp, Model, Ospf, ParseContext, Peer, Policy, Port, Ref, Route, Service } from '../../types.ts'

type Action = 'permit' | 'deny'
type Mode = 'interface' | 'acl' | 'policy' | 'bgp' | 'ospf' | 'vrf' | 'global'
const address4 = /^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/
const validV4 = (s: string) => address4.test(s) && s.split('.').every(n => +n <= 255 && String(+n) === n)
const bits = (s:string) => s.split('.').reduce((n,b) => (n << 8) | +b, 0)
const networkKey = (ip:number,length:number) => length===0 ? 0 : ip >>> (32-length)
const names: Record<string, string> = {
  gi:'GigabitEthernet', gig:'GigabitEthernet', gigabitethernet:'GigabitEthernet', te:'TenGigabitEthernet',
  tengigabitethernet:'TenGigabitEthernet', fa:'FastEthernet', fastethernet:'FastEthernet',
  ethernet:'Ethernet', et:'Ethernet', eth:'Ethernet', loopback:'Loopback', lo:'Loopback', bdi:'BDI',
  'port-channel':'Port-Channel', po:'Port-Channel', vlan:'Vlan', management:'Management',
  twentyfivegige:'TwentyFiveGigE', fortygigabitethernet:'FortyGigabitEthernet',
  hundredgige:'HundredGigE'
}
function portName(name: string) {
  const m = name.match(/^([a-z-]+)\s*(\d+(?:\/\d+)*(?:\.\d+)?)$/i)
  const base = m && Object.hasOwn(names,m[1].toLowerCase()) && names[m[1].toLowerCase()]
  return base && m ? base + m[2] : undefined
}
function kind(name:string): Port['kind'] {
  if (name.startsWith('Loopback')) return 'loopback'
  if (name.startsWith('BDI')) return 'bdi'
  if (name.startsWith('Vlan')) return 'svi'
  if (name.startsWith('Management') || name==='GigabitEthernet0') return 'management'
  if (name.includes('.')) return 'subinterface'
  return name.startsWith('Port-Channel') ? 'bundle' : 'physical'
}
const services = new Map(Object.entries({
  ssh:'22', www:'80', https:'443', telnet:'23', domain:'53', smtp:'25', ntp:'123',
  bgp:'179', ftp:'21', 'ftp-data':'20', snmp:'161', syslog:'514', pop3:'110', bootps:'67', bootpc:'68',
  tftp:'69', imap:'143', 'snmptrap':'162', tacacs:'49', time:'37', echo:'7', daytime:'13',
  discard:'9', 'netbios-ns':'137', 'netbios-dgm':'138', 'netbios-ss':'139', 'isakmp':'500', 'ldap':'389'
}))

function expandAlias(text:string) {
  return text.replace(/^int\s+/i,'interface ').replace(/^desc\s+/i,'description ')
    .replace(/^(no )?(ip|ipv6)\s+add(?:r)?(?=\s|$)/i,'$1$2 address')
    .replace(/^no sh$/i,'no shutdown')
}

function staticRoute(ctx:ParseContext,n:number,t:string) {
  const invalid=(reason:string)=>ctx.issue(n,'IOS_STATIC_ROUTE',reason)
  const tokens=t.split(/\s+/)
  const v6=tokens[0].toLowerCase()==='ipv6'
  let at=2
  const vrf=tokens[at]?.toLowerCase()==='vrf' ? tokens[++at] : undefined
  if (vrf!==undefined) {
    if(!/^[\w.:-]+$/.test(vrf)) return invalid('Check the static route VRF name.')
    at++
  }
  const dest=tokens[at++]
  const prefix=v6?dest:dest+'/'+maskToLength(tokens[at++]??'')
  if(parsePrefix(prefix)?.bits!==(v6?128:32)) return invalid('Invalid route destination, address family or non-contiguous subnet mask.')
  const route:Route={prefix,vrf,nextHop:'',lines:[n]}
  if(!address(tokens[at])) {
    let port=tokens[at++] ?? ''
    if(/^[a-z-]+$/i.test(port) && /^\d/.test(tokens[at])) port+=tokens[at++]
    const name=/^null0$/i.test(port)?'Null0':portName(port)
    if(!name) return invalid('Supply a numeric next hop or a supported outgoing interface.')
    route.egress=name
  }
  const hop=address(tokens[at])
  if(hop) {
    if(hop.bits!==(v6?128:32) || route.egress==='Null0') return invalid('The next-hop family or discard interface conflicts with this destination.')
    route.nextHop=tokens[at++]
  }
  if(/^\d+$/.test(tokens[at])) route.distance=Number(tokens[at++])
  while(at<tokens.length) {
    const key=tokens[at++].toLowerCase(), value=tokens[at++]
    if (key==='name' && route.label===undefined && value && /^[\w.:-]{1,32}$/.test(value)) route.label=value
    else if (key==='tag' && route.tag===undefined && /^\d+$/.test(value) && +value>0 && +value<=4294967295) route.tag=Number(value)
    else return invalid('Review unsupported static route options. Object tracking, permanent routes and cross-VRF resolution cannot be dropped.')
  }
  if (route.egress && route.egress!=='Null0' && !route.nextHop)
    ctx.issue(n,'IOS_ON_LINK','An interface-only static route relies on link-level neighbor resolution. Confirm the destination is reachable on the mapped segment.','warning')
  ctx.model.routes.push(route)
  ctx.mark(n,'route '+prefix)
}

// A standard IPv4 packet filter constrains only the source address. Preserve
// first-match behavior by translating each term to an extended IP rule.
function standardRule(body:string,name:string,header:number,n:number,next:number):AclRule|undefined {
  const match=body.match(/^(?:(\d+)\s+)?(permit|deny)\s+(any|host\s+[\d.]+|[\d.]+(?:\s+[\d.]+)?)$/i)
  if(!match) return
  const [,seq,action,source]=match
  const address=validV4(source)?'host '+source:source
  return aclRule((seq??next)+' '+action+' ip '+address+' any',name,header,n,next)
}

// Reject rather than widen non-contiguous wildcard masks or unsupported qualifiers.
function aclRule(body:string, name:string, header:number, n:number, next:number):AclRule | undefined {
  const tokens = body.toLowerCase().split(/\s+/)
  let cursor=0
  const seq = /^\d+$/.test(tokens[0]) ? Number(tokens[cursor++]) : next
  const action=tokens[cursor++], protocol=tokens[cursor++]
  if (!['permit','deny'].includes(action) || !['ip','tcp','udp','icmp','gre','ospf'].includes(protocol)) return
  const endpoint = () => {
    let t = tokens[cursor++]
    if (t==='any') return t
    if (t==='host') {
      t=tokens[cursor++]
      return validV4(t) ? t+'/32' : undefined
    }
    if (!validV4(t)) return
    const w=tokens[cursor++]
    if (!validV4(w)) return
    const len=wildcardToLength(w)
    if (len<0) return
    const wildcard=w.split('.')
    const network=t.split('.').map((b,i)=> Number(b) & ~Number(wildcard[i])).join('.')
    return network+'/'+len
  }
  const src=endpoint(), dst=endpoint()
  if (!src || !dst) return
  let port:string|undefined
  if (tokens[cursor]==='eq' && ['tcp','udp'].includes(protocol)) {
    const val=tokens[++cursor]
    port=services.get(val) ?? val
    if (!/^\d+$/.test(port) || Number(port)>65535) return
    cursor++
  }
  if (cursor!==tokens.length) return
  return {name,seq,action:action as Action,protocol,src,dst,port,lines:header===n ? [n] : [header,n]}
}

function attachOspf(ctx:ParseContext, ospf:Ospf, passiveAll:boolean, passive:Map<string,{enabled:boolean;n:number}>) {
  // Group by prefix length to avoid a ports x statements scan on large exports.
  const selectors=new Map<number,Map<number,string>>()
  for (const net of ospf.networks) {
    const [base,len]=net.prefix.split('/')
    const bucket=selectors.get(+len) ?? new Map<number,string>()
    bucket.set(networkKey(bits(base),+len),net.area)
    selectors.set(+len,bucket)
  }
  const participating=new Set<string>()
  for (const p of ctx.model.ports) {
    const ip=p.addresses.find(a=>!a.includes(':'))?.split('/')[0]
    if (ip && !p.vrf && !p.ospfArea) {
      const address=bits(ip)
      const matches=new Set<string>()
      for (const [len,bucket] of selectors) {
        const match=bucket.get(networkKey(address,len))
        if(match!==undefined) matches.add(match)
      }
      if (matches.size>1)
        ctx.issue(ospf.lines[0],'IOS_OSPF_MATCH','Overlapping OSPF network statements select different areas. Resolve the interface area explicitly.')
      if(matches.size) p.ospfArea=matches.values().next().value
    }
    if (p.ospfArea) {
      participating.add(p.name)
      p.passive=passive.get(p.name)?.enabled ?? passiveAll
      if (p.vrf) ctx.issue(p.lines[0],'IOS_OSPF_VRF','This OSPF interface requires a separate routing context.')
    }
  }
  for(const [name,row] of passive) {
    if (!participating.has(name))
      ctx.issue(row.n,'IOS_OSPF_PORT','The OSPF passive setting has no matching active OSPF interface.')
  }
}

type PeerDraft = Partial<Peer> & Ref & {
  active?:boolean
  prefixIn?:{name:string;line:number}
  prefixOut?:{name:string;line:number}
}
function resolvePeers(ctx:ParseContext,bgp:Bgp,drafts:Map<string,PeerDraft>,groups:Set<string>,defaultActive:boolean) {
  // A direct BGP prefix list permits only prefixes accepted by that list.
  // Lower it to a single route-map match with implicit deny so every vendor
  // sees the filter. Never synthesize a policy that fills a missing reference.
  const used=new Set(ctx.model.policies.map(p=>p.name))
  const attached=new Set<string>()
  for(const p of drafts.values()) {
    if(p.in) used.add(p.in)
    if(p.out) used.add(p.out)
    if(p.group) attached.add(p.group)
  }
  const generated=new Map<string,Policy>()
  let counter=0
  function filtered(d:PeerDraft,direction:'in'|'out') {
    const filter=direction==='in'?d.prefixIn:d.prefixOut
    if(!filter) return d[direction]
    if(d[direction]) {
      ctx.issue(filter.line,'IOS_POLICY_CHAIN','A neighbor has both a prefix filter and a route map in one direction. Preserve both conditions in a reviewed policy.')
      return d[direction]
    }
    let policy=generated.get(filter.name)
    if(!policy) {
      let name:string
      do { name='RS_PREFIX_'+(++counter) } while(used.has(name))
      policy={name,action:'permit',seq:10,prefixList:filter.name,lines:[]}
      generated.set(filter.name,policy)
      ctx.model.policies.push(policy)
    }
    if(policy.lines.at(-1)!==filter.line) policy.lines.push(filter.line)
    return policy.name
  }
  for (const [ip,d] of drafts) {
    if(groups.has(ip)) {
      if(validV4(ip)||d.group) ctx.issue(d.lines[0],'IOS_BGP_GROUP','Nested or IPv4-named peer groups require explicit review.')
      if(!attached.has(ip)) ctx.issue(d.lines[0],'IOS_BGP_GROUP_EMPTY','The peer group has no attached neighbors. Confirm the missing bindings.')
      continue
    }
    const g=d.group && groups.has(d.group) ? drafts.get(d.group) : undefined
    const merged={ ...g,...d }
    if (!validV4(ip) || !merged.remoteAs || (d.group && !g)) {
      ctx.issue(d.lines[0],'IOS_BGP_PEER','BGP requires an IPv4 peer, resolved peer group and remote AS.')
      continue
    }
    if (!(merged.active ?? defaultActive))
      ctx.issue(d.lines[0],'IOS_BGP_INACTIVE','An inactive IPv4 address family cannot be converted to an enabled peer.')
    const {active,prefixIn,prefixOut,...fields}=merged
    bgp.peers.push({...fields,ip,remoteAs:merged.remoteAs,in:filtered(merged,'in'),out:filtered(merged,'out'),
      lines:[...(g?.lines??[]),...d.lines]})
  }
}

export function parse(ctx: ParseContext): void {
  const model=ctx.model
  let mode:Mode='global'
  let port:Port|undefined, service:Service|undefined, policy:Policy|undefined, vrf:Model['vrfs'][number]|undefined
  let acl='', aclHeader=0, standard=false, serviceIndent=0, baseIndent=0, defaultActive=true, passiveAll=false
  const drafts=new Map<string,PeerDraft>(), groups=new Set<string>()
  const passive=new Map<string,{enabled:boolean;n:number}>()
  const nextSeq=new Map<string,number>()
  const seenSeq=new Set<string>()
  const attempted=new Set<string>()
  const aclTypes=new Map<string,{standard:boolean;line:number}>()
  const binding=new Map<string,{process:string;line:number}>()
  const primaryAddress=new Map<string,number>()
  let family=0, ended=false
  function requireClosedFamily() {
    if (family) ctx.issue(family,'IOS_TRUNCATED_AF','Unclosed address-family. Supply the complete configuration including policy bindings and exit-address-family.')
    family=0
  }
  model.ipRouting=true
  function addRule(r:AclRule) {
    const key=r.name+'/'+r.seq
    if (seenSeq.has(key)) ctx.issue(r.lines.at(-1)!,'IOS_ACL_SEQUENCE','ACL sequence collision. Resolve rule order before migration.')
    seenSeq.add(key)
    nextSeq.set(r.name,Math.max(nextSeq.get(r.name)??10,r.seq+10))
    model.acls.push(r)
  }
  for (const {n,text,indent,skip} of ctx.lines) {
    if (skip || !text || /^[!#]/.test(text)) continue
    const t=expandAlias(text)
    let m:RegExpMatchArray|null
    const mark=(key:string,why?:string)=>ctx.mark(n,key,why)
    const tracked=(obj:Ref,key:string)=>{ if(obj.lines.at(-1)!==n) obj.lines.push(n); mark(key) }
    const block=(code:string,reason:string)=>ctx.issue(n,'IOS_'+code,reason)
    if (ended) {block('TRAILING','Additional commands after end may belong to a different configuration. Select one export.');continue}
    if (/^end$/i.test(t)) {requireClosedFamily();ctx.omit(n,'End of Cisco configuration'); mode='global'; ended=true; continue}
    if (/^exit$/i.test(t)) {
      if (service) service=undefined
      else if (family) family=0
      else mode='global'
      ctx.omit(n,'Configuration mode boundary')
      continue
    }
    // Some command references and terminal copies omit indentation. Keep
    // clearly scoped commands inside their enclosing mode in those copies.
    const globalCommand=/^(?:hostname|version|license udi|boot-start-marker|boot-end-marker|boot system|service timestamps|interface|vrf definition|ip vrf (?!forwarding\b)|ip access-list|(?:ip|ipv6) (?:route|prefix-list|cef)|(?:no )?(?:ipv6 unicast-routing|ip routing)|access-list|route-map|router|mpls|l2vpn|pseudowire|class-map|policy-map|ptp|network-clock)\b/i
    if (indent<=baseIndent && globalCommand.test(t)) { requireClosedFamily();mode='global'; service=undefined }
    if (mode==='global') {
      baseIndent=indent
      if (/^version\s+\d[\w.()-]*$/i.test(t)) ctx.omit(n,'Source release marker. Confirm the exact platform and version in the profile.')
      else if (/^license\s+udi\s+pid\s+[\w.+/-]+(?:\s+sn\s+[\w.-]+)?$/i.test(t))
        ctx.omit(n,'Source hardware identity withheld. Verify the target device and provision its licenses separately.','setting')
      else if (/^(?:boot-(?:start|end)-marker|conf(?:igure)? t(?:erminal)?)$/i.test(t))
        ctx.omit(n,'Cisco configuration boundary')
      else if (/^boot system (?:flash|bootflash)(?::|\s+)[\w./:+-]+$/i.test(t))
        ctx.omit(n,'Source boot image omitted. Keep the verified boot image and boot order of the target.','setting')
      else if (/^service timestamps (?:debug|log) (?:uptime|datetime(?: (?:msec|localtime|show-timezone|year))*)$/i.test(t))
        ctx.omit(n,'Source log timestamp format omitted. Verify time zone and log timestamps on the target.','setting')
      else if (/^(?:ip|ipv6) cef$/i.test(t))
        ctx.omit(n,'Cisco Express Forwarding is platform-specific. Confirm forwarding and load sharing on the target.','setting')
      else if ((m=t.match(/^hostname\s+([\w.-]+)$/i))) {
        model.hostname=m[1]; model.hostnameLines.push(n); mark('hostname')
      } else if (/^(no\s+)?ip routing$/i.test(t)) {
        model.ipRouting=!/^no/i.test(t); mark('IPv4 forwarding')
      } else if (/^(no\s+)?ipv6 unicast-routing$/i.test(t)) {
        model.ipv6Routing=!/^no/i.test(t); mark('IPv6 forwarding')
      } else if ((m=t.match(/^interface\s+(.+)$/i))) {
        const name=portName(m[1])
        if (!name) {block('PORT_NAME','Unsupported Cisco interface type or range. Expand and map individual interfaces.');continue}
        mode='interface'
        port=getPort(model,name,n,kind(name))
        port.mode='routed'
        mark(name)
      } else if ((m=t.match(/^(?:vrf definition|ip vrf)\s+([\w.:-]+)$/i))) {
        mode='vrf'
        vrf=model.vrfs.find(v=>v.name===m![1]) ?? {name:m[1],lines:[]}
        if (!model.vrfs.includes(vrf)) model.vrfs.push(vrf)
        tracked(vrf,'VRF '+vrf.name)
      } else if (/^(ip|ipv6)\s+route\b/i.test(t)) {
        staticRoute(ctx,n,t)
      } else if ((m=t.match(/^ip access-list (extended|standard)\s+([\w.:-]+)$/i))) {
        mode='acl'; standard=m[1].toLowerCase()==='standard'; acl=m[2]; aclHeader=n
        const prior=aclTypes.get(acl)
        if(prior && prior.standard!==standard) {block('ACL_TYPE','Conflicting standard and extended ACL definitions share one identifier.');continue}
        aclTypes.set(acl,{standard,line:n})
        mark('ACL '+acl,standard?'Equivalent source-only IPv4 filter.':'Ordered IPv4 packet filter.')
      } else if ((m=t.match(/^access-list\s+(\d+)\s+(.+)$/i))) {
        const number=+m[1]
        const isStandard=(number>=1 && number<=99) || (number>=1300 && number<=1999)
        if (!isStandard && !(number>=100 && number<=199 || number>=2000 && number<=2699)) {
          block('ACL_TYPE','This numbered ACL is outside the supported IPv4 standard and extended ranges.');continue
        }
        if (/^remark\b/i.test(m[2])) {ctx.omit(n,'Non-executable ACL remark');continue}
        const rule=(isStandard?standardRule:aclRule)(m[2],m[1],n,n,nextSeq.get(m[1])??10)
        if (rule) {addRule(rule);mark('ACL '+rule.name)}
        else block('ACL','Unsupported numbered ACL expression. Preserve its original filtering behavior in a reviewed policy.')
      } else if ((m=t.match(/^(?:ip|ipv6) prefix-list\s+([\w.:-]+)\s+(?:seq\s+(\d+)\s+)?(permit|deny)\s+([0-9a-f:.]+\/\d+)(?:\s+ge\s+(\d+))?(?:\s+le\s+(\d+))?$/i))) {
        if (/^ipv6 /i.test(t)!==m[4].includes(':')) {block('PREFIX_FAMILY','The prefix-list family does not match the configured network.');continue}
        const name=m[1], key='prefix '+name
        const seq=m[2]?Number(m[2]):nextSeq.get(key)??5
        nextSeq.set(key,Math.max(nextSeq.get(key)??5,seq+5))
        model.prefixes.push({name,seq,action:m[3].toLowerCase() as Action,prefix:m[4],ge:m[5]?+m[5]:undefined,le:m[6]?+m[6]:undefined,lines:[n]})
        mark(key)
      } else if ((m=t.match(/^route-map\s+([\w.:-]+)\s+(permit|deny)(?:\s+(\d+))?$/i))) {
        mode='policy'
        policy={name:m[1],seq:Number(m[3]??10),action:m[2].toLowerCase() as Action,lines:[n]}
        model.policies.push(policy)
        mark('policy '+policy.name)
      } else if ((m=t.match(/^router ospf\s+(\d+)$/i))) {
        if (model.ospf && model.ospf.process!==m[1]) {block('OSPF_PROCESSES','Multiple OSPF processes require separate topology review.');continue}
        model.ospf??={process:m[1],lines:[],networks:[]}
        mode='ospf'; tracked(model.ospf,'OSPF')
      } else if ((m=t.match(/^router bgp\s+(\d+)$/i))) {
        if (model.bgp && model.bgp.asn!==m[1]) {block('BGP_PROCESSES','Conflicting local BGP AS numbers.');continue}
        model.bgp??={asn:m[1],peers:[],networks:[],lines:[]}
        mode='bgp'; tracked(model.bgp,'BGP')
      } else if (/^(?:mpls|l2vpn|pseudowire|xconnect|class-map|policy-map|ip nat|ip multicast-routing|ptp|network-clock)\b/i.test(t))
        block('PLATFORM','Platform-specific transport, translation, timing or policy requires manual design.')
      continue
    }
    if (mode==='vrf' && vrf) {
      if (/^address-family ipv[46](?: unicast)?$/i.test(t)) {
        requireClosedFamily(); family=n; tracked(vrf,'VRF '+vrf.name)
      } else if (/^exit-address-family$/i.test(t) && family) {
        family=0; tracked(vrf,'VRF '+vrf.name)
      }
      else if (/^(?:rd|route-target)\s+/i.test(t)) block('VPN','VPN route distinguishers and import/export targets require a separate isolation design.')
      continue
    }
    if (mode==='acl') {
      if (/^(?:\d+\s+)?remark\b/i.test(t)) {ctx.omit(n,'Non-executable ACL remark');continue}
      attempted.add(acl)
      const rule=(standard?standardRule:aclRule)(t,acl,aclHeader,n,nextSeq.get(acl)??10)
      if (rule) {addRule(rule);mark('ACL '+acl)}
      else block('ACL_RULE','Unsupported access-list syntax or wildcard. Do not detach or widen the filter.')
      continue
    }
    if (mode==='policy' && policy) {
      if ((m=t.match(/^match ip address prefix-list\s+([\w.:-]+)$/i))) {
        if(policy.prefixList && policy.prefixList!==m[1]) {block('MULTI_MATCH','Multiple prefix-list conditions need explicit policy review.');continue}
        policy.prefixList=m[1]
      } else if ((m=t.match(/^set local-preference\s+(\d+)$/i))) policy.localPref=Number(m[1])
      else if ((m=t.match(/^set metric\s+(\d+)$/i))) policy.metric=Number(m[1])
      else {block('POLICY','Unsupported route-map condition or action. Suppressing this action could change route selection.');continue}
      tracked(policy,'policy '+policy.name)
      continue
    }
    if (mode==='interface' && port) {
      const p:Port=port
      if(indent<=serviceIndent && !/^(encapsulation|rewrite|bridge-domain)\b/i.test(t)) service=undefined
      if ((m=t.match(/^service instance\s+(\d+)\s+ethernet$/i))) {
        serviceIndent=indent
        service={id:+m[1],lines:[n]}
        p.services.push(service)
        if (ctx.os==='ios') block('EVC_PROFILE','Select a verified IOS XE carrier Ethernet profile for service instances.')
      } else if(service) {
        const s:Service=service
        if ((m=t.match(/^encapsulation dot1q\s+(\d+)(?:\s+second-dot1q\s+(\d+))?$/i))) {
          s.outer=+m[1];s.inner=m[2]?+m[2]:undefined
        } else if ((m=t.match(/^rewrite ingress tag pop\s+([12])(?:\s+(symmetric))?$/i))) {
          s.pop=+m[1];s.symmetric=!!m[2]
        } else if ((m=t.match(/^bridge-domain\s+(\d+)$/i))) s.bridge=+m[1]
        else {block('EVC','Unsupported service classifier, rewrite or bridge attachment. Keep the service isolated.');continue}
        s.lines.push(n)
      } else if ((m=t.match(/^description\s+(.+)$/i))) p.description=m[1]
      else if (/^no description$/i.test(t)) delete p.description
      else if (/^(no )?shut(?:down)?$/i.test(t)) p.shutdown=!/^no/i.test(t)
      else if (/^no ip address$/i.test(t)) {
        p.addresses=p.addresses.filter(a=>a.includes(':'))
        primaryAddress.delete(p.name)
      }
      else if (/^no ipv6 address$/i.test(t)) p.addresses=p.addresses.filter(a=>!a.includes(':'))
      else if ((m=t.match(/^ip address\s+([0-9.]+)\s+([0-9.]+)(?:\s+(secondary))?$/i))) {
        const len=maskToLength(m[2])
        if (len<0 || !validV4(m[1])) {block('MASK','Invalid IPv4 address or noncontiguous subnet mask.');continue}
        const value=m[1]+'/'+len
        const primary=p.addresses.findIndex(a=>!a.includes(':'))
        if (m[3] && primary===-1) {block('SECONDARY','A secondary address needs an IPv4 primary.');continue}
        if (!m[3] && primary!==-1) {
          const prior=primaryAddress.get(p.name)
          if(prior){
            ctx.omit(prior,'A later command replaces this primary IPv4 address. Verify the final value.','setting')
            p.lines=p.lines.filter(line=>line!==prior)
          }
          p.addresses[primary]=value
          ctx.issue(n,'IOS_OVERRIDE','Repeated IPv4 primary address. The final setting is effective.','warning')
        } else p.addresses.push(value)
        if(!m[3])primaryAddress.set(p.name,n)
      } else if ((m=t.match(/^ipv6 address\s+([0-9a-f:]+\/\d+)$/i))) p.addresses.push(m[1])
      else if ((m=t.match(/^(?:ip )?vrf forwarding\s+([\w.:-]+)$/i))) {
        if (p.addresses.length && p.vrf!==m[1]) {block('VRF_ORDER','Changing the forwarding VRF after addressing may remove interface IPs. Confirm the running state.');continue}
        p.vrf=m[1]
      } else if ((m=t.match(/^ip access-group\s+([\w.:-]+)\s+(in|out)$/i))) {
        if (m[2].toLowerCase()==='in') p.aclIn=m[1]
        else p.aclOut=m[1]
      } else if ((m=t.match(/^ip ospf\s+(\d+)\s+area\s+([0-9.]+)$/i))) {
        p.ospfArea=m[2];binding.set(p.name,{process:m[1],line:n})
      } else if ((m=t.match(/^mtu\s+(\d+)$/i))) p.mtu=+m[1]
      else if ((m=t.match(/^speed\s+(auto|\d+)$/i))) p.speed=m[1]
      else if ((m=t.match(/^media-type\s+(gbic|sfp|rj45|auto-select)$/i))) p.media=m[1]
      else if (/^(duplex auto|negotiation auto)$/i.test(t)) {ctx.omit(n,'Automatic link negotiation was not copied. Verify the speed and duplex settings on both ends.','setting');continue}
      else if (/^duplex\b/i.test(t)) {block('DUPLEX','Explicit link duplex requires matching media and peer settings.');continue}
      else if (/^no switchport$/i.test(t)) p.mode='routed'
      else if (/^(?:switchport|channel-group|service-policy|xconnect|mpls|ip nat|standby|vrrp|bfd)\b/i.test(t)) {block('ATTACHMENT','Unsupported port service or protocol attachment. Do not enable the interface without a reviewed replacement.');continue}
      else continue
      tracked(p,service?p.name+' service '+service.id:p.name)
      continue
    }
    if (mode==='ospf' && model.ospf) {
      const o=model.ospf
      if ((m=t.match(/^router-id\s+([0-9.]+)$/i))) o.routerId=m[1]
      else if ((m=t.match(/^network\s+([0-9.]+)\s+([0-9.]+)\s+area\s+([0-9.]+)$/i))) {
        const len=wildcardToLength(m[2])
        if (len<0 || !validV4(m[1])) {block('OSPF_WILDCARD','Invalid or non-contiguous OSPF wildcard.');continue}
        o.networks.push({prefix:m[1]+'/'+len,area:m[3]})
      } else if ((m=t.match(/^(no )?passive-interface\s+(.+)$/i))) {
        const name=portName(m[2])
        if (/^default$/i.test(m[2])) {passiveAll=!m[1];passive.clear()}
        else if (name) passive.set(name,{enabled:!m[1],n})
        else {block('OSPF_INTERFACE','Invalid passive-interface reference.');continue}
      } else if (/^redistribute connected subnets$/i.test(t)) o.redistributeConnected=true
      else continue
      tracked(o,'OSPF')
      continue
    }
    if (mode==='bgp' && model.bgp) {
      const b=model.bgp
      if ((m=t.match(/^bgp router-id\s+([0-9.]+)$/i))) b.routerId=m[1]
      else if ((m=t.match(/^distance bgp\s+(\d+)\s+(\d+)\s+(\d+)$/i))) {
        if (m.slice(1).some(v=>Number(v)<1||Number(v)>255)) {block('BGP_DISTANCE','BGP distances must be between 1 and 255.');continue}
        b.distance=[Number(m[1]),Number(m[2]),Number(m[3])]
      }
      else if (/^bgp log-neighbor-changes$/i.test(t)) {ctx.omit(n,'BGP neighbor change logging was not copied. Review logging on the target.','setting');continue}
      else if (/^no (?:auto-summary|synchronization)$/i.test(t)) {
        ctx.omit(n,'Legacy BGP compatibility setting omitted. Check automatic aggregation and IGP synchronization on the target.','setting')
        continue
      }
      else if (/^address-family ipv4(?: unicast)?$/i.test(t)) {requireClosedFamily();family=n}
      else if (/^exit-address-family$/i.test(t) && family) family=0
      else if (/^address-family\b/i.test(t)) {block('BGP_AF','Only global IPv4 unicast BGP is represented.');mode='global';continue}
      else if (/^(?:no )?bgp default ipv4-unicast$/i.test(t)) defaultActive=!/^no/i.test(t)
      else if ((m=t.match(/^network\s+([0-9.]+)\s+mask\s+([0-9.]+)$/i))) {
        const len=maskToLength(m[2])
        if (len<0 || !validV4(m[1])) {block('BGP_MASK','Invalid BGP network mask.');continue}
        b.networks.push(m[1]+'/'+len)
      } else if ((m=t.match(/^maximum-paths\s+(\d+)$/i))) b.maximumPaths=+m[1]
      else if (/^bgp dampening\b/i.test(t)) {block('BGP_DAMPENING','BGP flap dampening parameters and defaults require manual validation.');continue}
      else if (/^(?:bgp additional-paths|neighbor \S+ advertise additional-paths)\b/i.test(t)) {block('BGP_ADDPATH','Additional-paths send, receive and selection capabilities require explicit target support.');continue}
      else if (/^aggregate-address\b/i.test(t)) {block('BGP_AGGREGATION','Aggregate route generation and more-specific suppression require a reviewed target policy.');continue}
      else if ((m=t.match(/^(no )?neighbor\s+([\w.:-]+)\s+(.+)$/i))) {
        const [,neg,ip,cmd]=m
        const d:PeerDraft=drafts.get(ip)??{lines:[]}
        if (neg && !/^(activate|shutdown)$/i.test(cmd)) {block('BGP_NEGATION','Unsupported neighbor negation. Supply effective BGP settings.');continue}
        if (/^peer-group$/i.test(cmd)) groups.add(ip)
        else if ((m=cmd.match(/^peer-group\s+([\w.:-]+)$/i))) d.group=m[1]
        else if ((m=cmd.match(/^remote-as\s+(\d+)$/i))) d.remoteAs=m[1]
        else if ((m=cmd.match(/^route-map\s+([\w.:-]+)\s+(in|out)$/i))) d[m[2].toLowerCase()==='in'?'in':'out']=m[1]
        else if ((m=cmd.match(/^prefix-list\s+([\w.:-]+)\s+(in|out)$/i))) d[m[2].toLowerCase()==='in'?'prefixIn':'prefixOut']={name:m[1],line:n}
        else if (/^description\s+.+$/i.test(cmd)) {ctx.omit(n,'Neighbor label omitted. Recreate the peer description separately.','setting');continue}
        else if ((m=cmd.match(/^update-source\s+(.+)$/i))) {
          d.updateSource=portName(m[1])
          if (!d.updateSource) {block('BGP_SOURCE','BGP update source is not a supported interface name.');continue}
        } else if ((m=cmd.match(/^send-community(?:\s+(extended|both|standard))?$/i))) d.community=(m[1]?.toLowerCase()??'standard') as Peer['community']
        else if (/^activate$/i.test(cmd)) d.active=!neg
        else if (/^shutdown$/i.test(cmd)) d.shutdown=!neg
        else {block('BGP_NEIGHBOR','Unsupported BGP neighbor behavior. Check activation, security, BFD and policy before translating.');continue}
        drafts.set(ip,d)
        d.lines.push(n)
      } else continue
      tracked(b,'BGP'+(family?' IPv4':''))
    }
  }
  requireClosedFamily()
  for(const [name,definition] of aclTypes) if(!attempted.has(name))
    ctx.issue(definition.line,'IOS_EMPTY_FILTER','The declared access list is empty. Confirm its intended rules before conversion.')
  if (model.bgp) resolvePeers(ctx,model.bgp,drafts,groups,defaultActive)
  for (const p of model.ports) {
    const attached=binding.get(p.name)
    if (attached && model.ospf?.process!==attached.process)
      ctx.issue(attached.line,'IOS_OSPF_BINDING','An interface references an absent or conflicting OSPF process.')
  }
  if(model.ospf) attachOspf(ctx,model.ospf,passiveAll,passive)
  model.acls.sort((a,b)=>a.name===b.name?a.seq-b.seq:a.name<b.name?-1:1)
  model.prefixes.sort((a,b)=>a.name===b.name?a.seq-b.seq:a.name<b.name?-1:1)
  model.policies.sort((a,b)=>a.name===b.name?a.seq-b.seq:a.name<b.name?-1:1)
}
