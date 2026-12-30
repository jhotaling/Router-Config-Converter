import type { Inventory, Options, OS, Result, Statement } from '../types.ts'
import { findingRows, issueList } from './issues.ts'
import { profiles, directions } from '../profiles.ts'
import { examples } from '../examples.ts'
import { inventoryFor } from '../services/index.ts'
import { canExport } from '../reports/index.ts'
import { icon, logo, type Glyph } from './icons.ts'
import { escapeHtml as e, link, tint, portFacts, totals, type Selection, type Side } from './view.ts'

type Choice=[string,string]
export const nav = {compare:'Translation',mapping:'Port mapping',warning:'Findings',summary:'Summary'}
export type Tab=keyof typeof nav
export const tabKeys = Object.keys(nav) as Tab[]
const select=(id:string,label:string,choices:Choice[],current?:string)=>`<label class="select">
  <span>${e(label)}</span><select id="${id}">${choices.map(([value,text])=>`<option value="${e(value)}" ${value===current?'selected':''}>${e(text)}</option>`).join('')}</select>${icon('select',15)}</label>`
const strings=(items:string[]):Choice[]=>items.map(i=>[i,i])
export const smallButton=(id:string,label:string,ico:Glyph,extra='')=>`<button id="${id}" class="ghost compact" aria-label="${e(label)}" title="${e(label)}" ${extra}>${icon(ico)}</button>`
export const findLabel=(id:string,placeholder:string)=>`<label class="search">${icon('find')}<input type="search" id="${id}" aria-label="${e(placeholder)}" placeholder="${e(placeholder)}" autocomplete="off" spellcheck="false"></label>`

export function shell(){
  return `<header class="mast"><div class="bound row">
    <h1 class="brand">${logo}RouteShift<span class="sr-only"> Configuration translator</span></h1>
    <div class="row actions">
      <div class="sample">${icon('examples')}Examples${icon('select',14)}
        <select aria-label="Examples" id="examples">
          <option disabled value="" selected>Load an example</option>
          ${['Starter examples','Large configurations'].map((label,i)=>`<optgroup label="${label}">${examples.filter(x=>x.id.startsWith('X')===!!i).map(x=>`<option value="${e(x.id)}">${e(x.id)} · ${e(x.name)}${i?' · '+x.text.trimEnd().split('\n').length+' lines':''}</option>`).join('')}</optgroup>`).join('')}
        </select>
      </div>
      <button id="paste">${icon('paste')}Paste</button>
      <button id="import" class="primary">${icon('upload')}Import config</button>
      <input hidden type="file" id="file" accept=".cfg,.conf,.txt,.set,text/plain">
      <input hidden type="file" id="map-file" accept=".json,application/json">
    </div>
    <span class="grow"></span>
    <span class="secure" title="Configurations stay in this browser tab">${icon('lock')}Local only</span>
    <button id="guide" class="ghost">${icon('guide')}Guide</button>
    <div class="sample theme-picker" title="Color theme">
      <span id="theme-icon">${icon('system')}</span><span id="theme-label">System</span>${icon('select',14)}
      <select aria-label="Color theme" id="theme" autocomplete="off">
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </div>
  </div></header>
  <div class="bound workspace">
    <div id="import-error" role="alert" hidden></div>
    <section id="profiles" aria-label="Translation direction"></section>
    <div id="bar"></div>
    <section id="panel" role="tabpanel" tabindex="0"></section>
    <footer class="row" id="foot"></footer>
  </div>
  <div id="drop" hidden>${icon('upload',36)}Drop a configuration file</div>
  <dialog id="modal" aria-labelledby="modal-title"></dialog>
  <div id="notice" role="status" aria-live="polite" hidden></div>`
}

