import {readdirSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
const unit=['src','tests'].flatMap(dir=>readdirSync(dir,{recursive:true}).filter(f=>/\.test\.(mjs|ts|js)$/.test(f)).map(f=>join(dir,f)))
for(const args of [['build.mjs'],['--test',...unit]]){
  const run=spawnSync(process.execPath,args,{stdio:'inherit'})
  if(run.status!==0) process.exit(run.status??1)
}
