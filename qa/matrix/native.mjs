// A deliberately small reader for the long routed fixtures only. It never
// imports a production parser or reads the converter's intermediate model.
import assert from 'node:assert/strict'
import { isIP } from 'node:net'

const targetPorts={
  'ASR-920-24SZ-IM':[/^GigabitEthernet0\/0\/(\d+)$/,0,23],
  'ISR 4331':[/^GigabitEthernet0\/0\/(\d+)$/,0,2],
  '7020SR-24C2':[/^Ethernet(\d+)$/,1,24],
  vEOS:[/^Ethernet(\d+)$/,1,32],
  IOSv:[/^GigabitEthernet0\/(\d+)$/,0,15],
  vMX:[/^ge-0\/0\/(\d+)$/,0,9],
  'N9K-C93180YC-EX':[/^Ethernet1\/(\d+)$/,1,48],
  Linux:[/^eth(\d+)$/,0,31]
}
export function checkInventory(model, mappings) {
  const [pattern,min,max]=targetPorts[model]
  for(const {source,target} of mappings){
    if(/^(lo|loopback)\d*$/i.test(source)){
      const name=({vMX:'lo0',Linux:'lo'})[model]??'loopback0'
      assert.equal(target.toLowerCase(),name,'Unexpected loopback name on '+model)
    }else{
      const n=pattern.exec(target)?.[1]
      assert.ok(n!==undefined && Number(n)>=min && Number(n)<=max,'Invalid '+model+' target port '+target)
    }
  }
}

function network(words,family,cisco) {
  const token=words.shift()
  assert.equal(isIP(token.split('/')[0]),family,'Incorrect native prefix family')
  if(!cisco||family===6){
    assert.match(token,/\/\d+$/,'Expected CIDR notation')
    return token
  }
  const mask=words.shift()
  assert.equal(isIP(mask),4,'Missing Cisco mask')
  const bits=mask.split('.').map(n=>Number(n).toString(2).padStart(8,'0')).join('')
  assert.match(bits,/^1*0*$/,'Invalid Cisco mask')
  return token+'/'+bits.replaceAll('0','').length
}

export function nativeFacts(candidate,os,id) {
  const ports=new Map(),routes=[],vrfs=new Set()
  const cisco=os==='ios'||os==='iosxe'
  let hostname,context,active
  function port(name){
    if(!ports.has(name))ports.set(name,{
      name,kind:/^(lo|loopback)\d*$/i.test(name)?'loopback':'physical',
      addresses:[],shutdown:false
    })
    return ports.get(name)
  }
  for(const command of candidate.trim().split('\n')){
    const line=command.trim()
    let m
    if(os==='junos'){
      assert.ok(line.startsWith('set '),'Non-set Junos command')
      if((m=/^set system host-name (.+)$/.exec(line)))hostname=m[1]
      if((m=/^set routing-instances (\S+) instance-type virtual-router$/.exec(line)))vrfs.add(m[1])
      if((m=/^set routing-instances (\S+) interface (\S+)\.0$/.exec(line)))port(m[2]).vrf=m[1]
      if((m=/^set interfaces (\S+) (?:unit 0 )?(.+)$/.exec(line))){
        const p=port(m[1]),rest=m[2]
        if(rest==='disable')p.shutdown=true
        if((m=/^description "?([^"]+)"?$/.exec(rest)))p.description=m[1]
        if((m=/^family (inet6?) address (\S+)$/.exec(rest)))p.addresses.push(network([m[2]],m[1]==='inet'?4:6,false))
      }
      if(line.includes(' static route ')){
        m=/^set (?:routing-instances (\S+) )?routing-options (?:rib (\S+) )?static route (\S+) (next-hop|qualified-next-hop) (\S+)(?: preference (\d+))?$/.exec(line)
        assert.ok(m,'Unexpected Junos route form')
        const [,vrf,rib,prefix,kind,nextHop,distance]=m
        assert.equal(rib,prefix.includes(':')?(vrf?vrf+'.':'')+'inet6.0':undefined,'Wrong Junos route table')
        assert.equal(kind==='qualified-next-hop',!!distance,'Junos path preference attached to wrong next hop')
        routes.push({vrf,prefix,nextHop,distance:distance?Number(distance):undefined})
      }
      continue
    }
    if((m=/^hostname (.+)$/.exec(line)))hostname=m[1]
    if((m=/^vrf (?:definition |context |instance )?(\S+)$/.exec(line))&&!active){
      vrfs.add(m[1])
      if(os==='nxos')context=m[1]
    }
    if(/^(?:exit|exit-vrf|!|end)$/.test(line))context=active=undefined
    if((m=/^interface (\S+)(?: vrf (\S+))?$/.exec(line))){
      active=port(m[1])
      if(m[2])active.vrf=m[2]
    }
    if(active) {
      if((m=/^description (.+)$/.exec(line)))active.description=m[1]
      if((m=/^vrf (?:member |forwarding )?(\S+)$/.exec(line)))active.vrf=m[1]
      if(line==='shutdown'||line==='no shutdown')active.shutdown=line==='shutdown'
      if(line==='no switchport')active.routed=true
      if((m=/^(ip|ipv6) address (.+)$/.exec(line)))active.addresses.push(network(m[2].split(' '),m[1]==='ip'?4:6,cisco))
    }
    if((m=/^(ip|ipv6) route (.+)$/.exec(line))){
      const words=m[2].split(/\s+/)
      let vrf=context
      if(os==='frr'&&words.at(-2)==='vrf')vrf=words.splice(-2)[1]
      if((cisco||os==='eos')&&words[0]==='vrf')vrf=words.splice(0,2)[1]
      const family=m[1]==='ip'?4:6
      const prefix=network(words,family,cisco)
      const [nextHop,distance,...extra]=words
      assert.equal(extra.length,0,'Extra native static route arguments')
      assert.equal(isIP(nextHop),family,'Bad next-hop family')
      routes.push({vrf,prefix,nextHop,distance:distance?Number(distance):undefined})
    }
  }
  if(os==='nxos'||os==='eos')for(const p of ports.values()){
    if(p.kind==='physical')assert.ok(p.routed,'Missing no switchport on '+p.name)
  }
  if(id==='X03'&&os==='junos'){
    const name=/^set routing-options forwarding-table export (\S+)$/m.exec(candidate)?.[1]
    assert.ok(name,'Junos ECMP policy missing')
    const terms=candidate.split('\n').filter(l=>l.startsWith('set policy-options policy-statement '+name+' '))
    assert.ok(terms.some(l=>l.endsWith(' from protocol static')),'Junos policy must select static routes')
    assert.ok(terms.some(l=>/ then load-balance per-(flow|packet)$/.test(l)),'Missing ECMP action')
  }
  return {hostname,ports:[...ports.values()],vrfs:[...vrfs].map(name=>({name})),routes}
}
