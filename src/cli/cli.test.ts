import assert from 'node:assert/strict'
import {test} from 'node:test'
import {join,resolve} from 'node:path'
import {existsSync,mkdtempDisposableSync,readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {tmpdir} from 'node:os'

const simple='test-pack/public-lab/L01-ios-static.cfg'
const complex='test-pack/examples/C01-asr920-bgp-acl.cfg'
const blocked='test-pack/examples/N01-asr920-qinq.cfg'
function run(out:string,source:string,...args:string[]){
  const exe=existsSync('dist/routeshift.mjs')?'dist/routeshift.mjs':'src/cli/index.ts'
  const result=spawnSync(process.execPath,[exe,'--out',out,'--input',source,...args],{encoding:'utf8',timeout:20000})
  assert.ifError(result.error)
  return result
}

test('CLI reuses only its own unchanged artifacts, withholds stale candidate and never overwrites a manual edit', t=>{
  const tmp=mkdtempDisposableSync(join(tmpdir(),'routeshift-cli-'))
  t.after(()=>tmp.remove())
  const out=tmp.path, candidate=join(out,'candidate.cfg'), report=join(out,'report.md')
  const args=['--source','iosxe','--target','eos','--confirm']
  const note=join(out,'manual.md')
  writeFileSync(note,'Unrelated work')
  assert.equal(run(out,complex,...args).status,0)
  const first=readFileSync(candidate,'utf8')
  assert.match(first,/router bgp 65010/)
  assert.match(readFileSync(report,'utf8'),/192\.0\.2\.2/)
  assert.equal(run(out,blocked,...args).status,3)
  assert.equal(existsSync(candidate),false)
  assert.match(readFileSync(report,'utf8'),/310\/42/)
  assert.equal(run(out,complex,...args).status,0)
  assert.equal(readFileSync(candidate,'utf8'),first)
  assert.equal(run(out,complex,...args,'--fragment').status,2)
  assert.equal(existsSync(candidate),false)
  assert.equal(run(out,complex,...args).status,0)
  writeFileSync(candidate,'My unpublished changes')
  assert.equal(run(out,blocked,...args).status,1)
  assert.equal(readFileSync(candidate,'utf8'),'My unpublished changes')
  assert.equal(readFileSync(note,'utf8'),'Unrelated work')
})

test('CLI options JSON, explicit assignment round trip, deterministic candidate, invalid invocation',t=>{
  const tmp=mkdtempDisposableSync(join(tmpdir(),'routeshift-cli-'))
  t.after(()=>tmp.remove())
  const out=tmp.path, opts=join(out,'lab.json'), candidate=join(out,'candidate.cfg')
  const mapping={'GigabitEthernet0/1':'Ethernet4'}
  writeFileSync(opts,JSON.stringify({source:'ios',target:'eos',mapping}))
  assert.equal(run(out,simple,'--options',opts).status,2)
  assert.equal(existsSync(candidate),false)
  assert.equal(run(out,simple,'--options',opts,'--confirm').status,0)
  assert.deepEqual(JSON.parse(readFileSync(join(out,'mapping.json'),'utf8')),mapping)
  const native=readFileSync(candidate,'utf8')
  assert.match(native,/interface Ethernet4/)
  assert.match(native,/192\.168\.2\.0\/24 10\.1\.11\.2/)
  const next=join(out,'new')
  assert.equal(run(next,simple,'--source','ios','--target','eos','--map',join(out,'mapping.json'),'--confirm').status,0)
  assert.equal(readFileSync(join(next,'candidate.cfg'),'utf8'),native)
  writeFileSync(opts,'{malformed SAMPLE_NEVER_SHOW')
  const failure=run(out,simple,'--options',opts)
  assert.equal(failure.status,1)
  assert.doesNotMatch(failure.stderr,/SAMPLE_NEVER_SHOW/)
  assert.equal(existsSync(candidate),false)
})

test('CLI refuses unrelated collisions, hides credentials, unknown commands and file paths, blocks oversized inputs', t=>{
  const tmp=mkdtempDisposableSync(join(tmpdir(),'routeshift-cli-'))
  t.after(()=>tmp.remove())
  const out=join(tmp.path,'artifacts')
  const file=join(tmp.path,'PRIVATE_PATH.cfg')
  const source=readFileSync(resolve(simple),'utf8')
  writeFileSync(file,'password PRIVATE_AUTH\nunknown PRIVATE_UNRECOGNIZED\n'+source)
  const args=['--source','ios','--target','eos','--confirm']
  const result=run(out,file,...args)
  assert.equal(result.status,3)
  assert.doesNotMatch(result.stdout+result.stderr,/PRIVATE_/)
  for(const name of readdirSync(out))assert.doesNotMatch(readFileSync(join(out,name),'utf8'),/PRIVATE_/)
  writeFileSync(file,Buffer.alloc(4194305))
  assert.equal(run(out,file,...args).status,3)
  assert.match(readFileSync(join(out,'audit.json'),'utf8'),/INPUT_LIMIT/)
  const manual=join(tmp.path,'candidate.cfg')
  writeFileSync(manual,'operator-owned')
  assert.equal(run(tmp.path,simple,...args).status,1)
  assert.equal(readFileSync(manual,'utf8'),'operator-owned')
})
