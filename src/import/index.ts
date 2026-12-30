import type { Detection, Finding, InputLine, OS } from '../types.ts'
import { ProfileHints } from './hints.ts'

export const MAX_BYTES = 4 * 1024 * 1024
export const MAX_LINES = 30_000
const MAX_WIDTH = 8192
const sizeHelp = 'Use a UTF-8 text export of at most 4 MiB, 30,000 lines and 8,192 characters per line.'
const decodeHelp = 'Re-export the file as UTF-8 plain text without terminal control codes.'

export class ConfigReadError extends Error {}

/** Reject oversized files before allocating the full input buffer in the browser. */
export async function readConfig(file: Blob): Promise<string> {
  if (file.size > MAX_BYTES) throw new ConfigReadError(sizeHelp)
  const text=new TextDecoder('utf-8').decode(await file.arrayBuffer())
  const invalidLine=invalidTextLine(text)
  if(invalidLine) throw new ConfigReadError('Line '+invalidLine+'. '+decodeHelp)
  return text
}

function invalidTextLine(raw:string){
  const at=raw.search(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufffd]/)
  return at<0?0:1+(raw.slice(0,at).match(/\r\n?|\n/g)?.length??0)
}

type Clue = [OS, number, RegExp, string]
// Weight each distinct clue once. Hundreds of generic interfaces must never
// outweigh a dialect-specific version marker. Reasons contain no source text.
const clues: Clue[] = [
  ['junos',8,/^(?:set|deactivate|activate|delete)\s+(?:interfaces|system|protocols|routing-options|routing-instances|policy-options|firewall|vlans|chassis|groups)\b/i,'Junos configuration paths'],
  ['junos',7,/^(?:interfaces|system|protocols|routing-options|routing-instances|policy-options|firewall|chassis)\s*\{/i,'Junos hierarchy'],
  ['junos',3,/^(?:unit \d+|family inet6?|(?:ge|xe|et)-\d+\/\d+\/\d+)\s*\{/i,'Logical interface blocks'],
  ['frr',10,/^frr (?:version|defaults)\b/i,'FRRouting version or defaults'],
  ['frr',4,/^(?:service integrated-vtysh-config|log syslog\b)/i,'vtysh service settings'],
  ['frr',4,/^interface (?:eth\d+|en[opsx]\w+|swp\d+|lo)\b/i,'Linux interface names'],
  ['nxos',9,/^(?:!.*\bNX-OS\b|boot nxos |version (?:[5-9]|10)\.\d+\([^)]+\)|feature \S+|vpc domain \d+)/i,'NX-OS release or feature configuration'],
  ['nxos',4,/^(?:vrf context |vrf member |interface mgmt\d+|switchname )/i,'Nexus context or management syntax'],
  ['nxos',3,/^interface Ethernet\d+\/\d+$/i,'Slot and port Ethernet numbering'],
  ['eos',10,/^!\s*(?:device:.*\b(?:v?EOS|DCS-)|.*\bArista\b)/i,'Arista device header'],
  ['eos',7,/^(?:service routing protocols model |management api |daemon TerminAttr|mlag configuration|vrf instance )/i,'EOS service or VRF syntax'],
  ['eos',3,/^interface (?:Ethernet\d+|Management\d+)$/i,'Single-number Ethernet or management port'],
  ['eos',2,/^ip routing$/i,'Explicit IP routing'],
  ['eos',1,/^ip address \d+\.\d+\.\d+\.\d+\/\d+/i,'IPv4 address in prefix form'],
  ['iosxe',10,/^(?:version 1[67]\.(?!\d+[RX])|!\s*.*\b(?:IOS[ -]XE|ASR[- ]?920)\b|platform |license udi pid )/i,'IOS XE version or platform'],
  ['iosxe',7,/^(?:service instance \d+ ethernet|interface BDI\d+|rewrite ingress tag )/i,'Service instance or bridge domain'],
  ['iosxe',4,/^interface (?:TenGigabitEthernet|GigabitEthernet|Gi|Te)\s*\d+\/\d+\/\d+/i,'Three-part GigabitEthernet name'],
  ['ios',9,/^version 1[1-5]\.(?!\d+[RX])\d+/i,'Classic IOS release'],
  ['ios',3,/^interface (?:(?:Fast|Gigabit)Ethernet|Gi|Fa)\s*\d+\/\d+$/i,'Two-part Cisco interface name'],
  ['ios',1,/^ip address [\d.]+ 255\./i,'Dotted IPv4 netmask']
]

function detect(evidence: Set<Clue>,hints?:ProfileHints): Detection {
  const scores = new Map<OS,number>()
  for (const [os,weight] of evidence) scores.set(os,(scores.get(os) ?? 0)+weight)
  const [[os,score], [,second]] = [...scores].sort((a,b)=>b[1]-a[1]).concat([['ios',0],['ios',0]])
  const ambiguous = score < 4 || score-second < 2 || second >= 7
  const reasons = [...evidence].filter(c=>ambiguous || c[0]===os).map(c=>c[3])
  if(second>=7)reasons.unshift('Conflicting dialect markers.')
  if (ambiguous) reasons.push('The syntax is shared or inconclusive. Choose the source OS manually.')
  const detected:Detection={os: ambiguous ? 'unknown' : os, reasons, ambiguous}
  return hints&&second<7?hints.resolve(detected):detected
}

// Deliberately broad. Unknown statements are also masked by the engine after parsing.
const privateCommand = /(?:^|[\s{"'])(?:username|passwd|secret|(?:encrypted-|plain-text-)?password|authentication(?:-key|-string|-key-chain)?|message-digest-key|key(?:-chain|-string|-hash)?|pre-shared-key|preshared-key|psk|private-key|public-key|ssh-(?:rsa|dss|ed25519)|snmp(?:-server)?|tacacs(?:-server)?|radius(?:-server)?|token|api[-_]?key|access[-_]?key|auth[-_]?token|keyring|isakmp|wpa-psk|md5-key|shared-secret|certificate)(?=$|[\s=:;{"'])|\$(?:[0156789]|[A-Za-z]+)\$[^\s]+|:\/\/[^/\s]+:[^/\s]+@/i
const wrapper = /^(?:(?:[^\s#>]+[>#]\s*)?(?:show (?:run(?:ning-config)?|startup-config|configuration(?: \| display set)?)|sh run)|Building configuration\.{0,3}|Current configuration\s*:\s*\d+ bytes|[a-z\d_.@-]+[>#])$/i

export interface Prepared { lines:InputLine[]; detection:Detection; findings:Finding[] }
function invalid(code:string,message:string,line?:number):Prepared {
  return { lines:[], detection:detect(new Set()), findings:[{code,severity:'error',message,lines:line?[line]:[]}] }
}

/** Parser input, never a user-facing preview. Display only the engine's reviewed statements. */
export function prepare(raw:string):Prepared {
  if (typeof raw !== 'string' || !raw) return invalid('EMPTY_INPUT','Choose a configuration file or paste a configuration.')
  if (raw.length>MAX_BYTES || new TextEncoder().encode(raw).length>MAX_BYTES) return invalid('INPUT_LIMIT',sizeHelp)
  const invalidLine=invalidTextLine(raw)
  if(invalidLine) return invalid('INVALID_TEXT',decodeHelp,invalidLine)
  const rows=raw.replace(/^\uFEFF/,'').split(/\r\n?|\n/,MAX_LINES+2)
  if (rows.at(-1)==='') rows.pop()
  if (rows.length>MAX_LINES) return invalid('INPUT_LIMIT',sizeHelp,MAX_LINES+1)
  const lines:InputLine[]=[]
  const findings:Finding[]=[]
  const evidence=new Set<Clue>()
  const hints=new ProfileHints()
  const sensitive:number[]=[]
  let block: {kind:'banner'|'credential'; end:string; start:number} | undefined
  function issue(code:string,message:string,n:number,severity:Finding['severity']='error') {
    findings.push({code,message,severity,lines:[n]})
  }
  for (let i=0;i<rows.length;i++){
    const n=i+1, row=rows[i]
    if (row.length>MAX_WIDTH) return invalid('INPUT_LIMIT',sizeHelp,n)
    const line:InputLine={n,text:row.trim(),indent:row.length-row.trimStart().length}
    lines.push(line)
    const skip=(text:string)=>{line.text=text;line.skip=true}
    if (block) {
      skip('['+block.kind+' hidden]')
      if (row.includes(block.end)) block=undefined
      continue
    }
    let text=line.text
    if (!text) {skip('');continue}
    if (/^[!#]/.test(text)) {
      if(!privateCommand.test(text)){
        hints.inspect(text,n)
        if (text.startsWith('!')) for (const clue of clues) if (clue[2].test(text)) evidence.add(clue)
      }
      skip('[comment]');continue
    }
    if (wrapper.test(text)) {skip('[wrapper]');continue}
    if (text.includes('--More--')) return invalid('PAGED_INPUT','Disable pagination and export the complete configuration again.',n)
    const banner=text.match(/^banner\s+\S+(?:\s+(.*))?$/i)
    if (banner) {
      const body=banner[1] || ''
      const end=!body || body==='EOF' ? 'EOF' : (/^\^./.exec(body)?.[0] ?? body[0])
      if (!body.slice(end.length).includes(end)) block={kind:'banner',end,start:n}
      issue('BANNER_OMITTED','Banner hidden. Review and restore the approved banner separately.',n,'warning')
      skip('[banner hidden]');continue
    }
    // Preserve physical line numbers while giving parsers one logical statement.
    while (text.endsWith('\\')) {
      if (++i>=rows.length || !rows[i].trim()) return invalid('TRUNCATED_LINE','A continuation is unfinished. Supply its remaining line.',n)
      if (text.length+rows[i].length>MAX_WIDTH) return invalid('INPUT_LIMIT',sizeHelp,n)
      text=text.slice(0,-1).trimEnd()+' '+rows[i].trim()
      lines.push({n:i+1,indent:0,text:'[continued]',skip:true})
    }
    line.text=text
    const pem=/-----BEGIN ([\w -]+)-----/.exec(text)
    if (pem || privateCommand.test(text)) {
      if (pem) {
        const end='-----END '+pem[1]+'-----'
        if (!text.includes(end)) block={kind:'credential',end,start:n}
      }
      sensitive.push(n)
      skip('[credential hidden]');continue
    }
    hints.inspect(text,n)
    for (const clue of clues) if (clue[2].test(text)) evidence.add(clue)
  }
  if (sensitive.length) findings.push({code:'CREDENTIAL',severity:'error',lines:sensitive,
    message:'Sensitive settings were withheld. Remove them from a sanitized copy and plan separate credential provisioning for dependent services.'})
  if (block) issue('TRUNCATED_BLOCK','A protected block has no closing delimiter. Export the complete configuration.',block.start)
  if (!lines.some(l=>!l.skip)) findings.push({code:'EMPTY_INPUT',severity:'error',lines:[],message:'No usable configuration statements. Choose a complete, sanitized export.'})
  return {lines,detection:detect(evidence,hints),findings}
}
