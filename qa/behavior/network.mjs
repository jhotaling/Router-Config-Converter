// Deliberately independent, narrow text interpreter for the closed test corpus.
// Unknown nontrivial statements abort a check. This is not a vendor CLI validator.
import assert from 'node:assert/strict'
import { isIP, BlockList } from 'node:net'

export function contains(prefix,address) {
  const [base,len] = prefix.split('/')
  if (!isIP(base) || !isIP(address) || len === undefined) throw Error('Invalid network probe')
  if (isIP(base)!==isIP(address)) return false
  const block=new BlockList()
  const family=isIP(address)===6?'ipv6':'ipv4'
  block.addSubnet(base,Number(len),family)
  return block.check(address,family)
}
function wildcard(base,mask,address){
  if (![base,mask,address].every(x=>isIP(x)===4)) throw Error('Invalid wildcard match')
  const a=address.split('.'),m=mask.split('.')
  return base.split('.').every((v,i)=> ((v ^ a[i]) & ~m[i])===0)
}
function withMask(base,mask) {
  if(base.includes('/'))return base
  assert.equal(isIP(mask),4)
  const bits=mask.split('.').map(v=>Number(v).toString(2).padStart(8,'0')).join('')
  assert.match(bits,/^1*0*$/)
  return base+'/'+bits.replace(/0/g,'').length
}
function readAddress(words) {
  const addr=words.shift()
  if(addr==='any') return ()=>true
  if(addr==='host'){const value=words.shift();return a=>value===a}
  if(addr.includes('/')) return a=>contains(addr,a)
  if (!isIP(words[0]))return a=>addr===a
  const mask=words.shift()
  return a=>wildcard(addr,mask,a)
}
function readRule(words,index){
  const seq=/^\d+$/.test(words[0])?Number(words.shift()):index
  const action=words.shift(),proto=words.shift()
  const src=readAddress(words),dst=readAddress(words)
  let port
  if(words.length){
    assert.equal(words.shift(),'eq')
    const spec=words.shift()
    port=({ssh:22,https:443,http:80})[spec]??Number(spec)
    assert(Number.isInteger(port))
  }
  assert.equal(words.length,0)
  return {seq,action,test:(protocol,s,d,p)=>(proto==='ip'||proto===protocol)&&src(s)&&dst(d)&&(port===undefined||port===p)}
}

