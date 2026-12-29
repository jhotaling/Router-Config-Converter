import type { Finding } from '../types.ts'
import { locations } from '../reports/locations.ts'

// The CLI may run in a shared terminal or CI log. Never interpolate message,
// object, paths or source text. These labels describe engine codes only.
const reasons:Record<string,string>={
  UNPARSED:'Unrecognized command. Verify the source dialect and translate this setting manually.',
  OMITTED_SETTING:'Setting omitted. Review its target equivalent separately.',
  NO_DIRECT_OUTPUT:'No direct output line. Check the effective target setting in the report.',
  CREDENTIAL:'Credentials withheld. Provision them separately on the target.',
  BANNER_OMITTED:'Banner omitted. Review and restore approved banner text separately.',
  TRUNCATED_BLOCK:'Protected block has no closing delimiter. Re-export the complete file.',
  TRUNCATED_LINE:'Continuation has no following command. Re-export the complete file.',
  INPUT_LIMIT:'Input exceeds the supported size, line count or width.',
  OUTPUT_LIMIT:'Translation exceeds the supported output size.',
  INVALID_TEXT:'Use plain UTF-8 text without terminal control characters.',
  PAGED_INPUT:'Pagination detected. Export the complete configuration.',
  EMPTY_INPUT:'No usable configuration statements found.',
  NO_NETWORK:'No network objects found. Check the file and source OS.',
  DIALECT:'The source OS is ambiguous. Specify --source.',
  UNCONFIRMED:'Review the port map and inventory before using --confirm.',
  FRAGMENT:'A partial configuration cannot be exported. Supply the complete file.',
  DIRECTION:'Choose a supported conversion direction.',
  BAD_TARGET:'Select a supported target OS.',
  UNSUPPORTED_PROFILE:'Check the selected model and release against --help.',
  SOURCE_PARSE:'Check command structure, numeric values and the selected source OS.',
  TRANSLATION_STOPPED:'Conversion stopped. Check the profile, values and port map.',
  SOURCE_INVENTORY:'Verify the source port against the installed hardware.',
  MAP_DUPLICATE:'Multiple interfaces use the same target. Assign separate ports.',
  MAP_AMBIGUOUS:'Multiple assignments reference the same source port.',
  MAP_MISSING:'Supply an eligible target port for this interface.',
  MAP_STALE:'The mapping references a missing source port.',
  MEDIA_MISMATCH:'The media differ. Verify installed optics and cabling.',
  SPEED_MISMATCH:'The assigned port does not match the required speed.',
  PORT_RESERVED:'Choose an available target port.',
  MANAGEMENT_ISOLATION:'Keep management interfaces separate from data ports.',
  QINQ_UNVERIFIED:'Double-tag classification and rewrite are unverified. Keep services isolated.',
  EVC_UNVERIFIED:'Wire tags, bridge membership and gateway behavior need separate verification.',
  BDI_UNRESOLVED:'Resolve the bridge domain and gateway mapping.',
  ACL_UNDEFINED:'Restore the missing filter and its ordered rules.',
  VRF_UNDEFINED:'Define the referenced routing instance.',
  PREFIX_LIST_UNDEFINED:'Restore the missing prefix list before using this policy.',
  PEER_POLICY_UNRESOLVED:'Restore the neighbor policy and every referenced prefix list.',
  ADDRESS_OVERLAP:'Interface networks overlap in the same routing table.',
  NEXT_HOP_UNRESOLVED:'No active link resolves the next hop in its routing table.',
  BGP_REACHABILITY:'Verify neighbor reachability and the update source.',
  IOS_MASK:'Check the IPv4 subnet mask.',
  IOS_TRUNCATED_AF:'Close the address-family block.',
  IOS_DUPLEX:'Check the required duplex setting against both ends of the link.',
  EOS_MEDIA:'Media selection omitted. Check the optics and cabling on the target.',
  EOS_SPEED:'Port speed omitted. Check link speed and negotiation on the target.',
  IOS_BGP_DAMPENING:'Validate BGP flap dampening parameters and defaults manually.',
  IOS_BGP_ADDPATH:'Verify additional-path selection, sending and receiving on the target.',
  IOS_BGP_AGGREGATION:'Review route aggregation and suppression of more-specific routes.',
  IOS_OVERRIDE:'A later setting replaced an earlier value. Check the effective configuration.',
  JUNOS_OVERRIDE:'A later setting replaced an earlier value. Check the effective configuration.',
  JUNOS_SYNTAX:'Check Junos statement boundaries and nesting.',
  IOS_ECMP_LAB:'Verify equal-cost path behavior in the lab.',
  FRR_HOST_PREREQUISITES:'Verify Linux links, forwarding, routing tables and FRR daemons.'
}

