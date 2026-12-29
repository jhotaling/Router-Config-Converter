// Small independent reader for the exact expected native forms in cases.mjs.
// It intentionally has no dependencies on RouteShift's parsers or audit fields.
import assert from 'node:assert/strict'
import { isIP } from 'node:net'

function prefix(token, mask) {
  let [ip, len] = token.split('/')
  assert.ok(isIP(ip), 'Invalid IP '+ip)
  if (!len) {
    assert.equal(isIP(mask),4,'Missing IPv4 mask for '+ip)
    const bits=mask.split('.').map(n=>(+n).toString(2).padStart(8,'0')).join('')
    assert.match(bits,/^1*0*$/,'Noncontiguous mask')
    len = bits.replace(/0+$/,'').length
  }
  assert.ok(/^\d+$/.test(String(len)) && +len <= (isIP(ip)===4 ? 32 : 128))
  return ip.toLowerCase()+'/'+len
}

function read(candidate,os){
  let active, host, asn
  const ports=new Map(), routes=[], peers=[], networks=[]
  const port=name=>{
    const key=name.toLowerCase()
    if(!ports.has(key)) ports.set(key,{addresses:[],down:false,description:'',stanza:[]})
    return ports.get(key)
  }
  const lines=candidate.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
  for(const line of lines){
    let m
    if(os==='junos'){
      assert.match(line,/^set /,'Expected native Junos set format')
      if((m=line.match(/^set system host-name (.+)$/))) host=m[1]
      if((m=line.match(/^set interfaces (\S+) (.*)$/))){
        const p=port(m[1]), tail=m[2]
        if((m=tail.match(/^(?:unit \d+ )?family (inet6?) address (\S+)$/))){
          assert.equal(isIP(m[2].split('/')[0]),m[1]==='inet'?4:6)
          p.addresses.push(prefix(m[2]))
        }
        if((m=tail.match(/^(?:unit \d+ )?description "?([^"]+)"?$/))) p.description=m[1]
        if(/^(?:unit \d+ )?disable$/.test(tail))p.down=true
      }
      if((m=line.match(/^set routing-options (rib inet6\.0 )?static route (\S+) next-hop (\S+)$/))){
        assert.equal(isIP(m[3]),m[1]?6:4)
        routes.push([prefix(m[2]),m[3]])
      }
      continue
    }
    if((m=line.match(/^hostname (.+)$/)))host=m[1]
    if((m=line.match(/^interface (\S+)$/i)))active=port(m[1])
    if((m=line.match(/^router bgp (\d+)/)))asn=Number(m[1])
    if((m=line.match(/^neighbor (\S+) remote-as (\d+)$/)))peers.push([m[1],+m[2]])
    if((m=line.match(/^network (\S+)(?: mask (\S+))?$/)))networks.push(prefix(m[1],m[2]))
    if((m=line.match(/^(ip|ipv6) route (.+)$/))){
      const tokens=m[2].split(/\s+/)
      const hop=tokens.at(-1)
      assert.equal(isIP(hop),m[1]==='ip'?4:6,'Bad family or next hop')
      assert.equal(tokens.length,os==='iosxe' && m[1]==='ip'?3:2,'Unexpected target route syntax')
      routes.push([prefix(tokens[0],tokens[1]),hop])
    }
    if(!active)continue
    active.stanza.push(line)
    if((m=line.match(/^(ip|ipv6) address (\S+)(?: (\S+))?$/))){
      assert.equal(isIP(m[2].split('/')[0]),m[1]==='ip'?4:6)
      assert.equal(Boolean(m[3]),m[1]==='ip' && os==='iosxe','Unexpected native address form')
      active.addresses.push(prefix(m[2],m[3]))
    }
    if((m=line.match(/^description (.+)$/)))active.description=m[1]
    if(line==='shutdown'||line==='no shutdown')active.down=line==='shutdown'
    if(/^(?:!|exit|end|router |ip route |ipv6 route )/.test(line)) active=undefined
  }
  return {ports,routes,lines,host,asn,peers,networks}
}

export function inspect(entry,candidate){
  const actual=read(candidate,entry.dst), e=entry.facts
  assert.ok(candidate.trim(),'Empty candidate')
  if(e.host)assert.equal(actual.host,e.host)
  if(entry.dst==='eos')assert.ok(actual.lines.includes('ip routing'),'Missing global IPv4 forwarding')
  for(const [name,ips,down,desc] of e.ports){
    const key=name==='loop' ? ({junos:'lo0',frr:'lo'}[entry.dst]??'loopback0') : name.toLowerCase()
    const p=actual.ports.get(key)
    assert.ok(p,'Missing target interface '+key)
    assert.deepEqual(p.addresses.sort(),[...ips].sort(),'Wrong host prefix on '+key)
    assert.equal(p.down,down,'Wrong shutdown state on '+key)
    if(desc)assert.equal(p.description,desc,'Wrong description on '+key)
    if(['eos','nxos'].includes(entry.dst)&&key.startsWith('ethernet')){
      assert.ok(p.stanza.includes('no switchport'),'Missing routed mode on '+key)
      if(entry.dst==='nxos'&&!down)assert.ok(p.stanza.includes('no shutdown'),'NX-OS port activation not explicit on '+key)
    }
  }
  assert.deepEqual(actual.routes.sort(),[...e.routes].sort(),'Route set changed')
  if(e.asn)assert.equal(actual.asn,e.asn)
  if(e.peers)assert.deepEqual(actual.peers.sort(),[...e.peers].sort(),'Peer list changed')
  if(e.networks)assert.deepEqual(actual.networks.sort(),[...e.networks].sort(),'Originations changed')
  if(entry.id==='H-FRR'||entry.id==='H-FRR-datacenter'){
    const filters=actual.lines.filter(line=>line.startsWith('neighbor 10.1.1.5 route-map '))
    if(entry.id==='H-FRR-datacenter')assert.equal(filters.length,0,'Added filtering under datacenter defaults')
    else{
      for(const dir of ['in','out']){
        const filter=filters.find(line=>line.endsWith(' '+dir))
        assert.ok(filter,'Missing conservative traditional eBGP policy for '+dir)
        assert.ok(actual.lines.some(line=>line.startsWith('route-map '+filter.split(' ')[3]+' deny ')))
      }
    }
  }
  if(e.multipath){
    assert.match(candidate,/maximum-paths (?:ebgp )?4\b/)
    for(const [peer] of e.peers)assert.ok(actual.lines.includes('neighbor '+peer+' send-community extended'),'Extended community setting lost')
  }
  if(e.aclName){
    for(const p of ['ethernet1','ethernet2'])assert.ok(actual.ports.get(p).stanza.includes('ip access-group '+e.aclName+' in'))
    const rules=actual.lines.filter(l=>/^(?:\d+ )?(?:permit|deny) (?:ip|icmp) /.test(l)).map(line=>line.replace(/^\d+ /,''))
    assert.deepEqual(rules.map(line=>line.split(' ').slice(0,2).join(' ')),e.orderedActions)
    assert.match(rules[0],/^permit ip 2\.128\.0\.0(?:\/16| 0\.0\.255\.255) any$/)
    assert.equal(rules[1],'deny ip any any')
    assert.equal(rules[2],'permit icmp any any')
  }
  if(e.acl){
    assert.ok(actual.ports.get('ethernet2').stanza.includes('ip access-group CLIENT-IN in'),'LAN ACL attachment lost')
    const rules=actual.lines.filter(l=>/^(?:\d+ )?(?:permit|deny) (?:ip|tcp) /.test(l))
    assert.equal(rules.length,3)
    assert.match(rules[0],/permit tcp 198\.51\.100\.0(?:\/24| 0\.0\.0\.255) (?:host )?203\.0\.113\.10(?:\/32| 0\.0\.0\.0)? eq (?:443|https)$/)
    assert.match(rules[1],/deny ip 198\.51\.100\.0(?:\/24| 0\.0\.0\.255) 203\.0\.113\.0(?:\/24| 0\.0\.0\.255)$/)
    assert.match(rules[2],/permit ip any any$/)
    for(const [suffix,dir,policy,network] of [['IN','in','FROM-TRANSIT','203.0.113.0/24'],['OUT','out','TO-TRANSIT','198.51.100.0/24']]){
      assert.ok(actual.lines.includes('neighbor 192.0.2.2 route-map TRANSIT-'+suffix+' '+dir))
      assert.ok(actual.lines.includes('route-map TRANSIT-'+suffix+' permit 10'))
      assert.ok(actual.lines.includes('match ip address prefix-list '+policy))
      assert.ok(actual.lines.some((l,i)=>l.startsWith('ip prefix-list '+policy) &&
        (l.endsWith(' permit '+network)||actual.lines[i+1]?.endsWith('permit '+network))))
    }
  }
  return {hostname:actual.host,ports:[...actual.ports].map(([name,p])=>[name,p.addresses,p.down]),routes:actual.routes,peers:actual.peers,networks:actual.networks}
}
