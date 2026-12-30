// Standalone browser checks use only the distributed HTML and physical files.
// node qa/intake/run.mjs [--record]   ROUTESHIFT_BROWSER=chrome or msedge
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const qa=fileURLToPath(new URL('.',import.meta.url))
const root=resolve(qa,'../..')
const dist=resolve(process.env.ROUTESHIFT_DIST||join(root,'dist'))
const html=join(dist,'RouteShift.html')
const text=f=>readFileSync(f,'utf8')
const manifest=JSON.parse(text(join(dist,'manifest.json')))
const hash=b=>createHash('sha256').update(b).digest('hex')
const checkDistribution=()=>{
  assert.equal(hash(readFileSync(html)),manifest.hashes['RouteShift.html'],'Retest a stable HTML build')
  assert.equal(hash(JSON.stringify(manifest.hashes)),manifest.buildId)
}
checkDistribution()
const fixture=f=>text(join(root,'test-pack',f))
const sources=[
  ['X01','examples/X01-iosxe-edge.cfg',['iosxe','ASR-920-24SZ-IM','17.x'],null,1],
  ['X02','examples/X02-junos-regional.set',['junos','vMX','22.x'],null,null],
  ['X03','examples/X03-eos-core.cfg',['eos','7020SR-24C2','4.x'],null,null],
  ['X05','examples/X05-nxos-campus.cfg',['nxos','N9K-C93180YC-EX','10.x'],null,1],
  ['X06','examples/X06-frr-fabric.cfg',['frr','Linux','10.x'],null,1],
  ['L02','public-lab/L02-ios-border.cfg',['ios','IOSv','15.2'],null,3],
  ['L03','public-lab/L03-veos-spine.cfg',['eos','vEOS','4.21.1.1F'],3,3]
]
const profileFields=['#detect-source','#detect-model','#detect-version']
const profiles={
  iosxe:[['ASR-920-24SZ-IM','ISR 4331'],['17.x','16.x']],
  ios:[['IOSv'],['15.x','15.7','15.2']],
  junos:[['vMX'],['22.x','21.x','23.x','24.x']],
  nxos:[['N9K-C93180YC-EX'],['10.x','9.x']],
  frr:[['Linux'],['10.x','9.x','8.x']],
  eos:[['7020SR-24C2','vEOS'],['4.x','4.21.1.1F']]
}
const cleanDevice=['! model ISR4331/K9 QA_SERIAL','!','version 16.12','hostname TEST-EDGE',
  'interface GigabitEthernet0/0/1',' ip address 192.0.2.1 255.255.255.252',' no shutdown','end'].join('\n')
const channel=process.env.ROUTESHIFT_BROWSER||'chrome'
const browser=await chromium.launch({channel,headless:true})
const results={buildId:manifest.buildId,htmlHash:manifest.hashes['RouteShift.html'],channel,version:browser.version(),
  inputs:Object.fromEntries(sources.map(([id,path])=>[id,hash(fixture(path))])),runs:[]}
const failures=[]

