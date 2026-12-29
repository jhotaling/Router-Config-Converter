import type { Finding } from '../types.ts'

// A setting can span several commands or reappear in different blocks.
// Keep the source and attempted output coordinates disjoint, even if a
// blocked conversion discarded the target preview.
export function lineRanges(lines:readonly number[],limit=Infinity):string {
  const ordered=[...new Set(lines.filter(n=>Number.isSafeInteger(n)&&n>0))].sort((a,b)=>a-b)
  const ranges:string[]=[]
  for(let i=0;i<ordered.length;i++){
    if(ranges.length===limit){
      ranges.push('+'+(ordered.length-i)+' more')
      break
    }
    const first=ordered[i]
    while(ordered[i+1]===ordered[i]+1)i++
    ranges.push(first===ordered[i]?String(first):first+'-'+ordered[i])
  }
  return ranges.join(', ')
}

export function locations(finding:Finding,limit=Infinity) {
  const primary=finding.primaryLine
  const main=primary&&Number.isSafeInteger(primary)&&primary>0?primary:undefined
  const source=lineRanges(main?[main,...finding.lines]:finding.lines,limit)
  const target=lineRanges(finding.targetLines??[],limit)
  return {
    source:source||(target?'Generated output':'File or settings'),
    main:main&&source!==String(main)?main:undefined,
    target,
  }
}
