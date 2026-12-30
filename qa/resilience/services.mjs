import assert from 'node:assert/strict'
import {parse,activePeers,filter,forward} from '../behavior/network.mjs'

// Interpret non-routing policy values independently of the application. The previous
// tester's ACL reader is reused for packet matching. Only these profiles are in scope.
function peerState(t,text,side) {
  const attrs=new Map(),passive=new Set(),commands=[]
  let port,term
  for(const line of text.split(/\r?\n/)){
    const s=line.trim()
    if(s.startsWith('interface '))port=s.slice(10)
    if(s.startsWith('route-map '))term=s.slice(10)
    if(s==='ip ospf passive'){passive.add(port);continue}
    if(s==='router ospf'){commands.push('router ospf 1');continue}
    if(s.startsWith('ospf router-id ')){commands.push(s.slice(5));continue}
    if(/^set (?:local-preference|metric) \d+$/.test(s)){
      assert(term&&!attrs.has(term))
      attrs.set(term,s.slice(4));continue
    }
    commands.push(line)
  }
  const n=parse(commands.join('\n'),side==='left'?t.source:t.target)
  assert.deepEqual(n.bgpDistances,[20,200,200],'External/internal/local BGP priority changed')
  for(const p of passive)n.ports.get(p).passive=true
  return {n,attrs}
}
function exact(n,attrs,policy){
  const terms=n.policies.get(policy)
  const first=terms[0]
  assert.equal(first.seq,10)
  assert.equal(first.action,'permit')
  if(terms.length===2)assert(terms[1].action==='deny'&&terms[1].seq===100&&!terms[1].prefix)
  else assert.equal(terms.length,1)
  const rules=n.prefix.get(first.prefix)
  const set=new Set()
  for(const r of rules){
    assert(r.min===24&&r.max===24&&r.action==='permit'&&r.prefix.endsWith('/24'),'Exact /24 required')
    set.add(r.prefix)
  }
  assert.equal(set.size,rules.length)
  const attr=attrs.get(policy+' permit 10')
  assert(attr)
  return {attr,set}
}
export function routingPolicy(t,text,side) {
  const {n,attrs}=peerState(t,text,side)
  const names=t[side]
  const edge=t.id==='X04'
  const partners=edge?1:4,count=edge?160:64
  const peers=activePeers(n)
  assert.equal(peers.length,partners)
  assert.equal(n.local,edge?65010:65060)
  assert.equal(n.routerID,edge?'10.255.0.4':'10.255.0.6')
  assert.equal(attrs.size,partners*2)
  assert.equal(n.prefix.size,partners*2)
  assert.equal(n.policies.size,partners*2)
  assert.equal(n.networks.length,count*partners)
  assert.deepEqual(n.networks.toSorted(),n.routes.map(r=>r.prefix).sort())
  const result={peerFacts:[],imports:0,exports:0,denied:0}
  for(const [i,[ip,p]] of peers.entries()){
    assert.equal(ip,'192.0.2.'+(2+4*i))
    assert.equal(p.asn,edge?65020:65101+i)
    assert.equal(forward(n,ip)?.name,names[i])
    assert.equal(activePeers(n,names[i]).length,partners-1)
    const imp=exact(n,attrs,p.in),exp=exact(n,attrs,p.out)
    assert.equal(imp.attr,'local-preference '+(edge?220:200-i*10))
    assert.equal(exp.attr,'metric '+(edge?30:30+5*i))
    assert.equal(imp.set.size,count)
    assert.equal(exp.set.size,count)
    for(let j=0;j<count;j++){
      const recv='10.'+(edge?120:170+i)+'.'+j+'.0'
      const send='10.'+(edge?100:150+i)+'.'+j+'.0'
      assert(imp.set.has(recv+'/24'))
      assert(exp.set.has(send+'/24'))
      assert(n.networks.includes(send+'/24'))
      const dest=send.replace(/\.0$/,'.42')
      assert.equal(forward(n,dest)?.name,names[partners])
      assert.equal(forward(n,dest,names[partners]),null)
      assert(!exp.set.has(recv+'/24')&&!imp.set.has(send+'/24'))
      assert(!imp.set.has(recv+'/25')&&!exp.set.has(send+'/25'))
      result.imports++;result.exports++;result.denied+=4
    }
    result.peerFacts.push([ip,p.asn,imp.attr,exp.attr])
  }
  if(!edge){
    assert.equal(n.ospfID,n.routerID)
    const enabled=names.filter(name=>n.ports.get(name).area===0)
    assert.deepEqual(enabled,names.slice(5))
    const adjacent=enabled.filter(name=>!n.ports.get(name).passive)
    assert.deepEqual(adjacent,names.slice(5,7))
    result.ospf={active:adjacent.length,passive:enabled.length-adjacent.length}
    return result
  }
  const inbound=n.ports.get(names[1])
  assert.equal(inbound.in,'BRANCH-IN')
  assert.equal(n.acl.get(inbound.in).length,481)
  assert(!inbound.out&&!n.ports.get(names[0]).in&&!n.ports.get(names[0]).out)
  result.acl={permit:0,deny:0}
  for(let j=0;j<160;j++){
    const src='10.100.'+j+'.31',dest='10.120.'+j+'.'
    for(const [proto,host,port,action] of [
      ['tcp',dest+'10',443,'permit'],['udp',dest+'11',123,'permit'],
      ['tcp',dest+'10',80,'deny'],['udp',dest+'10',443,'deny'],
      ['tcp','10.120.'+((j+1)%160)+'.10',443,'deny'],['icmp','192.0.2.2',0,'permit']
    ]){
      const verdict=filter(n,inbound,'in',proto,src,host,port)
      assert.equal(verdict,action,'ACL mismatch in branch '+j)
      result.acl[verdict]++
    }
  }
  return result
}
export function campus(n) {
  assert.equal(n.vlans.size,100)
  const byId=new Map(n.ports.map(p=>[p.id,p]))
  const tenants=['RESEARCH','OPERATIONS','TRAINING','VOICE']
  const stats={trunks:0,permitted:0,denied:0,activeAfterLegLoss:0,downAfterBoth:0}
  for(const [index,v] of tenants.entries()){
    const base=(index+1)*100
    const bundle=byId.get('port-channel'+(base/10))
    const members=n.ports.filter(p=>p.member===base/10)
    assert.deepEqual(members.map(p=>p.id).sort(),['P'+(index*2+1),'P'+(index*2+2)])
    for(const p of [bundle,...members]){
      assert(p.up&&p.mode==='trunk')
      assert.equal(p.native,base)
      assert.deepEqual(p.allowed,[base,base+24])
      stats.trunks++
    }
    assert.equal(n.vlans.get(base),v+'-PARK')
    const access=byId.get('P'+(9+index))
    assert(access.up&&access.mode==='access'&&access.access===base+1)
    function admitted(tag,failed){
      const id=tag??bundle.native
      return bundle.up&&members.some(m=>m.up&&!failed.includes(m.id))&&
        id>=bundle.allowed[0]&&id<=bundle.allowed[1]&&n.vlans.has(id)
    }
    for(const id of n.vlans.keys()){
      const allow=admitted(id,[])
      assert.equal(allow,id>=base&&id<=base+24)
      stats[allow?'permitted':'denied']++
    }
    assert(admitted(null,[])&&!byId.has('vlan'+base))
    for(let offset=1;offset<=24;offset++){
      const id=base+offset
      const svi=byId.get('vlan'+id)
      assert(svi.up&&svi.vrf===v)
      assert.equal(n.vlans.get(id),v+'-FLOOR-'+offset)
      assert(svi.ips.includes('10.'+(40+index)+'.'+offset+'.1/24'))
      assert(svi.ips.includes('2001:db8:400'+(index+1)+':'+offset.toString(16)+'::1/64'))
      for(const m of members){assert(admitted(id,[m.id]));stats.activeAfterLegLoss++}
      assert(!admitted(id,members.map(m=>m.id)))
      stats.downAfterBoth++
    }
  }
  return stats
}
