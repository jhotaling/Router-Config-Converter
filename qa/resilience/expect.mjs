// Source-derived invariants recorded before testing RouteShift output. No generator facts used.
import assert from 'node:assert/strict'
import {address,lookup} from './forward.mjs'
const xe=['GigabitEthernet0/0/1','GigabitEthernet0/0/2']
const eos=['Ethernet1','Ethernet2']
const junos=['ge-0/0/0','ge-0/0/1']
export const cases = [
  {id:'X01',file:'X01-iosxe-edge.cfg',name:'METRO-EDGE',source:'iosxe',target:'eos',left:xe,right:eos,statics:827,
    digest:'1f15c64e509c5d815776d99f5dce18ee661bf66b62377c8701c4b1afcfb718d6'},
  {id:'X02',file:'X02-junos-regional.set',name:'REGIONAL-A',source:'junos',target:'iosxe',left:junos,right:xe,statics:816,
    digest:'67f32d83cb65784f2893393b59820cbbbc585d6a124109fec4853f19bf5410f0'},
  {id:'X03',file:'X03-eos-core.cfg',name:'DUAL-CORE',source:'eos',target:'junos',left:eos,right:junos,statics:840,
    digest:'a5a325c83294f840660ca394952cb6fd395daf8d6e82fb72ce34cb90cfc69efd'},
  {id:'X04',file:'X04-iosxe-policy.cfg',name:'BRANCH-EXCHANGE',source:'iosxe',target:'eos',left:xe,right:eos,statics:160,
    digest:'47b47f1a8fe4bee7939f32ec61dab1a6a6989a5c37240b58908af757cb06ef13'},
  {id:'X05',file:'X05-nxos-campus.cfg',name:'CAMPUS-DIST',source:'nxos',target:'eos',statics:8,
    left:Array.from({length:16},(_,i)=>'Ethernet1/'+(i+1)),right:Array.from({length:16},(_,i)=>'Ethernet'+(i+1)),
    digest:'c03a418a55119716476cc7bb5800c33836d2d6faf9de9920d2381a41849e5076'},
  {id:'X06',file:'X06-frr-fabric.cfg',name:'FABRIC-BORDER',source:'frr',target:'eos',statics:256,
    left:Array.from({length:13},(_,i)=>'eth'+i),right:Array.from({length:13},(_,i)=>'Ethernet'+(i+1)),
    digest:'190d45100145019d5de809928b8a22ab5f36a2b673275dec1cfa287c984817f8'}
]
export function spotCheck(t,n){
  assert.equal(n.hostname,t.name)
  assert.equal(n.ports.length,t.id==='X05'?116:t.id==='X06'?14:3)
  assert.equal(n.routes.length,t.statics)
  const seen=[]
  function hop(ip,expected,vrf='global',down=[]){
    const result=lookup(n,ip,vrf,down)
    const paths=result?.paths.map(x=>x[1]).sort()??[]
    assert.deepEqual(paths,expected.map(e=>address(e).key).sort(),'Unexpected path for '+ip+' in '+vrf+' with failed '+down)
    seen.push({ip,vrf,down,hops:expected})
  }
  if(t.id==='X01'){
    assert.equal(n.ports.find(p=>p.id==='B').up,false)
    hop('10.16.0.10',['192.0.2.2'])
    hop('10.16.12.10',['192.0.2.173'])
    hop('10.16.15.250',['192.0.2.2'])
    hop('10.16.15.251',['192.0.2.190'])
    hop('10.26.79.251',['192.0.2.190'])
    hop('203.0.113.2',['192.0.2.254'])
    hop('2001:db8:1000:b::5',['2001:db8:ff00::2'])
    hop('2001:db8:1000:c::5',['2001:db8:ff00::ad'])
    hop('2001:db8:7777::1',['2001:db8:ff00::fe'])
    hop('10.16.12.10',[],'global',['A'])
    hop('2001:db8:1000:c::5',[],'global',['A'])
  }
  if(t.id==='X02'){
    for(const v of ['CLINIC','FREIGHT'])assert.equal(n.routes.filter(r=>v===r.vrf).length,408)
    hop('172.16.3.191',['198.51.100.2'],'CLINIC')
    hop('172.16.3.192',['198.51.100.230'],'CLINIC')
    hop('172.16.3.191',['198.51.100.112'],'FREIGHT')
    hop('172.16.3.192',['198.51.100.240'],'FREIGHT')
    hop('2001:db8:2000:1011::1',['2001:db8:ff10::e6'],'CLINIC')
    hop('2001:db8:2000:1011::1',['2001:db8:ff10::f0'],'FREIGHT')
    hop('172.16.3.192',[])
    hop('172.16.3.192',[],'CLINIC',['A'])
    hop('172.16.3.192',['198.51.100.240'],'FREIGHT',['A'])
  }
  if(t.id==='X03'){
    assert.equal(n.routes.filter(r=>r.distance===180).length,280)
    hop('10.80.0.20',['192.0.2.2','192.0.2.6'])
    hop('10.80.0.20',['192.0.2.6'],'global',['A'])
    hop('10.80.70.20',['192.0.2.2'])
    hop('10.80.70.20',['192.0.2.6'],'global',['A'])
    hop('10.80.71.20',['192.0.2.6'])
    hop('10.80.71.20',['192.0.2.2'],'global',['B'])
    hop('2001:db8:3001::1',['2001:db8:ff21::2','2001:db8:ff22::2'])
    hop('2001:db8:30d1::1',['2001:db8:ff21::2'],'global',['B'])
    hop('10.80.70.20',[],'global',['A','B'])
  }
  if(t.id==='X04'){
    hop('10.100.0.2',['198.51.100.2'])
    hop('10.100.159.22',['198.51.100.2'])
    hop('10.100.160.22',[])
    hop('10.100.0.2',[],'global',['B'])
  }
  if(t.id==='X05'){
    for(const [i,v] of ['RESEARCH','OPERATIONS','TRAINING','VOICE'].entries()){
      const uplink='P'+(i+13)
      hop('203.0.113.7',['192.0.2.'+(i*4+2)],v)
      hop('2001:db8:dead::1',['2001:db8:ff3'+(i+1)+'::2'],v)
      hop('203.0.113.7',[],v,[uplink])
      hop('2001:db8:dead::1',[],v,[uplink])
    }
    hop('203.0.113.7',[])
  }
  if(t.id==='X06'){
    hop('10.150.0.1',['198.51.100.2'])
    hop('10.153.63.1',['198.51.100.17'])
    hop('10.153.63.1',[],'global',['P5'])
    hop('10.153.63.1',['198.51.100.17'],'global',['P6'])
  }
  return seen
}
export function options(t){
  const profiles={junos:['vMX','22.x'],iosxe:[t.id==='X02'?'ISR 4331':'ASR-920-24SZ-IM','17.x'],eos:['7020SR-24C2','4.x'],nxos:['N9K-C93180YC-EX','10.x'],frr:['Linux','10.x']}
  const [sourceModel,sourceVersion]=profiles[t.source], [targetModel,targetVersion]=profiles[t.target]
  return {source:t.source,target:t.target,sourceModel,sourceVersion,targetModel,targetVersion,confirmed:true,
    mapping:Object.fromEntries(t.left.map((p,i)=>[p,t.right[i]]))}
}
