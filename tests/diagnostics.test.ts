import test from 'node:test'
import assert from 'node:assert/strict'
import { convert } from '../src/engine.ts'
import { ConfigReadError, readConfig } from '../src/import/index.ts'
import { audit, report } from '../src/reports/index.ts'
import { findingRows, issueList } from '../src/ui/issues.ts'
import { review } from '../src/ui/panels.ts'
import type { Finding } from '../src/types.ts'

const xe={source:'iosxe',target:'eos',confirmed:true} as const
const start=['hostname TEST','!','interface GigabitEthernet0/0/1',' ip address 192.0.2.1 255.255.255.0']
const cli=(...rows:string[])=>convert([...start,...rows,'!','end'].join('\r\n'),xe)

test('line numbering counts blanks, comments, continued commands and hidden credentials',()=>{
  const r=cli(' no shutdown','!','','username operator secret QA_PRIVATE','ip unknown QA_PRIVATE \\',' part two \\',' part three','other QA_PRIVATE')
  assert.equal(r.status,'blocked')
  assert.equal(r.candidate,null)
  assert.deepEqual(r.output,[])
  assert.deepEqual(r.findings.find(f=>f.code==='CREDENTIAL')?.lines,[8])
  assert.deepEqual(r.findings.find(f=>f.code==='UNPARSED')?.lines,[9,10,11,12])
  assert.equal(r.statements[3].status,'withheld')
  assert.ok(r.statements.every(s=>!s.targets.length))
  const html=review(r,'test.cfg','',false)
  for(const n of [8,9,10,11,12])assert.ok(html.includes('data-jump="'+n+'"'))
  for(const output of [html,audit(r),report(r)])assert.doesNotMatch(output,/QA_PRIVATE/)
})

test('a source parsing error and separate routing failures all point at the failed commands',()=>{
  const r=cli(' ip ospf 3 area 1',' no shutdown','!','router bgp 65001',
    ' network 203.0.113.5 mask 255.255.255.0',' network 198.51.100.1 mask 255.255.255.0')
  for(const code of ['IOS_OSPF_BINDING','OSPF_PROCESS'])assert.deepEqual(r.findings.find(f=>f.code===code)?.lines,[5])
  assert.deepEqual(r.findings.filter(f=>f.code==='BGP_NETWORK').flatMap(f=>f.lines),[9,10])
  assert.equal(r.statements[2].status,'withheld')
  assert.equal(r.statements[3].status,'withheld')
  assert.equal(r.statements[4].status,'unsupported')
  assert.equal(r.statements[9].status,'needs input')
})

test('an omitted physical command stays visible as a warning without a fictitious target link',()=>{
  const r=cli(' speed 1000',' no shutdown')
  assert.ok(r.candidate)
  assert.equal(r.statements[4].status,'intentionally omitted')
  assert.deepEqual(r.statements[4].targets,[])
  assert.deepEqual(r.findings.map(f=>[f.code,f.lines]),[['EOS_SPEED',[5]]])
  assert.match(issueList(r),/data-jump="5"/)
  assert.equal(issueList(cli(' no shutdown')),'')
})

test('both replaced and replacing address commands are identified',()=>{
  const r=cli(' ip address 192.0.2.2 255.255.255.0',' no shutdown')
  assert.ok(r.candidate)
  assert.deepEqual(r.findings.flatMap(f=>f.lines),[4,5])
  assert.deepEqual(r.statements[3].targets,[])
  assert.doesNotMatch(r.candidate,/192\.0\.2\.1\//)
})

test('malformed files identify physical lines and whole-file issues do not invent positions',async()=>{
  for(const [row,code] of [['\0','INVALID_TEXT'],['--More--','PAGED_INPUT'],['x'.repeat(8193),'INPUT_LIMIT'],['bad\\','TRUNCATED_LINE']]){
    const result=convert('!\r\n\r\n'+row,xe)
    assert.deepEqual(result.findings.map(f=>[f.code,f.lines]),[[code,[3]]])
    assert.equal(result.candidate,null)
  }
  const blob=new Blob(['!\r\n\r\n',new Uint8Array([0xff])])
  await assert.rejects(()=>readConfig(blob),err=>err instanceof ConfigReadError&&/Line 3\./.test(err.message))
  assert.deepEqual(convert('',xe).findings[0].lines,[])
})

test('search and pagination reach every source line and keep generated coordinates distinct',()=>{
  const f:Finding={severity:'error',message:'Failed <test>',code:'TEST',lines:Array.from({length:1001},(_,i)=>i+1)}
  const pages=findingRows([f])+findingRows([f],'','',1)
  assert.deepEqual([...pages.matchAll(/data-jump="(\d+)"/g)].map(m=>Number(m[1])),f.lines)
  assert.doesNotMatch(pages,/<test>/)
  const selected=findingRows([f],'line 1001')
  assert.match(selected,/data-jump="1001"/)
  assert.doesNotMatch(selected,/data-jump="1"/)
  const many=Array.from({length:270},(_,i)=>({...f,lines:[i+1]}))
  assert.match(findingRows(many,'','error',6),/data-jump="270"/)
  const output=findingRows([{...f,lines:[2,14],primaryLine:14,targetLines:[37]}])
  assert.match(output,/data-jump="14"[^]*Related[^]*data-jump="2"/)
  assert.match(output,/Generated lines 37/)
  assert.doesNotMatch(output,/data-jump="37"/)
})

test('a repeated routing failure beyond 500 individual notices retains its source line',()=>{
  const rows=Array.from({length:540},(_,i)=>'ip route 10.'+Math.floor(i/256)+'.'+(i%256)+'.0 255.255.255.0 203.0.113.2')
  const r=cli(' no shutdown','!',...rows)
  assert.equal(r.status,'blocked')
  assert.ok(r.findings.some(f=>f.code==='ROUTING_LIMIT'))
  const numbers=r.findings.filter(f=>f.code==='NEXT_HOP_UNRESOLVED').flatMap(f=>f.lines)
  assert.deepEqual(numbers,rows.map((_,i)=>i+7))
})
