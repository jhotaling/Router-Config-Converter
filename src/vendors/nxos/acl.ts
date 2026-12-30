import type { AclRule, Emit, Finding, Model, ParseContext, Port } from '../../types.ts'
import { wildcardToLength } from '../../common.ts'
import { prefix } from '../../routing/ip.ts'

const validName = (name:string)=>/^[\w.-]{1,64}$/.test(name)
const validSequence = (seq:number)=>Number.isInteger(seq) && seq>=1 && seq<=4294967295
const validProtocol = (p:string)=>/^(ip|icmp|tcp|udp)$/.test(p)
const aliases = new Map([['www','80'],['ssh','22'],['https','443'],['domain','53']])

// Keep this grammar narrower than the CLI. A partial match could incorrectly
// remove a condition from a deny rule or widen a permitted flow.
function endpoint(tokens:string[]):string|undefined {
  const first=tokens.shift()
  if (!first) return
  if (first==='any') return first
  if (first==='host') return tokens.length?tokens.shift()+'/32':undefined
  if (first.includes('/')) return first
  const mask=tokens.shift()
  const length=mask && wildcardToLength(mask)
  if (typeof length==='number' && length>=0) return first+'/'+length
}

function portable(rule:AclRule) {
  if (!validName(rule.name)||!validSequence(rule.seq)||!validProtocol(rule.protocol)) return false
  if (rule.port!==undefined && (!/^(?:tcp|udp)$/.test(rule.protocol)||!/^\d{1,5}$/.test(rule.port)||+rule.port>65535)) return false
  return [rule.src,rule.dst].every(text=>{
    if (text==='any') return true
    const p=prefix(text)
    return p?.bits===32 && p.value===p.first
  })
}

export function aclEntry(name:string, header:number, n:number, text:string, previous:number):AclRule|undefined {
  const parts=text.toLowerCase().split(' ')
  const seq=/^\d+$/.test(parts[0])?Number(parts.shift()):previous+10
  const action=parts.shift(),protocol=parts.shift()
  if ((action!=='permit' && action!=='deny') || !protocol || !validProtocol(protocol)) return
  const src=endpoint(parts),dst=endpoint(parts)
  if (!src||!dst) return
  const rule:AclRule={name,seq,action,protocol,src,dst,lines:[header,n]}
  if (parts.length) {
    if (parts.length!==2 || parts[0]!=='eq') return
    rule.port=aliases.get(parts[1])??parts[1]
  }
  return portable(rule)?rule:undefined
}

export function bindAcl(ctx:ParseContext,port:Port,n:number,text:string):boolean {
  const match=/^(no )?ip access-group ([\w.-]+) (in|out)$/i.exec(text)
  if (!match) return false
  const field=match[3].toLowerCase()==='in'?'aclIn':'aclOut'
  if (!validName(match[2])) ctx.issue(n,'NX_ACL_NAME','Use a valid IPv4 access-list name up to 64 characters.')
  else if (match[1]) {
    if (port[field]!==match[2]) ctx.issue(n,'NX_ACL_REMOVE','The removed filter does not match the configured attachment. Verify the source state.')
    else delete port[field]
  }
  else if (port[field] && port[field]!==match[2]) ctx.issue(n,'NX_ACL_CONFLICT','Resolve conflicting access lists in the same direction before conversion.')
  else port[field]=match[2]
  return true
}

export function routerPort(p:Port):boolean {
  return p.kind==='svi' || ((p.kind==='physical' || p.kind==='bundle') && p.bundle===undefined &&
    (p.mode==='routed'||(!p.mode && p.addresses.length>0)))
}

function formatAddress(s:string) {
  return s.endsWith('/32')?'host '+s.slice(0,-3):s
}

// Return only entirely supported definitions. If any rule cannot be represented,
// neither the incomplete ACL nor a dependent active port may be emitted.
export function emitAcls(m:Model, emit:Emit, findings:Finding[]):Set<string> {
  const lists=new Map<string,AclRule[]>()
  for (const rule of m.acls) {
    const rules=lists.get(rule.name)??[]
    rules.push(rule)
    lists.set(rule.name,rules)
  }
  const valid=new Set<string>()
  for (const [name,rules] of lists) {
    rules.sort((a,b)=>a.seq-b.seq)
    const bad=rules.filter((r,i)=>!portable(r) || rules[i-1]?.seq===r.seq)
    if (bad.length) {
      findings.push({severity:'error',code:'NX_ACL',lines:[...new Set(bad.flatMap(r=>r.lines))],
        message:'The ordered IPv4 access list contains an invalid name, sequence or match. Resolve it before attaching the filter.'})
      continue
    }
    const header=rules[0].lines[0]
    emit('ip access-list '+name,[header],'Create the complete IPv4 ACL before binding it.')
    for (const rule of rules) {
      const term=[String(rule.seq),rule.action,rule.protocol,formatAddress(rule.src),formatAddress(rule.dst)]
      if (rule.port!==undefined) term.push('eq',rule.port)
      emit('  '+term.join(' '),rule.lines,'Keep the first-match order and exact IPv4 endpoints.')
    }
    emit('exit',[header])
    valid.add(name)
  }
  return valid
}
