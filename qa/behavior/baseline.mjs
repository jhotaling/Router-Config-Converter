// Frozen before any converter output was available. Values come from test-pack/{CASES.md,*.cfg,*.set}.
export const digests = {
  S01:'9640FD286FFE36F98D19F1817FB92CDBF14AADB8001850A18A8353BB49DCCAB9',
  S02:'AC73202270FECAB94C7515560BF082F39A34A44F46269CBDDA2A2D9CB8FADF76',
  C01:'59F1C1965EF8B1A1051DC96E65DD2F99186133F243DB824E05A95D4EF0161484',
  C02:'A2A4BEBF12A9EC610C79A66CDF7329D743955FF3C2DFCC8BEE7F445C9A45BE0C',
  N01:'8265893422FED843C367137C89B7FB7207D5E640A8BC723831B8600184863139',
  L01:'DCF3CD1920AD563DC388405627813B5C05272FABB028B861F9E1998C2DB3E012',
  L02:'4A9E67D1CA463E2C5267779118D0A7162E7A64F162345688AD2AD8E8E50AE5B8',
  L03:'8FA4A11D3B668999F12B215B73019E84F5D1CA3C59C58A7F862CD3C3FB80994E'
}
export const edgeProbes = [
  // Client 198.51.100.20 enters the LAN. Return path via the transit peer.
  ['tcp','203.0.113.10',443,'delivered'],
  ['tcp','203.0.113.10',80,'denied-in'],
  ['tcp','203.0.113.11',443,'denied-in'],
  ['udp','203.0.113.10',443,'denied-in'],
  ['icmp','192.0.2.2',0,'delivered']
]
export const offered=['203.0.113.0/24','203.0.113.0/25','0.0.0.0/0']
export const borderProbes=[
  ['in','tcp','10.12.11.1','2.128.1.255',22,'permit'],
  ['in','tcp','10.12.11.1','2.128.2.0',22,'deny'],
  ['in','tcp','10.12.11.1','2.128.1.255',23,'deny'],
  ['in','udp','10.12.11.1','2.129.1.1',80,'permit'],
  ['in','icmp','10.12.11.1','2.129.1.1',0,'deny'],
  ['out','icmp','2.1.1.1','1.1.1.1',0,'permit'],
  ['out','tcp','10.12.11.2','10.12.11.1',80,'permit'],
  ['out','icmp','2.1.1.1','3.1.1.1',0,'deny']
]
export const spinePeers=[
  ['10.10.11.2',65001],['10.10.12.2',65001],['10.10.13.2',65002],
  ['10.10.14.2',65002],['10.10.100.2',65100]
]
// Stand-alone derivatives of the public fixtures. Construct these before conversion,
// keep native outputs intact, and record each removed feature. Never count these as full passes.
export const variants={
  'L02-ACL'(s){
    // Focus on both bindings and the complete five-interface topology.
    return s.replace(/router ospf 1[\s\S]*?(?=ip access-list extended)/,'')
      .replace(/^ (?:speed|duplex|media-type|negotiation) .*\n/gm,'')
      .replace(/^! Modified.*/,'! Further modified from public lab L02. Omitted protocols and media. See test-pack/public-lab/SOURCES.md.')
  },
  'L03-BGP'(s){
    return s.replace(/^ +maximum-paths .*\n/gm,'')
      .replace(/^! Modified.*/,'! Further modified from public lab L03. Omitted multipath tuning. See test-pack/public-lab/SOURCES.md.')
  },
  'L03-BASE'(s){
    return s.replace(/^ +maximum-paths .*\n/gm,'').replace(/^ +neighbor .* send-community .*\n/gm,'')
      .replace(/^! Modified.*/,'! Further modified from public lab L03. Omitted multipath and community tuning. See test-pack/public-lab/SOURCES.md.')
  }
}
export const expected={
  S01:{wan:'192.0.2.1/30',loop:'203.0.113.9/32',spare:'down',peer:'192.0.2.2',prefix:'0.0.0.0/0',valid:true,down:false},
  S02:{pairedRoutes:['198.51.100.0/24 via 192.0.2.6','2001:db8:20::/64 via 2001:db8:10::2'],valid:[true,true],outside:[false,false]},
  C01:{local:65010,peer:65020,routerID:'10.20.0.1',accepted:['203.0.113.0/24'],advertised:['198.51.100.0/24'],loopLocal:true,flows:edgeProbes.map(p=>p.at(-1)),afterWithdrawal:'no-route'},
  C02:{wire:['310'],domains:['77'],gateways:['198.51.100.1'],nonmatching:['','17','77','311'],down:false,required:'block if unverified'},
  N01:{wire:['310/41','310/42'],domains:['77','78'],gateways:['198.51.100.1','203.0.113.1'],nonmatching:['','310','310/43'],down:false,required:'refuse'},
  L01:{wan:'10.1.11.1/30',prefix:'192.168.2.0/24',peer:'10.1.11.2',valid:true,unrelated:false,down:false},
  L02:{flows:borderProbes.map(p=>p.at(-1)),spare:'down',ospfArea1:['2.1.1.1','2.12.11.1','2.12.12.1'],redistribute:true,peers:[['2.1.2.1',2],['2.1.2.2',2]],updateSources:['Loopback0','Loopback0'],summaryOnly:'2.128.0.0/16',activeMultipath:null},
  L03:{local:65000,routerID:'1.1.1.1',peers:spinePeers,advertised:['1.1.1.1/32','192.168.123.1/32'],extended:5,limit:4,reachablePeers:5,afterLinkFailure:4}
}
