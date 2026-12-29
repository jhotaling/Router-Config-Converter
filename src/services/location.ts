import type {Finding,InputLine,Ref} from '../types.ts'

// Look only inside a parser-owned source span. Match the effective command
// (last assignment) and never copy original configuration text into findings.
export type Source = readonly InputLine[]
export type Location = Pick<Finding,'lines'|'primaryLine'>
export function origin(scope:Ref, source:Source, command?:RegExp):Location {
  const valid=scope.lines.filter(n=>Number.isInteger(n)&&n>0)
  if(!valid.length)return {lines:[]}
  const text=(n:number)=>source[n-1]?.text.trim()??''
  const header=source.length?valid.find(n=>/^(?:interface\s|set\s+interfaces\s|(?:ge|xe|et|fe)-\d+\/\d+\/\d+\s*\{|lo0\s*\{)/i.test(text(n))):undefined
  const match=command&&source.length?valid.findLast(n=>command.test(text(n))):undefined
  const primaryLine=match??header??valid[0]
  return {primaryLine,lines:header&&header!==primaryLine?[primaryLine,header]:[primaryLine]}
}