function explanation(code:string, message:string) {
  if(code==='OMITTED_SETTING'){
    if(/speed|media/i.test(message)&&!/link negotiation/i.test(message))return 'Physical link setting omitted. Check the target speed and media separately.'
    if(/neighbor change logging/i.test(message))return 'BGP neighbor logging omitted. Review target logging separately.'
    if(/link negotiation/i.test(message))return 'Link negotiation omitted. Verify speed and duplex at both ends.'
    if(/legacy BGP/i.test(message))return 'Legacy BGP setting omitted. Check aggregation and synchronization.'
    if(/logging/i.test(message))return 'Logging setting omitted. Review logging on the target.'
  }
  if(Object.hasOwn(reasons,code))return reasons[code]
  if(code.startsWith('TARGET_'))return 'Generated syntax failed target validation. Check the output lines.'
  if(code.startsWith('COMPARE_')||code.endsWith('_DRIFT'))return 'Generated behavior differs from the source. Check the mapping and dependencies.'
  if(/MAP|INVENTORY|PORT|MEDIA|SPEED/.test(code))return 'Check port assignments, mode and hardware compatibility.'
  if(/ACL|FILTER/.test(code))return 'Review filter syntax, rule order and interface bindings.'
  if(/POLICY|PREFIX/.test(code))return 'Check routing policy terms, prefix lengths and referenced lists.'
  if(/BGP|PEER/.test(code))return 'Check BGP settings and target support for this address family.'
  if(/OSPF/.test(code))return 'Check OSPF areas, interfaces and process settings.'
  if(/ROUTE|MASK|ADDRESS|NEXT_HOP/.test(code))return 'Check address, mask, next hop and routing table.'
  if(/VLAN|TRUNK|BUNDLE|LACP/.test(code))return 'Check VLAN membership, tagging and bundle settings.'
  return 'Review this setting in report.md before continuing.'
}

const maxRows=16
const maxRanges=6
const labels=['error','warning','info'] as const

export function diagnostics(findings:Finding[]):string {
  if(!findings.length)return ''
  const ordered=labels.flatMap(severity=>findings.filter(f=>f.severity===severity))
  const shown=ordered.slice(0,maxRows)
  const rows=shown.map(f=>{
    const code=/^[A-Z][A-Z0-9_]{0,63}$/.test(f.code)?f.code:'REVIEW'
    const {source,main,target}=locations(f,maxRanges)
    const describe=(name:string,ranges:string)=>name+' '+(/^\d+$/.test(ranges)?'line ':'lines ')+ranges
    const sourceText=/^\d/.test(source)?describe('Source',source)+(main?' (main '+main+')':''):source
    return [f.severity.toUpperCase()+' '+code,sourceText,...(target?[describe('Output',target)]:[]),explanation(code,f.message)].join(' | ')
  })
  const hidden=ordered.length-shown.length
  if(hidden)rows.push(hidden+' more '+(hidden===1?'finding':'findings')+' omitted from the terminal.')
  rows.push('See report.md and audit.json in the output folder for all findings and line numbers.')
  return rows.join('\n')
}