export function pair(o:Options){
  const platforms = (Object.keys(profiles) as OS[]).map((os):Choice=>[os,profiles[os].label])
  return (['source','target'] as const).map(side=>{
    const dest=side==='target'
    const os=o[side]
    const profile=os==='auto'?null:profiles[os]
    const label=dest?'Target':'Source'
    const choices:Choice[]= dest?platforms.filter(([key])=> o.source==='auto'||directions[o.source].includes(key as OS)):[['auto','Detect OS'],...platforms]
    return `<div class="device ${side}">
      ${select(side,label+' OS',choices,os)}
      ${select(side+'Model','Model',strings(profile?.models??['Unknown']),o[side+'Model' as 'sourceModel'|'targetModel'])}
      ${select(side+'Version','Release',strings(profile?.versions??['—']),o[side+'Version' as 'sourceVersion'|'targetVersion'])}
    </div>`
  }).join(`<div class="transfer">${icon('arrow',22)}</div>`)
}

export function bar(r:Result,tab:Tab){
  const blocked=r.status==='blocked', good=canExport(r)
  return `<nav class="row tabs" role="tablist" aria-label="Migration workspace">
    ${tabKeys.map(t=>{
      const count=t==='mapping'?r.mappings.length:t==='warning'?r.findings.length:null
      return `<button id="tab-${t}" role="tab" class="ghost" aria-controls="panel" tabindex="${t===tab?0:-1}" aria-selected="${t===tab}">${icon(t)}${nav[t]}${count===null?'':`<span class="count ${t==='warning'&&blocked?'red':''}">${count}</span>`}</button>`
    }).join('')}
    </nav>
    <div class="row status-bar">
      <button id="status" class="ghost ${blocked?'error':good?'success':'warning'}" aria-live="polite" title="Show review details">${icon(blocked?'error':good?'success':'warning')}<span>${e(r.status)}</span></button>
      <button id="export">${icon('download')}Export${icon('select',14)}</button>
    </div>`
}

export const PAGE=250
export function pane(r:Result,side:Side,start:number,selected:number[]){
  const src=side==='src'
  const lines=src?r.statements:r.output
  const flaggedLines=(severity:string)=>new Set(src?r.findings.filter(f=>f.severity===severity).flatMap(f=>f.primaryLine?[f.primaryLine]:f.lines):[])
  const errors=flaggedLines('error'), warnings=flaggedLines('warning')
  const focus = new Set(selected)
  const first = Math.max(0,Math.min(start,lines.length-1))
  const end = Math.min(first+PAGE,lines.length)
  const rows=lines.slice(first,end).map((row,i)=>{
    const n=first+i+1
    const flagged=src&&(errors.has(n)||['unparsed','unsupported'].includes((row as Statement).status))
    const level=flagged?'error':warnings.has(n)?'warning':''
    return `<button data-line="${n}" data-side="${side}" class="line${focus.has(n)?' linked':''}${flagged?' flagged':level?' advised':''}" tabindex="${i===0?0:-1}" aria-pressed="${focus.has(n)}"><span class="ln">${level?`<span role="img" aria-label="${level}">!</span>`:''}${n}</span><code>${tint(row.text)||' '}</code></button>`
  }).join('')
  const pages=lines.length>PAGE?`<div class="row pages">
    <button class="ghost" data-page="${side}" data-start="${first-PAGE}" ${first?'':'disabled'}>Previous</button>
    <span>${first+1}–${end} of ${lines.length}</span>
    <button class="ghost" data-page="${side}" data-start="${first+PAGE}" ${end===lines.length?'disabled':''}>Next</button>
  </div>`:''
  const empty=src?'Import a configuration file or choose an example.':'No preview available. Review findings and port assignments.'
  return `<div class="lines" id="${side}-lines" aria-label="${src?'Source':'Target'} lines" role="group">${rows||`<div class="empty">${e(empty)}</div>`}</div>${pages}`
}

