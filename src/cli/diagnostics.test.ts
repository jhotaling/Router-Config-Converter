import assert from 'node:assert/strict'
import {test} from 'node:test'
import {mkdtempDisposableSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import type { Finding } from '../types.ts'
import {diagnostics} from './diagnostics.ts'
import {readSource} from './io.ts'
import {convert} from '../engine.ts'
import {audit,report,share} from '../reports/index.ts'

const sourceFinding:Finding={
  severity:'error',code:'MAP_DUPLICATE',message:'PRIVATE_NAME on 192.0.2.7',
  object:'PRIVATE_OBJECT',lines:[8,3,6,8,7,0,4],primaryLine:7
}

test('Terminal prints source and output coordinates separately and never echoes names, addresses or raw messages',()=>{
  const text=diagnostics([
    {severity:'warning',code:'OMITTED_SETTING',message:'PRIVATE_NOTE',lines:[5]},
    {...sourceFinding,targetLines:[15,14,10]},
    {severity:'error',code:'DIALECT',message:'PRIVATE_TEXT',lines:[]},
    {severity:'error',code:'TARGET_UNPARSED',message:'PRIVATE_NOTE',targetLines:[3],lines:[]},
    {severity:'warning',code:'NEW_DIAGNOSTIC',message:'PRIVATE_NOTE',lines:[2]}
  ])
  assert.match(text,/ERROR MAP_DUPLICATE \| Source lines 3-4, 6-8 \(main 7\) \| Output lines 10, 14-15 \| Multiple interfaces/)
  assert.match(text,/ERROR DIALECT \| File or settings/)
  assert.match(text,/ERROR TARGET_UNPARSED \| Generated output \| Output line 3/)
  assert.match(text,/WARNING OMITTED_SETTING \| Source line 5 \| Setting omitted/)
  assert.match(text,/NEW_DIAGNOSTIC \| Source line 2 \| Review this setting/)
  assert.doesNotMatch(text,/PRIVATE|192\.0\.2\.7/)
  assert.equal(diagnostics([]),'')
})

test('Repeated and scattered errors have bounded terminal output pointing to full reports',()=>{
  const lines=Array.from({length:15000},(_,i)=>i*2+1)
  const output=diagnostics(Array.from({length:1000},()=>({...sourceFinding,lines})))
  assert(output.length<4096)
  assert.match(output,/\+14994 more/)
  assert.match(output,/984 more findings/)
  assert.match(output,/report\.md and audit\.json/)
})

test('Public IOS border excerpt keeps all failures and explicit omissions visible',()=>{
  const raw=readFileSync('test-pack/public-lab/L02-ios-border.cfg','utf8')
  const result=convert(raw,{source:'ios',target:'eos',confirmed:true})
  const notices=diagnostics(result.findings)
  assert.equal(result.status,'blocked')
  assert.doesNotMatch(notices,/omitted from the terminal|GigabitEthernet|border1/)
  assert.match(notices,/MEDIA_MISMATCH .*main 18/)
  for(const n of [20,38,47,48,49,50,52])assert(notices.includes('Source line '+n+' |'))
  assert.match(report(result),/Withheld lines were recognized/)
  assert(JSON.parse(audit(result)).counts.disposition.withheld>0)
  assert.doesNotMatch(share(result),/MEDIA_MISMATCH|Source line|border1/)
})

test('Successful candidate still flags omitted BGP logging at the original line',()=>{
  const raw=readFileSync('test-pack/examples/C01-asr920-bgp-acl.cfg','utf8')
    .replace(' bgp router-id',' bgp log-neighbor-changes\n bgp router-id')
  const result=convert(raw,{source:'iosxe',target:'eos',confirmed:true})
  assert.equal(result.status,'candidate ready for lab')
  assert.match(diagnostics(result.findings),/WARNING OMITTED_SETTING \| Source line 32 \| BGP neighbor logging omitted/)
  assert.match(report(result),/\| 32 \| .*logging/)
})

test('Native CLI reports actual command lines, including blanks, without leaking operator text',t=>{
  const tmp=mkdtempDisposableSync(join(tmpdir(),'routeshift-source-'))
  t.after(()=>tmp.remove())
  const file=join(tmp.path,'PRIVATE_PATH.cfg')
  const source=readFileSync('test-pack/public-lab/L01-ios-static.cfg','utf8')
  writeFileSync(file,'! heading\r\n\r\nunknown PRIVATE_MARKER\r\npassword PRIVATE_PASSWORD\r\n'+source)
  const run=()=>spawnSync(process.execPath,['src/cli/index.ts','--input',file,'--source','ios','--target','eos','--confirm','--out',tmp.path],{encoding:'utf8',timeout:20000})
  const result=run()
  assert.equal(result.status,3)
  assert.match(result.stderr,/UNPARSED \| Source line 3/)
  assert.match(result.stderr,/CREDENTIAL \| Source line 4/)
  assert.doesNotMatch(result.stdout+result.stderr,/PRIVATE_/)
  writeFileSync(file,Buffer.concat([Buffer.from('! comment\r\n\r\n'),Buffer.from([0xff])]))
  assert.equal(readSource(file),'! comment\r\n\r\n\ufffd')
  const malformed=run()
  assert.equal(malformed.status,3)
  assert.match(malformed.stderr,/INVALID_TEXT \| Source line 3/)
})
