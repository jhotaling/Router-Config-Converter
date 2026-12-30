// Exercise the selectors and confirmation gates in the actual offline bundle.
// The independent matrix reader checks the contents of the exported commands.
import { chromium } from 'playwright-core'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { cases } from '../qa/conversion/cases.mjs'
import { axis } from '../qa/matrix/common.mjs'

const browser=await chromium.launch({channel:process.env.ROUTESHIFT_BROWSER||'chrome',headless:true})
try{
  const page=await browser.newPage({offline:true})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('Outbound request')})
  await page.goto(pathToFileURL(resolve(process.argv[2]||'dist/RouteShift.html')).href)
  page.setDefaultTimeout(6000)
  const unique=new Set()
  for(const source of axis){
    const input=cases.find(c=>c.kind==='complex'&&c.src===source.os).input
    await page.locator('#file').setInputFiles({name:'edge.txt',mimeType:'text/plain',buffer:Buffer.from(input)})
    for(const [id,key] of [['source','os'],['model','model'],['version','release']]){
      await page.locator('#detect-'+id).selectOption(source[key])
    }
    await page.locator('#confirm-source').click()
    const results=await page.evaluate(({source,targets})=>{
      const byId=id=>document.getElementById(id)
      const select=(id,value)=>{
        const el=byId(id)
        if(el.value===value)return
        el.value=value
        if(el.value!==value)throw new Error('Menu missing '+id+' '+value)
        el.dispatchEvent(new Event('change',{bubbles:true}))
      }
      return targets.map(target=>{
        select('target',target.os)
        select('targetModel',target.model)
        select('targetVersion',target.release)
        const key=JSON.stringify([source,target])
        for(const [side,expected] of [['source',source],['target',target]]){
          if(byId(side).value!==expected.os||byId(side+'Model').value!==expected.model||byId(side+'Version').value!==expected.release)
            throw new Error('Profile selection changed for '+key)
        }
        if(!byId('copy').disabled||byId('status').innerText.trim().toLowerCase()!=='needs review')
          throw new Error('Incorrect export state before mapping review for '+key)
        byId('tab-mapping').click()
        byId('confirm').click()
        if(!byId('copy')||byId('copy').disabled||!byId('dst-lines').innerText.includes('192.0.2.2'))
          throw new Error('Candidate did not preserve the expected next hop for '+key)
        return key
      })
    },{source,targets:axis})
    for(const key of results)unique.add(key)
  }
  assert.equal(unique.size,400)
  assert.deepEqual(errors,[])
  console.log('Verified all '+unique.size+' profile pairs through the browser, including mapping approval and candidate output.')
}finally{await browser.close()}
