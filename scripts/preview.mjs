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
  await page.locator('#tab-warning').click()
  await page.screenshot({path:'scratch/screens/blocked.png',fullPage:true})
  await page.locator('#export').click()
  assert(await page.locator('#candidate').isDisabled())
  assert.deepEqual(errors,[])
  console.log('Checked '+browser.version()+' offline at four viewport sizes. No page overflow, outbound requests or page errors.')
}finally{await browser.close()}
