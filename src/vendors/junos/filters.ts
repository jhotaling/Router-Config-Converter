import {prefix} from '../../routing/ip.ts'
import type {AclRule,Emit,Model,ParseContext} from '../../types.ts'
import {identifier} from './policy.ts'
import type {Leaf} from './syntax.ts'

type Term=Omit<AclRule,'action'|'src'|'dst'|'protocol'>&Partial<Pick<AclRule,'action'|'src'|'dst'|'protocol'>>
const protocols=new Set(['tcp','udp','icmp'])
function ipv4Network(value:string):boolean {
  const p=prefix(value)
  return p?.bits===32 && p.value===p.first
}

// Terms are evaluated in configuration order, regardless of how their
// names would sort. A second distinct value in one field is an OR-list,
// which is not represented by a single portable ACL rule.
export function parseFilters(ctx:ParseContext,leaves:Leaf[]):void {
  const filters=new Map<string,Map<string,Term>>()
  const fail=(n:number,message:string)=>ctx.issue(n,'JUNOS_FILTER',message)
  for (const {n,lines,words:w} of leaves) {
    const [,family,inet,filter,name,term,id,section,key,value]=w
    if (family!=='family' || inet!=='inet' || filter!=='filter' || term!=='term' || !identifier(name) || !identifier(id)) {
      fail(n,'Only named, ordered IPv4 filter terms are supported. Verify the address family, term and filter name.')
      continue
    }
    const terms=filters.get(name)??new Map<string,Term>()
    filters.set(name,terms)
    const item:Term=terms.get(id)??{name,seq:(terms.size+1)*10,lines:[]}
    terms.set(id,item)
    item.lines.push(...lines)
    if (section==='then' && w.length===9 && (key==='accept' || key==='discard')) {
      const action=key==='accept'?'permit':'deny'
      if (item.action && item.action!==action) {
        fail(n,'A firewall term has conflicting final actions.')
        continue
      }
      item.action=action
    } else if (section==='from' && w.length===10) {
      let field:'src'|'dst'|'protocol'|'port'
      if (key==='source-address' && ipv4Network(value)) field='src'
      else if (key==='destination-address' && ipv4Network(value)) field='dst'
      else if (key==='protocol' && protocols.has(value)) field='protocol'
      else if (key==='destination-port' && /^\d{1,5}$/.test(value) && +value<=65535) field='port'
      else {
        fail(n,'Unsupported firewall match. Supply one IPv4 prefix per side, a supported protocol and an optional numeric destination port.')
        continue
      }
      if (item[field]!=null && item[field]!==value) {
        fail(n,'Multiple conditions on one firewall field require an explicit ordered expansion.')
        continue
      }
      item[field]=value
    } else {
      fail(n,'Only terminal accept and discard actions are modeled. Review reject responses, logging, counters and other actions separately.')
      continue
    }
    ctx.mark(n,name,'Preserve IPv4 filter term order and first-match behavior.')
  }
  for (const terms of filters.values()) for (const t of terms.values()) {
    if (!t.action || t.port!=null && t.protocol!=='tcp' && t.protocol!=='udp') {
      fail(t.lines.at(-1)!,'Specify an explicit accept or discard action. Port conditions require TCP or UDP.')
      continue
    }
    ctx.model.acls.push({...t,action:t.action,protocol:t.protocol??'ip',src:t.src??'any',dst:t.dst??'any',lines:[...new Set(t.lines)]})
  }
}

export function renderFilters(m:Model,emit:Emit,block:(lines:number[],message:string)=>void):void {
  const filters=new Map<string,AclRule[]>()
  for (const rule of m.acls) {
    const rules=filters.get(rule.name)??[]
    rules.push(rule)
    filters.set(rule.name,rules)
  }
  for (const [name,rules] of filters) {
    if (!identifier(name)) {
      block(rules.flatMap(rule=>rule.lines),'Choose a portable Junos IPv4 filter name.')
      continue
    }
    for (const r of rules.sort((a,b)=>a.seq-b.seq)) {
      if (r.protocol!=='ip' && !protocols.has(r.protocol) ||
          [r.src,r.dst].some(s=>s!=='any' && !ipv4Network(s)) ||
          r.port!=null && (!['tcp','udp'].includes(r.protocol) || !/^\d{1,5}$/.test(r.port) || +r.port>65535)) {
        block(r.lines,'Unsupported IPv4 filter predicate. Review protocols, address prefixes and destination ports.')
        continue
      }
      const term='set firewall family inet filter '+name+' term T'+r.seq+' '
      if (r.src!=='any') emit(term+'from source-address '+r.src,r.lines)
      if (r.dst!=='any') emit(term+'from destination-address '+r.dst,r.lines)
      if (r.protocol!=='ip') emit(term+'from protocol '+r.protocol,r.lines)
      if (r.port!=null) emit(term+'from destination-port '+r.port,r.lines)
      emit(term+'then '+(r.action==='permit'?'accept':'discard'),r.lines,'Preserve first-match order and the implicit final discard')
    }
  }
}
