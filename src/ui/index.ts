import './style.css'
import { convert } from '../engine.ts'
import { examples } from '../examples.ts'
import { ConfigReadError, readConfig, prepare } from '../import/index.ts'
import { profiles, directions } from '../profiles.ts'
import { audit, report, mapping, share, canExport } from '../reports/index.ts'
import { inventoryFor } from '../services/index.ts'
import type { OS, Options, Result, Inventory } from '../types.ts'
import { icon } from './icons.ts'
import { escapeHtml as e, inventoryIssue, parseMap, link, type Selection, type Side } from './view.ts'
import { shell, pair, bar, review, linkedDetail, mappingPanel, findingsPanel, summary, smallButton, inventoryRow, tabKeys, pane, PAGE, findLabel, type Tab } from './panels.ts'
import { findingRows, issueList } from './issues.ts'
import { sourceReview, updateSourceReview, type PendingImport } from './source.ts'

const byId=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T
const app=byId('app')
app.innerHTML=shell()
const modal=byId<HTMLDialogElement>('modal')
const field=(id:string)=>byId<HTMLInputElement>(id)
const toast=byId('notice')
const themeKey='RouteShift.appearance'
function applyTheme(value:string|null){
  const theme=value==='light'||value==='dark'?value:'system'
  if(theme==='system')delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme=theme
  field('theme').value=theme
  byId('theme-icon').innerHTML=icon(theme)
  byId('theme-label').textContent=theme[0].toUpperCase()+theme.slice(1)
}
try{applyTheme(localStorage.getItem(themeKey))}catch{applyTheme('system')}
let timeout=0
function notice(msg:string) {
  clearTimeout(timeout)
  toast.hidden=false
  toast.textContent=msg
  timeout=window.setTimeout(()=>{toast.hidden=true},4400)
}
function dialog(title:string,body:string,wide=false){
  // A file read started in a previous interaction must never replace an open dialog's session.
  request++
  modal.classList.toggle('wide',wide)
  modal.innerHTML=`<div class="row dialog-title"><h2 id="modal-title">${e(title)}</h2>${smallButton('close','Close','close')}</div>${body}<p id="dialog-error" role="alert"></p>`
  if(!modal.open)modal.showModal()
  modal.querySelector<HTMLElement>('[autofocus]')?.focus()
}
function dismiss(){
  pending=undefined
  const area=modal.querySelector('textarea')
  if(area)area.value=''
  modal.close()
  modal.replaceChildren()
}
modal.addEventListener('cancel',ev=>{ev.preventDefault();dismiss()})
modal.addEventListener('close',()=>{if(!modal.open)modal.replaceChildren()})

let options:Options={source:'iosxe',target:'eos'}
let result:Result
let pending:PendingImport|undefined
let raw='',file='',sample='',tab:Tab='compare'
const compact=window.matchMedia('(max-width: 780px)')
let wrapOverride:boolean|undefined
const wraps=()=>wrapOverride??compact.matches
let view:Side='src'
let pick:Selection|undefined
let decisions:string[]=[]
let request=0
const pages={src:0,dst:0}
function showTab(next:Tab,focus=false){
  tab=next
  byId('bar').innerHTML=bar(result,tab)
  const panel=byId('panel')
  panel.setAttribute('aria-labelledby','tab-'+tab)
  panel.innerHTML=tab==='mapping'?mappingPanel(result,options):
    tab==='warning'?findingsPanel(result):
    tab==='summary'?summary(result,decisions):
    review(result,file,sample,wraps(),view,pick)
  if(tab==='compare'){
    pages.src=pages.dst=0
    if(pick)highlight(pick)
    else updateNavigation()
  }
  if(focus)byId('tab-'+tab).focus({preventScroll:true})
}
function update(msg:string,target:Tab=tab) {
  request++
  byId('import-error').hidden=true
  toast.hidden=true
  decisions=[...decisions.slice(-15),msg]
  result=convert(raw,options)
  view='src'
  const first=result.findings.find(f=>f.severity==='error'&&f.lines.length)
  pick=first?{side:'src',n:first.primaryLine??first.lines[0]}:undefined
  if(!pick&&sample&&result.output.length){
    const mapped=result.statements.find(s=>/^interface (?!Loopback)/i.test(s.text.trim())&&s.targets.length)
    if(mapped&&mapped.line<=12)pick={side:'src',n:mapped.line}
  }
  byId('profiles').innerHTML=pair(options)
  showTab(target)
  byId('foot').innerHTML=`
    <label><input id="fragment" type="checkbox" ${options.fragment?'checked':''}>Partial configuration</label>
    <button class="ghost" id="detection">${icon('info',15)}${result.detection.os==='unknown'?'Check source OS':'Detection details'}</button>
    <span class="grow"></span>
    <button class="ghost" id="clear">${icon('clear',15)}Clear session</button>`
}

