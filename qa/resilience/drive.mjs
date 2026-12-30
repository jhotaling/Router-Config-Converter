// Black-box CLI driver. Each attempt starts inside a unique directory owned by this runner.
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {join,dirname,relative} from 'node:path'
import {mkdtempSync,readFileSync,writeFileSync,readdirSync,existsSync,unlinkSync,rmdirSync} from 'node:fs'
import assert from 'node:assert/strict'
import {hash} from './forward.mjs'
import {options} from './expect.mjs'

export const here=fileURLToPath(new URL('.',import.meta.url))
export const root=fileURLToPath(new URL('../../',import.meta.url))
const read=path=>readFileSync(path,'utf8')
const cli=join(root,'dist','routeshift.mjs')
export const manifest=JSON.parse(read(join(root,'dist','manifest.json')))
export function verify(){
  assert.equal(hash(JSON.stringify(manifest.hashes)),manifest.buildId)
  for(const name of ['RouteShift.html','routeshift.mjs']){
    assert.equal(hash(readFileSync(join(root,'dist',name))),manifest.hashes[name],'Distribution changed, regenerate all evidence')
  }
}
export function load(t){
  const data=read(join(root,'test-pack/examples',t.file)).replaceAll('\r\n','\n')
  assert.equal(hash(data),t.digest,t.id+' input changed, revisit baseline')
  return data
}
export function session(t,action){
  const temp=mkdtempSync(join(here,'.qa-'))
  assert.equal(dirname(temp),dirname(join(here,'scratch')))
  const out=join(temp,'out')
  try{
    const execute=(source,overrides={})=>{
      writeFileSync(join(temp,'input.cfg'),source)
      writeFileSync(join(temp,'options.json'),JSON.stringify({...options(t),...overrides}))
      const args=[relative(temp,cli),'--input','input.cfg','--options','options.json','--out','out']
      const p=spawnSync(process.execPath,args,{cwd:temp,timeout:60000,encoding:'utf8',maxBuffer:8*1024*1024})
      if(p.error||![0,2,3].includes(p.status)) throw Error('CLI execution failure '+String(p.status))
      const files=Object.fromEntries(readdirSync(out).map(f=>[f,read(join(out,f))]))
      return {code:p.status,files,stdout:p.stdout,stderr:p.stderr,audit:JSON.parse(files['audit.json']),candidate:files['candidate.cfg']}
    }
    return action(execute)
  }finally{
    // Only files produced in this unique temporary directory. Never recursively delete.
    if(existsSync(out)){
      for(const item of readdirSync(out,{withFileTypes:true})){
        assert(item.isFile())
        unlinkSync(join(out,item.name))
      }
      rmdirSync(out)
    }
    for(const f of ['input.cfg','options.json'])if(existsSync(join(temp,f)))unlinkSync(join(temp,f))
    rmdirSync(temp)
  }
}
