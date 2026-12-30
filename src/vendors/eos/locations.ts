import type {InputLine, Ref} from '../../types.ts'
import {maskToLength,wildcardToLength} from '../../common.ts'

// A Ref can cover an entire interface, ACL or routing process. Search only the
// commands in that scope. Never include input text in the diagnostic.
export function matchingLines(ref:Ref,input:InputLine[],field:RegExp):number[] {
  return ref.lines.filter(n=>{
    const line=input[n-1]
    return line && !line.skip && field.test(line.text.trim())
  })
}
export function settingLine(ref:Ref,input:InputLine[],field:RegExp):number {
  return matchingLines(ref,input,field).at(-1)??ref.lines[0]
}

/** Index repeated address and network commands once, so a 1,000-origin
 * router does not associate each advertisement with all 1,000 declarations. */
export function prefixRefs(ref:Ref,input:InputLine[],scope:'interface'|'ospf'|'bgp') {
  const context:number[]=[]
  const locations=new Map<string,number[]>()
  for (const n of ref.lines) {
    const row=input[n-1]
    if (row?.skip) continue
    const text=row?.text.trim()??''
    let key:string|undefined
    if (scope==='interface') {
      const match=/^(?:(?:ip|ipv6)|set interfaces .+? family inet6?)\s+address\s+([\da-f:.]+)(?:\/\d+|\s|$)/i.exec(text)
      if (match) key=match[1].toLowerCase()
    } else {
      const match=/^network\s+([\d.]+)(?:\/(\d+)|\s+(?:mask\s+)?([\d.]+))(?:\s|$)/i.exec(text)
      if (match) {
        const length=match[2]??(scope==='ospf'?wildcardToLength(match[3]):maskToLength(match[3]))
        key=match[1]+'/'+length
      }
    }
    if (!key) {context.push(n);continue}
    const previous=locations.get(key)
    if (previous) previous.push(n)
    else locations.set(key,[n])
  }
  // Preserve the scope anchor for generated commands lacking their own
  // declaration, e.g. no switchport on an imported IOS physical interface.
  const header=context.length?context:ref.lines.slice(0,1)
  return {
    header,
    at:(prefix:string)=>locations.get(scope==='interface'?prefix.split('/')[0].toLowerCase():prefix)??header
  }
}
