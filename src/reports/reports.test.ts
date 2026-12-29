import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync} from 'node:fs'
import {convert} from '../engine.ts'
import {audit,canExport,mapping,report,share} from './index.ts'

const input=readFileSync('test-pack/examples/S01-asr920-static.cfg','utf8')
const options={source:'iosxe',target:'eos',confirmed:true} as const

test('Full inventory, dispositions, line links and physical mappings round trip without native command text',()=>{
  const result=convert(input,options)
  assert(canExport(result))
  const json=JSON.parse(audit(result))
  assert.equal(json.statements.length,input.trim().split('\n').length)
  assert(json.statements.every((s:any)=>s.line&&s.status&&s.reason&&Array.isArray(s.targets)&&!('text' in s)))
  assert(json.output.every((s:any)=>s.line&&s.reason&&Array.isArray(s.lines)&&!('text' in s)))
  assert.equal(json.inventory.before.staticRoutes,1)
  assert.equal(json.inventory.after.staticRoutes,1)
  assert.equal(json.inventory.after.interfaces,3)
  const map=JSON.parse(mapping(result))
  assert(!('Loopback0' in map))
  assert.equal(convert(input,{...options,mapping:map}).candidate,result.candidate)
  assert.match(report(result),/192\.0\.2\.2/)
  assert.doesNotMatch(share(result),/192\.0\.2\.2|Ethernet|Loopback|EDGE-SIMPLE|WAN handoff/)
  assert.doesNotMatch(audit(result),/WAN handoff/)
})

test('On failures all reports exclude raw credentials and unfamiliar commands',()=>{
  const result=convert('password PRIVATE_DATA\nsurprise UNKNOWN_MARKER\n'+input,options)
  assert(!canExport(result))
  for(const render of [audit,report,mapping,share]){
    assert.doesNotMatch(render(result),/PRIVATE_DATA|UNKNOWN_MARKER/)
  }
  result.findings.push({severity:'error',code:'TEST',message:'![inert](file:x) <b>tag</b> | column',lines:[1]})
  assert.doesNotMatch(report(result),/!\[inert\]|<b>/)
  assert.doesNotMatch(share(result),/inert|column|TEST/)
  assert.equal(canExport({...result,status:'candidate ready for lab',candidate:'stale'}),false)
  const reviewed=convert(input,{...options,confirmed:false})
  assert.equal(canExport(reviewed),false)
})

test('Report separates source, primary, target and file-level findings and groups repeated omissions',()=>{
  const result=convert(input,options)
  result.findings=[
    {severity:'error',code:'TARGET_UNPARSED',message:'Review the target.',lines:[8,7,2,6,8],primaryLine:7,targetLines:[5,4,14]},
    {severity:'error',code:'DIALECT',message:'Check profile.',lines:[]},
    ...Array.from({length:1000},(_,n)=>({severity:'warning' as const,code:'OMITTED_SETTING',message:'Manual replacement needed.',lines:[n+1]}))
  ]
  const detail=report(result)
  assert.match(detail,/Source lines \| Main line \| Output lines/)
  assert.match(detail,/\| 2, 6-8 \| 7 \| 4-5, 14 \|/)
  assert.match(detail,/\| File or settings \|/)
  assert.match(detail,/\| 1-1000 \|/)
  assert.equal(detail.match(/Manual replacement needed/g)?.length,1)
  const parsed=JSON.parse(audit(result))
  assert.equal(parsed.findings.length,1002)
  assert.equal(parsed.findings[0].primaryLine,7)
  assert.deepEqual(parsed.findings[0].targetLines,[5,4,14])
  assert.doesNotMatch(share(result),/Manual replacement|Review the target|1-1000/)
})