async function exercise(width,height,theme){
  const context=await browser.newContext({offline:true,colorScheme:theme==='dark'?'light':'dark',viewport:{width,height}})
  const run={width,height,theme,passed:[],failed:[],outbound:0,pageErrors:0}
  results.runs.push(run)
  context.setDefaultTimeout(3500)
  await context.route(/^https?:/i,async req=>{run.outbound++;await req.abort()})
  const page=await context.newPage()
  let browserError=''
  page.on('pageerror',err=>{
    run.pageErrors++
    browserError=err.message
  })
  const l=s=>page.locator(s)
  const click=s=>l(s).click()
  const select=(s,v)=>l(s).selectOption(v)
  const values=fields=>Promise.all(fields.map(s=>l(s).inputValue()))
  const profile=()=>values(profileFields)
  const options=s=>l(s).evaluate(el=>Array.from(el.options,o=>o.value).filter(Boolean))
  const upload=(raw,name='candidate.txt')=>l('#file').setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from(raw)})
  const workspace=()=>page.evaluate(()=>JSON.stringify({
    panels:['profiles','panel','bar','foot'].map(id=>document.getElementById(id).innerHTML),
    values:Array.from(document.querySelectorAll('.workspace input,.workspace select'),el=>[el.id,el.value,el.checked]),
    theme:document.documentElement.dataset.theme,
  })).then(hash)
  async function unchanged(snapshot){
    assert.equal(await workspace(),snapshot,'The pending profile replaced or mutated the active workspace')
  }
  async function cancel(snapshot,method='cancel'){
    if(method==='Escape')await page.keyboard.press('Escape')
    else await click('#'+method)
    await l('#modal').waitFor({state:'hidden'})
    assert.equal(await l('#modal textarea').count(),0)
    assert.equal(await l('#confirm-source').count(),0)
    await unchanged(snapshot)
  }
  async function layout(){
    const geometry=await l('#modal').evaluate(dialog=>({
      fits:dialog.scrollWidth<=dialog.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1,
      visible:[...dialog.querySelectorAll('button,select,textarea')].every(el=>{
        const rect=el.getBoundingClientRect()
        return rect.left>=0&&rect.right<=innerWidth+1&&rect.height>0&&rect.width>0
      }),
      scheme:getComputedStyle(dialog).colorScheme
    }))
    assert.equal(geometry.fits,true,'Horizontal overflow')
    assert.equal(geometry.visible,true,'A dialog action is clipped horizontally')
    assert.equal(geometry.scheme,theme)
  }
  async function review(snapshot,expected,ready=true){
    await l('#confirm-source').waitFor()
    await unchanged(snapshot)
    assert.equal(await page.evaluate(()=>document.activeElement.id),'detect-source')
    assert.deepEqual(await profile(),expected)
    assert.equal(await l('#confirm-source').isEnabled(),ready)
    assert.equal(await l('#raw').count(),0)
    for(const s of profileFields)assert.ok(await l(s).evaluate(el=>el.labels.length&&document.getElementById(el.getAttribute('aria-describedby'))?.textContent.length))
    await layout()
    assert.ok(!/QA_(?:SERIAL|SECRET|HEADER)/.test(await l('#modal').innerHTML),'Private text copied to the review dialog')
  }
  async function confirm(snapshot,expected,partial=false){
    await unchanged(snapshot)
    await click('#confirm-source')
    await l('#modal').waitFor({state:'hidden'})
    assert.deepEqual(await values(['#source','#sourceModel','#sourceVersion']),expected)
    assert.equal(await l('#fragment').isChecked(),partial)
    assert.equal(await l('#copy').isDisabled(),true,'Confirmed source must still require mapping approval')
    assert.notEqual(await workspace(),snapshot,'Confirmation failed to replace the active workspace')
    assert.equal(await l('#theme').inputValue(),theme)
  }
  async function hint(id,line){
    const label=await l('#'+id+'-hint').innerText()
    if(line)assert.match(label,new RegExp('line '+line+'\\b','i'))
    else assert.match(label,/suggested/i)
  }
  async function scenario(label,fn){
    browserError=''
    try{
      await page.goto(pathToFileURL(html).href)
      await select('#theme',theme)
      await l('#src-lines [data-line="8"]').click()
      const snapshot=await workspace()
      await fn(snapshot)
      if(browserError)throw Error(browserError)
      run.passed.push(label)
    }catch(e){
      run.failed.push(label)
      failures.push([theme,width,label,(browserError||e.message).split('\n').slice(0,10).join(' ').replaceAll(/QA_[A-Z]+/g,'[masked]').slice(0,340)])
    }
  }

  try{
    for(const [id,path,expected,modelLine,releaseLine] of sources){
      await scenario('import '+id,async snapshot=>{
        const name=id+'-export.txt'
        await upload(fixture(path),name)
        await review(snapshot,expected)
        assert.equal(await l('.import-meta b').innerText(),name)
        await hint('model',modelLine)
        await hint('version',releaseLine)
        await confirm(snapshot,expected)
        assert.ok((await l('#panel').innerText()).includes(name))
        if(id==='L02')assert.match(await l('#status').innerText(),/blocked/i)
        else assert.match(await l('#status').innerText(),/needs review/i)
      })
    }

    await scenario('paste, edit, cancel, confirm',async snapshot=>{
      await click('#paste')
      await layout()
      await l('#raw').fill(cleanDevice)
      await l('#part').check()
      await click('#submit-paste')
      const detected=['iosxe','ISR 4331','16.x']
      await review(snapshot,detected)
      await hint('model',1)
      await hint('version',3)
      await click('#edit-paste')
      assert.equal(await l('#raw').inputValue(),cleanDevice)
      assert.equal(await l('#part').isChecked(),true)
      const revised=cleanDevice.replace('16.12','17.9').replace('TEST-EDGE','REVISED-EDGE')
      await l('#raw').fill(revised)
      await click('#submit-paste')
      await review(snapshot,['iosxe','ISR 4331','17.x'])
      await cancel(snapshot)
      await click('#paste')
      assert.equal(await l('#raw').inputValue(),'')
      await l('#raw').fill(cleanDevice)
      await l('#part').check()
      await click('#submit-paste')
      await click('#edit-paste')
      await l('#raw').fill(revised)
      await click('#submit-paste')
      await review(snapshot,['iosxe','ISR 4331','17.x'])
      await confirm(snapshot,['iosxe','ISR 4331','17.x'],true)
      assert.match(await l('#src-lines').innerText(),/REVISED-EDGE/)
    })

    await scenario('file drop, escape, redrop',async snapshot=>{
      const raw=fixture('public-lab/L03-veos-spine.cfg')
      const drop=async()=>{
        const dataTransfer=await page.evaluateHandle(text=>{
          const data=new DataTransfer()
          data.items.add(new File([text],'dropped.txt',{type:'text/plain'}))
          return data
        },raw)
        try{
          await page.dispatchEvent('body','dragenter',{dataTransfer})
          await l('#drop').waitFor()
          await page.dispatchEvent('body','drop',{dataTransfer})
        }finally{await dataTransfer.dispose()}
        const detected=['eos','vEOS','4.21.1.1F']
        await review(snapshot,detected)
        assert.ok(await l('#drop').isHidden())
        return detected
      }
      await drop()
      await cancel(snapshot,'Escape')
      const expected=await drop()
      await confirm(snapshot,expected)
      assert.match(await l('#src-lines').innerText(),/spine1/)
    })

    await scenario('manual source, model and release',async snapshot=>{
      await upload(cleanDevice)
      await review(snapshot,['iosxe','ISR 4331','16.x'])
      for(const [os,[models,versions]] of Object.entries(profiles)){
        await select('#detect-source',os)
        assert.deepEqual((await options('#detect-model')).sort(),[...models].sort())
        assert.deepEqual((await options('#detect-version')).sort(),[...versions].sort())
        await unchanged(snapshot)
      }
      await select('#detect-source','iosxe')
      await select('#detect-model','ASR-920-24SZ-IM')
      await select('#detect-version','17.x')
      for(const hint of ['model','version'])assert.match(await l('#'+hint+'-hint').innerText(),/manual/i)
      await confirm(snapshot,['iosxe','ASR-920-24SZ-IM','17.x'])
    })

    for(const [id,raw] of [
      ['unclear syntax','hostname COMMON\nip route 0.0.0.0 0.0.0.0 192.0.2.2'],
      ['mixed dialects','version 17.3\nfrr version 10.1\nhostname MIXED']
    ]){
      await scenario(id,async snapshot=>{
        await upload(raw)
        await review(snapshot,['','',''],false)
        assert.ok(await l('#detect-model').isDisabled())
        assert.ok(await l('#detect-version').isDisabled())
        await select('#detect-source','eos')
        await select('#detect-model','vEOS')
        await select('#detect-version','4.21.1.1F')
        await confirm(snapshot,['eos','vEOS','4.21.1.1F'])
      })
    }

    for(const [id,raw,expected,field,replacement] of [
      ['conflicting hardware',cleanDevice.replace('\n!\n','\n! model ASR-920-24SZ-IM\n'),['iosxe','','16.x'],'model','ISR 4331'],
      ['conflicting releases',cleanDevice.replace('\n!\n','\n! version 17.9\n'),['iosxe','ISR 4331',''],'version','17.x'],
      ['unsupported release','frr version 12.1\nhostname EXTERNAL',['frr','Linux',''],'version','10.x']
    ]){
      await scenario(id,async snapshot=>{
        await upload(raw)
        await review(snapshot,expected,false)
        await select('#detect-'+field,replacement)
        assert.ok(await l('#confirm-source').isEnabled())
        await cancel(snapshot,'close')
      })
    }

    await scenario('protected metadata and physical line hints',async snapshot=>{
      const body=['! device: QA_HEADER (vEOS, EOS-4.21.1.1F)','','username demo secret QA_SECRET',
        'banner motd ^C','! model ISR 4331','version 17.6','^C',
        'hostname CHECKED','ip routing','interface Ethernet1',' no switchport',' ip address 192.0.2.1/30'].join('\r\n')
      await upload('\uFEFF'+body,'branch-'+('long-'.repeat(19))+'copy.txt')
      const expected=['eos','vEOS','4.21.1.1F']
      await review(snapshot,expected)
      await hint('model',1)
      await hint('version',1)
      await confirm(snapshot,expected)
      assert.ok(!/QA_(HEADER|SECRET)/.test(await l('#app').innerText()),'Metadata or credential leaked')
      assert.match(await l('#status').innerText(),/blocked/i)
      assert.ok(await l('#issues [data-jump="3"]').count())
    })
    await scenario('page paste and editor isolation',async snapshot=>{
      // Deliver a browser paste event without reading or overwriting the user's clipboard.
      const paste=(selector,body)=>l(selector).evaluate((el,raw)=>{
        const data=new DataTransfer()
        data.setData('text/plain',raw)
        return !el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
      },body)
      assert.equal(await paste('body',cleanDevice),true,'Page paste ignored')
      const detected=['iosxe','ISR 4331','16.x']
      await review(snapshot,detected)
      await click('#edit-paste')
      assert.equal(await l('#raw').inputValue(),cleanDevice)
      assert.equal(await paste('#raw','hostname USER-EDIT'),false,'App intercepted the editor paste')
      assert.equal(await l('#confirm-source').count(),0)
      await cancel(snapshot)
      assert.equal(await paste('body',cleanDevice),true)
      await review(snapshot,detected)
      await l('#confirm-source').press('Enter')
      await l('#modal').waitFor({state:'hidden'})
      assert.deepEqual(await values(['#source','#sourceModel','#sourceVersion']),detected)
      assert.match(await l('#src-lines').innerText(),/TEST-EDGE/)
      await click('#tab-mapping')
      const edit=l('input[data-source]').first()
      await edit.focus()
      assert.equal(await paste('input[data-source]','Ethernet1'),false,'App intercepted an assignment paste')
      assert.equal(await l('#confirm-source').count(),0)
    })

    await scenario('reload remembers only appearance',async snapshot=>{
      await upload(cleanDevice)
      const expected=['iosxe','ISR 4331','16.x']
      await review(snapshot,expected)
      await confirm(snapshot,expected)
      assert.match(await l('#src-lines').innerText(),/TEST-EDGE/)
      const storage=await page.evaluate(()=>({local:Object.entries(localStorage),session:Object.entries(sessionStorage)}))
      assert.equal(storage.local.length,1,'Local storage should contain only the theme')
      assert.equal(storage.local[0][1],theme)
      assert.equal(storage.session.length,0)
      await page.reload()
      assert.equal(await l('#theme').inputValue(),theme)
      assert.doesNotMatch(await l('#src-lines').innerText(),/TEST-EDGE/)
      await select('#theme','system')
      await page.reload()
      assert.equal(await l('#theme').inputValue(),'system')
      assert.equal(await page.evaluate(()=>matchMedia('(prefers-color-scheme: dark)').matches),theme!=='dark')
    })

    await scenario('cancel file picker review over edited mapping',async()=>{
      await click('#tab-mapping')
      const control=l('input[data-source]').first()
      await control.fill('Ethernet14')
      await control.press('Tab')
      const snapshot=await workspace()
      const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click('#import')])
      await chooser.setFiles({name:'replacement.txt',mimeType:'text/plain',buffer:Buffer.from(cleanDevice)})
      await review(snapshot,['iosxe','ISR 4331','16.x'])
      await select('#detect-source','junos')
      await cancel(snapshot)
      assert.equal(await control.inputValue(),'Ethernet14')
      assert.equal(await l('#tab-mapping').getAttribute('aria-selected'),'true')
    })

    await scenario('malformed file and paste keep the old session',async snapshot=>{
      await upload(Buffer.from([33,13,10,33,13,10,255]))
      await l('#import-error').waitFor()
      assert.match(await l('#import-error').innerText(),/line 3/i)
      await unchanged(snapshot)
      assert.equal(await l('#confirm-source').count(),0)
      await click('#paste')
      await l('#raw').fill('!\n\n--More--')
      await click('#submit-paste')
      assert.match(await l('#dialog-error').innerText(),/line 3/i)
      assert.equal(await l('#confirm-source').count(),0)
      await cancel(snapshot)
    })

    assert.equal(run.outbound,0)
    if(run.pageErrors&&!run.failed.length)throw Error('Unhandled browser error')
  }finally{await context.close()}
}
try{
  for(const [width,height] of [[1440,960],[320,640]])for(const theme of ['light','dark'])await exercise(width,height,theme)
  checkDistribution()
  results.passed=results.runs.reduce((n,r)=>n+r.passed.length,0)
  results.failed=failures.length
  console.log(channel,manifest.buildId.slice(0,12),results.passed,'passed,',results.failed,'failed')
  if(failures.length){
    console.error(failures)
    process.exitCode=1
  }else if(process.argv.includes('--record')){
    mkdirSync(join(qa,'evidence'),{recursive:true})
    const path=join(qa,'evidence',manifest.buildId.slice(0,12)+'-'+channel+'.json')
    writeFileSync(path,JSON.stringify(results,null,2)+'\n')
  }
}finally{await browser.close()}
