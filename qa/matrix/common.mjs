import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { profiles } from '../../src/profiles.ts'
import { hash } from './checks.mjs'

const project=new URL('../../',import.meta.url)
export const text=path=>readFileSync(new URL(path,project),'utf8').replaceAll('\r\n','\n')
export function fingerprint(scripts) {
  const paths=readdirSync(new URL('src/',project),{recursive:true})
    .map(path=>path.replaceAll('\\','/'))
    .filter(path=>path.endsWith('.ts')&&!path.endsWith('.test.ts')&&!/^(?:ui\/|cli\/|examples\.ts)/.test(path))
    .map(path=>'src/'+path)
  paths.push('qa/matrix/common.mjs','qa/matrix/checks.mjs',...scripts)
  return hash(JSON.stringify(paths.sort().map(path=>[path,hash(text(path))])))
}
// Never derive coverage from a direction whitelist. Unavailable combinations
// must appear in the results. Source and target use the exact same axis.
export const axis=Object.entries(profiles).flatMap(([os,v])=>v.models.flatMap(model=>
  v.versions.map(release=>({os,model,release}))))
assert.equal(axis.length,20,'Update expected profile count when adding lab profiles')
assert.equal(new Set(axis.map(v=>JSON.stringify(v))).size,axis.length,'Duplicate profile')

export function publish(name,evidence,verify){
  const path='qa/matrix/'+name+'.json'
  const json=JSON.stringify(evidence,null,2)+'\n'
  if(verify){
    assert.ok(text(path)===json,'Results differ from '+path)
    console.log('Reproduced '+path)
  }else{
    writeFileSync(new URL(path,project),json)
    console.log('Wrote '+path)
  }
}
