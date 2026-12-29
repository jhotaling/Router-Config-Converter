import type { Model, OS, Port } from './types.ts'

export function emptyModel(os:OS): Model {
  return {os,hostnameLines:[],ports:[],routes:[],vrfs:[],vlans:[],acls:[],prefixes:[],policies:[]}
}

export function getPort(m:Model,name:string,line:number,kind?:Port['kind']): Port {
  let port=m.ports.find(p=>p.name===name)
  if(!port){
    kind ??= /^(loopback|lo)\d*$/i.test(name) ? 'loopback'
      : /^vlan\d+$/i.test(name) ? 'svi'
      : /^(port-?channel|po|ae|bond)\d+$/i.test(name) ? 'bundle'
      : /^bdi\d+$/i.test(name) ? 'bdi'
      : /^(mgmt|management|fxp|em0)/i.test(name) ? 'management'
      : /\.\d+$/.test(name) ? 'subinterface' : 'physical'
    port={name,kind,lines:[],shutdown:false,addresses:[],services:[]}
    m.ports.push(port)
  }
  if(!port.lines.includes(line)) port.lines.push(line)
  return port
}

function maskBits(s:string,inverse:boolean):number {
  const parts=s.split('.')
  if(parts.length!==4 || parts.some(v=>!/^(0|[1-9]\d{0,2})$/.test(v)||+v>255)) return -1
  const bits=parts.map(v=>(inverse?255-Number(v):Number(v)).toString(2).padStart(8,'0')).join('')
  return /^1*0*$/.test(bits)?bits.lastIndexOf('1')+1:-1
}
export const maskToLength=(s:string)=>maskBits(s,false)
export const wildcardToLength=(s:string)=>maskBits(s,true)
export function lengthToMask(n:number):string {
  if(!Number.isInteger(n)||n<0||n>32) throw new RangeError('Invalid IPv4 prefix length')
  return [0,8,16,24].map(i=>256-2**(8-Math.min(8,Math.max(0,n-i)))).join('.')
}
export const lengthToWildcard=(n:number)=>lengthToMask(n).split('.').map(v=>255-Number(v)).join('.')

export function expandVlans(s:string):number[] {
  const result=new Set<number>()
  for(const token of s.split(',')){
    const match=/^(\d{1,4})(?:-(\d{1,4}))?$/.exec(token.trim())
    if(!match) return []
    const a=Number(match[1]), b=Number(match[2]??a)
    if(a<1||a>b||b>4094) return []
    for(let v=a;v<=b;v++) result.add(v)
  }
  return [...result].sort((a,b)=>a-b)
}
export function compressVlans(ids:number[]):string {
  const values=[...new Set(ids)].sort((a,b)=>a-b), parts:string[]=[]
  for(let i=0;i<values.length;i++){
    const a=values[i]
    while(values[i+1]===values[i]+1) i++
    parts.push(a===values[i]?String(a):a+'-'+values[i])
  }
  return parts.join(',')
}
