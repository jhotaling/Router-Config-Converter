// Expected facts are immutable. Assertions operate only on independently read native text.
import assert from 'node:assert/strict'
import { isIP } from 'node:net'
import { activePeers, connected, contains, filter, forward, originate, ospfArea, parse, policyAccept } from './network.mjs'
import { borderProbes, edgeProbes, expected, offered, spinePeers } from './baseline.mjs'
import { additionalExpected } from './additional.mjs'
import { publicExpected } from './holdouts.mjs'
import { extensionExpected } from './extensions.mjs'

function binding(n, name) {
  const p=n.ports.get(name)??n.ports.get(name.replace(/\.0$/,''))
  assert(p, 'Expected mapped interface '+name)
  return p
}
function portWith(n,name,address){
  const p=binding(n,name)
  assert(p.up&&p.routed&&p.addresses.includes(address),'Missing routed address '+address+' on '+name)
  return p
}
function staticProbe(n,id,portName,spareName){
  const simple=id==='S01'
  const e=expected[id],p=portWith(n,portName,e.wan)
  const dest=simple?'198.51.100.16':'192.168.2.10'
  const local=simple?'203.0.113.9':p.addresses[0].split('/')[0]
  const out=forward(n,dest),back=forward(n,local)
  const f={wan:p.addresses[0],prefix:out?.prefix,peer:out?.next,
    valid:out?.name===portName&&Boolean(back)&&connected(n,e.peer)===p,
    down:Boolean(forward(n,dest,portName))}
  assert.equal(n.routes.length,1)
  assert.equal(n.ports.size,simple?3:1)
  assert(!p.in&&!p.out)
  if(simple){
    const spare=binding(n,spareName)
    assert.equal(spare.addresses.length,0)
    assert(spare.routed)
    f.loop=portWith(n,'Loopback0',e.loop).addresses[0]
    f.spare=spare.up?'up':'down'
  } else {
    f.unrelated=Boolean(forward(n,'192.168.3.10'))
  }
  return f
}
function dualStack(n,name){
  const p=portWith(n,name,'192.0.2.5/30')
  portWith(n,name,'2001:db8:10::1/64')
  assert.equal(n.ports.size,1)
  assert(!p.in&&!p.out)
  const destinations=['198.51.100.10','2001:db8:20::10']
  return {pairedRoutes:n.routes.map(r=>r.prefix+' via '+r.next).sort(),
    valid:destinations.map(d=>{
      const r=forward(n,d)
      const ret=p.addresses.map(a=>a.split('/')[0]).find(a=>isIP(a)===isIP(d))
      return r?.name===p.name&&forward(n,ret)?.name===p.name&&!forward(n,d,p.name)
    }),
    outside:['198.51.101.10','2001:db8:21::10'].map(d=>Boolean(forward(n,d)))}
}
function edge(n,wan,lan){
  const transit=portWith(n,wan,'192.0.2.1/30'),customer=portWith(n,lan,'198.51.100.1/24')
  assert.equal(n.ports.size,3)
  assert.equal(n.routes.length,0)
  const sessions=activePeers(n)
  assert.equal(sessions.length,1)
  const [[ip,peer]]=sessions
  assert.equal(ip,'192.0.2.2')
  assert.equal(connected(n,ip),transit)
  assert(customer.in&&!customer.out&&!transit.in&&!transit.out)
  assert(n.networks.includes('10.20.0.1/32')&&n.networks.includes('198.51.100.0/24'))
  const accepted=offered.filter(prefix=>policyAccept(n,peer.in,prefix))
  const advertised=originate(n,peer)
  const learned=accepted.map(prefix=>({prefix,next:ip,vrf:'default'}))
  const client='198.51.100.20'
  function probe([protocol,destination,port],routes){
    if(filter(n,customer,'in',protocol,client,destination,port)==='deny') return 'denied-in'
    const path=forward(n,destination,'',routes)
    if(!path)return 'no-route'
    if(path.name!==wan||path.next!==ip)return 'wrong-next-hop'
    if(filter(n,transit,'out',protocol,client,destination,port)==='deny')return 'denied-out'
    if(!advertised.some(prefix=>contains(prefix,client)))return 'peer-lacks-return'
    if(filter(n,transit,'in',protocol,destination,client,50000)==='deny')return 'denied-return'
    if(forward(n,client,'',routes)?.name!==lan)return 'wrong-return-route'
    if(filter(n,customer,'out',protocol,destination,client,50000)==='deny')return 'denied-return'
    return 'delivered'
  }
  return {local:n.local,peer:peer.asn,routerID:n.routerID,accepted,advertised,
    loopLocal:connected(n,'10.20.0.1')?.name==='Loopback0',
    flows:edgeProbes.map(p=>probe(p,learned)),
    afterWithdrawal:probe(edgeProbes[0],learned.filter(r=>r.prefix!=='203.0.113.0/24'))}
}
function border(n,names,subset){
  const [outside,inside1,inside2,spare]=names
  const edge=portWith(n,outside,'10.12.11.2/24')
  portWith(n,inside1,'2.12.11.1/24')
  portWith(n,inside2,'2.12.12.1/24')
  portWith(n,'Loopback0','2.1.1.1/32')
  assert.equal(n.ports.size,5)
  assert(n.v4&&edge.in&&edge.out&&edge.in!==edge.out)
  const f={flows:borderProbes.map(p=>filter(n,edge,...p)),spare:binding(n,spare).up?'up':'down'}
  if(subset)return f
  const peers=[...n.peers].filter(([name])=>isIP(name))
  assert.equal(n.ospfID,'2.1.1.1')
  return {...f,ospfArea1:ospfArea(n,'1'),redistribute:n.redistribute,
    peers:peers.map(([name,p])=>[name,p.asn]),updateSources:peers.map(([,p])=>p.source),
    summaryOnly:n.summaryOnly,activeMultipath:n.maxPaths}
}
function spine(n,names,variant){
  assert.equal(n.ports.size,7)
  assert(n.v4)
  const peers=activePeers(n)
  assert.equal(peers.length,5)
  const advertisements=peers.map(([,p])=>originate(n,p))
  for(const prefixes of advertisements)assert.deepEqual(prefixes,expected.L03.advertised)
  for(const [i,[ip]] of spinePeers.entries()){
    const p=portWith(n,names[i],ip.replace(/\.2$/,'.1/24'))
    assert.equal(connected(n,ip),p)
    assert.equal(forward(n,ip)?.name,p.name)
    assert(!p.in&&!p.out)
    const retained=activePeers(n,p.name)
    assert(!retained.some(([k])=>k===ip))
    assert.equal(retained.length,4)
  }
  const f={local:n.local,routerID:n.routerID,peers:peers.map(([ip,peer])=>[ip,peer.asn]),
    advertised:advertisements[0],extended:peers.filter(([,p])=>p.extended).length,limit:n.maxPaths,
    reachablePeers:peers.length,afterLinkFailure:activePeers(n,names[0]).length}
  if(!variant){
    // Bound only, conditional on receiving equally eligible paths. Does not assert
    // cross-AS multipath eligibility on either implementation.
    assert.equal(Math.min(peers.length,n.maxPaths),4)
  }
  return f
}
function evc(n,id,name){
  function reply(stack,up=true){
    const svc=n.services.find(x=>x.port===name&&x.tags.join('/')===stack)
    if(!svc||!up||!binding(n,name).up)return null
    const bdi=binding(n,'BDI'+svc.bd)
    if(!bdi.up||svc.pop!==svc.tags.length)return null
    return {egress:svc.tags.slice(0,svc.pop).join('/'),ip:bdi.addresses[0].split('/')[0]}
  }
  const e=expected[id]
  return {wire:e.wire.map(s=>reply(s)?.egress),gateways:e.wire.map(s=>reply(s)?.ip),
    domains:n.services.map(x=>x.bd),nonmatching:e.nonmatching.filter(s=>!reply(s)),down:Boolean(reply(e.wire[0],false)),required:e.required}
}

