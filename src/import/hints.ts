import type { Detection, OS } from '../types.ts'
import { profiles } from '../profiles.ts'

// Accept inventory identifiers only in metadata. Hostnames, descriptions,
// banners and arbitrary prose must never be used as hardware evidence.
const products:[OS,string,RegExp][]=[
  ['iosxe','ASR-920-24SZ-IM',/\bASR[- ]?920[- ]24SZ[- ]IM\b/i],
  ['iosxe','ISR 4331',/\bISR[- ]?4331(?:\/K9)?\b/i],
  ['ios','IOSv',/\bIOSv\b/i],
  ['eos','7020SR-24C2',/\b(?:DCS-)?7020SR-24C2\b/i],
  ['eos','vEOS',/\bvEOS(?:-lab)?\b/i],
  ['junos','vMX',/\bvMX\b/i],
  ['nxos','N9K-C93180YC-EX',/\bN9K-C93180YC-EX\b/i],
  ['frr','Linux',/\bLinux\b/i]
]
const releases:[OS,RegExp][]=[
  ['iosxe',/^(?:version\s+|(?:Cisco\s+)?IOS[ -]?XE(?: Software)?,?\s+(?:Version\s+)?)(1[67]\.(?!\d+[RX])\d[\w.()-]*)/i],
  ['ios',/^(?:version\s+|Cisco IOS Software,.*?\bVersion\s+)(1[1-5]\.(?!\d+[RX])\d[\w.()-]*)/i],
  ['eos',/\b(?:EOS[- ](?:version )?|software image version:\s*)(4\.\d[\w.-]*)/i],
  ['junos',/^(?:(?:set )?version\s+|Junos(?: OS)?[: ]+\s*)(\d{2}\.\d+[RX][\w.-]*)/i],
  ['nxos',/^(?:version |NXOS:\s*version |NX-OS(?: version)?[: ]+\s*)((?:[5-9]|10)\.\d(?!\d*[RX])[\w.()-]*)/i],
  ['frr',/^frr version\s+(\d+\.\d[\w.-]*)/i]
]

export class ProfileHints {
  private models=new Map<OS,Map<string,number>>()
  private versions=new Map<OS,Map<string,number>>()
  private observed=new Map<number,string>()
  private record(table:Map<OS,Map<string,number>>,os:OS,s:string,n:number){
    const seen=table.get(os)??new Map<string,number>()
    if(!seen.has(s)&&seen.size<2)seen.set(s,n)
    table.set(os,seen)
  }
  inspect(text:string,n:number) {
    const t=text.replace(/^[!#]+\s*/,'').slice(0,300)
    const metadata=/^(?:license udi pid |boot system |hardware\b|model\b|platform\b|device:|chassis\b|Cisco\b|Arista\b|(?:ASR|ISR)[- ]?\d|N9K-|DCS-|vEOS\b|vMX\b|IOSv\b)/i.test(t)
    if(metadata)for(const [os,name,pattern] of products)
      if(pattern.test(t))this.record(this.models,os,name,n)
    if(!metadata&&!/^(?:(?:set )?version |frr version |NX-?OS\b|Junos\b|IOS[- ]?XE\b|EOS[- ]|software image version:)/i.test(t))return
    for(const [os,pattern] of releases){
      const release=t.match(pattern)?.[1]
      if(!release)continue
      // A strict release grammar keeps trailing identifiers, serial numbers
      // and unrelated data out of the preview and exported audit.
      if(/^\d{1,2}(?:\.\d{1,3}){1,3}(?:\(\d{1,3}[a-z]?\))?(?:[A-Z]\d{0,3})?(?:-S\d+(?:\.\d+)?)?$/i.test(release)&&release.length<=28)
        this.observed.set(n,release)
      const values=profiles[os].versions
      const exact=values.find(v=>!v.endsWith('.x')&&
        (release.toLowerCase()===v.toLowerCase()||os==='ios'&&release.startsWith(v+'(')))
      const family=release.split('.')[0]+'.x'
      this.record(this.versions,os,exact??(values.includes(family)?family:''),n)
    }
  }
  resolve(initial:Detection):Detection {
    const platforms=new Set([...this.models.keys(),...this.versions.keys()])
    if(!platforms.size)return initial
    const [os]=platforms
    if(platforms.size>1||initial.os!=='unknown'&&initial.os!==os)
      return {os:'unknown',ambiguous:true,reasons:['Conflicting operating system and device markers. Select the source manually.']}
    const result:Detection={os,ambiguous:false,reasons:initial.os===os?[...initial.reasons]:['Recognized device or release header']}
    const models=this.models.get(os), versions=this.versions.get(os)
    if(models?.size===1){
      const [[name,line]]=models
      result.model=name
      result.modelLine=line
    }else if(models?.size)result.modelConflict=true
    if(versions?.size===1){
      const [[release,line]]=versions
      if(this.observed.has(line))result.observedRelease=this.observed.get(line)
      if(release){result.version=release;result.versionLine=line}
      else result.unknownRelease=true
    }else if(versions?.size)result.versionConflict=true
    return result
  }
}
