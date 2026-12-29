import { createHash } from 'node:crypto'
import { readFileSync,readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { digests,variants } from './baseline.mjs'
import { supplemental } from './additional.mjs'
import { publicInputs } from './holdouts.mjs'
import { aclHoldout,extensions } from './extensions.mjs'
import { evaluate,reference } from './probes.mjs'

export const root=fileURLToPath(new URL('../../',import.meta.url))
export const hash=b=>createHash('sha256').update(b).digest('hex').toUpperCase()
export const profiles={
  iosxe:['ASR-920-24SZ-IM','17.x'],ios:['IOSv','15.2'],eos:['7020SR-24C2','4.x'],
  junos:['vMX','22.x'],nxos:['N9K-C93180YC-EX','10.x'],frr:['Linux','10.x']
}
function source(key){
  const id=key.slice(0,3)
  const folder='test-pack/'+(id.startsWith('L')?'public-lab':'examples')
  const file=folder+'/'+readdirSync(join(root,folder)).find(s=>s.startsWith(id+'-'))
  const raw=readFileSync(join(root,file),'utf8').replace(/\r\n/g,'\n')
  assert.equal(hash(raw),digests[id],'Fixture changed since baseline '+file)
  const input=variants[key]?.(raw)??extensions[key]?.(raw)??raw
  return {file,input}
}
const xe=(...ids)=>ids.map(i=>'GigabitEthernet0/0/'+i)
const eos=(...ids)=>ids.map(i=>'Ethernet'+i)
const br=['GigabitEthernet0/0','GigabitEthernet1/0','GigabitEthernet2/0','Ethernet0/0']
const cases=[
  ['S01','iosxe','eos',xe(1,2),eos(1,2)],
  ['S02','junos','eos',['ge-0/0/0.0'],eos(1)],
  ['S02-XE','junos','iosxe',['ge-0/0/0.0'],xe(1)],
  ['C01','iosxe','eos',xe(1,2),eos(1,2)],
  ['C02','iosxe','eos',xe(3),eos(3),'unverified-tag'],
  ['N01','iosxe','eos',xe(3),eos(3),'refuse'],
  ['L01','ios','eos',['GigabitEthernet0/1'],eos(1)],
  ['L02','ios','eos',br,eos(1,2,3,4),'mixed'],
  ['L02-ACL','ios','eos',br,eos(1,2,3,4)],
  ['L02-CORE','ios','eos',br,eos(1,2,3,4)],
  ['L03-EQUAL','eos','iosxe',eos(1,2,3,4,10),xe(1,2,3,4,5)],
  ...['L03','L03-BGP','L03-BASE'].map(k=>[k,'eos','iosxe',eos(1,2,3,4,10),xe(1,2,3,4,5),k==='L03'?'advanced':'success'])
]
export function baselines() {
  // Keep original BGP-FE as a recorded source-side blocker. Its Cisco-style
  // "ip routing" is outside this FRR profile. The replacement input only moves
  // forwarding into the predeclared Linux host. Route and policy assertions stay unchanged.
  const extra=supplemental.map(([key,src,target,left,right,input])=>[key,src,target,left,right,key==='BGP-FE'?'source-blocker':'success',input])
  const [,src,dst,l,r,raw]=supplemental.find(c=>c[0]==='BGP-FE')
  extra.push(['BGP-FE-LINUX',src,dst,l,r,'success',raw.replace('\nip routing\n','\n')])
  for(const [key,name,expectedHash,source,target,left,right] of [...publicInputs,aclHoldout]){
    const file='qa/conversion/holdouts/'+name
    const input=readFileSync(join(root,file),'utf8').replace(/\r\n/g,'\n')
    assert.equal(hash(input),expectedHash,'Public input changed '+name)
    extra.push([key,source,target,left,right,'success',input,file])
  }
  return [...cases,...extra].map(([key,src,target,left,right,expect='success',additional,path])=>{
    const {file,input}=additional?{file:path??('qa/behavior/additional.mjs#'+key),input:additional}:source(key)
    const observation=evaluate(key,input,src,left)
    assert.deepEqual(observation.facts,reference(key),key+' source baseline failed')
    const [sourceModel,sourceVersion]=src==='iosxe'&&target==='junos'?['ISR 4331','17.x']:key.startsWith('L03')||key==='PUB-EOS'?['vEOS','4.21.1.1F']:
      key==='L01'||key==='PUB-IOS'?['IOSv','15.7']:profiles[src]
    const [targetModel,targetVersion]=target==='iosxe'&&src==='junos'?['ISR 4331','17.x']:profiles[target]
    const options={source:src,target,sourceModel,sourceVersion,targetModel,targetVersion,
      confirmed:true,mapping:Object.fromEntries(left.map((p,i)=>[p,right[i]]))}
    return {key,file,input,sourceHash:hash(input),options,left,right,expect,observation}
  })
}
if(process.argv.includes('--baseline')){
  const tests=baselines()
  console.log('Passed '+tests.length+' independent source baselines. No target comparisons.')
  for(const t of tests)console.log(t.key,JSON.stringify(t.observation))
}