function vrfProbe(n,names,dialect){
  const vrfs=['BLUE','GREEN'],remote='203.0.113.7'
  assert.equal(n.ports.size,2)
  assert.equal(n.routes.length,3)
  assert.deepEqual(n.vrfs,new Set(vrfs))
  if(dialect==='eos')assert.deepEqual(n.enabledVrfs,n.vrfs)
  const links=vrfs.map((v,i)=>{
    const p=portWith(n,names[i],'192.0.2.1/29')
    assert.equal(p.vrf,v)
    const r=forward(n,remote,'',[],v)
    assert.equal(r?.name,p.name)
    return p
  })
  return {next:vrfs.map(v=>forward(n,remote,'',[],v)?.next),
    blueOnly:vrfs.map(v=>Boolean(forward(n,'198.51.100.9','',[],v))),
    afterBlueDown:vrfs.map(v=>Boolean(forward(n,remote,links[0].name,[],v))),
    global:Boolean(forward(n,remote))}
}
function bundleProbe(n,names,dialect){
  if(dialect==='nxos')assert(n.features.has('lacp')&&n.features.has('interface-vlan'))
  const agg=binding(n,'Port-Channel7')
  const members=names.map(name=>binding(n,name)).filter(p=>p.bundle===7)
  assert.equal(agg.mode,'trunk')
  assert.deepEqual([...agg.allowed].sort((a,b)=>a-b),[10,20])
  assert.equal(agg.native,10)
  assert.deepEqual(n.vlans,new Set([10,20]))
  for(const p of members){
    if(p.allowed)assert.deepEqual(p.allowed,agg.allowed)
    if(p.mode)assert.equal(p.mode,agg.mode)
    if(p.native)assert.equal(p.native,agg.native)
  }
  function gateway(tag,failed=[]){
    const vlan=tag??agg.native
    if(!agg.up||!agg.allowed.includes(vlan)||!n.vlans.has(vlan)||
       !members.some(p=>p.up&&p.lacp==='active'&&!failed.includes(p.name)))return null
    const svi=binding(n,'Vlan'+vlan)
    return svi.up?svi.addresses[0]:null
  }
  for(const name of names)assert.equal(gateway(20,[name]),'198.51.100.1/24')
  return {members:members.length,active:members.filter(p=>p.lacp==='active'&&p.up).length,
    untagged:gateway(),tag20:gateway(20),tag30:gateway(30),
    afterOneFailure:Boolean(gateway(20,names.slice(0,1))),afterBothFailures:Boolean(gateway(20,names))}
}
function routeProbe(n,names){
  portWith(n,names[0],'192.0.2.1/30')
  portWith(n,names[1],'198.51.100.1/24')
  assert.equal(n.routerID,'192.0.2.1')
  const peers=activePeers(n)
  assert.equal(peers.length,1)
  const [[ip,peer]]=peers
  assert(peer.in&&peer.out)
  const accepted=offered.filter(prefix=>policyAccept(n,peer.in,prefix))
  const learned=accepted.map(prefix=>({prefix,next:ip,vrf:'default'}))
  const dest='203.0.113.42'
  return {local:n.local,peer:peer.asn,accepted,advertised:originate(n,peer),
    via:forward(n,dest,'',learned)?.next,withdrawn:Boolean(forward(n,dest,'',learned.filter(r=>r.prefix!==offered[0])))}
}
function ospfProbe(n,names){
  assert.equal(n.ospfID,'192.0.2.1')
  const ports=names.map(name=>binding(n,name))
  const adjacent=(p,down)=>p.up&&p.routed&&p.area!==undefined&&p.name!==down&&!p.passive
  return {areas:ports.map(p=>p.area),activeTransit:adjacent(ports[0]),
    passiveLan:ports[1].up&&ports[1].routed&&ports[1].passive===true,
    prefixes:ports.flatMap(p=>p.addresses),neighborsAfterFailure:ports.filter(p=>adjacent(p,ports[0].name)).length}
}
function publicProbe(key,n,names,dialect){
  const e=publicExpected[key]
  function loop(){
    const l=[...n.ports.values()].find(p=>/^lo/i.test(p.name))
    assert(l.up&&l.routed)
    return l.addresses[0]
  }
  if(e.wan){
    const dest=e.prefix.split('/')[1]==='24'?'192.168.2.99':e.prefix.split('/')[0]
    const link=portWith(n,names[0],e.wan)
    const r=forward(n,dest)
    assert.equal(r?.name,link.name)
    assert.equal(n.routes.length,1)
    const f={wan:link.addresses[0],prefix:r.prefix,next:r.next,unrelated:Boolean(forward(n,'192.0.2.90')),afterLoss:Boolean(forward(n,dest,link.name))}
    if(e.loop)f.loop=loop()
    return f
  }
  const peers=activePeers(n)
  assert.equal(peers.length,e.peers?.length??1)
  const [[ip,peer]]=peers
  assert.equal(connected(n,ip).name,names[0])
  const afterLoss=activePeers(n,names[0]).length
  if(key==='PUB-XE'){
    const localLinks=names.map(name=>binding(n,name).addresses[0])
    assert.equal(forward(n,'172.17.0.2')?.name,names[1])
    assert.equal(forward(n,ip)?.name,names[0])
    return {local:n.local,peer:[ip,peer.asn],localLinks,afterLoss,advertised:originate(n,peer)}
  }
  if(key==='PUB-FRR'){
    // In traditional FRR 10, absence of eBGP policy blocks both directions.
    const check=dir=>!peer[dir]&&dialect==='frr'?false:policyAccept(n,peer[dir],'203.0.113.0/24')
    return {local:n.local,peer:[ip,peer.asn],loop:loop(),afterLoss,importAllowed:check('in'),exportAllowed:check('out')}
  }
  for(const [i,[addr,p]] of peers.entries()){
    assert.equal(connected(n,addr).name,names[i])
    assert.deepEqual(originate(n,p),e.advertised)
  }
  return {local:n.local,routerID:n.routerID,peers:peers.map(([addr,p])=>[addr,p.asn]),advertised:originate(n,peer),
    afterEachLoss:names.map(name=>activePeers(n,name).length)}
}
function publicAcl(n,names) {
  portWith(n,'Loopback0','2.1.1.2/32')
  const links=names.map((name,i)=>portWith(n,name,'2.128.'+i+'.1/24'))
  assert(links[0].in&&links[0].in===links[1].in)
  assert.equal(n.acl.get(links[0].in).length,3)
  function probes(i){
    const dest='2.128.'+(1-i)+'.17'
    assert.equal(forward(n,dest)?.name,names[1-i])
    return [['icmp','2.128.'+i+'.17'],['tcp','2.128.255.255'],['icmp','2.129.0.0'],['udp','192.0.2.20']]
      .map(([p,src])=>filter(n,links[i],'in',p,src,dest,80))
  }
  return {forward:probes(0),reverse:probes(1),unmatched:filter(n,links[0],'in','icmp','1.1.1.1','2.128.1.17',0)}
}
function coreProbe(n,names){
  const {summaryOnly,...facts}=border(n,names,false)
  assert.equal(summaryOnly,undefined)
  // Fixed isolated peers in area 1 announce their own loopbacks over separate links.
  const neighbor=(i,failed)=>{
    const p=binding(n,names[1+i])
    const peerIP='2.12.'+(11+i)+'.2'
    const [router,asn]=facts.peers[i]
    const neighbor=n.peers.get(router)
    const link=connected(n,peerIP,failed)
    const advertised=[{prefix:router+'/32',next:peerIP,vrf:'default'}]
    return Boolean(p.name!==failed&&p===link&&facts.ospfArea1.includes(p.addresses[0].split('/')[0])
      &&!p.passive&&n.local===asn&&binding(n,neighbor.source).up&&(n.defaultIPv4||neighbor.active)
      &&forward(n,router,failed,advertised)?.name===p.name)
  }
  return {...facts,adjacent:[0,1].map(i=>neighbor(i)),afterInsideOneLoss:[0,1].map(i=>neighbor(i,names[1]))}
}
function equalProbe(n,names){
  const f=spine(n,names,true)
  // Identical import attributes, AS_PATH 65001 and one distinct connected next hop per peer.
  const eligiblePathCounts=[0,1,2].map(count=>activePeers(n)
    .filter(([ip,p])=>p.asn===65001&&!names.slice(0,count).includes(connected(n,ip).name)
      &&policyAccept(n,p.in,'203.0.113.0/24')).length)
  return {...f,eligiblePathCounts,installedPathCounts:eligiblePathCounts.map(c=>Math.min(c,n.maxPaths??1))}
}
function originalReference(key) {
  if(extensionExpected[key])return extensionExpected[key]
  if(publicExpected[key])return publicExpected[key]
  if(additionalExpected[key.split('-')[0]])return additionalExpected[key.split('-')[0]]
  const id=key.slice(0,3)
  if(key==='L02-ACL')return {flows:expected.L02.flows,spare:expected.L02.spare}
  if(key==='L03-BGP'||key==='L03-BASE')return {...expected.L03,extended:key==='L03-BASE'?0:5,limit:null}
  return expected[id]
}
// Extend the immutable fixture expectations with a same-prefix competition test.
// Independently fixed priority 110 represents a competing route from another protocol.
const eosSources=new Set(['L03','L03-BGP','L03-BASE','L03-EQUAL','PUB-EOS','BGP-EF'])
const iosOrFrrSources=new Set(['C01','L02','L02-CORE','PUB-XE','PUB-FRR','BGP-FE','BGP-FE-LINUX'])
export function reference(key){
  const base=originalReference(key)
  if(eosSources.has(key))return {...base,distance:{values:[200,200,200],winners:['alternate','alternate','alternate']}}
  if(iosOrFrrSources.has(key))return {...base,distance:{values:[20,200,200],winners:['bgp','alternate','alternate']}}
  return base
}
export function distanceCompetition(n){
  assert(n.local,'Distance probes require a BGP process')
  const values=n.bgpDistances
  return {values,winners:values.map(value=>value<110?'bgp':value===110?'tie':'alternate')}
}
export function evaluate(key,txt,dialect,names){
  const n=parse(txt,dialect)
  const id=key.slice(0,3)
  let facts
  if(id==='PUB')facts=key==='PUB-ACL'?publicAcl(n,names):publicProbe(key,n,names,dialect)
  if(id==='VRF')facts=vrfProbe(n,names,dialect)
  if(id==='LAG')facts=bundleProbe(n,names,dialect)
  if(id==='BGP')facts=routeProbe(n,names)
  if(id==='OSP')facts=ospfProbe(n,names)
  if(id==='S01'||id==='L01')facts=staticProbe(n,id,...names)
  if(id==='S02')facts=dualStack(n,names[0])
  if(id==='C01')facts=edge(n,...names)
  if(id==='L02')facts=key==='L02-CORE'?coreProbe(n,names):border(n,names,key==='L02-ACL')
  if(id==='L03')facts=key==='L03-EQUAL'?equalProbe(n,names):spine(n,names,key.includes('-'))
  if(id==='C02'||id==='N01')facts=evc(n,id,names[0])
  assert(facts)
  if(n.local)facts.distance=distanceCompetition(n)
  return {facts,unmodeledLines:n.ignored}
}
