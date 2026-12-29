import type {Finding, Model, Options, Port} from '../types.ts'
import {origin} from './location.ts'
import type {Source} from './location.ts'

const validVlan=(id:number)=>Number.isInteger(id)&&id>=1&&id<=4094
const idOf=(port:Port)=>Number(port.name.match(/\d+$/)?.[0])
const bundlesOf=(model:Model)=>new Map(model.ports.filter(p=>p.kind==='bundle').map(p=>[idOf(p),p]))
const sorted=(ids:number[])=>Array.from(new Set(ids)).sort((a,b)=>a-b).join(',')

function checkHandoffs(model:Model,findings:Finding[],input:Source) {
  const gateways=new Map(model.ports.filter(p=>p.kind==='bdi').map(p=>[idOf(p),p]))
  const referenced=new Set<number>()
  for(const p of model.ports)for(const svc of p.services) {
    const tags=[svc.outer??'unknown',svc.inner].filter(v=>v!==undefined).join('/')
    const gateway=svc.bridge===undefined?undefined:gateways.get(svc.bridge)
    if(svc.bridge!==undefined)referenced.add(svc.bridge)
    const operation=svc.pop===undefined?'ingress rewrite unspecified':
      'ingress pop '+svc.pop+(svc.symmetric?', egress restore '+svc.pop:', egress rewrite unverified')
    const binding=svc.bridge===undefined?'no confirmed bridge domain':
      'BD'+svc.bridge+(gateway?' / '+gateway.name+' '+gateway.addresses.join(', '):' without a confirmed BDI')
    const double=svc.inner!==undefined||svc.pop===2
    const action=double?
      'QinQ classification, isolation and two-way tag rewrite are unverified. Preserve both tags independently. Never merge services by outer VLAN.':
      'No verified EVC mapping. Test exact tag acceptance, egress tagging, MTU, L2 membership and gateway link state before replacing the BDI.'
    const {primaryLine}=origin(svc,input,/^encapsulation\s+dot1q\s/i)
    const related=[...svc.lines,p.lines[0],...(gateway?.lines??[])]
    findings.push({severity:'error',code:double?'QINQ_UNVERIFIED':'EVC_UNVERIFIED',object:p.name,primaryLine,
      lines:[...new Set([primaryLine,...related].filter((n):n is number=>n!==undefined&&n>0))],
      message:p.name+' service '+svc.id+' matches '+tags+' → '+binding+' ('+operation+'). '+action})
  }
  for(const [id,p] of gateways)if(!referenced.has(id)) findings.push({
    severity:'error',code:'BDI_UNRESOLVED',...origin(p,input),object:p.name,
    message:p.name+' has no verified service binding. Supply the bridge domain and ingress and egress tag operations.'})
}

const channel=/^channel-group\s/i
const mode=/^(?:no\s+)?switchport(?:\s+mode\s|$)/i
const access=/^switchport\s+access\s+vlan\s/i
const native=/^switchport\s+trunk\s+native\s+vlan\s/i
const allowedList=/^switchport\s+trunk\s+allowed\s+vlan\s/i