function setProfiles(source:OS|'auto',target:OS){
  options={source,target,confirmed:false,fragment:options.fragment,
    sourceModel:source==='auto'?undefined:profiles[source].models[0],
    sourceVersion:source==='auto'?undefined:profiles[source].versions[0],
    targetModel:profiles[target].models[0],targetVersion:profiles[target].versions[0]}
}

function loadExample(id:string){
  const ex=examples.find(item=>item.id===id)
  if(!ex)return
  field('examples').value=''
  raw=ex.text
  sample=ex.id
  file=ex.name.toLowerCase().replaceAll(' ','-')+(ex.source==='junos'?'.set':'.cfg')
  decisions=[]
  setProfiles(ex.source,ex.target)
  if(id==='X02')options.targetModel='ISR 4331'
  options.fragment=false
  options.confirmed=true
  update(`Loaded ${sample} with its example port assignments.`,'compare')
}
function rejectImport(message:string){
  if(modal.open){byId('dialog-error').textContent=message;return}
  const alert=byId('import-error')
  toast.hidden=true
  alert.hidden=false
  alert.textContent='Import failed. '+message+(raw?' The previous configuration is still open.':'')
  alert.scrollIntoView({block:'nearest'})
}
function loadRaw(text:string,name:string,fragment=false,pasted=false){
  const intake=prepare(text)
  if(!intake.lines.length || !text.trim()){
    const issue=intake.findings[0], n=issue?.lines[0]
    return rejectImport((n?'Line '+n+'. ':'')+(issue?.message??'Choose a nonempty configuration.'))
  }
  // Keep the active session intact until the user accepts the new profile.
  toast.hidden=true
  pending={text,name,pasted,fragment,detection:intake.detection,count:intake.lines.length}
  if(pasted&&modal.open)field('raw').value=''
  dialog('Confirm source profile',sourceReview(pending))
  updateSourceReview(modal,pending.detection,true)
}
function confirmSource(){
  if(!pending)return
  const source=field('detect-source').value as OS
  const model=field('detect-model').value,release=field('detect-version').value
  if(!Object.hasOwn(profiles,source)||!profiles[source].models.includes(model)||!profiles[source].versions.includes(release))return
  const {text,name,fragment}=pending
  dismiss()
  decisions=[]
  raw=text
  file=name
  sample=''
  setProfiles(source,directions[source][0])
  Object.assign(options,{sourceModel:model,sourceVersion:release,fragment})
  update('Confirmed '+profiles[source].label+' · '+model+' · '+release+'.','compare')
  notice('Review the profiles and confirm the port mapping.')
}
async function openFile(file:File,map=false){
  const key=++request
  try{
    const text=await readConfig(file)
    if(request!==key)return
    if(!map)return loadRaw(text,file.name)
    const assignments=parseMap(text)
    options.mapping=assignments
    options.confirmed=false
    update('Loaded a port mapping file.','mapping')
  }catch(error){
    if(request!==key)return
    if(map)notice('Use a JSON object of source and target port names. Previous mapping retained.')
    else rejectImport(error instanceof ConfigReadError?error.message:'Could not read the file. Use a UTF-8 file up to 4 MiB.')
  }
}

