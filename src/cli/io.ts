import {
  closeSync,existsSync,lstatSync,mkdirSync,openSync,readFileSync,realpathSync,
  statSync,unlinkSync,writeFileSync,renameSync,readSync,fstatSync
} from 'node:fs'
import {join,resolve} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {MAX_BYTES} from '../import/index.ts'

export class UsageError extends Error {}

// Fail closed on non-files. Bound actual bytes read even if another process
// grows the file between the initial size check and the read.
function readBounded(file:string,limit:number):Buffer|null {
  if(!statSync(file).isFile()) throw new UsageError('Choose a regular, local file.')
  const fd=openSync(file,'r')
  try{
    const info=fstatSync(fd)
    if(!info.isFile()) throw new UsageError('Choose a regular, local file.')
    if(info.size>limit) return null
    const bytes=Buffer.alloc(info.size+1)
    let read=0
    while(read<bytes.length){
      const n=readSync(fd,bytes,read,bytes.length-read,null)
      if(!n) break
      read+=n
    }
    if(read!==info.size) throw new UsageError('An input changed while reading it. Retry with a stable copy.')
    return bytes.subarray(0,read)
  }finally{closeSync(fd)}
}

export function readSource(file:string):string {
  const input=readBounded(file,MAX_BYTES)
  // Trigger the same engine findings as UI input without loading oversized
  // data into memory. Malformed UTF-8 also gets a structured engine blocker.
  if(!input) return ' '.repeat(MAX_BYTES+1)
  // Keep line breaks intact. The shared importer rejects U+FFFD before
  // parsing, so it can identify the original row of an invalid UTF-8 byte.
  return new TextDecoder('utf8',{ignoreBOM:true}).decode(input)
}

export function readJSON(file:string):unknown {
  const bytes=readBounded(file,1024*1024)
  if(!bytes) throw new UsageError('Options and port maps must each fit in 1 MiB.')
  try{return JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes))}
  catch{throw new UsageError('Use valid UTF-8 JSON for options and port maps.')}
}

const manifest='.routeshift.json'
const outputs=['candidate.cfg','mapping.json','report.md','share.md','audit.json'] as const
type Output=(typeof outputs)[number]
export type Artifacts=Partial<Record<Output,string>>
const digest=(data:Buffer|string)=>createHash('sha256').update(data).digest('hex')
const clash='Output contains edited or unrelated files with matching names. Choose a new output folder. No existing candidate belongs to this run.'

function publish(dir:string,name:string,contents:string) {
  const temporary=join(dir,'.routeshift-'+randomUUID()+'.tmp')
  try{
    writeFileSync(temporary,contents,{flag:'wx',mode:0o600})
    renameSync(temporary,join(dir,name))
  }finally{if(existsSync(temporary)) unlinkSync(temporary)}
}

function validateDestination(dir:string,inputs:string[]){
  const marker=join(dir,manifest)
  const canonical=(s:string)=>process.platform==='win32'?s.toLowerCase():s
  const paths=inputs.filter(existsSync).map(p=>canonical(realpathSync(p)))
  const previous:Output[]=[]
  let hashes:Record<string,string>={}
  if(existsSync(marker)){
    if(!lstatSync(marker).isFile()||paths.includes(canonical(realpathSync(marker))))throw new UsageError(clash)
    const saved=readJSON(marker) as {generator?:string;hashes?:Record<string,string>}|null
    if(saved?.generator!=='RouteShift' || !saved.hashes) throw new UsageError(clash)
    hashes=saved.hashes
  }
  for(const name of outputs){
    const file=join(dir,name)
    const stats=lstatSync(file,{throwIfNoEntry:false})
    if(!stats)continue
    if(!stats.isFile()||stats.nlink>1||paths.includes(canonical(realpathSync(file)))||
      !hashes[name]||stats.size>128*1024*1024||hashes[name]!==digest(readFileSync(file)))throw new UsageError(clash)
    previous.push(name)
  }
  return previous
}

// A directory may be reused only for unchanged RouteShift files. Remove a
// managed stale candidate before converting. Publish a replacement last, so
// a failed conversion or report write cannot leave a plausible candidate.
export function withOutput(folder:string,inputs:string[],generate:()=>Artifacts){
  const dir=resolve(folder)
  mkdirSync(dir,{recursive:true,mode:0o700})
  if(!lstatSync(dir).isDirectory())throw new UsageError('Choose a local directory for output.')
  const lock=join(dir,'.routeshift.lock')
  try{writeFileSync(lock,'RouteShift\n',{flag:'wx',mode:0o600})}
  catch{throw new UsageError('Output is locked or read-only. Choose another folder.')}
  try{
    const previous=validateDestination(dir,inputs)
    if(previous.includes('candidate.cfg'))unlinkSync(join(dir,'candidate.cfg'))
    const artifacts=generate()
    const hashes=Object.fromEntries(Object.entries(artifacts).map(([name,data])=>[name,digest(data)]))
    for(const name of outputs){
      const content=artifacts[name]
      if(name!=='candidate.cfg'&&content!==undefined)publish(dir,name,content)
    }
    publish(dir,manifest,JSON.stringify({generator:'RouteShift',hashes},null,2)+'\n')
    if(artifacts['candidate.cfg']!==undefined) publish(dir,'candidate.cfg',artifacts['candidate.cfg'])
  }finally{unlinkSync(lock)}
}
