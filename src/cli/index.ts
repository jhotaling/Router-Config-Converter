import {convert} from '../engine.ts'
import {profiles} from '../profiles.ts'
import {audit,canExport,mapping,report,share} from '../reports/index.ts'
import type {Options} from '../types.ts'
import {readJSON,readSource,UsageError,withOutput} from './io.ts'
import {diagnostics} from './diagnostics.ts'

const help=[
  'RouteShift | Offline configuration translator',
  '',
  'node routeshift.mjs --input edge.cfg --source iosxe --target eos --out review',
  'node routeshift.mjs --input edge.cfg --options lab.json --map review/mapping.json --confirm --out lab',
  '',
  '--input FILE     Local UTF-8 configuration, up to 4 MiB.',
  '--out FOLDER     New folder or unchanged RouteShift output. Use separate paths for inputs.',
  '--source OS      auto (default), iosxe, ios, eos, junos, nxos or frr.',
  '--target OS      Target OS. Required here or in the options file.',
  '--options FILE   JSON conversion options. Explicit CLI flags override matching fields.',
  '--map FILE       JSON object of physical source port names to target port names.',
  '--confirm        Approve explicit or suggested assignments for an isolated lab.',
  '--fragment       Review a partial input. Configuration export is withheld.',
  '--source-model NAME  --source-version RELEASE  --target-model NAME  --target-version RELEASE',
  '',
  'Lab profiles',
  ...Object.entries(profiles).map(([os,p])=>'  '+os+'   '+p.models.join(', ')+'   '+p.versions.join(', ')),
  '',
  'Writes audit.json, mapping.json, report.md, share.md, and a local digest manifest.',
  'Only exit 0 writes candidate.cfg. Exit 1 means invocation or file error, 2 needs review, 3 blocked.',
  'On a file error disregard all prior output. A previous candidate may remain if its folder is protected.'
].join('\n')

const fields=['input','out','map','options','source','target','source-model','target-model','source-version','target-version']
const flags=['fragment','confirm']

function parseArgs(argv:string[]){
  const args=new Map<string,string>()
  for(let i=0;i<argv.length;i++){
    const token=argv[i]
    const key=token.slice(2)
    if(!token.startsWith('--')||args.has(key)||![...fields,...flags].includes(key))
      throw new UsageError('Unknown or repeated flag. Run with --help for usage.')
    if(flags.includes(key)){args.set(key,'true');continue}
    const value=argv[++i]
    if(!value||value.startsWith('--'))throw new UsageError('A flag is missing its value. Run with --help for usage.')
    args.set(key,value)
  }
  return args
}

function record(v:unknown):v is Record<string,unknown>{
  return !!v&&typeof v==='object'&&!Array.isArray(v)
}
function options(args:Map<string,string>):Options{
  const supplied=args.has('options')?readJSON(args.get('options')!):{}
  if(!record(supplied))throw new UsageError('Options must be a JSON object.')
  const config:Record<string,unknown>={source:'auto',...supplied}
  const names=['source','target','sourceModel','targetModel','sourceVersion','targetVersion']
  const keys=[...names,'mapping','inventory','confirmed','fragment']
  if(Object.keys(config).some(k=>!keys.includes(k)))throw new UsageError('Unexpected field in options. Check spelling and capitalization.')
  for(const name of names){
    const arg=name.replace(/[A-Z]/g,c=>'-'+c.toLowerCase())
    if(args.has(arg))config[name]=args.get(arg)
    if(config[name]!==undefined&&typeof config[name]!=='string')throw new UsageError('Use strings for profile names and versions.')
  }
  if(!config.target)throw new UsageError('Choose --target or set target in --options.')
  if(args.has('confirm'))config.confirmed=true
  if(args.has('fragment'))config.fragment=true
  for(const name of ['confirmed','fragment']){
    if(config[name]!==undefined&&typeof config[name]!=='boolean')throw new UsageError('Use true or false for confirmed and fragment.')
  }
  if(args.has('map'))config.mapping=readJSON(args.get('map')!)
  if(config.mapping!==undefined&&(!record(config.mapping)||Object.values(config.mapping).some(v=>typeof v!=='string')))
    throw new UsageError('A port map must be a JSON object of source names to target names.')
  if(config.inventory!==undefined&&(!Array.isArray(config.inventory)||config.inventory.some(item=>
    !record(item)||typeof item.name!=='string'||Object.entries(item).some(([key,value])=>
      ['name','speed','media'].includes(key)?typeof value!=='string':
      ['reserved','breakout','management'].includes(key)?typeof value!=='boolean':true))))
    throw new UsageError('Check the inventory. Supply port names, optional speed and media strings and boolean status flags.')
  return config as unknown as Options
}

function main(argv:string[]){
  if(argv.length===1&&['--help','-h'].includes(argv[0])){console.log(help);return 0}
  const args=parseArgs(argv)
  const input=args.get('input'), out=args.get('out')
  if(!input||!out)throw new UsageError('Supply --input and --out. Run with --help for usage.')
  const inputs=[input,args.get('options'),args.get('map')].filter((v):v is string=>!!v)
  let code=1,summary='',notices=''
  withOutput(out,inputs,()=>{
    const result=convert(readSource(input),options(args))
    const ready=canExport(result)
    code=ready?0:result.status==='needs review'?2:3
    const count=result.findings.length
    summary='RouteShift | '+result.status+' | '+count+(count===1?' finding':' findings')+' | '+(ready?'candidate.cfg written':'candidate withheld')
    notices=diagnostics(result.findings)
    return {
      'audit.json':audit(result),
      'mapping.json':mapping(result),
      'report.md':report(result),
      'share.md':share(result),
      ...(ready?{'candidate.cfg':result.candidate!}:{})
    }
  })
  console.log(summary)
  if(notices)console.error(notices)
  return code
}

try{process.exitCode=main(process.argv.slice(2))}
catch(error){
  // OS and parser errors can contain a path or a portion of a private file.
  console.error('RouteShift | '+(error instanceof UsageError?error.message:'Could not read, convert or write the requested files. Check local paths and permissions. Disregard prior output.'))
  process.exitCode=1
}
