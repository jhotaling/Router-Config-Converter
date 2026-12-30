import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export async function checkBrowser({html,file,source,uiTarget,uiMatch,colorScheme,width,height,digest}) {
  const channel=process.env.ROUTESHIFT_BROWSER||'chrome'
  const browser=await chromium.launch({channel,headless:true})
  let step='start'
  const errors=[]
  const mode=width<600?'paste':'file'
  try{
    const context=await browser.newContext({offline:true,acceptDownloads:true,colorScheme,viewport:{width,height}})
    await context.route(/^https?:/i,async r=>{errors.push('Network request');await r.abort()})
    const page=await context.newPage()
    const $=id=>page.locator('#'+id)
    const select=async(id,value)=>{
      if(await $(id).inputValue()!==value)await $(id).selectOption(value)
      assert.equal(await $(id).inputValue(),value,'Expected '+value+' for '+id)
    }
    const checkProfiles=async()=>{
      for(const [part,values] of [['source',source],['target',uiTarget]])for(const [i,key] of ['','Model','Version'].entries()){
        assert.equal(await $(part+key).inputValue(),values[i],'Changed '+part+key)
      }
    }
    const download=async(id,hash)=>{
      step='download '+id
      const [event]=await Promise.all([page.waitForEvent('download'),$(id).click()])
      const bytes=readFileSync(await event.path())
      await event.delete()
      assert.equal(digest(bytes),hash,id+' bytes differ from CLI')
    }
    const fits=async()=>{
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Document overflows viewport')
    }
    page.setDefaultTimeout(6000)
    page.on('pageerror',e=>errors.push(e.message.slice(0,100)))
    await page.goto(pathToFileURL(html).href)
    step='import '+mode
    const previous=await $('src-lines').textContent()
    if(mode==='file')await $('file').setInputFiles(file)
    else{
      await $('paste').click()
      await $('raw').fill(readFileSync(file,'utf8'))
      await $('submit-paste').click()
    }
    step='detection'
    await $('detect-source').waitFor()
    assert.equal(await $('src-lines').textContent(),previous,'Changed source before consent')
    const selectors=['detect-source','detect-model','detect-version']
    const detected=await Promise.all(selectors.map(id=>$(id).inputValue()))
    assert.deepEqual(detected,source,'Incorrect suggestions '+detected.join(' '))
    const dialog=await $('modal').innerText()
    const releaseIdentified=/on line 1\b/i.test(dialog)
    assert.equal(releaseIdentified,!['junos','eos'].includes(source[0]),'Release marker mismatch')
    if(releaseIdentified)assert(dialog.includes(readFileSync(file,'utf8').split(/\r?\n/)[0].split(' ').at(-1)+' on line 1'),'Missing literal release marker')
    assert.match(dialog,/suggested template/i,'Undeclared profile presented as certain')
    await fits()
    step='edit profile'
    for(const [i,value] of ['iosxe','ISR 4331','16.x'].entries())await select(selectors[i],value)
    await select('detect-source','eos')
    for(const [i,value] of source.entries())await select(selectors[i],value)
    assert.equal(await $('src-lines').textContent(),previous,'Translation started before confirmation')
    step='confirm source'
    await $('confirm-source').click()
    await $('detect-source').waitFor({state:'hidden'})
    step='choose target'
    for(const [i,value] of uiTarget.entries())await select(['target','targetModel','targetVersion'][i],value)
    await checkProfiles()
    await fits()
    step='confirm ports'
    await $('tab-mapping').click()
    const ports=await page.locator('[data-source]').evaluateAll(elements=>Object.fromEntries(elements.map(e=>[e.dataset.source,e.value])))
    assert.deepEqual(ports,uiMatch.mapping,'UI mapping differs from CLI')
    await $('confirm').click()
    step='check status'
    const status=async()=>(await $('status').innerText()).trim().toLowerCase()
    assert.equal(await status(),uiMatch.status,'Unexpected UI status '+await status())
    await fits()
    step='preserve work across theme changes'
    await select('theme',colorScheme==='dark'?'light':'dark')
    await checkProfiles()
    await select('theme','system')
    assert.equal(await status(),uiMatch.status,'Theme reset translation')
    step='export'
    await $('export').click()
    await download('candidate',uiMatch.sha256)
    await download('audit',uiMatch.auditSHA256)
    const extras=[]
    if(file.includes('X01-')){
      await page.keyboard.press('Escape')
      const current=await $('src-lines').textContent()
      async function importText(text){
        if(mode==='file')await $('file').setInputFiles({name:'profile.cfg',mimeType:'text/plain',buffer:Buffer.from(text)})
        else{
          await $('paste').click()
          await $('raw').fill(text)
          await $('submit-paste').click()
        }
        await $('detect-source').waitFor()
        assert.equal(await $('src-lines').textContent(),current,'Replaced confirmed source with unconfirmed text')
        return Promise.all(selectors.map(id=>$(id).inputValue()))
      }
      const cancel=async()=>{
        await page.keyboard.press('Escape')
        await $('detect-source').waitFor({state:'hidden'})
        assert.equal(await $('src-lines').textContent(),current,'Lost prior source on cancellation')
        await checkProfiles()
        assert.equal(await status(),uiMatch.status,'Lost prior candidate')
      }
      step='cancel marked profile'
      const marked=await importText('! device: MYVM (vEOS, EOS-4.21.1.1F)\nhostname MYVM\nip routing\ninterface Ethernet1\n no switchport\n ip address 192.0.2.1/24\n!\nend\n')
      assert.deepEqual(marked,['eos','vEOS','4.21.1.1F'])
      await cancel()
      extras.push('Explicit EOS model and release','Cancel retains candidate')
      step='ambiguous OS gate'
      const unclear=await importText('hostname UNMARKED\n')
      assert.deepEqual(unclear,['','',''])
      for(const id of ['detect-model','detect-version','confirm-source'])assert(await $(id).isDisabled(),id+' must require an OS choice')
      await cancel()
      extras.push('Ambiguous OS gate')
      step='confirm manual profile change'
      const ios=await importText('version 16.12\nhostname LAB\nlicense udi pid ISR4331/K9 sn REDACTED\ninterface GigabitEthernet0/0/0\n description uplink\n no shutdown\n!\nend\n')
      assert.deepEqual(ios,['iosxe','ISR 4331','16.x'])
      await select('detect-model','ASR-920-24SZ-IM')
      await select('detect-version','17.x')
      await $('confirm-source').click()
      await $('detect-source').waitFor({state:'hidden'})
      assert.equal(await $('sourceModel').inputValue(),'ASR-920-24SZ-IM')
      assert.equal(await $('sourceVersion').inputValue(),'17.x')
      extras.push('Explicit ISR PID and release','Manual override applied')
    }
    assert.deepEqual(errors,[],'Offline browser error '+errors.join(', '))
    return {mode,width,height,colorScheme,channel,version:browser.version(),detected,releaseIdentified,
      profileEdits:true,offline:true,themeSwitch:true,candidateParity:true,auditParity:true,extras}
  }catch(err){
    throw Error(step+' '+err.message)
  }finally{await browser.close()}
}