function refreshProfile(id:string,value:string){
  if(id==='source'){
    const os=value as OS|'auto'
    const {target,targetModel,targetVersion,inventory}=options
    setProfiles(os,target)
    Object.assign(options,{targetModel,targetVersion,inventory})
  }else if(id==='target') {
    const target=value as OS
    const before={...options}
    setProfiles(options.source,target)
    options.sourceVersion=before.sourceVersion
    options.sourceModel=before.sourceModel
  }else if(id==='sourceModel'||id==='targetModel'||id==='sourceVersion'||id==='targetVersion'){
    options[id]=value
    options.confirmed=false
    if(id.endsWith('Model')){
      options.mapping=undefined
      if(id==='targetModel')options.inventory=undefined
    }
  }else return
  update(`Profile changed to ${value}. Confirm assignments again.`)
  byId(id)?.focus({preventScroll:true})
}
function clipboard(){
  if(!canExport(result)||!result.candidate)return
  if(!navigator.clipboard)return notice('Clipboard unavailable. Use Export to download the candidate.')
  navigator.clipboard.writeText(result.candidate).then(()=>notice('Candidate copied.'),()=>notice('Clipboard unavailable. Use Export instead.'))
}
const files = {
  candidate:['candidate.cfg','Target configuration','Clean lab candidate', 'compare'],
  mapping:['mapping.json','Port mapping','Reload assignments in another session','mapping'],
  report:['report.md','Migration report','Review changes and pre- and post-change checks','file'],
  audit:['audit.json','JSON audit','Inspect per-line decisions and findings','summary'],
  share:['share.md','Redacted summary','Share an overview without configuration details','lock']
} as const
function save(id:keyof typeof files){
  const text=id==='candidate'?(canExport(result)?result.candidate:null):({audit,report,mapping,share})[id](result)
  if(!text)return
  const name=files[id][0]
  const url=URL.createObjectURL(new Blob([text],{type:name.endsWith('.json')?'application/json':'text/plain;charset=utf-8'}))
  const a=document.createElement('a')
  a.href=url
  a.download=name
  a.click()
  setTimeout(()=>URL.revokeObjectURL(url),30000)
}

function downloads(){
  dialog('Export files',`<p>${canExport(result)?'Use a clean lab baseline. Check all hardware and routing behavior before any deployment.':'Candidate export is locked. Resolve errors, confirm the mapping and supply a complete configuration.'} Local reports can contain network details.</p>
    <div class="exports">${Object.entries(files).map(([key,[name,title,desc,ico]])=>
        `<button class="row" id="${key}" ${key==='candidate'&&!canExport(result)?'disabled':''}>${icon(ico,21)}<span class="grow"><b>${title}</b><small>${desc}</small></span><code>${name}</code>${icon('download')}</button>`).join('')}</div>`)
}
function editInventory(){
  const list=options.inventory??inventoryFor(options.target,options.targetModel,result.before)
  dialog('Target inventory',`<p>Include every available data port. Enter speeds such as 1G or 10G and media such as SFP+. Reserved, management and breakout ports are excluded from standard data assignments.</p>
    <div class="table-scroll"><table class="inventory">
      <thead><tr><th>Name</th><th>Speed</th><th>Media</th><th>Reserved</th><th>Breakout</th><th>Mgmt</th><th></th></tr></thead>
      <tbody id="inventory-rows">${list.map(inventoryRow).join('')}</tbody>
    </table></div><div class="row controls"><button id="add">${icon('plus')}Add port</button><button id="restore">Defaults</button><span class="grow"></span><button id="cancel">Cancel</button><button class="primary" id="save">Use inventory</button></div>`,true)
}
function saveInventory(){
  const rows=Array.from(modal.querySelectorAll('tbody tr'),row=>{
    const get=(name:string)=>row.querySelector<HTMLInputElement>(`[name="${name}"]`)!
    return {name:get('name').value.trim(),speed:get('speed').value.trim()||undefined,media:get('media').value.trim()||undefined,
      reserved:get('reserved').checked,breakout:get('breakout').checked,management:get('management').checked} satisfies Inventory
  })
  const issue=inventoryIssue(rows)
  if(issue)return byId('dialog-error').textContent=issue
  options.inventory=rows
  options.confirmed=false
  dismiss()
  update('Changed the target inventory. Recheck assignments.','mapping')
}
function changePort(){
  const fields=app.querySelectorAll<HTMLInputElement>('input[data-source]')
  options.mapping=Object.fromEntries(Array.from(fields,i=>[i.dataset.source!,i.value.trim()]))
  options.confirmed=false
  request++
  pick=undefined
  result=convert(raw,options)
  byId('bar').innerHTML=bar(result,tab)
  const confirm=byId<HTMLButtonElement>('confirm')
  confirm.disabled=false
  confirm.innerHTML=icon('success')+'Confirm mapping'
  const counts=new Map<string,number>()
  const assigned=new Map(result.mappings.map(m=>[m.source,m]))
  for(const input of fields)counts.set(input.value,(counts.get(input.value)??0)+1)
  for(const input of fields){
    const duplicate=input.value&&(counts.get(input.value)??0)>1
    const mapped=assigned.get(input.dataset.source!)
    const note=input.closest('td')!.nextElementSibling!
    note.innerHTML=(duplicate?'<strong class="error">Duplicate destination. </strong>':'')+e(mapped?.reason)
  }
}

