import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseMap, inventoryIssue, link, tint } from './view.ts'
import { examples } from '../examples.ts'
import { convert } from '../engine.ts'

test('UI never inserts configuration text as executable markup',()=>{
  for(const raw of ['description <img src=x>', '[unknown] <a>', 'set system host-name </code>']){
    assert(!tint(raw).includes('<img'))
    assert(!tint(raw).includes('<a>'))
    assert(!tint(raw).includes('</code>'))
    assert(tint(raw).includes('&lt;'))
  }
})
test('Mapping import validates flat physical names and rejects metadata',()=>{
  assert.deepEqual(parseMap('{"ge-0/0/0.0":"Ethernet1"}'),{'ge-0/0/0.0':'Ethernet1'})
  for(const text of ['{"x":"a b"}','{"constructor":"Ethernet1"}','{"__proto__":{}}','[]','null','{"id":"<img>"}'])assert.throws(()=>parseMap(text))
})
test('Inventory editor accepts supported speed patterns and prevents duplicate names',()=>{
  assert.equal(inventoryIssue([{name:'Ethernet1',speed:'1/10G',media:'SFP+'}]),'')
  assert(inventoryIssue([{name:'Ethernet1'},{name:'ethernet1'}]))
  assert(inventoryIssue([{name:'Ethernet 1'}]))
})
test('Review maps one-based source and target lines in both directions',()=>{
  const sample=examples.find(e=>e.id==='S01')!
  const r=convert(sample.text,{source:sample.source,target:sample.target,confirmed:true})
  const p=link(r,{side:'src',n:6})
  assert(p.dst.length>0)
  for(const n of p.dst)assert(link(r,{side:'dst',n}).src.includes(6))
})
