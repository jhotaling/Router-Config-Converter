// A narrow reader for the four synthetic workloads. No production model or conversion code.
import assert from 'node:assert/strict'
import { isIP } from 'node:net'
import { cidr } from './forward.mjs'

export function readNative(t,text,side){
  const os=side==='left'?t.source:t.target
  const n={hostname:'',ports:[],routes:[],vrfs:new Set(),ribFlags:new Set(),vlans:new Map(),ipv4:false,ipv6:false}
  const byName=new Map()
  const names=t[side]
  function port(raw) {
    const name=raw.replace(/\.0$/,'')
    const i=names.indexOf(name)
    const id=/^(Loopback0|lo0|lo)$/i.test(name)?'lo':/^Vlan\d+$|^port-channel\d+$/i.test(name)?name.toLowerCase():
      names.length>2&&i>=0?'P'+(i+1):['A','B'][i]
    assert(id,'Unexpected interface on '+side)
    if(!byName.has(name)) {
      const p={id,name,up:true,description:'',vrf:'global',ips:[],routed:!['nxos','eos'].includes(os)||id==='lo'||id.startsWith('vlan')}
      byName.set(name,p)
      n.ports.push(p)
    }
    return byName.get(name)
  }
  function add(prefix,next,distance,vrf,line){
    // Unset defaults are normalized only for competition among static paths.
    // No dynamic routes compete for the same prefixes in these cases.
    assert.equal(isIP(prefix.split('/')[0]),isIP(next),'Mixed families')
    n.routes.push({prefix,next,distance:Number(distance??1),vrf:vrf||'global',line})
  }
  let p,vrf,vlan
  const policyHeaders=new Set(),ecmpNames=new Set()
  for (const [i,raw] of text.split(/\r?\n/).entries()) {
    const s=raw.trim()
    if(!s||s.startsWith('!')||s.startsWith('#')||s==='end'||s.startsWith('version '))continue
    const unknown=()=>{throw Error('Unmodeled '+os+' command on '+side+' line '+(i+1))}
    let m
    if((m=s.match(/^(?:set system host-name|hostname) (\S+)$/))){n.hostname=m[1];continue}
    if(os==='junos') {
      if((m=s.match(/^set interfaces (\S+) (?:unit 0 )?description "([^"]+)"$/))){port(m[1]).description=m[2];continue}
      if((m=s.match(/^set interfaces (\S+) (?:unit 0 )?disable$/))){port(m[1]).up=false;continue}
      if((m=s.match(/^set interfaces (\S+) unit 0 family (inet6?) address (\S+)$/))){
        assert.equal(isIP(m[3].split('/')[0]),m[2]==='inet6'?6:4)
        port(m[1]).ips.push(m[3]);continue
      }
      if((m=s.match(/^set routing-instances (\S+) interface (\S+\.0)$/))){port(m[2]).vrf=m[1];continue}
      if((m=s.match(/^set routing-instances (\S+) instance-type virtual-router$/))){n.vrfs.add(m[1]);continue}
      if((m=s.match(/^set (?:routing-instances (\S+) )?routing-options (?:rib (\S+) )?static route (\S+) (next-hop|qualified-next-hop) (\S+)(?: preference (\d+))?$/))){
        const [,v,rib,prefix,kind,hop,distance]=m
        assert.equal(kind==='qualified-next-hop',Boolean(distance),'A separate qualified preference must choose the fallback')
        const expectedRib=prefix.includes(':')?(v?v+'.inet6.0':'inet6.0'):undefined
        assert.equal(rib,expectedRib,'VRF-specific table or address family mismatch')
        add(prefix,hop,distance,v,i+1);continue
      }
      if((m=s.match(/^set policy-options policy-statement (\S+) term (\S+) (from protocol static|then load-balance per-packet)$/))){
        policyHeaders.add([m[1],m[2],m[3]].join('/')); continue
      }
      if((m=s.match(/^set routing-options forwarding-table export (\S+)$/))){ecmpNames.add(m[1]);continue}
      unknown()
    }
    if(s==='ip routing'){n.ipv4=true;continue}
    if(s==='ipv6 unicast-routing'){n.ipv6=true;continue}
    if(t.id==='X05'){
      if(s==='feature lacp'){n.lacp=true;continue}
      if(s==='feature interface-vlan'){n.svi=true;continue}
      if((m=s.match(/^vlan (\d+)$/))){vlan=Number(m[1]);continue}
      if((m=s.match(/^name (\S+)$/))){assert(vlan);n.vlans.set(vlan,m[1]);continue}
      if((m=s.match(/^vrf (?:context|instance) (\S+)$/))){vrf=m[1];n.vrfs.add(vrf);continue}
      if((m=s.match(/^(ip routing|ipv6 unicast-routing) vrf (\S+)$/))){n.ribFlags.add(m[2]+'/'+(m[1]==='ip routing'?'ipv4':'ipv6'));continue}
      if(p&&(m=s.match(/^vrf (?:member )?(\S+)$/))){p.vrf=m[1];continue}
      if(p&&s==='switchport'){p.routed=false;continue}
      if(p&&(m=s.match(/^switchport mode (access|trunk)$/))){p.mode=m[1];continue}
      if(p&&(m=s.match(/^switchport access vlan (\d+)$/))){p.access=Number(m[1]);continue}
      if(p&&(m=s.match(/^switchport trunk native vlan (\d+)$/))){p.native=Number(m[1]);continue}
      if(p&&(m=s.match(/^switchport trunk allowed vlan (\d+)-(\d+)$/))){p.allowed=[Number(m[1]),Number(m[2])];continue}
      if(p&&(m=s.match(/^channel-group (\d+) mode active$/))){p.member=Number(m[1]);continue}
    }
    if(s==='exit'){p=null;vrf=null;continue}
    if((m=s.match(/^vrf definition (\S+)$/))){vrf=m[1];n.vrfs.add(vrf);continue}
    if(vrf&&(m=s.match(/^address-family (ipv[46])$/))){n.ribFlags.add(vrf+'/'+m[1]);continue}
    if(vrf&&s==='exit-address-family')continue
    if((m=s.match(/^interface (\S+)$/))){p=port(m[1]);vrf=null;continue}
    if(p&&s.startsWith('description ')){p.description=s.slice(12);continue}
    if(p&&s==='no switchport'){p.routed=true;continue}
    if(p&&s==='no ip address'){p.ips=p.ips.filter(ip=>ip.includes(':'));continue}
    if(p&&(s==='shutdown'||s==='no shutdown')){p.up=s==='no shutdown';continue}
    if(p&&s.startsWith('vrf forwarding ')){
      assert(!p.ips.length&&n.vrfs.has(s.slice(15)),'Interface VRF must precede addressing')
      p.vrf=s.slice(15);continue
    }
    if(p&&(m=s.match(/^(ip|ipv6) address (\S+)(?: (\S+))?$/))){
      assert.equal(isIP(m[2].split('/')[0]),m[1]==='ipv6'?6:4)
      p.ips.push(cidr(m[2],m[3]));continue
    }
    if((m=s.match(/^(ip|ipv6) route (?:vrf (\S+) )?(\S+) (.+)$/))){
      const [,family,v,dst,rest]=m
      const args=rest.split(' ')
      const prefix=cidr(dst,dst.includes('/')?undefined:args.shift())
      assert(args.length===1||args.length===2)
      assert.equal(isIP(dst.split('/')[0]),family==='ipv6'?6:4)
      add(prefix,args[0],args[1],os==='nxos'?vrf:v,i+1);continue
    }
    // The independent policy parser reads all X04 lines, including these objects.
    if(t.id==='X04'||t.id==='X06')continue
    unknown()
  }
  if(os==='nxos')assert(n.lacp&&n.svi)
  if(os==='eos'||os==='iosxe'){
    assert(n.ipv4,'IPv4 forwarding prerequisite absent')
    if(['X01','X02','X03'].includes(t.id))assert(n.ipv6,'IPv6 forwarding prerequisite absent')
    for(const v of n.vrfs)for(const af of ['ipv4','ipv6'])assert(n.ribFlags.has(v+'/'+af))
  }
  for(const link of n.ports)assert(link.mode?!link.routed:link.routed,'Incorrect routed mode on '+link.id)
  if(os==='junos'&&t.id==='X03'){
    assert.equal(ecmpNames.size,1,'Expected a forwarding table export for ECMP')
    const [name]=ecmpNames
    const from=[...policyHeaders].find(v=>v.startsWith(name+'/')&&v.endsWith('/from protocol static'))
    assert(from&&policyHeaders.has(from.replace('from protocol static','then load-balance per-packet')),'ECMP export must match static routes')
  }
  return n
}
