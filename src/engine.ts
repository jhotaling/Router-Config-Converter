import type {Adapter, Detection, Finding, Model, Options, OS, OutputLine, ParseContext, Result, Statement} from './types.ts'
import {emptyModel} from './common.ts'
import {prepare} from './import/index.ts'
import {directions,profiles} from './profiles.ts'
import {compareServices,mapPorts} from './services/index.ts'
import {compareRouting,validateRouting} from './routing/index.ts'
import {prefixKey} from './routing/ip.ts'
import {indexTrace} from './trace.ts'
import * as cisco from './vendors/cisco-ios/index.ts'
import * as eos from './vendors/eos/index.ts'
import * as junos from './vendors/junos/index.ts'
import * as nxos from './vendors/nxos/index.ts'
import * as frr from './vendors/frr/index.ts'

const adapters:Record<OS,Adapter>={ios:cisco,iosxe:cisco,eos,junos,nxos,frr}
export const version='0.2.0'
const supported=(value:unknown):value is OS=>typeof value==='string' && Object.hasOwn(adapters,value)
const error=(code:string,message:string,lines:number[]=[]):Finding=>({code,message,severity:'error',lines})

function parse(os:OS,input:ReturnType<typeof prepare>,target:OS){
  const model=emptyModel(os), findings:Finding[]=[...input.findings]
  const statements:Statement[]=input.lines.map(l=>({
    line:l.n,text:l.skip?l.text:'[unrecognized statement hidden]',
    status:l.skip?'intentionally omitted':'unparsed', targets:[],
    reason:l.skip?'Non-configuration line or protected text':'No rule matched this statement.'
  }))
  const ctx:ParseContext={
    os,target,model,lines:input.lines,
    mark(n,object,reason){
      const row=statements[n-1], l=input.lines[n-1]
      if(!row||l.skip||row.status==='unsupported') return
      row.status='transformed'
      row.text=' '.repeat(l.indent)+l.text
      row.object=object
      row.reason=reason??'Translate the effective setting for '+object+'.'
    },
    omit(n,reason,kind){
      const row=statements[n-1]
      if(!row||input.lines[n-1].skip||row.status==='unsupported') return
      row.status='intentionally omitted'
      row.reason=reason
      row.text='[omitted]'
      if(kind==='setting') findings.push({code:'OMITTED_SETTING',severity:'warning',message:reason,lines:[n]})
    },
    issue(n,code,message,severity='error'){
      findings.push({code,message,severity,lines:n>0?[n]:[]})
      const row=statements[n-1]
      if(row&&severity==='error'){
        row.status='unsupported'
        row.reason=message
        row.text='[unsupported statement hidden]'
        delete row.object
      }
    }
  }
  try {adapters[os].parse(ctx)}
  catch {findings.push(error('SOURCE_PARSE','This input could not be parsed safely. Check the dialect, hierarchy and numeric values.'))}
  const unknown=statements.filter(s=>s.status==='unparsed').map(s=>s.line)
  if(unknown.length) findings.push(error('UNPARSED','No translation rule matched. Check the selected source OS and inspect the original command. Unrecognized text is hidden for privacy.',unknown))
  for(const f of input.findings) if(f.severity==='error') for(const n of f.lines){
    const row=statements[n-1]
    if(row){row.status='needs input';row.reason=f.message}
  }
  return {model,findings,statements}
}

