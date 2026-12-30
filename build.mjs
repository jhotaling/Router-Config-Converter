import {build} from 'esbuild'
import {readFileSync as read, writeFileSync as write, mkdirSync, watch} from 'node:fs'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))

function examples(){
  const examples=[
    ['S01','Routed edge','iosxe','eos','S01-asr920-static.cfg'],
    ['C01','BGP and client ACL','iosxe','eos','C01-asr920-bgp-acl.cfg'],
    ['S02','Dual-stack transit','junos','eos','S02-junos-dual-stack.set'],
    ['C02','Tagged handoff','iosxe','eos','C02-asr920-evc.cfg'],
    ['N01','Double-tag isolation','iosxe','eos','N01-asr920-qinq.cfg'],
    ['X01','Metro branch routes','iosxe','eos','X01-iosxe-edge.cfg'],
    ['X02','Regional VRFs','junos','iosxe','X02-junos-regional.set'],
    ['X03','Dual transit and failover','eos','junos','X03-eos-core.cfg'],
    ['X04','BGP and ACL policies','iosxe','eos','X04-iosxe-policy.cfg'],
    ['X05','Campus switching','nxos','eos','X05-nxos-campus.cfg'],
    ['X06','Routed fabric','frr','eos','X06-frr-fabric.cfg']
  ].map(([id,name,source,target,file])=>({id,name,source,target,text:read('test-pack/examples/'+file,'utf8').replaceAll('\r\n','\n')}))
  write('src/examples.ts',"// Generated from the synthetic examples by build.mjs\nimport type { OS } from './types.ts'\nexport const examples:{id:string;name:string;source:OS;target:OS;text:string}[] = "+JSON.stringify(examples,null,2)+'\n')
}
async function compile(){
  mkdirSync('dist',{recursive:true})
  examples()
  const common={bundle:true,write:false,charset:'utf8',legalComments:'inline'}
  const cli=await build({...common,entryPoints:['src/cli/index.ts'],platform:'node',target:'node24',format:'esm'})
  const web=await build({...common,entryPoints:['src/ui/index.ts'],outfile:'app.js',target:'es2022',format:'iife',minify:true})
  const script=web.outputFiles.find(f=>f.path.endsWith('.js')).text.replace(/<\/script/gi,'<\\/script')
  const styles=web.outputFiles.find(f=>f.path.endsWith('.css'))?.text??read('src/ui/style.css','utf8')
  const html=`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>RouteShift · Configuration translator</title>
<style>${styles}</style></head><body><main id="app"></main><noscript>Enable JavaScript to translate configurations offline.</noscript><script>${script}</script></body></html>`
  const hashes={}
  for(const [file,bytes] of [['RouteShift.html',html],['routeshift.mjs',cli.outputFiles[0].contents]]){
    write('dist/'+file,bytes)
    hashes[file]=createHash('sha256').update(bytes).digest('hex')
  }
  const buildId=createHash('sha256').update(JSON.stringify(hashes)).digest('hex')
  write('dist/manifest.json',JSON.stringify({version:JSON.parse(read('package.json')).version,buildId,hashes},null,2)+'\n')
  console.log('Built dist/RouteShift.html and dist/routeshift.mjs',buildId)
}
if(process.argv.includes('--examples')) examples()
else {
  await compile()
  if(process.argv.includes('--watch')){
    let pending
    watch('src',{recursive:true},(_,name)=>{
      if(name==='examples.ts')return
      clearTimeout(pending)
      pending=setTimeout(()=>compile().catch(e=>console.error(e.message)),250)
    })
  }
}
