import type { Finding, Model, Options, Result } from '../types.ts'
import { profiles } from '../profiles.ts'
import { locations } from './locations.ts'

const serialize = (data:unknown) => JSON.stringify(data,null,2)+'\n'

// Deliberately avoid serializing Result wholesale. It contains both native
// commands and private inventory supplied by the operator.
function metadata({source,target,sourceModel,targetModel,sourceVersion,targetVersion,confirmed,fragment}:Options) {
  return {source,target,sourceModel,targetModel,sourceVersion,targetVersion,confirmed:!!confirmed,fragment:!!fragment}
}

export function canExport(result:Result):boolean {
  return result.status==='candidate ready for lab' &&
    !!result.candidate?.trim() && !result.findings.some(f=>f.severity==='error')
}

const portToken = (s:string) => /^[a-zA-Z][a-zA-Z0-9_./-]{0,63}$/.test(s) &&
  !['constructor','prototype','__proto__'].includes(s)

export function mapping(result:Result):string {
  const selectable=new Set(result.before.ports
    .filter(p=>p.kind==='physical')
    .map(p=>p.name))
  return serialize(Object.fromEntries(result.mappings
    .filter(m=>selectable.has(m.source)&&portToken(m.source)&&portToken(m.target))
    .map(m=>[m.source,m.target])))
}

function inventory(model:Model){
  return {
    interfaces:model.ports.length,
    addressed:model.ports.filter(p=>p.addresses.length).length,
    vlans:model.vlans.length,
    services:model.ports.reduce((n,p)=>n+p.services.length,0),
    vrfs:model.vrfs.length,
    staticRoutes:model.routes.length,
    bgpPeers:model.bgp?.peers.length??0,
    ospfProcesses:model.ospf?1:0,
    prefixRules:model.prefixes.length,
    policyTerms:model.policies.length,
    aclRules:model.acls.length
  }
}

function counts(result:Result) {
  const severity={error:0,warning:0,info:0}
  const disposition={'preserved':0,'transformed':0,'needs input':0,'unsupported':0,'intentionally omitted':0,'unparsed':0,'withheld':0}
  for(const f of result.findings) severity[f.severity]++
  for(const s of result.statements) disposition[s.status]++
  return {severity,disposition}
}

export function audit(result:Result):string {
  const {version,status,options,detection,before,after,mappings,findings,output,statements}=result
  return serialize({
    schemaVersion:1,version,status,candidateAvailable:canExport(result),options:metadata(options),
    detection,counts:counts(result),inventory:{before:inventory(before),after:inventory(after)},
    mappings,findings,
    statements:statements.map(({line,status,reason,object,targets})=>({line,status,reason,object,targets})),
    output:output.map(({lines,reason},i)=>({line:i+1,lines,reason})),
    evidence:{source:'offline translation',nativeSyntax:'unverified',forwarding:'unverified',virtualLab:'unrun',physicalDevice:'unrun'}
  })
}

