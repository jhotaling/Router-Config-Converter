import type {Inventory, Model, OS} from '../types.ts'

// Inventory templates describe a conservative subset for the lab. See sources.md.
// A new array and new records are returned on every call for editable UI copies.
export function inventoryFor(target:OS,model?:string,before?:Model):Inventory[] {
  const range=(prefix:string, start:number, count:number, fields:Omit<Inventory,'name'>={}):Inventory[]=>
    Array.from({length:count},(_,i)=>({name:prefix+(i+start), ...fields}))
  const mgmt=(name:string)=>({name,management:true})
  // Virtual inventories may have different data link names on a particular
  // instance. Only reuse those names from a compatible source of the same OS.
  function virtual(defaults:Inventory[]) {
    if(!before||before.os!==target)return defaults
    const ports=new Map(defaults.map(p=>[physicalId(target,p.name),p]))
    for(const p of before.ports){
      if(p.kind!=='physical'||!validName(target,p.name)||/^(mgmt|management|fxp)/i.test(p.name))continue
      const id=physicalId(target,p.name)
      if(ports.get(id)?.name!==p.name&&ports.size<4096)ports.set(id,{name:p.name})
    }
    return [...ports.values()]
  }
  switch(target) {
    case 'eos':
      if(model==='vEOS') return virtual([...range('Ethernet',1,32),mgmt('Management1')])
      return [
        ...range('Ethernet',1,24,{speed:'1/10G',media:'SFP+'}),
        ...range('Ethernet',25,2,{speed:'100G',media:'QSFP100',reserved:true,breakout:true}),
        mgmt('Management1')
      ]
    case 'iosxe':
      return [...range('GigabitEthernet0/0/',0,model==='ISR 4331'?3:24,
        model==='ISR 4331'?{speed:'10M/100M/1G'}:{speed:'1G',media:'SFP'}),mgmt('GigabitEthernet0')]
    case 'nxos':
      return [...range('Ethernet1/',1,48,{speed:'1/10/25G',media:'SFP28'}),
        ...range('Ethernet1/',49,6,{speed:'40/100G',media:'QSFP28',reserved:true,breakout:true}),mgmt('mgmt0')]
    case 'junos':return virtual([...range('ge-0/0/',0,10),mgmt('fxp0')])
    case 'frr':return virtual(range('eth',0,32))
    case 'ios':return range('GigabitEthernet0/',0,16,{speed:'1G'})
  }
}

export function key(os:OS,name:string):string {
  if(os==='frr') return name
  const lower=name.toLowerCase()
  if(os==='junos')return lower.replace(/\.0$/,'')
  return lower.replace(/^gi(?=\d)/,'gigabitethernet').replace(/^lo(?=\d)/,'loopback')
    .replace(/^eth?(?=\d)/,'ethernet').replace(/^po(?=\d)/,'port-channel')
}

// ge/xe/et select media mode on one vMX virtual NIC. Two names for the
// same slot must never be offered as independent links.
export function physicalId(os:OS,name:string):string {
  const canonical=key(os,name)
  return os==='junos'?canonical.replace(/^(ge|xe|et)-/,''):canonical
}

export function validName(os:OS,name:string):boolean {
  if(typeof name!=='string' || name.length>64 || !/^[A-Za-z][A-Za-z0-9._/-]*$/.test(name))return false
  if(os==='frr')return name.length<=15 && !name.includes('/') && !/^lo\d*$/.test(name)
  if(os==='eos')return /^(?:Ethernet[1-9]\d*|Management\d+)$/.test(name)
  if(os==='nxos')return /^(?:Ethernet\d+\/\d+(?:\/\d+)?|mgmt\d+)$/.test(name)
  if(os==='junos')return /^(?:(?:ge|xe|et)-0\/0\/(?:[0-9]|[1-8]\d|9[0-5])|fxp0)$/.test(name)
  if(os==='ios')return /^GigabitEthernet0\/(?:[0-9]|1[0-5])$/.test(name)
  return /^GigabitEthernet(?:0|0\/0\/\d+)$/.test(name)
}

// Convert a list such as "1/10/25G" or "1000,10000" to Mbps. Missing speed
// conveys no information about media, installed optics or autonegotiation.
function rates(raw?:string):number[]|undefined {
  if(!raw||/^(?:auto|unknown|unspecified|default)$/i.test(raw.trim()))return
  // EOS encodes negotiation and duplex inside the speed value. Check the
  // rate here. Leave the complete original string for dialect validation.
  const value=raw.trim().toUpperCase().replace(/^(FORCED|AUTO)\s+/,'').replace(/FULL$/,'')
    .replace(/(?<=[0-9GMT])B(?:IT)?(?:\/?S|PS)?/g,'').replace(/\s+/g,'')
  const unit=value.match(/[GMT]$/)?.[0]
  const tokens=value.split(/[,/|]/)
  if(tokens.some(t=>!/^\d+(?:\.\d+)?[GMT]?$/.test(t)))return []
  const result=tokens.map(t=>{
    const suffix=t.match(/[GMT]$/)?.[0]??unit
    return parseFloat(t)*(suffix==='T'?1e6:suffix==='G'?1e3:1)
  })
  return result.every(n=>n>0&&Number.isFinite(n))?result:[]
}

export function rateConflict(required?:string,available?:string):boolean {
  const wanted=rates(required), offered=rates(available)
  if(wanted?.length===0||offered?.length===0)return true
  return !!(wanted&&offered&&!wanted.some(speed=>offered.includes(speed)))
}

// A manually supplied list of rates must be a subset, not just intersect a
// fixed port's capabilities. An unspecified value inherits the hardware list.
export function canOffer(rate:string|undefined,profile:string|undefined):boolean {
  const offered=rates(rate), supported=rates(profile)
  return !offered||offered.length>0&&(!supported||offered.every(r=>supported.includes(r)))
}
export function effectiveSpeed(speed:string|undefined,profile:string|undefined){
  return rates(speed)?speed:profile
}

export function mediaConflict(required?:string,available?:string):boolean {
  const normal=(s?:string)=>s?.toLowerCase().replace(/[-\s]/g,'')
    .replace(/^(?:copper|rj45|1000baset)$/,'rj45')
    .replace(/^fib(?:re|er)$/,'fiber')
    .replace(/^(?:auto|autoselect|unknown|unspecified|default)$/,'')
  const a=normal(required),b=normal(available)
  return !!(a&&b&&a!==b)
}