function setView(side:Side){
  if(result.status==='blocked')return
  view=side
  byId('editors').dataset.view=view
  app.querySelectorAll<HTMLButtonElement>('.side-switch button').forEach(button=>{
    button.setAttribute('aria-pressed',String(button.dataset.view===view))
  })
}
function setWrapping(){
  byId('editors').classList.toggle('wrapping',wraps())
  byId('wrap').setAttribute('aria-pressed',String(wraps()))
}
compact.addEventListener('change',()=>{
  if(tab!=='compare')return
  setWrapping()
  if(pick)highlight(pick)
  else updateNavigation()
})
function navigation(){
  // Keep the original selection when switching panes, including one-to-many links.
  const side=compact.matches&&result.status!=='blocked'?view:pick?.side??'src'
  const n=pick?(pick.side===side?pick.n:link(result,pick)[side][0]):undefined
  const size=side==='src'?result.statements.length:result.output.length
  return {side,n:n??pages[side],size}
}
function updateNavigation(){
  const {n,size}=navigation()
  byId<HTMLButtonElement>('prev-line').disabled=n<=1
  byId<HTMLButtonElement>('next-line').disabled=n>=size
}
function stepLine(delta:number){
  const {side,n,size}=navigation()
  if(n+delta>=1&&n+delta<=size)highlight({side,n:n+delta})
}
function highlight(selected:Selection,focus=false){
  if(focus)setView(selected.side)
  pick=selected
  const related=link(result,pick)
  byId('trace-text').innerHTML=linkedDetail(result,pick)
  for(const side of ['src','dst'] as const){
    const hits=new Set(related[side])
    const first=related[side][0]
    if(first&&(first<=pages[side]||first>pages[side]+PAGE)){
      pages[side]=Math.floor((first-1)/PAGE)*PAGE
      byId(side+'-pane').innerHTML=pane(result,side,pages[side],related[side])
    }
    const box=byId(side+'-lines')
    box.querySelectorAll<HTMLButtonElement>('.line').forEach(line=>{
      const n=Number(line.dataset.line)
      const linked=hits.has(n)
      line.classList.toggle('linked',linked)
      line.setAttribute('aria-pressed',String(linked))
      if(!first)return
      line.tabIndex=first===n?0:-1
      if(first===n){
        const top=line.offsetTop-box.scrollTop
        if(top<0||top+line.offsetHeight>box.clientHeight)box.scrollTop=line.offsetTop-box.clientHeight/2
        if(focus&&side===selected.side){
          line.focus({preventScroll:true})
          line.scrollIntoView({block:'nearest',inline:'nearest'})
        }
      }
    })
  }
  updateNavigation()
}
function find(){
  const search=field('query').value.toLowerCase().trim()
  const hits:string[]=[]
  if(search)for(const side of ['src','dst'] as const){
    const rows=side==='src'?result.statements:result.output
    for(const [i,row] of rows.entries()){
      if(hits.length>=100)break
      if(row.text.toLowerCase().includes(search))hits.push(`<button class="ghost" data-found="${side}" data-number="${i+1}"><small>${side==='src'?'Source':'Target'} ${i+1}</small><code>${e(row.text.slice(0,150))}</code></button>`)
    }
  }
  byId('matches').innerHTML=hits.join('')||`<p>${search?'No matches.':'Search the first 100 matches across both panes.'}</p>`
}

