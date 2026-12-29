import type {Finding, Inventory, Mapping, Model, Options, OS, Port} from '../types.ts'
import {inventoryFor, key, mediaConflict, rateConflict, validName} from './inventory.ts'
import {checkServices} from './layer2.ts'
import {origin} from './location.ts'
import type {Source} from './location.ts'

export {inventoryFor} from './inventory.ts'
export {compareServices} from './layer2.ts'

function inventoryIndex(opts:Options,findings:Finding[]) {
  const os=opts.target
  const templates=inventoryFor(os,opts.targetModel)
  const builtIn=new Map(templates.map(p=>[key(os,p.name),p]))
  const ports=new Map<string,Inventory>()
  const reject=(message:string)=>findings.push({code:'INVENTORY_INVALID',severity:'error',message,lines:[]})
  if(opts.inventory!==undefined&&!Array.isArray(opts.inventory)){
    reject('Supply an array of destination port records.')
    return ports
  }
  for(const row of opts.inventory??templates) {
    if(!row||!validName(os,row.name)||[row.media,row.speed].some(v=>v!==undefined&&typeof v!=='string')||
      [row.reserved,row.management,row.breakout].some(v=>v!==undefined&&typeof v!=='boolean')){
      reject('Invalid target inventory record. Use native physical port names, text media and speeds, and boolean flags.')
      continue
    }
    const id=key(os,row.name), spec=builtIn.get(id)
    if(ports.has(id)){reject('Duplicate destination inventory port '+row.name+'.');continue}
    const constrained=os==='nxos'||os==='iosxe'||os==='eos'&&opts.targetModel!=='vEOS'
    if(constrained&&!spec){reject(row.name+' is outside the supported port set for this hardware template.');continue}
    if(rateConflict(row.speed,spec?.speed)){reject(row.name+' has a speed outside the target profile.');continue}
    ports.set(id,{...row,speed:row.speed||spec?.speed,media:row.media||spec?.media,
      management:spec?.management||row.management,breakout:spec?.breakout||row.breakout})
  }
  return ports
}

function logicalName(p:Port,os:OS) {
  const n=Number(p.name.match(/\d+$/)?.[0]??0)
  switch(p.kind) {
    case 'loopback':
      if(os==='junos')return 'lo0'
      if(os==='frr')return n?'lo'+n:'lo'
      return 'Loopback'+n
    case 'svi':return 'Vlan'+n
    case 'bundle':return 'Port-Channel'+n
    default:return p.name
  }
}

function compatible(p:Port,slot:Inventory){
  return !slot.reserved&&!slot.breakout&&!slot.management&&
    !rateConflict(p.speed,slot.speed)&&!mediaConflict(p.media,slot.media)
}

function reviewSource(model:Model,opts:Options,findings:Finding[],input:Source){
  if(!opts.sourceModel || !['ASR-920-24SZ-IM','ISR 4331','7020SR-24C2','N9K-C93180YC-EX'].includes(opts.sourceModel))return
  const specs=new Map(inventoryFor(model.os,opts.sourceModel).map(v=>[key(model.os,v.name),v]))
  for(const p of model.ports)if(p.kind==='physical'){
    const slot=specs.get(key(model.os,p.name))
    if(!slot||slot.breakout)findings.push({severity:'warning',code:'SOURCE_INVENTORY',object:p.name,...origin(p,input),
      message:p.name+' is outside the fixed data port template for '+opts.sourceModel+'. Verify the source variant, modules and lane layout.'})
    else if(rateConflict(p.speed,slot.speed))findings.push({severity:'error',code:'SOURCE_SPEED',object:p.name,...origin(p,input,/^speed\s/i),
      message:p.name+' specifies a speed outside the selected source profile. Verify the interface and hardware model.'})
  }
}

