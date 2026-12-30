import { chromium } from 'playwright-core'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
const browser=await chromium.launch({channel:process.env.ROUTESHIFT_BROWSER||'chrome',headless:true})
try{
  const context=await browser.newContext({offline:true,acceptDownloads:true})
  const page=await context.newPage()
  page.setDefaultTimeout(4500)
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  page.on('request',r=>{if(/^https?:/.test(r.url())) errors.push('Unexpected network request')})
  mkdirSync('scratch/screens',{recursive:true})
  await page.goto(pathToFileURL(resolve(process.argv[2]||'dist/RouteShift.html')).href)
  await page.locator('#tab-compare').waitFor()
  for(const [width,height] of [[1440,960],[1024,768],[390,844],[320,670]]){
    await page.setViewportSize({width,height})
    for(const tab of ['compare','mapping','warning','summary']){
      await page.locator('#tab-'+tab).click()
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
      if(overflow>1) errors.push({tab,width,overflow})
      if(tab==='compare'||width===1440)await page.screenshot({path:'scratch/screens/'+tab+width+'.png',fullPage:true})
    }
  }
  await page.setViewportSize({width:1440,height:960})
  await page.locator('#examples').selectOption('N01')
  await page.screenshot({path:'scratch/screens/conversion-issues.png',fullPage:true})
  for(const [width,height] of [[1440,960],[1024,768],[390,844],[320,670]]){
    await page.setViewportSize({width,height})
    for(const view of ['compare','warning']){
      await page.locator('#tab-'+view).click()
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
      await page.locator('[data-jump="13"]').first().click()
      assert.ok(await page.locator('#src-lines [data-line="13"][aria-pressed="true"]').isVisible())
    }
  }
  await page.setViewportSize({width:1440,height:960})
  await page.locator('#tab-warning').click()
  await page.screenshot({path:'scratch/screens/blocked.png',fullPage:true})
  await page.locator('#export').click()
  assert(await page.locator('#candidate').isDisabled())
  await page.keyboard.press('Escape')
  const upload=buffer=>page.locator('#file').setInputFiles({name:'test.cfg',mimeType:'text/plain',buffer})
  await upload(Buffer.from([33,13,10,33,13,10,255]))
  await page.locator('#import-error').waitFor()
  assert.match(await page.locator('#import-error').innerText(),/Line 3\..*previous configuration/)
  await page.locator('#paste').click()
  await page.locator('#raw').fill('!\n\n--More--')
  await page.locator('#submit-paste').click()
  assert.match(await page.locator('#dialog-error').innerText(),/Line 3\..*pagination/)
  await page.keyboard.press('Escape')
  const test=['version 17.1','interface GigabitEthernet0/0/1',' ip address 192.0.2.1 255.255.255.0','!',
    ...Array(1001).fill('unrecognized-command QA_MASKED'),'end']
  await upload(Buffer.from(test.join('\r\n')))
  await page.locator('#confirm-source').click()
  await page.locator('#issues [data-issue-page="1"]').waitFor()
  assert.ok(await page.locator('#import-error').isHidden())
  for(const view of ['compare','warning']){
    await page.locator('#tab-'+view).click()
    const jumps=()=>page.locator('[data-jump]').evaluateAll(nodes=>nodes.map(n=>Number(n.dataset.jump)))
    const first=await jumps()
    await page.locator('[data-issue-page="1"]').click()
    assert.deepEqual([...first,...await jumps()],Array.from({length:1001},(_,i)=>i+5))
    await page.locator('[data-jump="1005"]').click()
    assert.ok(await page.locator('#src-lines [data-line="1005"][aria-pressed="true"]').isVisible())
    assert.doesNotMatch(await page.locator('#app').innerText(),/QA_MASKED/)
  }
  await page.locator('#tab-warning').click()
  await page.locator('#filter').fill('line 1004')
  assert.equal(await page.locator('[data-jump]').count(),1)
  await page.locator('[data-jump="1004"]').click()
  assert.ok(await page.locator('#src-lines [data-line="1004"][aria-pressed="true"]').isVisible())
  assert.deepEqual(errors,[])
  console.log('Checked '+browser.version()+' offline at four viewport sizes. No page overflow, outbound requests or page errors.')
}finally{await browser.close()}