function compareInterfaces(a:Model,b:Model,findings:Finding[]){
  if(a.hostname!==b.hostname) findings.push(error('HOSTNAME_CHANGED','The target hostname differs from the source.',a.hostnameLines))
  const byName=new Map(b.ports.map(p=>[p.name,p]))
  const keys=(list:string[])=>list.map(prefixKey).sort().join(',')
  for(const p of a.ports){
    const q=byName.get(p.name)
    if(!q){findings.push(error('PORT_LOSS','Target interface '+p.name+' is missing.',p.lines));continue}
    byName.delete(p.name)
    const differences:string[]=[]
    if(p.kind!==q.kind) differences.push('type')
    if(p.shutdown!==q.shutdown) differences.push('administrative state')
    if(keys(p.addresses)!==keys(q.addresses)) differences.push('addresses')
    if((p.vrf??'default')!==(q.vrf??'default')) differences.push('VRF')
    if(p.description!==q.description) differences.push('description')
    if(p.mtu!==q.mtu) differences.push('MTU')
    if(differences.length) findings.push(error('PORT_DRIFT','Re-reading '+p.name+' changed '+differences.join(', ')+'.',p.lines))
  }
  if(byName.size||b.ports.length!==a.ports.length) findings.push(error('PORT_SET','Target interface count or identity changed. Review the port map.',a.ports.map(p=>p.lines[0])))
  const hasFamily=(os:OS,v6:boolean)=>a.routes.some(r=>(os!=='eos'||!r.vrf)&&r.prefix.includes(':')===v6)
    ||a.ports.some(p=>(os!=='eos'||!p.vrf)&&p.addresses.some(ip=>ip.includes(':')===v6))
  const v6=hasFamily(b.os,true),v4=hasFamily(b.os,false)
  const refs=(ipv6:boolean)=>[
    ...a.routes.filter(r=>r.prefix.includes(':')===ipv6).flatMap(r=>r.lines),
    ...a.ports.filter(p=>p.addresses.some(ip=>ip.includes(':')===ipv6)).flatMap(p=>p.lines),
    ...(!ipv6?[...(a.bgp?.lines??[]),...(a.ospf?.lines??[])]:[])
  ]
  if(b.os==='eos' && (v4||a.bgp||a.ospf) && b.ipRouting!==true) findings.push(error('FORWARDING_V4','EOS IPv4 routing has not been enabled.',refs(false)))
  if((b.os==='iosxe'||b.os==='ios')&&b.ipRouting===false&&
     (a.routes.some(r=>!r.prefix.includes(':'))||a.bgp||a.ospf||
      a.ports.some(p=>!p.shutdown&&p.kind!=='loopback'&&p.addresses.some(ip=>!ip.includes(':')))))
    findings.push(error('FORWARDING_V4','Cisco IPv4 forwarding is disabled for a routed service.',refs(false)))
  if((b.os==='eos'||b.os==='iosxe'||b.os==='ios') && v6 && b.ipv6Routing!==true) findings.push(error('FORWARDING_V6','IPv6 routing has not been enabled.',refs(true)))
  if(a.ipRouting===false&&b.ipRouting!==false&&hasFamily(a.os,false)) findings.push(error('FORWARDING_CHANGED','Source IPv4 routing was disabled.',refs(false)))
  if(a.ipv6Routing===false&&b.ipv6Routing!==false&&hasFamily(a.os,true)) findings.push(error('FORWARDING_CHANGED','Source IPv6 routing was disabled.',refs(true)))
}

