// Independent, deterministic forwarding model for static routes and directly connected next hops.
import { isIP } from 'node:net'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
export const hash=data=>createHash('sha256').update(data).digest('hex')
const code=new Map()
export function address(ip) {
  if(code.has(ip))return code.get(ip)
  const family=isIP(ip)
  assert(family&& !ip.includes('%'),'Invalid lab address')
  const width=family===4?32:128
  let bits
  if(family===4) bits=ip.split('.').reduce((n,o)=>(n<<8n)+BigInt(o),0n)
  else {
    const [l,r]=ip.split('::'),a=l?l.split(':'):[],b=r?r.split(':'):[]
    const words=[...a,...Array(8-a.length-b.length).fill('0'),...b]
    bits=words.reduce((n,h)=>(n<<16n)+BigInt('0x'+h),0n)
  }
  const result={bits,width,key:bits.toString(16).padStart(width/4,'0')}
  code.set(ip,result)
  return result
}
export function cidr(ip,mask) {
  if(ip.includes('/'))return ip
  assert(mask&&isIP(mask)===4,'Missing dotted mask')
  const m=address(mask).bits.toString(2).padStart(32,'0')
  assert(/^1*0*$/.test(m),'Non-contiguous mask')
  return ip+'/'+m.replace(/0/g,'').length
}
function prefix(key) {
  const [raw,length]=key.split('/')
  const {width,bits}=address(raw),len=Number(length)
  assert(Number.isInteger(len)&&len>=0&&len<=width)
  const span=1n<<BigInt(width-len)
  const first=bits-bits%span
  return {first,last:first+span-1n,len,width,canonical:first.toString(16).padStart(width/4,'0')+'/'+len}
}
const match=(p,a)=>p.width===a.width&&a.bits>=p.first&&a.bits<=p.last
export function derive(net) {
  const links=net.ports.flatMap(p=>p.ips.map(ip=>({...prefix(ip),port:p.id,up:p.up,vrf:p.vrf,ip:address(ip.split('/')[0]).key})))
  const routes=net.routes.map(r=>{
    const block=prefix(r.prefix),next=address(r.next)
    assert.equal(block.first,address(r.prefix.split('/')[0]).bits,'Host bits in network prefix')
    const via=links.filter(l=>l.vrf===r.vrf&&match(l,next)&&l.ip!==next.key)
    assert.equal(via.length,1,'Static next hop must resolve to exactly one interface in its own VRF')
    return {...block,port:via[0].port,up:via[0].up,vrf:r.vrf,next:next.key,distance:r.distance}
  })
  return {links,routes}
}
export function inventory(net){
  const {links,routes}=derive(net)
  return {
    hostname:net.hostname,
    vrfs:[...net.vrfs].sort(),
    ports:net.ports.map(p=>[p.id,p.vrf,p.up,p.description]).sort(),
    addresses:links.map(l=>[l.port,l.vrf,l.ip,l.len]).sort(),
    statics:routes.map(r=>[r.vrf,r.canonical,r.next,r.distance,r.port]).sort()
  }
}

// Include first, last, middle and immediate neighbors of every source prefix.
// Apply the same probes across all tables, including the global table.
export function plan(net) {
  const {links,routes}=derive(net)
  const probes=new Map()
  for(const r of [...links,...routes]){
    for(const bits of [r.first-1n,r.first,(r.first+r.last)>>1n,r.last,r.last+1n]){
      if(bits>=0&&bits<(1n<<BigInt(r.width)))probes.set(r.width+'/'+bits,{bits,width:r.width})
    }
  }
  const ports=net.ports.filter(p=>p.id!=='lo'&&p.ips.length&&!p.id.startsWith('vlan')).map(p=>p.id).sort()
  if(net.ports.length===3)for(const id of ['A','B']) if(!ports.includes(id))ports.push(id)
  assert(ports.length>=2,'At least two physical links required')
  return {probes:[...probes.values()],tables:['global',...[...net.vrfs].sort()],
    outages:[[],...ports.map(id=>[id]),ports]}
}
function table(net,disabled,vrf) {
  const bank=new Map()
  const entries=[...net.links.map(r=>({...r,distance:0,next:'direct'})),...net.routes]
  for (const e of entries) {
    if(!e.up||disabled.includes(e.port)||e.vrf!==vrf)continue
    const group=e.width+'/'+e.len
    if(!bank.has(group))bank.set(group,{width:e.width,shift:BigInt(e.width-e.len),byAddress:new Map()})
    const {byAddress,shift}=bank.get(group)
    const key=e.first>>shift
    if(!byAddress.has(key)||e.distance<byAddress.get(key).distance) {
      byAddress.set(key,{prefix:e.canonical,distance:e.distance,paths:[]})
    }
    const record=byAddress.get(key)
    if(e.distance===record.distance)record.paths.push([e.port,e.next])
  }
  const groups=[...bank.values()].sort((a,b)=>Number(a.shift-b.shift))
  for(const g of groups)for(const r of g.byAddress.values())r.paths.sort()
  return probe=>{
    for(const g of groups){
      if(g.width!==probe.width)continue
      const entry=g.byAddress.get(probe.bits>>g.shift)
      if(entry)return entry
    }
    return null
  }
}
export function exercise(net,p){
  const facts=derive(net)
  const states=[]
  for(const down of p.outages)for(const vrf of p.tables) {
    const lookup=table(facts,down,vrf)
    const results=p.probes.map(lookup)
    states.push({
      vrf,down,inputs:results.length,forwarded:results.filter(Boolean).length,
      ecmp:results.filter(x=>x?.paths.length>1).length,
      backups:results.filter(x=>x?.distance===180).length,
      selected: new Set(results.filter(Boolean).map(x=>x.prefix)).size,
      digest:hash(JSON.stringify(results))
    })
  }
  return states
}
export function lookup(net,addressText,vrf='global',down=[]){
  return table(derive(net),down,vrf)(address(addressText))
}
