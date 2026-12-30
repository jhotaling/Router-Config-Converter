export type OS = 'iosxe'|'ios'|'eos'|'junos'|'nxos'|'frr'
export interface Finding {
  severity:'error'|'warning'|'info'; code:string; message:string; object?:string
  /** Original source line numbers, starting at 1. Empty for file or setup issues. */
  lines:number[]
  /** Specific failing command within the related source lines, when known. */
  primaryLine?:number
  /** Separate generated output locations, never used as source line numbers. */
  targetLines?:number[]
}
export interface Ref { lines:number[] }
export interface Service extends Ref {id:number; outer?:number; inner?:number; pop?:number; symmetric?:boolean; bridge?:number}
export interface Port extends Ref {
  name:string; kind:'physical'|'loopback'|'svi'|'bundle'|'bdi'|'management'|'subinterface';
  description?:string; shutdown:boolean; addresses:string[]; vrf?:string; mtu?:number;
  speed?:string; media?:string; mode?:'routed'|'access'|'trunk'; access?:number; native?:number;
  allowed?:number[]; bundle?:number; lacp?:'active'|'passive'|'on'; services:Service[];
  aclIn?:string; aclOut?:string; ospfArea?:string; passive?:boolean; unit?:number;
}
export interface Route extends Ref {prefix:string; nextHop:string; vrf?:string; distance?:number; label?:string; egress?:string; tag?:number}
export interface AclRule extends Ref {name:string; seq:number; action:'permit'|'deny'; protocol:string; src:string; dst:string; port?:string}
export interface PrefixRule extends Ref {name:string; seq:number; action:'permit'|'deny'; prefix:string; ge?:number; le?:number}
export interface Policy extends Ref {name:string; seq:number; action:'permit'|'deny'; prefixList?:string; localPref?:number; metric?:number}
export interface Peer extends Ref {ip:string; remoteAs:string; in?:string; out?:string; updateSource?:string; community?:'standard'|'extended'|'both'|'all'; shutdown?:boolean; group?:string}
export interface Bgp extends Ref {asn:string; routerId?:string; peers:Peer[]; networks:string[]; maximumPaths?:number; ecmpLimit?:number; distance?:[number,number,number]}
export interface Ospf extends Ref {process:string; routerId?:string; networks:{prefix:string;area:string}[]; redistributeConnected?:boolean}
export interface Model {
  os:OS; hostname?:string; hostnameLines:number[]; ports:Port[]; routes:Route[];
  vrfs:(Ref & {name:string; ipRouting?:boolean; ipv6Routing?:boolean})[]; vlans:(Ref & {id:number;name?:string})[];
  acls:AclRule[]; prefixes:PrefixRule[]; policies:Policy[]; bgp?:Bgp; ospf?:Ospf;
  ipRouting?:boolean; ipv6Routing?:boolean
  staticEcmp?:'per-flow'|'single'; staticEcmpLines?:number[]
}
export interface InputLine {n:number; text:string; indent:number; skip?:boolean}
export interface Statement {line:number; text:string; status:'preserved'|'transformed'|'needs input'|'unsupported'|'intentionally omitted'|'unparsed'|'withheld'; reason:string; object?:string; targets:number[]}
export interface ParseContext {
  os:OS; target?:OS; lines:InputLine[]; model:Model;
  mark:(line:number,object:string,reason?:string)=>void;
  omit:(line:number,reason:string,kind?:'setting')=>void;
  issue:(line:number,code:string,message:string,severity?:Finding['severity'])=>void;
}
export type Emit=(text:string,lines:number[],reason?:string)=>void
export interface Adapter {parse:(ctx:ParseContext)=>void; render:(model:Model,emit:Emit,options:Options,findings:Finding[],input?:InputLine[])=>void}
export interface Inventory {name:string; speed?:string; media?:string; reserved?:boolean; breakout?:boolean; management?:boolean}
export interface Options {
  source:OS|'auto'; target:OS; mapping?:Record<string,string>; confirmed?:boolean; inventory?:Inventory[];
  sourceModel?:string; targetModel?:string; sourceVersion?:string; targetVersion?:string; fragment?:boolean
}
export interface Mapping {source:string; target:string; reason:string}
export interface Detection {
  os:OS|'unknown'; reasons:string[]; ambiguous:boolean
  model?:string; version?:string
  modelLine?:number; versionLine?:number; observedRelease?:string
  modelConflict?:boolean; versionConflict?:boolean; unknownRelease?:boolean
}
export interface OutputLine {text:string; lines:number[]; reason:string}
export interface Result {
  version:string; status:'blocked'|'needs review'|'candidate ready for lab'; options:Options; detection:Detection;
  before:Model; after:Model; mappings:Mapping[]; statements:Statement[]; output:OutputLine[];
  findings:Finding[]; candidate:string|null
}
