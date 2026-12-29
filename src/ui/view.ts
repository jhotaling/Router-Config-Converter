import type { Result, Model, Inventory, Port } from '../types.ts'
export type Side='src'|'dst'
export type Selection = {side:Side;n:number}
export function escapeHtml(text:unknown) {
  return String(text??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
}

export function tint(text:string) {
  if (text.trim()==='[comment]') return '<span class="muted">!</span>'
  if (/^\s*[!#[\]]/.test(text)) return `<span class="muted">${escapeHtml(text)}</span>`
  const start = /^(\s*)((?:no )?(?:ip(?:v6)? (?:address|route|routing|prefix-list|access-list|access-group)|router \w+|service instance|switchport [a-z]+|[a-zA-Z-]+))(?=\s|$)/.exec(text)
  const rest = text.slice(start?.[0].length??0)
  const arg = rest.split(/(\s+)/).map(token=>{
    const val=escapeHtml(token)
    if (/^\d[\d.:a-f/]+$/i.test(token) || token.startsWith('::'))return `<span class="number">${val}</span>`
    if (/^(?:[A-Za-z-]+\d[\w./-]*|[A-Z][A-Z_-]+)$/.test(token))return `<span class="name">${val}</span>`
    return val
  }).join('')
  return (start?`${start[1]}<span class="command">${escapeHtml(start[2])}</span>`:'')+arg
}

export function parseMap(json:string) {
  const raw:unknown=JSON.parse(json)
  if (!raw || typeof raw!=='object' || Array.isArray(raw)) throw Error()
  const entries=Object.entries(raw)
  const valid=(value:unknown)=>typeof value==='string' && /^[a-zA-Z][a-zA-Z\d./_-]{0,63}$/.test(value) && !['prototype','constructor'].includes(value)
  if (!entries.length || entries.length>30000 || entries.some(([k,v])=>!valid(k)||!valid(v)))throw Error()
  return Object.fromEntries(entries) as Record<string,string>
}

export function link(result:Result,pick:Selection){
  const {side,n}=pick
  const src = side==='src'? [n] : result.output[n-1]?.lines??[]
  const dst = side==='dst'? [n] : result.statements[n-1]?.targets??[]
  const focus=side==='src'?result.statements[n-1]:result.output[n-1]
  return {src,dst,reason:focus?.reason || 'No linked statement.',status:side==='src'?result.statements[n-1]?.status:''}
}

export function portFacts(port?:Port) {
  if(!port) return ''
  const facts=[
    ...port.addresses, port.vrf && `VRF ${port.vrf}`, port.mode, port.access && `VLAN ${port.access}`,
    port.native && `Native ${port.native}`, port.allowed?.length && `Allowed ${port.allowed.length>8?port.allowed.length+' VLANs':port.allowed.join(', ')}`,
    port.bundle && `Bundle ${port.bundle}`, port.speed, port.media, port.shutdown?'Disabled':'',
    ...port.services.map(s=>`Service ${s.id} · ${[s.outer,s.inner].filter(Boolean).join('/')} to BD${s.bridge??'?'}`)
  ]
  return facts.filter(Boolean).join(' · ')
}

export function totals(m:Model){
  return {
    'Routed interfaces':m.ports.filter(p=>p.mode==='routed'||p.addresses.length>0).length,
    'VLANs':m.vlans.length,
    'VRFs':m.vrfs.length,
    'Static routes':m.routes.length,
    'BGP peers':m.bgp?.peers.length??0,
    'Route policies':new Set(m.policies.map(p=>p.name)).size,
    'Prefix lists':new Set(m.prefixes.map(p=>p.name)).size,
    'Access lists':new Set(m.acls.map(p=>p.name)).size,
    'Ethernet services':m.ports.reduce((sum,p)=>sum+p.services.length,0)
  }
}

export function inventoryIssue(rows:Inventory[]) {
  const names = new Set<string>()
  for (const row of rows){
    const name=row.name.trim().toLowerCase()
    if (!/^[a-z][a-z0-9_./-]{0,63}$/.test(name))return 'Provide a valid name for each port.'
    if(names.has(name))return 'Each port must have a unique name.'
    if([row.media,row.speed].some(v=>v&&!/^[a-z0-9 ,.+/_-]{1,32}$/i.test(v)))return 'Check speed and media labels for special characters.'
    names.add(name)
  }
  return rows.length?'':'Add at least one port.'
}
