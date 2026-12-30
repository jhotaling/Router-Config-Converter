import {cpSync,existsSync as exists,readFileSync as read,writeFileSync as write,readdirSync,mkdirSync,mkdtempSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {join,resolve,basename,dirname,relative} from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const hash=b=>createHash('sha256').update(b).digest('hex')
const json=f=>JSON.parse(read(f,'utf8'))
function run(command,args,opts={}){
  const child=spawnSync(command,args,{stdio:'inherit',windowsHide:true,...opts})
  if(child.error) throw child.error
  assert.equal(child.status,0,command+' did not complete successfully.')
}
const node=(...args)=>run(process.execPath,args)
if(process.platform!=='win32') throw Error('Use Windows for packaging. The build and offline app work independently.')
node('build.mjs')
const manifest=json('dist/manifest.json')
const tag='RouteShift-'+manifest.version+'-'+manifest.buildId.slice(0,12)
mkdirSync('scratch',{recursive:true})
mkdirSync('release',{recursive:true})
const staging=mkdtempSync(resolve('scratch','package-'))
const app=join(staging,'app'), dev=join(staging,'developer')
mkdirSync(app);mkdirSync(dev)
const copy=(name,dir,to=name)=>cpSync(name,join(dir,to),{recursive:true})
for(const f of ['RouteShift.html','routeshift.mjs','manifest.json']) copy('dist/'+f,app,f)
for(const d of [app,dev]){
  for(const f of ['INSTALL.md','QUICKSTART.md','SUPPORT.md','NOTICES.md']) copy(f,d)
}
copy('test-pack/examples',app,'examples')
copy('src/reports/audit.schema.json',app,'audit.schema.json')
for(const id of ['S01','C01']){
  const input=readdirSync('test-pack/examples').find(name=>name.startsWith(id+'-'))
  node(join(app,'routeshift.mjs'),'--input',join(app,'examples',input),'--source','iosxe','--target','eos','--confirm','--out',join(app,'examples',id))
}
for(const f of ['src','scripts','tests','test-pack','docs','CONTRACT.md','README.md','RouteShift-12-agent-prompt.md','build.mjs','tsconfig.json','package.json','package-lock.json','.gitignore','.gitattributes']) copy(f,dev)
for(const vendor of ['esbuild/LICENSE.md','typescript/LICENSE.txt','playwright-core/LICENSE','@types/node/LICENSE','undici-types/LICENSE']){
  copy('node_modules/'+vendor,dev,'licenses/'+vendor.replaceAll('/','-')+'.txt')
}
for(const name of ['conversion','behavior','matrix','acceptance','resilience','intake']){
  const q='qa/'+name
  for(const f of readdirSync(q)){
    if(f==='evidence'||f.startsWith('.'))continue
    if(/\.(mjs|md|json)$/.test(f)||f==='holdouts')copy(q+'/'+f,dev)
  }
  const evidence=q+'/evidence'
  if(name==='matrix')continue // Compact results.json and advanced.json are stored beside the runners.
  const records=exists(evidence)?readdirSync(evidence).filter(f=>f.startsWith(manifest.buildId.slice(0,12))):[]
  for(const f of records)copy(evidence+'/'+f,dev)
  if(!records.length)console.warn('Independent evidence is pending for '+q+' on this build.')
}
for(const f of ['QA.md','ISSUES.md','evidence'])if(exists(f))copy(f,dev)
const summary={...manifest,archives:{}}
for(const dir of [app,dev]){
  const file=tag+'-'+basename(dir)+'.zip'
  const zip=join(staging,file), extracted=dir+'-extracted'
  run('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory($env:RS_SOURCE,$env:RS_ZIP); [IO.Compression.ZipFile]::ExtractToDirectory($env:RS_ZIP,$env:RS_CHECK)"],
    {env:{...process.env,RS_SOURCE:dir,RS_ZIP:zip,RS_CHECK:extracted}})
  for(const entry of readdirSync(dir,{recursive:true,withFileTypes:true})){
    if(!entry.isFile())continue
    const origin=join(entry.parentPath,entry.name)
    assert.deepEqual(hash(read(origin)),hash(read(join(extracted,relative(dir,origin)))))
  }
  if(dir===app){
    for(const [name,expected] of Object.entries(manifest.hashes)) assert.equal(hash(read(join(extracted,name))),expected)
    node(join(extracted,'routeshift.mjs'),'--input',join(extracted,'examples','C01-asr920-bgp-acl.cfg'),'--source','iosxe','--target','eos','--map',join(extracted,'examples','C01','mapping.json'),'--confirm','--out',join(staging,'check'))
    assert.deepEqual(read(join(extracted,'examples','C01','candidate.cfg')),read(join(staging,'check','candidate.cfg')))
  }
  const out=resolve('release',file)
  cpSync(zip,out)
  summary.archives[file]=hash(read(out))
  console.log('Verified',file)
}
write(join('release',tag+'-checksums.json'),JSON.stringify(summary,null,2)+'\n')