export function linkedDetail(r:Result,pick?:Selection){
  if(!pick) return `${icon('linked')}Select a line to trace its translation.`
  const {src,dst,reason,status}=link(r,pick)
  if(pick.side==='src'){
    const issues=r.findings.filter(f=>f.severity!=='info'&&f.lines.includes(pick.n))
    const main=issues.filter(f=>!f.primaryLine||f.primaryLine===pick.n)
    const first=main.find(f=>f.severity==='error')??main[0]??issues[0]
    if(first){
      const detail=!main.length?`Related to line ${first.primaryLine}`:first.severity
      return `${icon(first.severity)}<b>Source ${pick.n}</b><span class="explain"><strong>${e(detail)}</strong>${e(first.message)}</span>`
    }
  }
  const display=(numbers:number[])=>numbers.length?numbers.slice(0,5).join(', ')+(numbers.length>5?'…':''):'—'
  return `${icon('linked')}<b>Source ${display(src)}</b>${icon('arrow',14)}<b>Target ${display(dst)}</b><span class="explain">${status?`<strong>${e(status)}</strong> `:''}${e(reason)}</span>`
}

export function review(r:Result,file:string,sample:string,wrap:boolean,view:Side,selected?:Selection) {
  const trace=selected?link(r,selected):{src:[],dst:[]}
  const blocked=r.status==='blocked'
  const subhead = blocked?'Export blocked':canExport(r)?'Candidate':'Preview only'
  const switcher=blocked?'':`<div class="row side-switch" role="group" aria-label="Visible configuration">
    <button data-view="src" aria-controls="src-pane" aria-pressed="${view==='src'}">${icon('inventory')}Source</button>
    <button data-view="dst" aria-controls="dst-pane" aria-pressed="${view==='dst'}">${icon('terminal')}Target</button>
  </div>`
  return `${blocked?'':issueList(r)}${switcher}<div class="editors ${wrap?'wrapping':''}" id="editors" ${blocked?'':`data-view="${view}"`}>
    <div class="code-panel">
      <div class="row code-title"><span class="side-label">${icon('inventory')}Source</span>
        <strong title="${e(file)}">${e(file)}</strong>
        ${sample?`<span class="demo">${e(sample)} sample</span>`:''}
        <span class="grow"></span><span class="size">${r.statements.length} lines</span>
        ${smallButton('search','Find in both configurations','find')}
      </div>
      <div id="src-pane">${pane(r,'src',0,trace.src)}</div>
    </div>
    <div class="code-panel">
      <div class="row code-title"><span class="side-label target">${icon('terminal')}Target</span>
        <strong>${e(profiles[r.options.target].label)}</strong>
        <span class="size">${subhead}</span><span class="grow"></span>
        ${blocked?'':`<span class="size">${r.output.length} lines</span>`}
        ${smallButton('wrap','Wrap long lines','wrap',`aria-pressed="${wrap}"`)}
        ${smallButton('copy','Copy candidate','copy',canExport(r)?'':'disabled')}
      </div>
      <div id="dst-pane">${blocked?`<div class="lines issue-scroll" id="dst-lines">${issueList(r)}</div>`:pane(r,'dst',0,trace.dst)}</div>
    </div>
    <div id="trace" class="row">
      <div id="trace-text" class="row trace-text" aria-live="polite">${linkedDetail(r,selected)}</div>
      <div class="row trace-nav" role="group" aria-label="Line navigation">
        ${smallButton('prev-line','Previous line','previous','disabled')}
        ${smallButton('next-line','Next line','next',r.statements.length?'':'disabled')}
      </div>
    </div>
  </div>`
}

