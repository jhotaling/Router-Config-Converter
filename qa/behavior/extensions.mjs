// Separate predeclared extensions. No change to the original fixtures or expectations.
import { expected } from './baseline.mjs'
export const aclHoldout=['PUB-ACL','ios-as2dept1.cfg','86B9755110DB173055964EC2AA23D7720DB5A8EB18503D21BBC5128145535900',
  'ios','eos',['GigabitEthernet2/0','GigabitEthernet3/0'],['Ethernet1','Ethernet2']]
const {summaryOnly,...core}=expected.L02
export const extensionExpected={
  'PUB-ACL':{forward:['permit','permit','deny','deny'],reverse:['permit','permit','deny','deny'],unmatched:'deny'},
  'L02-CORE':{...core,adjacent:[true,true],afterInsideOneLoss:[false,true]},
  'L03-EQUAL':{...expected.L03,peers:expected.L03.peers.map(([ip])=>[ip,65001]),eligiblePathCounts:[5,4,3],installedPathCounts:[4,4,3]}
}
export const extensions={
  'L02-CORE':s=>s.replace(/^ +(?:speed|duplex|media-type|negotiation|bgp log-neighbor-changes|bgp dampening|bgp additional-paths|aggregate-address|neighbor as2 advertise additional-paths).*\n/gm,'')
    .replace(/^! Modified.*/,'! Further modified from public lab L02. Removed media tuning, logging, dampening, aggregation and add-paths. See test-pack/public-lab/SOURCES.md.'),
  'L03-EQUAL':s=>s.replace(/remote-as (?:65002|65100)/g,'remote-as 65001')
    .replace(/^! Modified.*/,'! Synthetic multipath variation of public L03. Equalized remote ASNs. See test-pack/public-lab/SOURCES.md.')
}