// The engine passes a clone. Source strings in the original model and evidence
// remain stable even when two destination names exchange places.
export function mapPorts(model:Model,opts:Options,findings:Finding[],input:Source=[]):Mapping[] {
  reviewSource(model,opts,findings,input)
  checkServices(model,opts,findings,input)
  const source=model.os, target=opts.target
  const inventory=inventoryIndex(opts,findings)
  const physical=[...inventory.values()].filter(v=>!v.management&&!v.reserved&&!v.breakout)
  const explicit=opts.mapping!==undefined
  const custom=new Map<string,string>()
  const ports=new Map(model.ports.map(p=>[key(source,p.name),p]))
  const report=(code:string,message:string,lines:number[]=[],object?:string,primaryLine=lines[0])=>
    findings.push({severity:'error',code,message,lines,object,primaryLine})
  if(explicit) {
    if(!opts.mapping||typeof opts.mapping!=='object'||Array.isArray(opts.mapping))
      report('MAP_INVALID','Supply a mapping object with source and target port names.')
    else for(const [from,to] of Object.entries(opts.mapping)){
      const id=key(source,from)
      const port=ports.get(id)
      if(!port){report('MAP_STALE','A mapped source port is absent. Reload the mapping for this input.');continue}
      if(custom.has(id)){report('MAP_AMBIGUOUS','Multiple entries refer to the same source interface.',origin(port,input).lines);continue}
      if(to==='')continue
      if(typeof to!=='string'||!/^[A-Za-z][A-Za-z0-9._/-]{0,63}$/.test(to)){
        report('MAP_INVALID','Specify a valid destination interface name.',origin(port,input).lines)
        continue
      }
      custom.set(id,to)
    }
  }
  const mappings:Mapping[]=[]
  const used=new Map<string,{source:string;lines:number[]}>()
  const renamed=new Map<string,string>()
  const speedCheck='Confirm optics, cabling, speed and license in the lab.'
  for(const p of model.ports){
    const original=p.name
    const sourceId=key(source,original)
    const request=custom.get(sourceId)
    const fail=(code:string,msg:string,command?:RegExp)=>report(code,original+' '+msg,origin(p,input,command).lines,original)
    if(renamed.has(sourceId))fail('SOURCE_DUPLICATE','is ambiguous. Resolve duplicate source names before mapping.')
    if(p.unit!==undefined&&p.unit!==0)fail('UNIT_UNSUPPORTED','has a nonzero unit. Supply explicit encapsulation and unit support.')
    let proposed='', reason=''
    if(p.kind==='management'||(source==='iosxe'&&/^GigabitEthernet0$/i.test(original))){
      reason='Management path requires a dedicated out-of-band design.'
      fail('MANAGEMENT_ISOLATION','is a management interface. Validate management routing and access separately.')
    }else if(p.kind==='physical'){
      let slot=request?inventory.get(key(target,request)):undefined
      if(!explicit){
        // EVC lab handoffs can use a same-numbered suggestion. This is only
        // a cabling convention and does not validate any tag behavior.
        const suffix=p.services.length&&original.match(/\/(\d+)$/)?.[1]
        const preferred=suffix&&target==='eos'?inventory.get(key(target,'Ethernet'+suffix)):undefined
        const free=(v:Inventory)=>!used.has(key(target,v.name))
        const matches=(v:Inventory)=>free(v)&&compatible(p,v)
        slot=preferred&&matches(preferred)?preferred:physical.find(matches)??physical.find(free)
        reason=(slot&&slot===preferred?'Suggested by handoff number. ':'Suggested by available port order. ')+speedCheck
      }else reason='Explicit port selection. '+speedCheck
      if(!slot) {
        reason=request?'Destination absent from selected inventory.':
          explicit?'Mapping is incomplete. Choose a physical destination.':'No unused data port. Extend the inventory or change profiles.'
        fail('MAP_MISSING',reason)
      }else{
        proposed=slot.name
        if(slot.management)fail('MANAGEMENT_ISOLATION','cannot use management destination '+proposed+'.')
        if(slot.breakout)fail('BREAKOUT_UNVERIFIED','cannot use '+proposed+' without an independently verified lane layout.')
        if(slot.reserved)fail('PORT_RESERVED','uses reserved destination '+proposed+'.')
        if(rateConflict(p.speed,slot.speed))fail('SPEED_MISMATCH','has an incompatible or unrecognized speed for '+proposed+'.',/^speed\s/i)
        if(mediaConflict(p.media,slot.media))fail('MEDIA_MISMATCH','requires different media from '+proposed+'. Verify the actual installed optics and cabling.',/^media-type\s/i)
      }
    }else if(p.kind==='bdi'||p.kind==='subinterface'){
      reason='No verified encapsulation mapping. Review the service findings.'
      if(p.kind==='subinterface')fail('SUBINTERFACE_UNVERIFIED','needs a verified subinterface and tag mapping.')
    }else{
      proposed=logicalName(p,target)
      reason='Preserve the logical interface role in target syntax.'
      if(request&&key(target,request)!==key(target,proposed))
        fail('LOGICAL_MISMATCH','cannot be reassigned independently of its interface references.')
    }
    if(proposed){
      const id=key(target,proposed)
      const other=used.get(id)
      const here=origin(p,input)
      if(other)report('MAP_DUPLICATE',other.source+' and '+original+' both map to '+proposed+'. Choose distinct targets.',
        [...other.lines,...here.lines],original,here.primaryLine)
      else used.set(id,{source:original,lines:here.lines})
      p.name=proposed
      if(target==='junos')p.unit=0
      else delete p.unit
    }
    renamed.set(sourceId,proposed)
    mappings.push({source:original,target:proposed,reason})
  }
  for(const peer of model.bgp?.peers??[]){
    const name=peer.updateSource
    if(!name)continue
    const destination=renamed.get(key(source,name))
    if(destination)peer.updateSource=destination
    else if(!/^(?:[0-9.]+|[0-9a-f]*:[0-9a-f:.]*)$/i.test(name))
      report('UPDATE_SOURCE_MISSING','BGP update source has no resolved target interface.',origin(peer,input,/^neighbor\s+\S+\s+update-source\s/i).lines)
  }
  return mappings
}