export function mappingPanel(r:Result,options:Options) {
  const inv=options.inventory??inventoryFor(options.target,options.targetModel,r.before)
  const editable=new Set(inv.filter(i=>!i.reserved&&!i.management&&!i.breakout).map(i=>i.name))
  const ports=new Map(r.before.ports.map(p=>[p.name,p]))
  const mapped=new Map<string,number>()
  for(const m of r.mappings)mapped.set(m.target,1+(mapped.get(m.target)??0))
  return `<div class="surface">
    <div class="row section-bar">
      <h2>Port assignments</h2><span class="grow"></span>
      <button id="load-map">${icon('upload')}Load map</button><button id="inventory">${icon('inventory')}Edit inventory</button>
    </div>
    <div class="table-scroll"><table class="assignments">
      <thead><tr><th>Source port</th><th>Service and addressing</th><th>Target port</th><th>Mapping notes</th></tr></thead>
      <tbody>${r.mappings.map(m=>{
        const port=ports.get(m.source)
        const target=options.mapping?.[m.source]??m.target
        const conflict=(mapped.get(target)??0)>1
        const change=port?.kind==='physical'
        return `<tr>
          <td><code>${e(m.source)}</code><small>${e(port?.description)}</small></td>
          <td>${e(portFacts(port))||'—'}</td>
          <td>${change?`<input data-source="${e(m.source)}" aria-label="Target for ${e(m.source)}" list="available" spellcheck="false" autocomplete="off" value="${e(target)}" maxlength="64">`:`<code>${e(target)||'—'}</code>`}</td>
          <td>${conflict?'<strong class="error">Duplicate destination. </strong>':''}${e(m.reason)}</td>
        </tr>`
      }).join('')}</tbody>
    </table></div>
    ${!r.mappings.length?'<p class="pad">No ports to map. Check the source OS and detected features.</p>':''}
    <datalist id="available">${Array.from(editable,n=>`<option value="${e(n)}"></option>`).join('')}</datalist>
    <div class="row pad controls">
      <div class="grow">Check port speed, media and licensing on the target. Confirmation applies only to this lab plan.</div>
      <button id="reset-map">Reset suggestions</button>
      <button id="confirm" class="primary" ${options.confirmed?'disabled':''}>${icon('success')}${options.confirmed?'Mapping confirmed':'Confirm mapping'}</button>
    </div>
  </div>`
}
export function findingsPanel(r:Result){
  return `<div class="surface">
    <div class="row section-bar">
      <h2>Findings</h2><span class="grow"></span>
      ${findLabel('filter','Search lines, objects or findings')}
      ${select('severity','Severity',[['','All severities'],['error','Errors'],['warning','Warnings'],['info','Information']])}
    </div>
    <div id="findings">${findingRows(r.findings,'','')}</div>
  </div>`
}

export function summary(r:Result,history:string[]){
  const src=totals(r.before),dst=totals(r.after)
  const counts=new Map<string,number>()
  for(const row of r.statements)counts.set(row.status,(counts.get(row.status)??0)+1)
  return `<div class="summary">
    <div class="surface">
      <h2 class="pad">Configuration inventory</h2>
      <table><thead><tr><th>Feature</th><th>Source</th><th>Target preview</th></tr></thead><tbody>
        ${Object.entries(src).map(([key,n])=>`<tr><td>${key}</td><td>${n}</td><td>${dst[key as keyof typeof dst]}</td></tr>`).join('')}
      </tbody></table>
    </div>
    <div class="surface pad">
      <h2>Source detection</h2>
      <p>${e([r.detection.os==='unknown'?'Uncertain':profiles[r.detection.os].label,r.detection.model,r.detection.observedRelease??r.detection.version].filter(Boolean).join(' · '))}<br>${e(r.detection.reasons.join(' · '))}</p>
      <h2>Source lines</h2>
      <p>${Array.from(counts,([s,n])=>`${n} ${e(s)}`).join(' · ')||'No statements'}</p>
      <h2>Verification</h2>
      <p>${canExport(r)?'Internal conversion checks passed.':'Internal review incomplete.'} Independent syntax validation, traffic modeling, virtual and physical device tests have not run in this workspace.</p>
      <h2>Recent decisions</h2><ol>${history.slice(-8).reverse().map(msg=>`<li>${e(msg)}</li>`).join('')}</ol>
    </div>
  </div>`
}

export function inventoryRow(port:Inventory){
  return `<tr>
    ${(['name','speed','media'] as const).map(key=>`<td><input aria-label="Port ${key}" name="${key}" autocomplete="off" spellcheck="false" maxlength="${key==='name'?64:32}" value="${e(port[key])}"></td>`).join('')}
    ${(['reserved','breakout','management'] as const).map(key=>`<td><input aria-label="${key}" type="checkbox" name="${key}" ${port[key]?'checked':''}></td>`).join('')}
    <td><button class="ghost compact remove" title="Remove port" aria-label="Remove port">${icon('close')}</button></td>
  </tr>`
}
