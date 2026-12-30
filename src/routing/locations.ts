import type { Ref } from '../types.ts'

// Only match commands inside a parser-provided scope. Text is never included
// in a finding. The values below are addresses, directions or policy names.
export interface Hint { value?:string; related?:string }
type Position = Ref & {primaryLine?:number}
type Row = {text:string}

export function locator(rows:readonly Row[]) {
  const commands = rows.map(r => r.text.slice(0,512).trim().toLowerCase().replace(/\s+/g,' '))
  const disabled = {
    IP_FORWARDING:commands.findLastIndex(t => /^no ip (?:routing|forwarding)$/.test(t)) + 1,
    IPV6_FORWARDING:commands.findLastIndex(t => /^no ipv6 (?:unicast-routing|forwarding)$/.test(t)) + 1
  }
  // A malformed file can repeat one very large scope for many errors. Keep
  // lookup work bounded and fall back to the parser's references on exhaustion.
  let remaining = 750_000
  return (code:string, ref:Ref, hint:Hint = {}):Position => {
    const scope = ref.lines
    const value = hint.value?.toLowerCase()
    const ip = value?.split('/')[0]
    const fallback = [...new Set(scope.slice(0,128))].filter(n=>n>0)
    const hits:number[]=[]
    const related:number[]=[]
    const trimmed = code.replace(/^COMPARE_/,'')
    const off = code === 'IP_FORWARDING' || code === 'IPV6_FORWARDING' ? disabled[code] : 0
    if (off) hits.push(off)
    if (commands.length && remaining > 0) {
      for (const n of scope) {
        if (--remaining < 0) break
        const t=commands[n-1]
        if (!t) continue
        const matchAddress = () => /\baddress /.test(t) && (ip===undefined || t.split(/[ /;]/).includes(ip))
        switch (trimmed) {
          case 'INTERFACE_ADDRESS': case 'ADDRESS_OVERLAP':
            if (matchAddress()) hits.push(n)
            else if (hint.related && /\baddress /.test(t) && t.split(/[ /;]/).includes(hint.related.split('/')[0].toLowerCase())) related.push(n)
            break
          case 'IP_FORWARDING': case 'IPV6_FORWARDING': {
            const addr=/\baddress ([\da-f.:]+)/.exec(t)
            if (addr && addr[1].includes(':') === (trimmed==='IPV6_FORWARDING') ||
              /^(?:ip|ipv6) route |^router (?:ospf|bgp) |\bstatic route /.test(t)) related.push(n)
            break
          }
          case 'VRF_UNDEFINED': case 'VRF_BINDING':
            if (/\bvrf |\brouting-instances /.test(t)) hits.push(n)
            break
          case 'ACL_UNDEFINED': case 'ACL_BINDING':
            if (/^ip access-group /.test(t) && (!value || t.endsWith(' '+value))) hits.push(n)
            break
          case 'ACL': case 'ACL_ADDRESS': case 'ACL_PORT': case 'PREFIX_LIST': case 'PREFIX_RANGE':
            if (/\b(?:permit|deny)\b/.test(t)) hits.push(n)
            break
          case 'RULE_ID':
            if (/^route-map |\b(?:permit|deny)\b/.test(t)) hits.push(n)
            break
          case 'PREFIX_LIST_UNDEFINED': case 'POLICY_AF':
            if (/\b(?:match ip address|from) prefix-list /.test(t)) hits.push(n)
            break
          case 'POLICY':
            if (value==='action' ? /^route-map |\bthen (?:accept|reject)\b/.test(t) : value && t.includes(' '+value+' ')) hits.push(n)
            break
          case 'POLICY_ACTION':
            if (/\b(?:metric|local-preference) /.test(t) && (!value || t.includes(' '+value))) hits.push(n)
            break
          case 'PEER_POLICY_UNRESOLVED':
            if (/\b(?:match ip address|from) prefix-list /.test(t)) related.push(n)
            if ((/\broute-map /.test(t) && t.endsWith(' '+value)) || (value==='in'?/\bimport /:/\bexport /).test(t)) hits.push(n)
            break
          case 'BGP_REMOTE_AS':
            if (/\b(?:remote-as|peer-as) /.test(t)) hits.push(n)
            break
          case 'BGP_UPDATE_SOURCE':
            if (/\b(?:update-source|local-address) /.test(t)) hits.push(n)
            break
          case 'BGP_LINK': case 'BGP_DUPLICATE': case 'BGP_REACHABILITY': case 'BGP_PEER':
            if (value==='in' || value==='out') {
              if ((/\broute-map /.test(t) && t.endsWith(' '+value)) || (value==='in'?/\bimport /:/\bexport /).test(t)) hits.push(n)
            } else if (value) {
              if (t.split(' ').includes(value)) hits.push(n)
            } else {
              // An effective peer inherits group settings. Anchor reachability
              // and identity to the member declaration, not the group's AS.
              const member=/\bneighbor ([^\s;{]+)(?:\s+(?:remote-as|peer-as|peer[ -]group)\b|\s*[;{]?\s*$)/.exec(t)
              if (member && 'ip' in ref && typeof ref.ip==='string' && member[1]===ref.ip.toLowerCase()) hits.push(n)
            }
            break
          case 'BGP': case 'OSPF':
            if (value==='asn' ? /^router bgp |\bautonomous-system /.test(t) : value && t.split(' ').includes(value)) hits.push(n)
            break
          case 'OSPF_ID': case 'BGP_ID':
            if (/\brouter-id /.test(t)) hits.push(n)
            break
          case 'BGP_PATHS':
            if (/\bmaximum-paths /.test(t)) hits.push(n)
            break
          case 'BGP_DISTANCE':
            if (/^distance (?:bgp |\d)/.test(t)) hits.push(n)
            else if (/^router bgp /.test(t)) related.push(n)
            break
          case 'BGP_ASN':
            if (/^router bgp |\bautonomous-system /.test(t)) hits.push(n)
            break
          case 'BGP_NETWORK': case 'OSPF_NETWORK': case 'OSPF_NO_MATCH': case 'OSPF_CONFLICT':
            if (/^network /.test(t) && (!ip || t.split(/[ /]/)[1]===ip)) hits.push(n)
            break
          case 'OSPF_PROCESS': case 'OSPF_INTERFACE':
            if (value==='passive' ? /\bpassive\b/.test(t) : /\bospf |\bpassive-interface /.test(t)) hits.push(n)
            break
          case 'ROUTE_PREFERENCE':
            if (/^router (?:ospf|bgp) /.test(t)) hits.push(n)
            break
          case 'STATIC_ROUTE': case 'ROUTE_PREFIX': case 'ROUTE_DISTANCE': case 'ROUTE_TAG': case 'ROUTE_EGRESS':
          case 'STATIC_ECMP_TAG': case 'STATIC_ECMP_MODE': case 'STATIC_PROTOCOL_PREFERENCE':
          case 'NEXT_HOP_FAMILY': case 'NEXT_HOP_SCOPE': case 'NEXT_HOP_LINK_LOCAL': case 'NEXT_HOP_LOCAL': case 'NEXT_HOP_UNRESOLVED': case 'MULTIPATH_PREFERENCE':
            if (/^(?:ip|ipv6) route |\b(?:static route|next-hop) /.test(t)) hits.push(n)
            break
        }
      }
    }
    if (!hits.length && !related.length) return fallback.length===1 ? {lines:fallback,primaryLine:fallback[0]} : {lines:fallback}
    const primaryLine = hits.at(-1) ?? related[0]
    const lines=[...new Set([primaryLine,...hits.slice(-64),...related.slice(0,63)])].sort((a,b)=>a-b)
    return {lines,primaryLine}
  }
}