function resolveOptions(opt:Options,detection:Detection,problems:Finding[]){
  let source=opt.source==='auto'?detection.os:opt.source
  let target=opt.target
  if(!supported(source)){
    problems.push(error('DIALECT','Choose a source OS. The input does not identify one unambiguously.'))
    source='iosxe'
  }
  if(!supported(target)){
    problems.push(error('BAD_TARGET','Choose a supported target OS.'))
    target='eos'
  }
  if(!directions[source].includes(target)) problems.push(error('DIRECTION','This conversion direction is unavailable. Choose another target.'))
  const result:Options={source,target,fragment:opt.fragment===true,confirmed:opt.confirmed===true}
  for(const side of ['source','target'] as const){
    const profile=profiles[side==='source'?source:target]
    const detected=side==='source'&&detection.os===source?detection:undefined
    const model=opt[`${side}Model`]||detected?.model||profile.models[0]
    const release=opt[`${side}Version`]||detected?.version||profile.versions[0]
    if(!profile.models.includes(model)||!profile.versions.includes(release)){
      problems.push(error('UNSUPPORTED_PROFILE','Select a supported '+side+' model and release template.'))
    }else{
      result[`${side}Model`]=model
      result[`${side}Version`]=release
    }
  }
  const port=(s:unknown)=>typeof s==='string'&&/^[A-Za-z][\w./-]{0,63}$/.test(s)
  if(opt.mapping!==undefined){
    if(!opt.mapping||typeof opt.mapping!=='object'||Array.isArray(opt.mapping)||Object.entries(opt.mapping).some(([k,v])=>!port(k)||(!port(v)&&v!==''))){
      problems.push(error('BAD_MAP','Use a map of valid source and target interface names.'))
    }else result.mapping={...opt.mapping}
  }
  if(opt.inventory!==undefined){
    const field=(v:unknown)=>v===undefined||typeof v==='string'&&/^[\w ,.+/-]{0,40}$/.test(v)
    if(!Array.isArray(opt.inventory)||opt.inventory.length>4096||opt.inventory.some(i=>!i||!port(i.name)||!field(i.speed)||!field(i.media))){
      problems.push(error('BAD_INVENTORY','Review the target inventory names, media and speeds.'))
    }else result.inventory=opt.inventory.map(({name,speed,media,reserved,breakout,management})=>({name,speed,media,reserved:!!reserved,breakout:!!breakout,management:!!management}))
  }
  return result as Options & {source:OS}
}

