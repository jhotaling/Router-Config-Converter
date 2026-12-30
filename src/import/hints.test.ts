import {test} from 'node:test'
import assert from 'node:assert/strict'
import {prepare} from './index.ts'
import {convert} from '../engine.ts'
import {examples} from '../examples.ts'
import {audit} from '../reports/index.ts'

test('source markers identify supported hardware and release families with original line numbers',()=>{
  const cases=[
    ['version 17.09.04a\nlicense udi pid ASR-920-24SZ-IM sn TEST_SERIAL','iosxe','ASR-920-24SZ-IM','17.x'],
    ['! Model ISR4331/K9\n! Cisco IOS XE Software, Version 16.12.5','iosxe','ISR 4331','16.x'],
    ['! device: spine1 (vEOS-lab, EOS-4.21.1.1F)','eos','vEOS','4.21.1.1F'],
    ['! device: spine (DCS-7020SR-24C2, EOS-4.29.2F)','eos','7020SR-24C2','4.x'],
    ['! Cisco IOS Software, IOSv Software, Version 15.7(3)M2','ios','IOSv','15.7'],
    ['# Model: vMX\nset version 23.4R2-S1.3','junos','vMX','23.x'],
    ['! model: N9K-C93180YC-EX\nversion 10.3(4a)\nfeature lacp','nxos','N9K-C93180YC-EX','10.x'],
    ['! platform Linux\nfrr version 9.1.2','frr','Linux','9.x']
  ]
  for(const [raw,os,model,version] of cases){
    const d=prepare('\uFEFF!\r\n'+raw.replaceAll('\n','\r\n')).detection
    assert.deepEqual([d.os,d.model,d.version],[os,model,version],JSON.stringify(d))
    assert.ok(d.modelLine&&d.modelLine>=2&&d.versionLine&&d.versionLine>=2)
    assert.doesNotMatch(JSON.stringify(d),/TEST_SERIAL/)
  }
})

test('unknown or inconsistent metadata is distinct from a detected template',()=>{
  for(const x of examples)assert.equal(prepare(x.text).detection.os,x.source,x.id)
  const d=prepare('! model ISR4331/K9\n! model ASR-920-24SZ-IM\nversion 16.12\nversion 17.4').detection
  assert.ok(d.modelConflict&&d.versionConflict)
  assert.equal(d.version,undefined)
  assert.equal(prepare('frr version 7.2.1').detection.unknownRelease,true)
  assert.equal(prepare('version 17.4R1.2;\nsystem {').detection.os,'junos')
  assert.equal(prepare('version 17.4\nfrr version 9.1').detection.os,'unknown')
  assert.equal(prepare('hostname leaf\n! device: vEOS EOS-4.29.1F\nversion 16.12').detection.os,'unknown')
})

test('banners, protected comments and descriptions cannot supply hardware or version hints',()=>{
  const d=prepare(['banner motd ^C','version 17.6','! model ASR-920-24SZ-IM','^C',
    '! password Arista','interface Gi0/1',' description ISR4331/K9',' ip address 192.0.2.1 255.255.255.0'].join('\n')).detection
  assert.equal(d.os,'ios')
  assert.equal(d.version,undefined)
  assert.equal(d.model,undefined)
})

test('explicit selections override detected templates while keeping evidence private',()=>{
  const input='! Model ISR4331/K9 TEST_SERIAL\nversion 16.12.4\n'+examples[0].text
  const auto=convert(input,{source:'auto',target:'eos'})
  assert.deepEqual([auto.options.source,auto.options.sourceModel,auto.options.sourceVersion],['iosxe','ISR 4331','16.x'])
  assert.equal(auto.candidate,null)
  assert.equal(auto.detection.observedRelease,'16.12.4')
  assert.doesNotMatch(audit(auto),/TEST_SERIAL/)
  const manual=convert(input,{source:'iosxe',target:'eos',sourceModel:'ASR-920-24SZ-IM',sourceVersion:'17.x'})
  assert.deepEqual([manual.options.sourceModel,manual.options.sourceVersion],['ASR-920-24SZ-IM','17.x'])
})