function help(){
  dialog('RouteShift guide',`<p>Work locally on a sanitized copy. Nothing is sent to a router or remote service. Clear the session when you finish.</p>
    <h3>1. Choose the configuration</h3><p>Drop a UTF-8 file here or paste up to 4 MiB. Check the detected OS, model and release. The version families are lab templates. Mark an incomplete excerpt as partial.</p>
    <h3>2. Check assignments</h3><p>In Port mapping, compare suggested data ports with the actual target. Edit the inventory when needed and confirm the mapping. Changes require a new review.</p>
    <h3>3. Inspect the translation</h3><p>Select a line number to see the original location and reason. Related numbers identify commands in the same block or dependency. Search Findings for a line number, such as 38. Errors block export. Warnings identify settings to review or restore separately. Protected and unknown text stays hidden.</p>
    <h3>4. Validate in a lab</h3><p>Review Findings and Summary. A candidate for lab review still needs independent syntax and device checks. Export the report for a migration checklist. No configuration is applied automatically.</p>`)
}

const actions:Record<string,()=>unknown>={
  guide:help,
  import:()=>{request++;field('file').click()},
  'load-map':()=>{request++;field('map-file').click()},
  inventory:editInventory,
  add:()=>{
    byId('inventory-rows').insertAdjacentHTML('beforeend',inventoryRow({name:''}))
    modal.querySelector<HTMLInputElement>('tbody tr:last-child input')?.focus()
  },
  restore:()=>{byId('inventory-rows').innerHTML=inventoryFor(options.target,options.targetModel,result.before).map(inventoryRow).join('')},
  save:saveInventory,
  paste:()=>dialog('Paste configuration',`<p>Paste a sanitized configuration. Review the source profile before replacing the current session. Text is visible here.</p>
    <textarea autofocus id="raw" rows="12" spellcheck="false" autocomplete="off" aria-label="Configuration text" placeholder="Paste configuration here"></textarea>
    <div class="row controls"><label><input type="checkbox" id="part">Partial input</label><span class="grow"></span><button id="cancel">Cancel</button><button id="submit-paste" class="primary">Review source</button></div>`),
  'submit-paste':()=>loadRaw(field('raw').value,'pasted-config.txt',field('part').checked,true),
  'confirm-source':confirmSource,
  'edit-paste':()=>{
    if(!pending?.pasted)return
    const {text,fragment}=pending
    pending=undefined
    actions.paste()
    field('raw').value=text
    field('part').checked=fragment
  },
  search:()=>{dialog('Find a line',`${findLabel('query','Search source and target')}<div id="matches"></div>`);field('query').focus();find()},
  detection:()=>showTab('summary',true),
  close:dismiss,
  cancel:dismiss,
  wrap:()=>{wrapOverride=!wraps();setWrapping();if(pick)highlight(pick)},
  'prev-line':()=>stepLine(-1),
  'next-line':()=>stepLine(1),
  copy:clipboard,
  export:downloads,
  confirm:()=>{
    options.confirmed=true
    update('Confirmed the selected port assignments for lab review.','compare')
    if(result.status==='blocked')showTab('warning',true)
  },
  'reset-map':()=>{options.mapping=undefined;options.confirmed=false;update('Restored suggested assignments.','mapping')},
  status:()=>showTab(result.status==='blocked'||options.confirmed?'warning':'mapping',true),
  clear:()=>{
    raw=file=sample=''
    decisions=[]
    options={source:'auto',target:'eos'}
    update('Cleared the session.','compare')
    notice('Session cleared. Choose an example or import a configuration.')
  }
}