export function parse(text,dialect){
  const eos=dialect==='eos'
  const n={ports:new Map(),routes:[],acl:new Map(),prefix:new Map(),policies:new Map(),vrfs:new Set(),enabledVrfs:new Set(),vlans:new Set(),features:new Set(),
    peers:new Map(),networks:[],ospf:[],services:[],ignored:[],maxPaths:null,
    v4:!eos,v6:dialect==='junos',defaultIPv4:true,
    // Controlled lab defaults only. The three fields are external, internal and local.
    bgpDistances:eos?[200,200,200]:[20,200,200],distanceLine:null}
  function port(name){
    name=name.replace(/^port-channel/i,'Port-Channel').replace(/^vlan/i,'Vlan').replace(/^loopback/i,'Loopback')
    if(dialect==='junos')name=name.replace(/\.0$/,'')
    if(!n.ports.has(name))n.ports.set(name,{name,up:true,addresses:[],routed:!eos||name.startsWith('Loopback'),vrf:'default'})
    return n.ports.get(name)
  }
  let p,acl,policy,area,bgp=false,svc,list
  for(const [ix,raw] of text.split(/\r?\n/).entries()){
    let s=raw.trim().replace(/\s+/g,' ')
    if(!s||s.startsWith('!')||s.startsWith('#')||s==='exit'||s==='end') continue
    if(/^ip prefix-list \S+$/.test(s)){list=s;continue}
    if(list&&s.startsWith('seq '))s=list+' '+s
    else list=undefined
    const words=s.split(' ')
    let m
    if(/^(version |hostname |description |set system host-name |set interfaces \S+ description |frr version |frr defaults |service integrated-vtysh-config)/.test(s)) continue
    if((m=s.match(/^set routing-instances (\S+) instance-type virtual-router$/))){n.vrfs.add(m[1]);continue}
    if((m=s.match(/^set routing-instances (\S+) interface (\S+)$/))){port(m[2]).vrf=m[1];continue}
    if((m=s.match(/^set routing-instances (\S+) routing-options static route (\S+) next-hop (\S+)$/))){n.routes.push({prefix:m[2],next:m[3],vrf:m[1]});continue}
    if((m=s.match(/^set routing-options router-id (\S+)$/))){n.ospfID=m[1];continue}
    if((m=s.match(/^set protocols ospf area (\S+) interface (\S+)(?: (passive))?$/))){
      const intf=port(m[2]);intf.area=Number(m[1].replace(/^0\.0\.0\./,''));if(m[3])intf.passive=true;continue
    }
    if((m=s.match(/^vrf (?:instance|definition) (\S+)$/))){n.vrfs.add(m[1]);p=undefined;continue}
    if((m=s.match(/^ip routing vrf (\S+)$/))){n.enabledVrfs.add(m[1]);continue}
    if(!bgp&&/^(address-family ipv4|exit-address-family)$/.test(s)) continue
    if((m=s.match(/^feature (\S+)$/))){n.features.add(m[1]);continue}
    if((m=s.match(/^vlan ([\d,]+)$/))){for(const id of m[1].split(','))n.vlans.add(Number(id));p=undefined;continue}
    if(!p&&s.startsWith('name '))continue
    if(/^(duplex |speed |media-type |negotiation |bgp log-neighbor-changes)/.test(s)){n.ignored.push(ix+1);continue}
    if((m=s.match(/^set interfaces (\S+) unit 0 family inet6? address (\S+)$/))) {
      port(m[1]+'.0').addresses.push(m[2]);continue
    }
    if((m=s.match(/^set routing-options (?:rib inet6\.0 )?static route (\S+) next-hop (\S+)$/))) {
      n.routes.push({prefix:m[1],next:m[2],vrf:'default'});continue
    }
    if(s==='ip routing'){n.v4=true;continue}
    if(s==='ipv6 unicast-routing'||s==='ipv6 routing'){n.v6=true;continue}
    if(s==='no ip routing'){n.v4=false;continue}
    if((m=s.match(/^interface (\S+)$/))){ p=port(m[1]);area=acl=policy=svc=null;bgp=false;continue }
    if(p && (m=s.match(/^(?:ip )?vrf (?:forwarding )?(\S+)$/))){p.vrf=m[1];continue}
    if(p && (m=s.match(/^ip ospf (?:\d+ )?area (\S+)$/))){p.area=Number(m[1].replace(/^0\.0\.0\./,''));continue}
    if(p && (m=s.match(/^switchport mode (trunk|access)$/))){p.mode=m[1];continue}
    if(p && (m=s.match(/^switchport trunk native vlan (\d+)$/))){p.native=Number(m[1]);continue}
    if(p && (m=s.match(/^switchport trunk allowed vlan ([\d,]+)$/))){p.allowed=m[1].split(',').map(Number);continue}
    if(p && (m=s.match(/^channel-group (\d+) mode (\S+)$/))){p.bundle=Number(m[1]);p.lacp=m[2];continue}
    if(p && s==='no ip address'){p.addresses=p.addresses.filter(a=>a.includes(':'));continue}
    if(p && (m=s.match(/^ip(?:v6)? address (\S+)(?: (\S+))?$/))){p.addresses.push(withMask(m[1],m[2]));continue}
    if(p && (s==='shutdown'||s==='no shutdown')){p.up=s.startsWith('no');continue}
    if(p && (s==='no switchport'||s==='switchport')){p.routed=s.startsWith('no');continue}
    if(p && (m=s.match(/^ip access-group (\S+) (in|out)$/))){p[m[2]]=m[1];continue}
    if(p && (m=s.match(/^service instance (\d+) ethernet$/))){n.services.push(svc={id:m[1],port:p.name});continue}
    if(svc && (m=s.match(/^encapsulation dot1q (\d+)(?: second-dot1q (\d+))?$/))){svc.tags=m.slice(1).filter(Boolean);continue}
    if(svc && (m=s.match(/^rewrite ingress tag pop (\d+) symmetric$/))){svc.pop=Number(m[1]);continue}
    if(svc && (m=s.match(/^bridge-domain (\d+)$/))){svc.bd=m[1];continue}
    if((m=s.match(/^ip(?:v6)? route (?:vrf (\S+) )?(\S+) (?:(\S+) )?(\S+)$/))){
      assert(isIP(m[4]));n.routes.push({prefix:withMask(m[2],m[3]),next:m[4],vrf:m[1]??'default'});continue
    }
    if((m=s.match(/^ip access-list (?:extended )?(\S+)$/))){
      p=policy=area=svc=null;bgp=false
      n.acl.set(m[1],acl=[]);continue
    }
    if(acl && /^(?:\d+ )?(permit|deny) /.test(s)){acl.push(readRule(words,acl.length+1));continue}
    if((m=s.match(/^ip prefix-list (\S+) (?:seq (\d+) )?(permit|deny) (\S+)(?: ge (\d+))?(?: le (\d+))?$/))){
      const [,name,seq,action,prefix,ge,le]=m
      if(!n.prefix.has(name))n.prefix.set(name,[])
      const rules=n.prefix.get(name),len=Number(prefix.split('/')[1])
      rules.push({seq:Number(seq||rules.length+1),action,prefix,min:Number(ge||len),max:Number(le||(ge?32:len))})
      continue
    }
    if((m=s.match(/^route-map (\S+) (permit|deny) (\d+)$/))){
      p=acl=area=svc=null;bgp=false
      if(!n.policies.has(m[1])) n.policies.set(m[1],[])
      n.policies.get(m[1]).push(policy={seq:Number(m[3]),action:m[2]});continue
    }
    if(policy&&(m=s.match(/^match ip address prefix-list (\S+)$/))){policy.prefix=m[1];continue}
    if((m=s.match(/^router ospf (\d+)$/))){area=m[1];p=acl=policy=svc=null;bgp=false;continue}
    if(area&&(m=s.match(/^passive-interface (\S+)$/))){port(m[1]).passive=true;continue}
    if(area&&s.startsWith('router-id ')){n.ospfID=words[1];continue}
    if(area&&/^redistribute connected(?: subnets)?$/.test(s)){n.redistribute=true;continue}
    if(area&&(m=s.match(/^network (\S+\/\d+) area (\S+)$/))){n.ospf.push([m[1],null,m[2]]);continue}
    if(area&&(m=s.match(/^network (\S+) (\S+) area (\S+)$/))){n.ospf.push(m.slice(1));continue}
    if((m=s.match(/^router bgp (\d+)$/))){bgp=true;n.local=Number(m[1]);p=area=acl=policy=svc=null;continue}
    if(bgp){
      if((m=s.match(/^distance bgp (\d{1,3}) (\d{1,3}) (\d{1,3})$/))){
        assert(['ios','iosxe','eos','frr'].includes(dialect),'Unmodeled distance dialect')
        assert.equal(n.distanceLine,null,'Ambiguous duplicate BGP distance')
        const values=m.slice(1).map(Number)
        assert(values.every(d=>d>=1&&d<=255),'BGP distance outside supported range')
        n.bgpDistances=values
        n.distanceLine=ix+1
        continue
      }
      if(dialect==='frr'&&s==='bgp network import-check'){n.checkOrigins=true;continue}
      if(dialect==='frr'&&s==='bgp ebgp-requires-policy'){n.requirePolicy=true;continue}
      if(dialect==='frr'&&(m=s.match(/^no neighbor (\S+) send-community all$/))){assert(n.peers.has(m[1]));n.peers.get(m[1]).extended=false;continue}
      if((m=s.match(/^(?:bgp )?router-id (\S+)$/))){n.routerID=m[1];continue}
      if(s==='no bgp default ipv4-unicast'){n.defaultIPv4=false;continue}
      if(s==='exit-address-family'||/^address-family ipv4(?: unicast)?$/.test(s))continue
      if((m=s.match(/^network (\S+)(?: mask (\S+))?$/))){n.networks.push(withMask(m[1],m[2]));continue}
      if((m=s.match(/^aggregate-address (\S+) (\S+) summary-only$/))){n.summaryOnly=withMask(m[1],m[2]);continue}
      if((m=s.match(/^maximum-paths (\d+)(?: ecmp (\d+))?$/))){n.maxPaths=Math.min(Number(m[1]),Number(m[2]||m[1]));continue}
      if(/^bgp (dampening|additional-paths .*)$/.test(s)){n.ignored.push(ix+1);continue}
      if((m=s.match(/^neighbor (\S+) (.+)$/))){
        const [,name,cmd]=m
        if(!n.peers.has(name))n.peers.set(name,{})
        const peer=n.peers.get(name),[token,arg,dir]=cmd.split(' ')
        if(token==='remote-as'){peer.asn=Number(arg);continue}
        if(token==='peer-group'){peer.group=arg;continue}
        if(token==='update-source'){peer.source=arg;continue}
        if(token==='activate'){peer.active=true;continue}
        if(token==='send-community'){peer.extended=['extended','both'].includes(arg);continue}
        if(token==='route-map'&&['in','out'].includes(dir)){peer[dir]=arg;continue}
        if(cmd==='advertise additional-paths all'){n.ignored.push(ix+1);continue}
      }
    }
    throw Error('Outside independent interpreter scope at '+dialect+' line '+(ix+1)+' ('+words[0]+')')
  }
  for(const [name,peer] of n.peers)if(peer.group){
    assert(n.peers.has(peer.group))
    n.peers.set(name,{...n.peers.get(peer.group),...peer})
  }
  assert(n.ports.size>0,'Empty topology')
  return n
}

