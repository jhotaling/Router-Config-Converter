import { chromium } from 'playwright-core'
import { pathToFileURL } from 'node:url'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

export async function browserQA({html,selected,records,snapshots,digest,clean,selectProfiles}) {
  const browser=await chromium.launch({channel:process.env.ROUTESHIFT_BROWSER||'chrome',headless:true})
  const context=await browser.newContext({acceptDownloads:true,viewport:{width:1440,height:1000},offline:true})
  const requested=[], errors=[]
  await context.route(/^https?:/i,async route=>{ requested.push('Blocked HTTP request');await route.abort() })
  let page
  context.setDefaultTimeout(8000)
  const loc=id=>page.locator('#'+id)
  const select=async(id,value)=>{
    if((await loc(id).inputValue())!==value)await loc(id).selectOption(value)
    assert.equal(await loc(id).inputValue(),value)
  }
  async function download(id){
    const [download]=await Promise.all([page.waitForEvent('download'),loc(id).click()])
    const content=await readFile(await download.path())
    await download.delete()
    assert(!content.toString().includes('FAKE_MARKER_T11'),'Secret marker in browser download')
    return content
  }
  async function configure(entry) {
    await page.goto(pathToFileURL(html).href)
    await loc('file').setInputFiles({name:entry.id+'.cfg',mimeType:'text/plain',buffer:Buffer.from(entry.input)})
    const {source,target}=selectProfiles(entry)
    await loc('confirm-source').waitFor()
    await select('detect-source',entry.src)
    await select('detect-model',source[0])
    await select('detect-version',source[1])
    await loc('confirm-source').click()
    await loc('notice').filter({hasText:/Review the profiles/}).waitFor({state:'visible'})
    await select('source',entry.src)
    await select('target',entry.dst)
    await select('sourceModel',source[0])
    await select('sourceVersion',source[1])
    await select('targetModel',target[0])
    await select('targetVersion',target[1])
    await loc('tab-mapping').click()
    await loc('map-file').setInputFiles({name:'ports.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(entry.map))})
    await page.waitForFunction(expected=>Object.entries(expected).every(([key,want])=>[...document.querySelectorAll('[data-source]')].some(el=>el.dataset.source===key && el.value===want)),entry.map)
    if(await loc('confirm').isEnabled())await loc('confirm').click()
  }
  const eligible=selected.filter(e=>['holdout','starter'].includes(e.kind) || ['marker-known','marker-unknown','iosxe-eos-conflict'].includes(e.id))
  try{
    for(const entry of eligible){
      page=await context.newPage()
      page.on('pageerror',e=>errors.push(clean(e.message)))
      const r={id:'ui-'+entry.id,expected:'Same status and candidate bytes as CLI',sourceCase:entry.id}
      records.push(r)
      try{
        const target=records.find(t=>t.id===entry.id)
        assert(target?.status,'CLI status unavailable')
        await configure(entry)
        r.observed=(await loc('status').textContent()).trim().toLowerCase()
        assert.equal(r.observed,target.status)
        assert(!(await page.locator('body').innerText()).includes('FAKE_MARKER_T11'),'Marker visible in preview')
        await loc('export').click()
        if(target.status==='candidate ready for lab'){
          const bytes=await download('candidate')
          r.sha256=digest(bytes)
          assert.equal(r.sha256,digest(snapshots.get(entry.id)),'UI and CLI candidate bytes differ')
        } else {
          assert(await loc('candidate').isDisabled(),'Blocked candidate download remained enabled')
        }
        r.auditDigest=digest(await download('audit'))
        assert.equal(r.auditDigest,target.exportHashes['audit.json'],'UI and CLI audit differ')
        if(entry.id==='S01'){
          await page.keyboard.press('Escape')
          await loc('paste').click()
          await loc('raw').fill('hostname discarded-preview')
          await loc('cancel').click()
          assert.equal((await loc('status').textContent()).trim().toLowerCase(),target.status,'Cancel changed status')
          await loc('export').click()
          assert.equal(digest(await download('candidate')),r.sha256,'Cancel changed the exported candidate')
          await page.keyboard.press('Escape')
          await loc('tab-mapping').click()
          const spare=page.locator('[data-source="GigabitEthernet0/0/2"]')
          await spare.fill('Ethernet1')
          await spare.press('Tab')
          assert.notEqual((await loc('status').textContent()).trim().toLowerCase(),target.status,'Stale result after conflicting edit')
          await loc('export').click()
          assert(await loc('candidate').isDisabled(),'Stale download after conflicting edit')
          r.cancellationAndStaleExport='pass'
        }
        r.verdict='pass'
      }catch(e){r.verdict='fail';r.problem=clean(e.message)}
      await page.close()
      console.log(r.id,r.verdict,r.problem||r.observed)
      if(records.filter(t=>t.id.startsWith('ui-')&&t.verdict==='fail').length>=3)break
    }
    assert.equal(requested.length,0,'External request attempt')
    assert.deepEqual(errors,[])
    return {channel:process.env.ROUTESHIFT_BROWSER||'chrome',version:browser.version(),requested,errors,offline:true,casesRequested:eligible.length}
  } finally {
    await context.close();await browser.close()
  }
}