export function checkServices(model:Model,opts:Options,findings:Finding[],input:Source=[]) {
  checkHandoffs(model,findings,input)
  const canSwitch=opts.target==='eos'||opts.target==='nxos'
  const vlans=new Set<number>()
  for(const v of model.vlans){
    if(!validVlan(v.id)||vlans.has(v.id))findings.push({severity:'error',code:'VLAN_INVALID',...origin(v,input,/^vlan\s/i),
      message:'VLAN '+v.id+' has an invalid or duplicate definition.'})
    vlans.add(v.id)
  }
  if(!canSwitch&&vlans.size){
    const lines=[...new Set(model.vlans.flatMap(v=>origin(v,input,/^vlan\s/i).lines))]
    findings.push({severity:'error',code:'VLAN_UNSUPPORTED',lines,primaryLine:lines[0],
      message:'The target profile cannot establish the source VLAN database. Supply a separate switching design.'})
  }
  const bundles=bundlesOf(model)
  const modes=new Map<number,boolean>()
  for(const p of model.ports){
    const fail=(code:string,msg:string,command?:RegExp,related?:Port)=>{
      const loc=origin(p,input,command)
      if(related)loc.lines=[...new Set([...loc.lines,...origin(related,input,command).lines])]
      findings.push({severity:'error',code,...loc,object:p.name,message:p.name+' '+msg})
    }
    const switched=p.mode==='trunk'||p.mode==='access'
    if(!canSwitch&&(switched||p.kind==='svi'||p.kind==='bundle'||p.bundle!==undefined))
      fail('SWITCHING_UNSUPPORTED','requires a VLAN or aggregation service outside this target profile.',p.bundle!==undefined?channel:mode)
    if(p.kind==='svi'&&!validVlan(idOf(p)))fail('SVI_INVALID','requires a valid VLAN identifier.')
    if(switched&&p.addresses.length)fail('L2_ADDRESS','has a routed address on a switched port. Resolve the port mode.',/^(ip|ipv6)\s+address\s/i)
    if([p.native,p.access,...(p.allowed??[])].some(id=>id!==undefined&&!validVlan(id)))
      fail('VLAN_RANGE','has a VLAN outside the supported range 1–4094.',
        p.native!==undefined&&!validVlan(p.native)?native:p.access!==undefined&&!validVlan(p.access)?access:allowedList)
    if(p.mode==='trunk'&&p.allowed?.length===0)
      fail('EMPTY_TRUNK','has an empty allowed list. Do not replace an empty list with the default.',allowedList)
    if(p.lacp&&p.bundle===undefined)fail('BUNDLE_MISSING','has a channel mode without a valid bundle number.',channel)
    if(p.bundle===undefined)continue
    const b=bundles.get(p.bundle)
    if(!b||p.kind!=='physical'||p.bundle<1){ fail('BUNDLE_MISSING','has no valid Port-Channel'+p.bundle+' definition.',channel);continue }
    if(p.addresses.length||p.aclIn||p.aclOut)fail('BUNDLE_ROUTING','has independent routing or a filter on a bundle member.',/^(ip|ipv6)\s+(address|access-group)\s/i)
    if(!p.lacp)fail('BUNDLE_MODE','requires an explicit aggregation mode.',channel)
    if(modes.has(p.bundle)&&modes.get(p.bundle)!==(p.lacp==='on'))
      fail('BUNDLE_MODE','mixes static aggregation and LACP on '+b.name+'.',channel)
    modes.set(p.bundle,p.lacp==='on')
    const mismatch=(setting:string,command:RegExp)=>fail('BUNDLE_MISMATCH','does not match '+b.name+' '+setting+'.',command,b)
    if(p.mode&&b.mode&&p.mode!==b.mode)mismatch('port mode',mode)
    if(p.access!==undefined&&p.access!==(b.access??1))mismatch('access VLAN',access)
    if(p.native!==undefined&&p.native!==(b.native??1))mismatch('native VLAN',native)
    if(p.allowed!==undefined&&(!b.allowed||sorted(p.allowed)!==sorted(b.allowed)))mismatch('allowed VLAN list',allowedList)
    if(p.mtu&&b.mtu&&p.mtu!==b.mtu)mismatch('MTU',/^mtu\s/i)
  }
}

// Normalize inherited values on bundle members before comparing. An unresolved
// member is diagnosed before emission, so it cannot disappear into a default.
function signature(p:Port,bundles:Map<number,Port>) {
  const b=p.bundle!==undefined?bundles.get(p.bundle):undefined
  const mode=p.mode??b?.mode??'routed'
  const allowed=p.allowed??b?.allowed
  return {
    mode,bundle:p.bundle,lacp:p.lacp,
    access:mode==='access'?(p.access??b?.access??1):undefined,
    native:mode==='trunk'?(p.native??b?.native??1):undefined,
    allowed:mode==='trunk'?(allowed?sorted(allowed):'all'):undefined
  }
}

export function compareServices(mapped:Model,reparsed:Model,findings:Finding[],input:Source=[]):void {
  const before=bundlesOf(mapped), after=bundlesOf(reparsed)
  const ports=new Map(reparsed.ports.map(p=>[p.name,p]))
  for(const p of mapped.ports){
    const candidate=ports.get(p.name)
    if(!candidate)continue // Missing ports are checked by the engine.
    const expected=signature(p,before),actual=signature(candidate,after)
    const parent=p.bundle===undefined?undefined:before.get(p.bundle)
    const fields={mode,bundle:channel,lacp:channel,access,native,allowed:allowedList}
    for(const field of Object.keys(fields) as (keyof typeof fields)[]){
      if(expected[field]===actual[field])continue
      const inherited=parent&&p[field]===undefined&&parent[field]!==undefined
      const loc=origin(inherited?parent:p,input,fields[field])
      if(inherited)loc.lines=[...new Set([...loc.lines,...origin(p,input,channel).lines])]
      findings.push({severity:'error',code:'SERVICE_DRIFT',object:p.name,...loc,
        message:p.name+' changed the '+field+' setting on reparse.'})
    }
  }
  const wanted=new Map(mapped.vlans.map(v=>[v.id,v]))
  const got=new Map(reparsed.vlans.map(v=>[v.id,v]))
  for(const id of new Set([...wanted.keys(),...got.keys()])) {
    const original=wanted.get(id), candidate=got.get(id)
    if(!original||!candidate||original.name!==candidate.name) findings.push({
      severity:'error',code:'VLAN_DRIFT',...origin(original??{lines:[]},input,candidate?/^name\s/i:/^vlan\s/i),
      targetLines:candidate?.lines,message:'VLAN '+id+' changed identity or name on reparse.'})
  }
}
