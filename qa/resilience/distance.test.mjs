import test from 'node:test'
import assert from 'node:assert/strict'
import { parse } from '../behavior/network.mjs'
import { distanceCompetition } from '../behavior/probes.mjs'
const stanza=(dialect,after='')=>distanceCompetition(parse('interface Loopback0\n ip address 192.0.2.1/32\nrouter bgp 65111\n'+after,dialect))

test('Implicit route priorities are dialect aware',()=>{
  for(const dialect of ['ios','iosxe','frr']){
    assert.deepEqual(stanza(dialect),{values:[20,200,200],winners:['bgp','alternate','alternate']})
  }
  assert.deepEqual(stanza('eos'),{values:[200,200,200],winners:['alternate','alternate','alternate']})
})
test('External, internal and local preferences are compared independently',()=>{
  assert.deepEqual(stanza('eos',' distance bgp 20 200 200'),stanza('ios'))
  assert.deepEqual(stanza('frr',' distance bgp 200 200 200'),stanza('eos'))
  assert.deepEqual(stanza('iosxe',' distance bgp 110 100 255'),{values:[110,100,255],winners:['tie','bgp','alternate']})
  assert.deepEqual(stanza('eos',' distance bgp 120 111 10'),{values:[120,111,10],winners:['alternate','alternate','bgp']})
})
test('A malformed, repeated or misplaced override cannot pass as a default',()=>{
  for(const cmd of ['distance bgp 20 40','distance bgp 0 200 200','distance bgp 20 256 200','distance bgp 1 2 3 extra',
    'distance bgp 20 200 200\ndistance bgp 50 200 200']){
    assert.throws(()=>stanza('iosxe',' '+cmd))
  }
  assert.throws(()=>parse('interface Loopback0\n distance bgp 1 2 3','eos'))
})
