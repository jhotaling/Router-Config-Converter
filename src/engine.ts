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
export const version='0.1.0'
const supported=(value:unknown):value is OS=>typeof value==='string' && Object.hasOwn(adapters,value)
const error=(code:string,message:string,lines:number[]=[]):Finding=>({code,message,severity:'error',lines})

function parse(os:OS,input:ReturnType<typeof prepare>){
  const model=emptyModel(os), findings:Finding[]=[...input.findings]
  const statements:Statement[]=input.lines.map(l=>({
    line:l.n,text:l.skip?l.text:'[unrecognized statement hidden]',
    status:l.skip?'intentionally omitted':'unparsed', targets:[],
    reason:l.skip?'Non-configuration line or protected text':'No rule matched this statement.'
  }))
  const ctx:ParseContext={
    os,model,lines:input.lines,
    mark(n,object,reason){
      const row=statements[n-1], l=input.lines[n-1]
      if(!row||l.skip||row.status==='unsupported') return
      row.status='transformed'
      row.text=' '.repeat(l.indent)+l.text
      row.object=object
      row.reason=reason??'Translate the effective setting for '+object+'.'
    },
    omit(n,reason){
      const row=statements[n-1]
      if(!row||input.lines[n-1].skip||row.status==='unsupported') return
      row.status='intentionally omitted'
      row.reason=reason
      row.text='[omitted]'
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
  if(unknown.length) findings.push(error('UNPARSED','Unrecognized statements may change behavior. Review the highlighted lines in the original file.',unknown))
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
  if(byName.size||b.ports.length!==a.ports.length) findings.push(error('PORT_SET','Target interface count or identity changed. Review the port map.'))
  const globalOnly=b.os==='eos'
  const v6=a.routes.some(r=>(!globalOnly||!r.vrf)&&r.prefix.includes(':'))||a.ports.some(p=>(!globalOnly||!p.vrf)&&p.addresses.some(ip=>ip.includes(':')))
  const v4=a.routes.some(r=>(!globalOnly||!r.vrf)&&!r.prefix.includes(':'))||a.ports.some(p=>(!globalOnly||!p.vrf)&&p.addresses.some(ip=>ip.includes('.')))
  if(b.os==='eos' && (v4||a.bgp||a.ospf) && b.ipRouting!==true) findings.push(error('FORWARDING_V4','EOS IPv4 routing has not been enabled.'))
  if((b.os==='eos'||b.os==='iosxe') && v6 && b.ipv6Routing!==true) findings.push(error('FORWARDING_V6','IPv6 routing has not been enabled.'))
  if(a.ipRouting===false&&b.ipRouting!==false&&v4) findings.push(error('FORWARDING_CHANGED','Source IPv4 routing was disabled.'))
  if(a.ipv6Routing===false&&b.ipv6Routing!==false&&v6) findings.push(error('FORWARDING_CHANGED','Source IPv6 routing was disabled.'))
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
    const model=opt[`${side}Model`]||profile.models[0]
    const release=opt[`${side}Version`]||profile.versions[0]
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
  const {model:before,findings,statements}=parse(source,input)
  findings.unshift(...problems)
  let mappings:Result['mappings']=[], after=emptyModel(target)
  const output:OutputLine[]=[]
  const failed=()=>findings.some(f=>f.severity==='error')
  try{
    if(!before.ports.length&&!before.routes.length&&!before.bgp&&!before.ospf&&!before.vlans.length){
      findings.push(error('NO_NETWORK','No usable network objects were found. Check the file and source OS.'))
    }
    validateRouting(before,options,findings)
    const mapped=structuredClone(before)
    mappings=mapPorts(mapped,options,findings)
    if(!options.confirmed) findings.push({severity:'warning',code:'UNCONFIRMED',message:'Review and confirm the port assignments and lab inventory before export.',lines:[]})
    if(options.fragment) findings.push({severity:'warning',code:'FRAGMENT',message:'A partial input can hide required policies and defaults. Use a complete configuration to export.',lines:[]})
    if(!failed()){
      let linkCount=0
      const globalRefs=new Map<string,number[]>()
      for(const s of statements){
        const normalized=s.text.trim().toLowerCase()
        if(/^(no )?(ip routing|ipv6 unicast-routing)$/.test(normalized)) globalRefs.set(normalized,[s.line])
      }
      adapters[target].render(mapped,(text,lines,reason)=>{
        if(!lines.length) lines=globalRefs.get(text.trim().toLowerCase())??[]
        linkCount+=lines.length
        if(linkCount>750000) throw new Error('Source span limit')
        if(/[\r\n\0]/.test(text)||output.length>=30000) throw new Error('Output outside supported bounds')
        output.push({text,lines:[...new Set(lines.filter(n=>n>0&&n<=statements.length))],reason:reason??(lines.length?'Native '+profiles[target].label+' syntax':'Generated target prerequisite')})
      },options,findings)
      const native=output.map(o=>o.text).join('\n')+'\n'
      const check=parse(target,prepare(native))
      after=check.model
      for(const f of check.findings.filter(f=>f.severity==='error')){
        const lines=[...new Set(f.lines.flatMap(n=>output[n-1]?.lines??[]))]
        findings.push(error('TARGET_'+f.code,'Target check failed'+(f.lines.length?' at output line '+f.lines.join(', '):'')+'. '+f.message,lines))
      }
      compareInterfaces(mapped,after,findings)
      compareServices(mapped,after,findings)
      compareRouting(mapped,after,findings)
      indexTrace(statements,output,mappings)
    }
  }catch{
    findings.push(error('TRANSLATION_STOPPED','A conversion rule could not safely handle this input. Review the source profile, values and mapping.'))
  }
  if(failed()){
    for(const f of findings) if(f.severity==='error') for(const n of f.lines){
      const row=statements[n-1]
      if(row?.status==='transformed'||row?.status==='preserved'){row.status='needs input';row.reason=f.message}
    }
    for(const s of statements){
      if(s.status==='transformed'||s.status==='preserved'){s.status='needs input';s.reason='No complete translation because of unresolved dependencies.'}
      s.targets=[]
    }
    output.length=0
    after=emptyModel(target)
  }
  const status=failed()?'blocked':!options.confirmed||options.fragment?'needs review':'candidate ready for lab'
  const candidate=status==='candidate ready for lab'?output.map(o=>o.text).join('\n')+'\n':null
  return {version,status,options,detection,before,after,mappings,statements,output,findings,candidate}
}
