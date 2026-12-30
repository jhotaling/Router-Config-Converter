import type {Finding, Inventory, Mapping, Model, Options, OS, Port} from '../types.ts'
import {canOffer, effectiveSpeed, inventoryFor, key, mediaConflict, physicalId, rateConflict, validName} from './inventory.ts'
import {checkServices} from './layer2.ts'
import {origin} from './location.ts'
import type {Source} from './location.ts'

export {inventoryFor} from './inventory.ts'
export {compareServices} from './layer2.ts'

function inventoryIndex(model:Model,opts:Options,findings:Finding[]) {
  const os=opts.target
  const templates=inventoryFor(os,opts.targetModel,model)
  const builtIn=new Map(templates.map(p=>[key(os,p.name),p]))
  const ports=new Map<string,Inventory>()
  const occupied=new Set<string>()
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
    const id=key(os,row.name), spec=builtIn.get(id), physical=physicalId(os,row.name)
    if(occupied.has(physical)){reject('Duplicate destination inventory port '+row.name+'.');continue}
    const constrained=os==='nxos'||os==='iosxe'||os==='ios'||os==='eos'&&opts.targetModel!=='vEOS'
    if(constrained&&!spec){reject(row.name+' is outside the supported port set for this hardware template.');continue}
    if(!canOffer(row.speed,spec?.speed)){reject(row.name+' has a speed outside the target profile.');continue}
    occupied.add(physical)
    ports.set(id,{...row,speed:effectiveSpeed(row.speed,spec?.speed),media:row.media||spec?.media,
      management:spec?.management||row.management||/^(?:management|mgmt|fxp)\d+$/i.test(row.name),
      breakout:spec?.breakout||row.breakout})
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

// Keep native identities first. If a later link has stricter media or speed
// requirements, find a compatible alternative for its blocking assignment.
// Explicit maps never enter this process.
function suggest(model:Model,target:OS,inventory:Map<string,Inventory>) {
  const slots=[...inventory.values()].filter(v=>!v.management&&!v.reserved&&!v.breakout)
  const free=new Set(slots)
  const assigned=new Map<Port,Inventory>()
  const owner=new Map<Inventory,Port>()
  const ports=model.ports.filter(p=>p.kind==='physical'&&!(model.os==='iosxe'&&/^GigabitEthernet0$/i.test(p.name)))
  function assign(port:Port,slot:Inventory){
    assigned.set(port,slot)
    free.delete(slot)
    owner.set(slot,port)
  }
  for(const p of ports){
    const suffix=p.services.length&&p.name.match(/\/(\d+)$/)?.[1]
    const desired=model.os===target?p.name:suffix&&target==='eos'?'Ethernet'+suffix:undefined
    const slot=desired?inventory.get(key(target,desired)):undefined
    if(slot&&free.has(slot)&&compatible(p,slot))assign(p,slot)
  }
  // Keep one representative per speed/media constraint in the search.
  // Equally constrained links reach exactly the same set of free slots.
  for(const p of ports){
    if(!free.size)break
    if(assigned.has(p))continue
    const queue=[p], via=new Map<Port,Port>()
    const tried=new Set<string>()
    search:for(const current of queue){
      const constraint=(current.speed??'')+'|'+(current.media??'')
      if(tried.has(constraint))continue
      tried.add(constraint)
      for(const available of free)if(compatible(current,available)){
        let move=current, dest=available
        while(via.has(move)){
          const old=assigned.get(move)!
          assign(move,dest)
          move=via.get(move)!
          dest=old
        }
        assign(move,dest)
        break search
      }
      for(const [slot,holder] of owner)if(!via.has(holder)&&compatible(current,slot)){
        via.set(holder,current)
        queue.push(holder)
      }
    }
  }
  // Show a specific incompatibility when unused slots exist. The normal
  // validation below blocks export until those conflicts are resolved.
  for(const p of ports){
    if(!free.size)break
    if(!assigned.has(p))assign(p,free.values().next().value!)
  }
  return assigned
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
  const inventory=inventoryIndex(model,opts,findings)
  const explicit=opts.mapping!==undefined
  const suggested=explicit?undefined:suggest(model,target,inventory)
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
      const slot=request?inventory.get(key(target,request)):suggested?.get(p)
      if(!explicit){
        const identity=slot&&source===target&&key(target,slot.name)===sourceId
        reason=(identity?'Preserve the original interface name. ':'Suggested from available data ports. ')+speedCheck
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
      proposed=source===target&&p.kind==='loopback'?original:logicalName(p,target)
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
  for(const route of model.routes){
    if(!route.egress)continue
    // Native discard syntax is the renderer's responsibility. A sink never
    // consumes a destination port and must not collide with a literal link.
    if(/^Null0$/i.test(route.egress)){
      if(route.nextHop||renamed.has(key(source,route.egress))||used.has(key(target,'Null0')))
        report('DISCARD_CONFLICT','A discard route must not have a forwarding next hop or a physical Null0 binding.',route.lines)
      route.egress='Null0'
      continue
    }
    const destination=renamed.get(key(source,route.egress))
    if(destination)route.egress=destination
    else report('EGRESS_UNRESOLVED','The static route references an interface with no resolved target. Check its source interface and mapping.',
      origin(route,input,/^(?:ip|ipv6)\s+route\s/i).lines)
  }
  return mappings
}