// Escape operator-controlled identifiers and diagnostic strings before making
// Markdown. A local report must not introduce raw HTML or image embeds.
function md(s:string|number|undefined):string {
  return String(s??'—').replace(/[\r\n\t]+/g,' ').replaceAll('&','&amp;')
    .replaceAll('<','&lt;').replaceAll('>','&gt;').replace(/[\\`*_[\]{}|!]/g,'\\$&')
}
function table(title:string[],rows:(string|number|undefined)[][]):string {
  const row=(values:(string|number|undefined)[])=>'| '+values.map(md).join(' | ')+' |'
  return [row(title),row(title.map(()=> '---')),...rows.map(row)].join('\n')
}
function reviewRows(findings:Finding[]) {
  // Group identical one-line notices, e.g. many omitted logging directives.
  // Keep multi-line dependencies and output diagnostics separate so each
  // reported primary command remains associated with the right locations.
  const rows:Finding[]=[]
  const seen=new Map<string,Finding>()
  for(const f of findings){
    if(f.lines.length!==1 || f.targetLines?.length || (f.primaryLine&&f.primaryLine!==f.lines[0])){
      rows.push(f)
      continue
    }
    const key=JSON.stringify([f.severity,f.code,f.object,f.message])
    let item=seen.get(key)
    if(!item){
      item={...f,lines:[],primaryLine:undefined}
      seen.set(key,item)
      rows.push(item)
    }
    item.lines.push(f.lines[0])
  }
  return rows.map(f=>{
    const {source,main,target}=locations(f)
    return [f.severity,f.code,source,main,target||undefined,f.object,f.message]
  })
}

function preflight(result:Result):string[] {
  const m=result.before
  const checklist=[
    '## Before testing',
    '1. Isolate the lab. Record the source configuration, startup state, peer routes, filter counters and a rollback snapshot.',
    '2. Verify the exact target image, licenses, defaults, port speeds, optics and cabling. Start with a clean target. Merging a fragment with an existing configuration can change the outcome.',
    '3. Resolve all errors, confirm mappings and provision credentials separately. Keep authentication material out of reports.',
    '4. Test only a new candidate from a successful conversion. Save native validation diagnostics before enabling any lab link.',
    '',
    '## Expected lab observations',
    '- Match interface addresses, shutdown state and routing tables to the source. Check return paths as well as forward paths. A disabled spare must carry no traffic.'
  ]
  if(m.vrfs.length) checklist.push('- Compare routes in each VRF. Shared address ranges must remain isolated during normal operation and link failures.')
  if(m.routes.length){
    checklist.push('- Verify each static prefix and next hop in the expected routing table. With the next hop withdrawn, check that fallback behavior matches the baseline.','',
      table(['VRF','Prefix','Next hop','Distance'],m.routes.map(r=>[r.vrf??'default',r.prefix,r.nextHop,r.distance??'profile default'])),'')
  }
  if(m.bgp){
    checklist.push('- For local AS '+md(m.bgp.asn)+', check remote AS, session state, prefixes accepted and rejected, communities and withdrawals against the same peers. Confirm the expected advertisements at each peer.','',
      table(['Peer','AS','Import','Export','Admin'],m.bgp.peers.map(p=>[p.ip,p.remoteAs,p.in,p.out,p.shutdown?'down':'enabled'])),'')
  }
  if(m.ospf) checklist.push('- Confirm OSPF neighbors in the expected areas. Passive LANs should advertise without forming an adjacency.')
  if(m.acls.length) checklist.push('- Exercise a permitted and a denied flow on each ACL binding. Check ingress or egress counters, filter order and the implicit action.')
  if(m.vlans.length||m.ports.some(p=>p.services.length||p.bundle||p.mode==='trunk'))
    checklist.push('- Compare VLAN membership, wire tags and gateway reachability in both directions. Verify disallowed and untagged traffic. Test bundle members individually and together.')
  if(m.os==='frr'||result.options.target==='frr') checklist.push('- Compare Linux addresses, link state, VRF assignments and IPv4 and IPv6 forwarding with the routing daemon. Validate host prerequisites separately.')
  checklist.push('- If any route, permission, tag or adjacency differs unexpectedly, stop the test. Restore the baseline and retain a sanitized reproducer.')
  return checklist
}

export function report(result:Result):string {
  const {status,options:o,before,after,mappings,findings,statements}=result
  const a=inventory(before), b=inventory(after)
  const display=(os:Options['source'],model?:string,version?:string) =>
    [os==='auto'?'Auto detect':profiles[os]?.label,model,version].filter(Boolean).join(' · ')
  const summary=[
    '# RouteShift migration review',
    '',
    '**'+md(status)+'**',
    '',
    canExport(result)?'An editable candidate is available for isolated lab testing.':'Configuration export withheld. Correct the issues below and run the conversion again.',
    '',
    table(['Role','Operating system · hardware · release'],[
      ['Source',display(o.source==='auto'?result.detection.os==='unknown'?'auto':result.detection.os:o.source,o.sourceModel,o.sourceVersion)],
      ['Target',display(o.target,o.targetModel,o.targetVersion)]
    ]),
    '',
    'The inventory reflects offline analysis only. Native syntax, forwarding, virtual devices and physical hardware remain unverified. Keep this detailed report private.',
    '',
    '## Findings','',
    ...(findings.length?[
      'Source lines count from 1 in the original file, including comments and blanks. For a group of related commands, start at the main line. Repeated identical notices share a row.',
      '',
      ...(findings.some(f=>f.targetLines?.length)?[
        'Output lines refer to attempted target syntax. A blocked conversion withholds that configuration.',
        ''
      ]:[]),
      table(['Severity','Code','Source lines','Main line','Output lines','Object','Review or remedy'],reviewRows(findings))
    ]:['No diagnostics were raised.']),
    '',
    '## Port assignments','',
    o.confirmed?'Assignments confirmed for the lab.':'Review assignments before confirming.',
    '',
    mappings.length?table(['Source','Target','Reason'],mappings.map(m=>[m.source,m.target||'Unassigned',m.reason])):'No assignments available.',
    '',
    '## Inventory','',
    table(['Metric','Source','Target preview'],(Object.keys(a) as (keyof typeof a)[]).map(k=>[k.replace(/([A-Z])/g,' $1').toLowerCase(),a[k],b[k]])),
    '',
    '## Source coverage','',
    table(['Disposition','Lines'],Object.entries(counts(result).disposition)),
    '',
    ...(counts(result).disposition.withheld?[
      'Withheld lines were recognized, but another issue blocked export. Start with unsupported settings, unparsed commands and lines that need input.',
      ''
    ]:[]),
    'The JSON audit records source and target line links. A missing target line can indicate an omission, a blocker or a setting expressed by the target default.',
    ''
  ]
  const services=before.ports.flatMap(p=>p.services.map(s=>[p.name,s.id,[s.outer,s.inner].filter(n=>n!==undefined).join('/'),s.pop,s.symmetric?'yes':'unconfirmed',s.bridge]))
  if(services.length)summary.push('## Source service dependencies','',
    table(['Port','Service','Wire tags','Pop count','Symmetric','Bridge domain'],services),'')
  if(statements.length===0)summary.push('No source lines were available for review. Check the import diagnostics.','')
  return [...summary,...preflight(result),''].join('\n')
}

// Aggregate values only. Exclude diagnostic text, names, addresses, inventory,
// line numbers and other operator-provided fields even for successful runs.
export function share(result:Result):string {
  const {severity,disposition}=counts(result)
  return [
    '# RouteShift review summary','','**'+result.status+'**','',
    table(['Severity','Count'],Object.entries(severity)),'',
    table(['Disposition','Count'],Object.entries(disposition)),'',
    'Offline analysis only. No target device or forwarding test has been verified by this report.',
    'Review the detailed findings privately before planning a lab exercise.',''
  ].join('\n')
}