const seq=(a,b)=>a.seq-b.seq
export function filter(n,p,dir,...packet){
  if(!p[dir])return 'permit'
  const rules=n.acl.get(p[dir])
  assert(rules?.length,'Filter reference is unresolved')
  return rules.toSorted(seq).find(r=>r.test(...packet))?.action||'deny'
}
export function policyAccept(n,policy,prefix) {
  if(!policy)return true
  const [base,bits]=prefix.split('/')
  const actions=n.policies.get(policy)
  assert(actions?.length,'Missing policy')
  return actions.toSorted(seq).find(a=>{
    if(!a.prefix)return true
    const rules=n.prefix.get(a.prefix)
    assert(rules?.length,'Missing filter list')
    return rules.toSorted(seq).find(r=>contains(r.prefix,base)&&Number(bits)>=r.min&&Number(bits)<=r.max)?.action==='permit'
  })?.action==='permit'
}
export function connected(n,address,down='',vrf='default'){
  return [...n.ports.values()].find(p=>p.up&&p.routed&&p.vrf===vrf&&p.name!==down&&p.addresses.some(a=>contains(a,address)))
}
export function forward(n,dest,down='',learned=[],vrf='default'){
  if(!(isIP(dest)===4?n.v4:n.v6))return null
  const paths=[]
  for(const p of n.ports.values()) if(p.up&&p.routed&&p.name!==down&&p.vrf===vrf) {
    for(const prefix of p.addresses)if(contains(prefix,dest))paths.push({prefix,next:dest,name:p.name})
  }
  for(const route of [...n.routes,...learned])if(route.vrf===vrf&&contains(route.prefix,dest)){
    const link=connected(n,route.next,down,vrf)
    if(link)paths.push({...route,name:link.name})
  }
  return paths.sort((a,b)=>Number(b.prefix.split('/')[1])-Number(a.prefix.split('/')[1]))[0]||null
}
export function activePeers(n,down=''){
  return [...n.peers].filter(([k,v])=>isIP(k)&&v.asn&&(n.defaultIPv4||v.active)&&connected(n,k,down)).sort(([a],[b])=>a.localeCompare(b,'en',{numeric:true}))
}
export function originate(n,peer){
  return n.networks.filter(prefix=>{
    const [base,bits]=prefix.split('/')
    const origin=connected(n,base)
    return origin?.addresses.some(a=>a.split('/')[1]===bits&&contains(a,base))&&policyAccept(n,peer.out,prefix)
  }).sort()
}
export function ospfArea(n,area){
  return [...n.ports.values()].filter(p=>p.up&&p.routed).flatMap(p=>p.addresses.map(a=>a.split('/')[0])
    .filter(ip=>p.area!==undefined?String(p.area)===area:n.ospf.some(([base,mask,id])=>id===area&&(mask?wildcard(base,mask,ip):contains(base,ip))))).sort()
}
