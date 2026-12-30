import type { OS } from './types.ts'

// Lab templates constrain the parser and suggestions, not an assertion of image qualification.
export const profiles: Record<OS, {label:string; models:string[]; versions:string[]}> = {
  iosxe:{label:'Cisco IOS XE',models:['ASR-920-24SZ-IM','ISR 4331'],versions:['17.x','16.x']},
  eos:{label:'Arista EOS',models:['7020SR-24C2','vEOS'],versions:['4.x','4.21.1.1F']},
  ios:{label:'Cisco IOS',models:['IOSv'],versions:['15.x','15.7','15.2']},
  junos:{label:'Juniper Junos',models:['vMX'],versions:['22.x','21.x','23.x','24.x']},
  nxos:{label:'Cisco NX-OS',models:['N9K-C93180YC-EX'],versions:['10.x','9.x']},
  frr:{label:'FRRouting',models:['Linux'],versions:['10.x','9.x','8.x']}
}

// Keep the default cross-vendor suggestion first. A same-OS migration uses
// the normal mapping, rendering, reparse and comparison path as well.
const platforms=Object.keys(profiles) as OS[]
export const directions=Object.fromEntries(platforms.map(source=>{
  const first=source==='eos'?'iosxe':'eos'
  return [source,[first,...platforms.filter(os=>os!==first)]]
})) as Record<OS,OS[]>