export function convert(raw:string,opt:Options):Result{
  const input=prepare(raw), detection=input.detection
  const problems:Finding[]=[]
  const options=resolveOptions(opt,detection,problems)
  const {source,target}=options
  const {model:before,findings,statements}=parse(source,input,target)
  if(!input.lines.length){
    return {version,status:'blocked',options,detection,before,after:emptyModel(target),mappings:[],statements,output:[],findings,candidate:null}
  }
  findings.unshift(...problems)
  let mappings:Result['mappings']=[], after=emptyModel(target)
  const output:OutputLine[]=[]
  const failed=()=>findings.some(f=>f.severity==='error')
  try{
    if(!before.ports.length&&!before.routes.length&&!before.bgp&&!before.ospf&&!before.vlans.length){
      findings.push(error('NO_NETWORK','No usable network objects were found. Check the file and source OS.'))
    }
    // Locate commands before display redaction. Only numeric references leave
    // the locator, including for a directive already rejected during parsing.
    validateRouting(before,options,findings,input.lines)
    const mapped=structuredClone(before)
    mappings=mapPorts(mapped,options,findings,input.lines)
    if(!options.confirmed) findings.push({severity:'warning',code:'UNCONFIRMED',message:'Review and confirm the port assignments and lab inventory before export.',lines:[]})
    if(options.fragment) findings.push({severity:'warning',code:'FRAGMENT',message:'A partial input can hide required policies and defaults. Use a complete configuration to export.',lines:[]})
    // Check independent target constraints even when an unrelated source command
    // failed. A partial rendering is never returned or treated as a candidate.
    if(!problems.length&&!findings.some(f=>f.code==='SOURCE_PARSE')){
      let linkCount=0
      const globalRefs=new Map<string,number[]>()
      for(const s of statements){
        const normalized=s.text.trim().toLowerCase()
        if(/^(no )?(ip routing|ipv6 unicast-routing)$/.test(normalized)) globalRefs.set(normalized,[s.line])
      }
      adapters[target].render(mapped,(text,lines,reason)=>{
        if(!lines.length) lines=globalRefs.get(text.trim().toLowerCase())??[]
        linkCount+=lines.length
        if(linkCount>750000||/[\r\n\0]/.test(text)||output.length>=30000){
          findings.push(error('OUTPUT_LIMIT','The generated configuration exceeds the safe output limits. Review the size and structure of the affected scope.',lines))
          throw new RangeError('Output outside supported bounds')
        }
        output.push({text,lines:[...new Set(lines.filter(n=>n>0&&n<=statements.length))],reason:reason??(lines.length?'Native '+profiles[target].label+' syntax':'Generated target prerequisite')})
      },options,findings,input.lines)
    }
    if(!failed()){
      indexTrace(statements,output,mappings)
      const native=output.map(o=>o.text).join('\n')+'\n'
      const check=parse(target,prepare(native),target)
      after=check.model
      for(const f of check.findings.filter(f=>f.severity==='error')){
        const lines=[...new Set(f.lines.flatMap(n=>output[n-1]?.lines??[]))]
        findings.push({...error('TARGET_'+f.code,'Generated configuration check failed. '+f.message,lines),targetLines:f.lines})
      }
      compareInterfaces(mapped,after,findings)
      compareServices(mapped,after,findings,input.lines)
      compareRouting(mapped,after,findings,output,statements)
    }
  }catch{
    if(findings.at(-1)?.code!=='OUTPUT_LIMIT')
      findings.push(error('TRANSLATION_STOPPED','A conversion rule stopped without identifying a single source command. Review the source profile, values and mapping.'))
  }
  const flagged=new Set<number>()
  const continuations=new Map<number,number[]>()
  let start=0
  for(const s of statements){
    if(s.text!=='[continued]'){start=s.line;continue}
    if(!continuations.has(start))continuations.set(start,[])
    continuations.get(start)!.push(s.line)
  }
  for(const f of findings){
    if(continuations.size){
      const extra=f.lines.flatMap(n=>continuations.get(n)??[])
      if(extra.length){
        if(f.lines.length===1)f.primaryLine??=f.lines[0]
        f.lines.push(...extra)
      }
    }
    f.lines=[...new Set(f.lines.filter(n=>Number.isSafeInteger(n)&&n>0&&n<=statements.length))].sort((a,b)=>a-b)
    if(f.primaryLine&&!f.lines.includes(f.primaryLine))delete f.primaryLine
    if(f.severity!=='info') for(const n of f.lines) flagged.add(n)
    if(f.severity==='warning'&&['OMITTED_SETTING','EOS_MEDIA','EOS_SPEED'].includes(f.code)){
      for(const n of f.lines){
        const s=statements[n-1]
        if(!s.targets.length&&s.status==='transformed'&&(f.code==='OMITTED_SETTING'||/^(media-type|speed)\s/i.test(s.text.trim()))){
          s.status='intentionally omitted'
          s.reason=f.message
        }
      }
    }
  }
  if(failed()){
    for(const f of findings) if(f.severity==='error') for(const n of f.lines){
      const row=statements[n-1]
      if(f.primaryLine&&n!==f.primaryLine)continue
      if(row?.status==='transformed'||row?.status==='preserved'){row.status='needs input';row.reason=f.message}
    }
    for(const s of statements){
      if(s.status==='transformed'||s.status==='preserved'){s.status='withheld';s.reason='Recognized. Another issue prevented export of the configuration.'}
      s.targets=[]
    }
    output.length=0
    after=emptyModel(target)
  }else{
    const implicit=statements.filter(s=>s.status==='transformed'&&!s.targets.length&&!flagged.has(s.line)).map(s=>s.line)
    if(implicit.length) findings.push({code:'NO_DIRECT_OUTPUT',severity:'info',lines:implicit,
      message:'No separate target command was generated. Check the effective setting and platform default.'})
  }
  const status=failed()?'blocked':!options.confirmed||options.fragment?'needs review':'candidate ready for lab'
  const candidate=status==='candidate ready for lab'?output.map(o=>o.text).join('\n')+'\n':null
  return {version,status,options,detection,before,after,mappings,statements,output,findings,candidate}
}
