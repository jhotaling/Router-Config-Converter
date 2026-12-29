import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { prepare, readConfig, MAX_BYTES, MAX_LINES } from './index.ts'

test('all supplied inputs retain usable configuration and the expected dialect',()=>{
  for (const [file,os] of Object.entries({
    'examples/C01-asr920-bgp-acl.cfg':'iosxe','examples/C02-asr920-evc.cfg':'iosxe',
    'examples/N01-asr920-qinq.cfg':'iosxe','examples/S01-asr920-static.cfg':'iosxe',
    'examples/S02-junos-dual-stack.set':'junos','public-lab/L01-ios-static.cfg':'ios',
    'public-lab/L02-ios-border.cfg':'ios','public-lab/L03-veos-spine.cfg':'eos'
  })) {
    const input=readFileSync(new URL('../../test-pack/'+file,import.meta.url),'utf8')
    const result=prepare(input)
    assert.deepEqual(result.findings,[],file)
    assert.equal(result.detection.os,os,file)
    assert.deepEqual(result.lines.map(l=>l.n),input.trimEnd().split('\n').map((_,i)=>i+1),file)
  }
})

test('ambiguous or mixed syntax is never auto-selected',()=>{
  assert.equal(prepare('hostname example\nip routing').detection.ambiguous,true)
  assert.equal(prepare('version 17.3\nfrr version 9.0').detection.os,'unknown')
  assert.equal(prepare('feature lacp\ninterface Ethernet1/2').detection.os,'nxos')
  assert.equal(prepare('frr version 9.0\ninterface eth0').detection.os,'frr')
  assert.equal(prepare('system {\n host-name edge;\n}').detection.os,'junos')
})

test('BOM, CRLF, wrappers, indentation and continuations preserve traceable line numbers',()=>{
  const data=prepare('\uFEFFsw#show running-config\r\n!\r\nhostname test\r\ninterface Ethernet1\r\n   description WAN \\\r\n  Transit\r\n\r\nend\r\n')
  assert.deepEqual(data.lines.filter(l=>l.skip).map(l=>l.n),[1,2,6,7])
  assert.deepEqual(data.lines[4],{text:'description WAN Transit',n:5,indent:3})
  assert.equal(data.lines.at(-1)?.n,8)
})

test('credentials, key blocks and comments are withheld without suppressing send-community',()=>{
  const data=prepare([
    'hostname test','! Canary','username admin secret 9 Canary','snmp-server community Canary ro',
    'set system root-authentication encrypted-password "Canary"','neighbor 192.0.2.1 password Canary',
    '-----BEGIN PRIVATE KEY-----','Canary','-----END PRIVATE KEY-----','key-string Canary',
    'neighbor 192.0.2.1 send-community extended','description api_key=Canary'].join('\n'))
  assert.ok(!JSON.stringify(data).includes('Canary'))
  assert.deepEqual(data.findings.find(f=>f.code==='CREDENTIAL')?.lines,[3,4,5,6,7,10,12])
  assert.deepEqual(data.lines.filter(l=>!l.skip).map(l=>l.n),[1,11])
})

test('commands inside banners never become configuration or detection hints',()=>{
  for (const banner of ['banner motd ^C\nfrr version 8.1\n^C','banner login #frr version 8.1#','banner motd\nfrr version 8.1\nEOF']) {
    const data=prepare(banner+'\nversion 17.9')
    assert.equal(data.detection.os,'iosxe')
    assert.equal(data.lines.filter(l=>!l.skip).length,1)
    assert.equal(data.findings[0].code,'BANNER_OMITTED')
  }
})

test('bad imports and unfinished protected blocks fail closed',async()=>{
  for (const input of ['','!\n# only comments','\u0000hostname test','\ufffd','--More--','hostname test\nbanner motd ^C\nprivate',
    'description partial\\','x'.repeat(8193),'\n'.repeat(MAX_LINES+2),'x'.repeat(MAX_BYTES+1)]) {
    assert.ok(prepare(input).findings.some(f=>f.severity==='error'))
  }
  assert.equal(await readConfig(new Blob(['hostname test'])),'hostname test')
  await assert.rejects(readConfig(new Blob([new Uint8Array([0xff])])),/UTF-8/)
  await assert.rejects(readConfig(new Blob([new Uint8Array(MAX_BYTES+1)])),/4 MiB/)
})
