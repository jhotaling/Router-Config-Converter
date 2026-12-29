import {test} from 'node:test'
import assert from 'node:assert/strict'
import {expandVlans,compressVlans,maskToLength,lengthToMask,wildcardToLength,lengthToWildcard} from '../src/common.ts'
test('contiguous masks and inverse masks cover /0 through /32',()=>{
  for(let n=0;n<=32;n++){
    assert.equal(maskToLength(lengthToMask(n)),n)
    assert.equal(wildcardToLength(lengthToWildcard(n)),n)
  }
  for(const s of ['255.255.1.0','1.2.3.4','0.0.0','300.1.1.1']) assert.equal(maskToLength(s),-1)
})
test('VLAN ranges normalize without accepting partial lists',()=>{
  assert.equal(compressVlans(expandVlans('10,12,11,14-16,10,20')),'10-12,14-16,20')
  for(const bad of ['0,1','4095','10-9','5-never','1,2,']) assert.deepEqual(expandVlans(bad),[])
})
