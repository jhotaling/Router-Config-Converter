import type {Inventory, OS} from '../types.ts'

// Inventory templates describe a conservative subset for the lab. See sources.md.
// A new array and new records are returned on every call for editable UI copies.
export function inventoryFor(target:OS,model?:string):Inventory[] {
  const range=(prefix:string, start:number, count:number, fields:Omit<Inventory,'name'>={}):Inventory[]=>
    Array.from({length:count},(_,i)=>({name:prefix+(i+start), ...fields}))
  const mgmt=(name:string)=>({name,management:true})
  switch(target) {
    case 'eos':
      if(model==='vEOS') return [...range('Ethernet',1,32),mgmt('Management1')]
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
    case 'junos':return [...range('ge-0/0/',0,10),mgmt('fxp0')]
    case 'frr':return range('eth',0,32)
    case 'ios':return range('GigabitEthernet0/',0,4)
  }
}

export function key(os:OS,name:string):string {
  if(os==='frr') return name
  const lower=name.toLowerCase()
  return os==='junos'?lower.replace(/\.0$/,''):lower
}

export function validName(os:OS,name:string):boolean {
  if(typeof name!=='string' || name.length>64 || !/^[A-Za-z][A-Za-z0-9._/-]*$/.test(name))return false
  if(os==='frr')return name.length<=15 && !name.includes('/') && !/^lo\d*$/.test(name)
  if(os==='eos')return /^(?:Ethernet\d+(?:\/\d+)?|Management\d+)$/.test(name)
  if(os==='nxos')return /^(?:Ethernet\d+\/\d+(?:\/\d+)?|mgmt\d+)$/.test(name)
  if(os==='junos')return /^(?:(?:ge|xe|et)-\d+\/\d+\/\d+|fxp\d+)$/.test(name)
  return /^GigabitEthernet\d+(?:\/\d+){0,2}$/.test(name)
}

// Convert a list such as "1/10/25G" or "1000,10000" to Mbps. Missing speed
// conveys no information about media, installed optics or autonegotiation.
function rates(raw?:string):number[]|undefined {
  if(!raw||/^(?:auto|unknown|unspecified|default)$/i.test(raw.trim()))return
  const value=raw.trim().toUpperCase().replace(/B(?:IT)?(?:\/?S|PS)?/g,'').replace(/\s+/g,'')
  const unit=value.match(/[GMT]$/)?.[0]
  const tokens=value.split(/[,/|]/)
  if(tokens.some(t=>!/^\d+(?:\.\d+)?[GMT]?$/.test(t)))return []
  return tokens.map(t=>{
    const suffix=t.match(/[GMT]$/)?.[0]??unit
    return parseFloat(t)*(suffix==='T'?1e6:suffix==='G'?1e3:1)
  }).filter(n=>n>0&&Number.isFinite(n))
}

export function rateConflict(required?:string,available?:string):boolean {
  const wanted=rates(required), offered=rates(available)
  if(wanted?.length===0||offered?.length===0)return true
  return !!(wanted&&offered&&!wanted.some(speed=>offered.includes(speed)))
}

export function mediaConflict(required?:string,available?:string):boolean {
  const normal=(s?:string)=>s?.toLowerCase().replace(/[-\s]/g,'')
    .replace(/^(?:copper|rj45|1000baset)$/,'rj45')
    .replace(/^fib(?:re|er)$/,'fiber')
    .replace(/^(?:auto|unknown|unspecified|default)$/,'')
  const a=normal(required),b=normal(available)
  return !!(a&&b&&a!==b)
}
