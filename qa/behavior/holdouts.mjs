// Independent expectations for the tester-provided excerpts. See ../conversion/holdouts/SOURCES.md.
export const publicInputs=[
  ['PUB-IOS','ios-br2.cfg','029E7857DB034734E775100FA24036597FC69D3BD72D32941FA2D137BBDCEC5F',
    'ios','eos',['GigabitEthernet0/1'],['Ethernet1'],
    {wan:'10.1.12.1/30',prefix:'192.168.2.0/24',next:'10.1.12.2',unrelated:false,afterLoss:false}],
  ['PUB-J','junos-r1.set','D7F7FD64E097447D3E11D0D1CF549166E11A5A98FB07EAB588C65485AD15DCED',
    'junos','eos',['ge-0/0/0'],['Ethernet1'],
    {wan:'10.1.0.0/31',prefix:'10.0.0.2/32',next:'10.1.0.1',loop:'10.0.0.1/32',unrelated:false,afterLoss:false}],
  ['PUB-NX','nxos-r1.cfg','70F56D7300381D508A4B9656C154CCC7E925AA68ED7B7A983E9FDFDF7475B8B0',
    'nxos','eos',['Ethernet1/1'],['Ethernet1'],
    {wan:'10.0.3.1/24',prefix:'10.0.4.2/32',next:'10.0.3.2',loop:'10.0.4.1/32',unrelated:false,afterLoss:false}],
  ['PUB-XE','iosxe-router-a.cfg','2F6DE371925CF4C272578B0A768BE3E6B13E3AFC22892B106297EEF02CA6A4E9',
    'iosxe','eos',['GigabitEthernet0/0/1','GigabitEthernet0/0/0'],['Ethernet1','Ethernet2'],
    {local:40000,peer:['172.16.10.2',45000],localLinks:['172.16.10.1/24','172.17.0.1/24'],afterLoss:0,advertised:[]}],
  ['PUB-EOS','eos-spine2.cfg','AB74B5E67900CD008F27A5474AAD714AE2ADB27A0791747E21BB7063B9CE290F',
    'eos','iosxe',['Ethernet1','Ethernet2','Ethernet3','Ethernet4','Ethernet10'],[1,2,3,4,5].map(i=>'GigabitEthernet0/0/'+i),
    {local:65000,routerID:'1.1.1.2',peers:[['10.10.21.2',65001],['10.10.22.2',65001],['10.10.23.2',65002],['10.10.24.2',65002],['10.10.101.2',65100]],
    advertised:['1.1.1.2/32','192.168.123.2/32'],afterEachLoss:[4,4,4,4,4]}],
  ['PUB-FRR','frr-active.conf','B0AF76D99D9371FA09111B71D118CC0A38FE267A9F6520FC7051DA7F1AC18663',
    'frr','eos',['swp1'],['Ethernet1'],
    {local:1,peer:['10.1.1.5',5],loop:'1.1.1.1/32',afterLoss:0,importAllowed:false,exportAllowed:false}]
]
export const publicExpected=Object.fromEntries(publicInputs.map(c=>[c[0],c.at(-1)]))
