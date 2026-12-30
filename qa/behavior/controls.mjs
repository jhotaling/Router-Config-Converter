// Seed one unintended behavior at a time into a disposable in-memory copy.
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { evaluate,reference } from './probes.mjs'

function reorder(text) {
  const lines=text.split('\n')
  const i=lines.findIndex(l=>/\bpermit tcp\b/.test(l)),j=lines.findIndex(l=>/\bdeny ip\b/.test(l))
  assert(i>=0&&j>i)
  const a=lines[i].match(/^(.*?)(permit tcp .*)$/), b=lines[j].match(/^(.*?)(deny ip .*)$/)
  lines[i]=a[1]+b[2]
  lines[j]=b[1]+a[2]
  return lines.join('\n')
}
export function controls(key,txt,dialect,names){
  const findings=[]
  function detect(name,mutate,criterion) {
    const fault=mutate(txt)
    assert.notEqual(fault,txt,'Failure to seed '+name)
    const facts=evaluate(key,fault,dialect,names).facts
    assert(!isDeepStrictEqual(facts,reference(key))&&criterion(facts),'Undetected '+name)
    findings.push({name,detected:true,observed:facts})
  }
  if(reference(key).distance){
    const expected=reference(key).distance
    detect('Remove BGP distance override, reversing same-prefix eBGP choice',
      s=>s.replace(/^[ \t]*distance bgp \d+ \d+ \d+\r?\n/m,''),
      f=>f.distance.values[0]!==expected.values[0]&&f.distance.winners[0]!==expected.winners[0]&&
         isDeepStrictEqual(f.distance.winners.slice(1),expected.winners.slice(1)))
  }
  if(key==='L01')detect('Unreachable public lab next hop',s=>s.replace('10.1.11.2','10.1.10.2'),f=>!f.valid)
  if(key==='S01')detect('Accidental activation of spare',s=>s.replace(/^(\s*)shutdown\s*$/m,'$1no shutdown\n'),f=>f.spare==='up')
  if(key.startsWith('S02'))detect('IPv6 next hop off link',s=>s.replace('2001:db8:10::2','2001:db8:11::2'),f=>f.valid[0]&&!f.valid[1])
  if(key==='C01'){
    detect('Deny precedes overlapping permit',reorder,f=>f.flows[0]==='denied-in'&&f.flows.at(-1)==='delivered')
    detect('Overbroad inbound route filter',s=>s.replace(/permit 203\.0\.113\.0\/24/,'permit 203.0.113.0/24 le 32'),f=>f.accepted.includes('203.0.113.0/25')&&f.afterWithdrawal==='delivered')
    detect('Internal /32 advertised in place of client LAN',s=>s.replace(/permit 198\.51\.100\.0\/24/,'permit 10.20.0.1/32'),f=>f.advertised.includes('10.20.0.1/32')&&f.flows[0]==='peer-lacks-return')
  }
  if(key==='L02-ACL')detect('Deny boundary TCP traffic',s=>s.replace(/permit tcp /,'deny tcp '),f=>f.flows[0]==='deny'&&f.flows[3]==='permit')
  if(key==='L03-EQUAL')detect('Multipath capped too low',s=>s.replace('maximum-paths 4','maximum-paths 2'),f=>f.installedPathCounts[0]===2)
  else if(key.startsWith('L03')||key==='PUB-EOS')detect('Unexpected remote ASN',s=>s.replace('remote-as 65100','remote-as 65099'),f=>f.peers.at(-1)[1]===65099)
  if(key==='PUB-XE'||key==='PUB-FRR')detect('Peer AS altered',s=>s.replace(/remote-as \d+/,'remote-as 65099'),f=>f.peer[1]===65099)
  if(key==='PUB-ACL')detect('Shadowing deny becomes permit',s=>s.replace(/deny\s+ip any any/,'permit ip any any'),f=>f.unmatched==='permit')
  if(['PUB-IOS','PUB-J','PUB-NX'].includes(key))detect('Unwanted default route',s=>s.replace(/ip route \S+ /,'ip route 0.0.0.0/0 '),f=>f.unrelated===true)
  if(key==='L02-CORE')detect('Deny UDP by removing the exception',s=>s.replace('permit udp','deny udp'),f=>f.flows[3]==='deny')
  if(key.startsWith('VRF'))detect('GREEN sends toward wrong host',s=>s.replace('192.0.2.3','192.0.2.4'),f=>f.next[1]==='192.0.2.4'&&f.next[0]==='192.0.2.2')
  if(key.startsWith('LAG'))detect('Wrong untagged gateway',s=>s.replace('192.0.2.1/24','192.0.2.99/24'),f=>f.untagged==='192.0.2.99/24'&&f.tag20==='198.51.100.1/24')
  if(key.startsWith('OSPF'))detect('LAN incorrectly active',s=>s.replace(/^ *passive-interface .+$/m,'').replace(/ passive$/m,''),f=>!f.passiveLan&&f.neighborsAfterFailure===1)
  if(key.startsWith('BGP'))detect('More-specific route leak',s=>s.replace('deny 203.0.113.0/25','permit 203.0.113.0/25'),f=>f.accepted.includes('203.0.113.0/25')&&f.withdrawn)
  return findings
}
