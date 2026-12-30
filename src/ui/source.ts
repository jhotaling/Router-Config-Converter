import { profiles } from '../profiles.ts'
import type { Detection, OS } from '../types.ts'
import { icon } from './icons.ts'
import { escapeHtml as e } from './view.ts'

export interface PendingImport {
  text:string; name:string; pasted:boolean; fragment:boolean
  detection:Detection; count:number
}

export function sourceReview(p:PendingImport){
  const options=(Object.keys(profiles) as OS[]).map(os=>
    `<option value="${os}" ${os===p.detection.os?'selected':''}>${e(profiles[os].label)}</option>`).join('')
  return `<div class="import-meta row">${icon('file')}<b>${e(p.name)}</b><span>${p.count.toLocaleString()} lines</span></div>
    <p>Check the source before translation. You can change any suggestion.</p>
    <div class="detect-grid">
      <label class="select"><span>Source OS</span>
        <select id="detect-source" autofocus aria-describedby="os-hint">
          <option value="">Choose operating system</option>${options}
        </select>${icon('select',15)}
      </label>
      <div id="os-hint" class="hint"></div>
      ${(['model','version'] as const).map((id)=>`<label class="select"><span>${id==='model'?'Model':'Release'}</span>
        <select id="detect-${id}" aria-describedby="${id}-hint"></select>${icon('select',15)}
      </label><div id="${id}-hint" class="hint"></div>`).join('')}
    </div>
    <div id="source-note" role="status"></div>
    <div class="row controls">
      ${p.pasted?'<button class="ghost" id="edit-paste">Edit text</button>':''}
      <span class="grow"></span><button id="cancel">Cancel</button>
      <button class="primary" id="confirm-source" disabled>Confirm source ${icon('arrow',15)}</button>
    </div>`
}

export function updateSourceReview(modal:HTMLDialogElement,d:Detection,reset:boolean){
  const field=(name:string)=>modal.querySelector<HTMLSelectElement>('#detect-'+name)!
  const source=field('source').value as OS|''
  const profile=source?profiles[source]:null
  const detected=source===d.os
  const hint=(id:string,message:string,review=false)=>{
    const box=modal.querySelector<HTMLElement>('#'+id+'-hint')!
    box.classList.toggle('warning',review)
    box.innerHTML=icon(review?'warning':'success',15)+`<span>${e(message)}</span>`
  }
  hint('os',!source?'Choose the source OS':detected?d.reasons[0]||'Detected from syntax':'Selected manually',!source)
  const missing:string[]=[]
  for(const id of ['model','version'] as const){
    const el=field(id)
    const choices=(id==='model'?profile?.models:profile?.versions)??[]
    const value=detected?d[id]:undefined
    const line=id==='model'?d.modelLine:d.versionLine
    const conflict=detected&&(id==='model'?d.modelConflict:d.versionConflict)
    const outside=detected&&id==='version'&&d.unknownRelease
    if(reset){
      el.disabled=!profile
      el.innerHTML=(!profile||conflict||outside?'<option value="">Choose a template</option>':'')+
        choices.map(v=>`<option value="${e(v)}">${e(v)}</option>`).join('')
      if(value)el.value=value
      delete el.dataset.manual
    }
    if(!source)hint(id,'Select an OS first',true)
    else if(!el.value)hint(id,conflict?'Conflicting markers':'Release outside the available templates',true)
    else if(el.value===value)hint(id,(id==='version'&&d.observedRelease&&d.observedRelease!==value?d.observedRelease+' on line ':'Detected on line ')+line)
    else if(el.dataset.manual||value)hint(id,'Selected manually')
    else {
      hint(id,'Suggested template',true)
      missing.push(id==='model'?'model':'release')
    }
  }
  const ready=!!source&&!!field('model').value&&!!field('version').value
  modal.querySelector<HTMLButtonElement>('#confirm-source')!.disabled=!ready
  modal.querySelector<HTMLElement>('#source-note')!.textContent=!source
    ?'The OS is unclear. Select it to see available models and releases.'
    :!ready?'Select a matching lab template before continuing.'
    :missing.length?'No conclusive '+missing.join(' or ')+' marker. Verify the suggested '+(missing.length===1?'value':'values')+' against the device.'
    :'Confirm the selected profile to continue to port review.'
}
