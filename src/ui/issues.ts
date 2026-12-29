import type { Finding, Result } from '../types.ts'
import { lineRanges } from '../reports/locations.ts'
import { icon } from './icons.ts'
import { escapeHtml as e } from './view.ts'

// Bound both the number of messages and the number of buttons per page.
// A single finding can span all 30,000 lines of the input.
const groupSize=20, pageSize=40
const order=(f:Finding)=>({error:0,warning:2,info:4}[f.severity])+(f.lines.length?0:1)

export function findingRows(findings:Finding[],filter='',severity='',page=0){
  const query=filter.trim().toLowerCase()
  const match=/^(?:line\s*)?(\d+)$/.exec(query)
  const number=match?Number(match[1]):undefined
  const start=page*pageSize, rows:string[]=[]
  let total=0
  for(const f of findings.slice().sort((a,b)=>order(a)-order(b))){
    if(severity&&f.severity!==severity)continue
    if(number!==undefined){
      if(!f.lines.includes(number))continue
    }else if(query&&![f.message,f.code,f.object].join(' ').toLowerCase().includes(query))continue
    const primary=f.primaryLine
    const count=number?1:Math.max(1,Math.ceil(f.lines.length/groupSize))
    const offset=total
    total+=count
    if(total<=start||offset>=start+pageSize)continue
    const numbers=number?[...new Set([primary||number,number])]:
      primary?[primary,...f.lines.filter(n=>n!==primary)]:f.lines
    for(let i=Math.max(start-offset,0);i<count&&i+offset<start+pageSize;i++){
      const slice=numbers.slice(i*groupSize,(i+1)*groupSize)
      const buttons=slice.map(n=>{
        const related=primary&&primary!==n
        const label=related?'Related source line ':'Source line '
        return `<button class="jump${related?' related':''}" data-jump="${Number(n)}" aria-label="${label}${Number(n)}">${related?'':'Line '}${Number(n)}</button>`
      })
      if(primary&&numbers.length>1)buttons.splice(i===0?1:0,0,'<small>Related</small>')
      const target=f.targetLines?.length?`<small>Generated lines ${lineRanges(f.targetLines)}</small>`:''
      rows.push(`<div class="finding">
        <span class="row ${f.severity}">${icon(f.severity,16)}${e(f.severity)}</span>
        <div class="diagnosis"><div>${e(f.message)}</div>
          <div class="locations">${buttons.join('')||(!target?'<small>File or settings</small>':'')}${target}
          <small class="rule">${e(f.code)} ${e(f.object)}</small></div>
        </div>
      </div>`)
    }
  }
  const pager=total>pageSize?`<div class="row issue-pages">
    <button data-issue-page="${page-1}" ${page===0?'disabled':''}>Previous</button>
    <span>Page ${page+1} of ${Math.ceil(total/pageSize)}</span>
    <button data-issue-page="${page+1}" ${start+pageSize>=total?'disabled':''}>Next</button>
  </div>`:''
  return pager+(rows.join('')||'<p class="pad">No findings match this view.</p>')
}

export function issueList(r:Result,page=0){
  const blocked=r.status==='blocked'
  const issues=r.findings.filter(f=>f.severity!=='info'&&(blocked||f.lines.length))
  if(!issues.length)return ''
  const title=blocked?'Conversion blocked':'Review before using this configuration'
  return `<section id="issues" class="${blocked?'blocking':'caution'}" aria-label="Translation issues">
    <div class="row issue-head">${icon(blocked?'error':'warning',18)}<h3>${title}</h3></div>
    ${findingRows(issues,'','',page)}
  </section>`
}