app.addEventListener('click',event=>{
  const button=(event.target as Element).closest('button')
  if(!button||button.disabled)return
  const id=button.id,d=button.dataset
  if(id.startsWith('tab-'))return showTab(id.slice(4) as Tab,true)
  if(Object.hasOwn(actions,id)){actions[id]();return}
  if(Object.hasOwn(files,id))return save(id as keyof typeof files)
  if(d.view){
    setView(d.view as Side)
    if(pick)highlight(pick)
    else updateNavigation()
    return
  }
  if(d.side){
    setView(d.side as Side)
    return highlight({side:d.side as Side,n:Number(d.line)})
  }
  if(d.issuePage!==undefined){
    const page=Number(d.issuePage)
    if(tab==='warning')byId('findings').innerHTML=findingRows(result.findings,field('filter').value,field('severity').value,page)
    else byId('issues').outerHTML=issueList(result,page)
    const box=byId(tab==='warning'?'findings':'issues')
    if(result.status==='blocked'&&tab==='compare')byId('dst-lines').scrollTop=0
    box.querySelector<HTMLElement>('.issue-pages button:enabled')?.focus()
    return
  }
  if(d.jump||d.found){
    toast.hidden=true
    dismiss()
    if(tab!=='compare')showTab('compare')
    return highlight({side:(d.found||'src') as Side,n:Number(d.jump||d.number)},true)
  }
  if(d.page){
    const side=d.page as Side
    pages[side]=Number(d.start)
    byId(side+'-pane').innerHTML=pane(result,side,pages[side],pick?link(result,pick)[side]:[])
    byId(side+'-lines').querySelector<HTMLElement>('.line')?.focus({preventScroll:true})
  }
  if(button.classList.contains('remove'))button.closest('tr')?.remove()
})
app.addEventListener('change',event=>{
  const el=event.target as HTMLInputElement
  if(pending&&el.id.startsWith('detect-')){
    el.dataset.manual='true'
    return updateSourceReview(modal,pending.detection,el.id==='detect-source')
  }
  if(el.id==='theme'){
    applyTheme(el.value)
    try{
      if(el.value==='system')localStorage.removeItem(themeKey)
      else localStorage.setItem(themeKey,el.value)
    }catch{/* Local file storage may be disabled. Keep the in-memory preference. */}
    return
  }
  if(el.id==='examples')return loadExample(el.value)
  if(el.id==='fragment'){
    options.fragment=el.checked
    options.confirmed=false
    return update(el.checked?'Marked as partial input.':'Marked as complete input.')
  }
  if(el.id==='file'||el.id==='map-file'){
    const item=el.files?.[0]
    el.value=''
    if(item)void openFile(item,el.id==='map-file')
    return
  }
  if(el.dataset.source)decisions.push('Edited the assignment for '+el.dataset.source+'.')
  if(el.closest('#profiles'))refreshProfile(el.id,el.value)
})
app.addEventListener('input',event=>{
  const el=event.target as HTMLInputElement
  if(el.id==='filter'||el.id==='severity')byId('findings').innerHTML=findingRows(result.findings,field('filter').value,field('severity').value)
  if(el.id==='query')find()
  if(el.dataset.source)changePort()
})
app.addEventListener('keydown',event=>{
  const el=event.target as HTMLElement
  if(el.id.startsWith('tab-')&&(event.key==='ArrowLeft'||event.key==='ArrowRight')){
    event.preventDefault()
    const count=tabKeys.length
    showTab(tabKeys[(tabKeys.indexOf(tab)+(event.key==='ArrowLeft'?-1:1)+count)%count],true)
  }
  if(el.dataset.side&&['ArrowUp','ArrowDown','Home','End'].includes(event.key)){
    event.preventDefault()
    const side=el.dataset.side as Side
    const size=side==='src'?result.statements.length:result.output.length
    const i=event.key==='Home'?1:event.key==='End'?size:Number(el.dataset.line)+(event.key==='ArrowUp'?-1:1)
    highlight({side,n:Math.min(size,Math.max(1,i))},true)
  }
})
// Use only text supplied by the user's paste event. Never poll the clipboard
// or intercept normal edits to port names, search fields or dialogs.
document.addEventListener('paste',ev=>{
  if(modal.open||ev.defaultPrevented||(ev.target instanceof Element&&ev.target.closest('input,textarea,select,[contenteditable]')))return
  const text=ev.clipboardData?.getData('text/plain')
  if(!text?.trim())return
  ev.preventDefault()
  loadRaw(text,'pasted-config.txt',false,true)
})
let dragDepth=0
document.addEventListener('dragenter',ev=>{
  if(!ev.dataTransfer?.types.includes('Files'))return
  ev.preventDefault()
  if(!modal.open&&++dragDepth>0)byId('drop').hidden=false
})
document.addEventListener('dragover',ev=>{if(ev.dataTransfer?.types.includes('Files'))ev.preventDefault()})
document.addEventListener('dragleave',()=>{if(--dragDepth<=0){dragDepth=0;byId('drop').hidden=true}})
document.addEventListener('drop',ev=>{
  if(!ev.dataTransfer?.types.includes('Files'))return
  ev.preventDefault()
  dragDepth=0
  byId('drop').hidden=true
  if(modal.open)return
  if(ev.dataTransfer.files.length!==1)return notice('Drop one configuration file at a time.')
  void openFile(ev.dataTransfer.files[0])
})
loadExample('S01')
