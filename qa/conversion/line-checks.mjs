// Run from the RouteShift folder: node qa/conversion/line-checks.mjs
// No engine or UI implementation imports. Checks read the built CLI and app only.
import { chromium } from 'playwright-core'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, writeFileSync, readdirSync, realpathSync, rmdirSync, unlinkSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

const qa = fileURLToPath(new URL('.', import.meta.url))
const root = resolve(qa, '../..')
const dist = resolve(process.env.ROUTESHIFT_DIST ?? join(root, 'dist'))
const text = f => readFileSync(f,'utf8')
const manifest = JSON.parse(text(join(dist,'manifest.json')))
const hash = value => createHash('sha256').update(value).digest('hex')
function identify() {
  for (const f of ['RouteShift.html','routeshift.mjs']) {
    assert.equal(hash(readFileSync(join(dist,f))),manifest.hashes[f],'Build changed. Retest stable artifacts.')
  }
  assert.equal(hash(JSON.stringify(manifest.hashes)),manifest.buildId)
}
identify()
const caseFile = name => text(join(root, 'test-pack',name))
const base = caseFile('examples/C01-asr920-bgp-acl.cfg')
const rows = Array(289).fill('!')
rows[0]='hostname QA-EDGE'
rows[1]='interface GigabitEthernet0/0/1'
rows[2]=' ip address 192.0.2.1 255.255.255.252'
rows[3]=' no shutdown'
rows[4]=''
rows[6]='ip lookup-undocumented QA_HIDDEN_A'
rows[213]='username placeholder secret 0 QA_HIDDEN_B'
rows[265]='ip lookup-undocumented QA_HIDDEN_C'
rows[285]='ip lookup-undocumented QA_HIDDEN_D'
rows[288]='end'
const hidden = /QA_HIDDEN_[ABCD]/
const onePort = {'GigabitEthernet0/0/1':'Ethernet1'}
const edgePorts = {...onePort,'GigabitEthernet0/0/2':'Ethernet2'}
const samples = [
  {id:'crlf', input:'\uFEFF'+rows.join('\r\n')+'\r\n', map:onePort, blocked:true, primary:[7,214,266,286]},
  {id:'repair',input:rows.map((s,i)=>[7,214,266,286].includes(i+1)?'!':s).join('\r\n')+'\r\n', map:onePort, primary:[]},
  {id:'N01', input:caseFile('examples/N01-asr920-qinq.cfg'), map:{'GigabitEthernet0/0/3':'Ethernet3'}, blocked:true, primary:[7,8,9,10,12,13,14,15]},
  {id:'L02', input:caseFile('public-lab/L02-ios-border.cfg'), os:'ios', blocked:true, primary:[18,20,38,47,48,49,50,52],
    map:{'GigabitEthernet0/0':'Ethernet1','GigabitEthernet1/0':'Ethernet2','GigabitEthernet2/0':'Ethernet3','Ethernet0/0':'Ethernet4'}},
  {id:'omission',input:base.replace('router bgp 65010','router bgp 65010\n bgp log-neighbor-changes'), map:edgePorts, primary:[32]},
  {id:'corrected',input:base, map:edgePorts, primary:[]}
]
const expectedStatus = c => c.blocked?'blocked':'candidate ready for lab'
const sorted = xs=>[...new Set(xs)].sort((a,b)=>a-b)
const safe = value=>assert.ok(!hidden.test(value),'Protected marker visible')
const scratch=mkdtempSync(join(qa,'.line-checks-'))
const inputFile=join(scratch,'input.cfg'),mapFile=join(scratch,'ports.json'),out=join(scratch,'out')
const scope=realpathSync(qa)+sep+'.line-checks-'
const failures=[]
const summary=[]
async function check(name,fn){
  try{ await fn() }
  catch(err){failures.push(name+' — '+String(err.message).replace(/QA_HIDDEN_[ABCD]/g,'[hidden]').slice(0,240))}
}
function unpack(value){
  const numbers=[]
  for(const term of value.split(',')){
    const [,a,b]=term.trim().match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/)??[]
    if(!a||Number(b??a)-Number(a)>30000)continue
    for(let n=Number(a);n<=Number(b??a);n++)numbers.push(n)
  }
  return sorted(numbers)
}
function consoleLines(log){
  return sorted([...log.matchAll(/\bsource lines?\s*:?\s*([0-9,\s–-]+)/gi)].flatMap(m=>unpack(m[1])))
}
function reportLines(markdown){
  const result=[]
  let index=-1
  for(const row of markdown.split(/\r?\n/)){
    if(!row.startsWith('|')) {index=-1;continue}
    const cells=row.slice(1).split('|').map(v=>v.trim())
    const head=cells.findIndex(v=>/^Source lines?$/i.test(v))
    if(head!==-1)index=head
    else if(index!==-1)result.push(...unpack(cells[index]??''))
  }
  return sorted(result)
}
function includesNumbers(label,actual,want){
  const missing=want.filter(n=>!actual.includes(n))
  assert.equal(missing.length,0,label+' missing '+missing.join(', '))
}
function runCLI(c){
  writeFileSync(inputFile,c.input)
  writeFileSync(mapFile,JSON.stringify(c.map))
  const child=spawnSync(process.execPath,[join(dist,'routeshift.mjs'),'--input',inputFile,'--source',c.os??'iosxe','--target','eos',
    '--map',mapFile,'--confirm','--out',out],{cwd:root,encoding:'utf8',windowsHide:true,timeout:15000})
  if(child.error)throw child.error
  const log=child.stdout+'\n'+child.stderr
  safe(log)
  assert.equal(child.status,c.blocked?3:0,'CLI exit status')
  const files=Object.fromEntries(readdirSync(out).map(name=>[name,text(join(out,name))]))
  for(const data of Object.values(files))safe(data)
  assert.equal('candidate.cfg' in files,!c.blocked,'Candidate gating or stale output')
  const audit=JSON.parse(files['audit.json'])
  assert.equal(audit.status,expectedStatus(c))
  const lineCount=c.input.replace(/\r?\n$/,'').split(/\r?\n/).length
  assert.equal(audit.statements.length,lineCount,'Source span count changed')
  assert(audit.statements.every((s,i)=>s.line===i+1),'Source indexes shifted')
  const problems=audit.findings.filter(f=>['error','warning'].includes(f.severity))
  const lines=sorted(problems.flatMap(f=>f.lines))
  const labels=problems.map(f=>[f.code,f.lines])
  return {lines,labels,audit,log,report:files['report.md'],auditHash:hash(files['audit.json'])}
}

const browserChannel=process.env.ROUTESHIFT_BROWSER||'chrome'
let browser
try{
  browser=await chromium.launch({channel:browserChannel,headless:true})
  const ctx=await browser.newContext({offline:true,acceptDownloads:true,viewport:{width:1440,height:960}})
  ctx.setDefaultTimeout(4500)
  const errors=[]
  await ctx.route(/^https?:/i,async r=>{errors.push('Outbound request');await r.abort()})
  const page=await ctx.newPage()
  page.on('pageerror',e=>errors.push(e.message))
  const $=selector=>page.locator(selector)
  await page.goto(pathToFileURL(join(dist,'RouteShift.html')).href)
  const select=async(id,value)=>{if(await $(id).inputValue()!==value)await $(id).selectOption(value)}
  async function load(c){
    const file=c.id+'.cfg'
    await $('#file').setInputFiles({name:file,mimeType:'text/plain',buffer:Buffer.from(c.input)})
    await $('#confirm-source').waitFor()
    await select('#detect-source',c.os??'iosxe')
    await $('#confirm-source').click()
    await $('#panel').getByText(file,{exact:true}).waitFor()
    await select('#source',c.os??'iosxe')
    await select('#target','eos')
    await $('#tab-mapping').click()
    await $('#map-file').setInputFiles({name:'map.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(c.map))})
    await page.waitForFunction(map=>Object.entries(map).every(([key,val])=>[...document.querySelectorAll('input[data-source]')].some(el=>el.dataset.source===key && el.value===val)),c.map)
    await $('#confirm').click()
    await $('#tab-compare').click()
    assert.equal((await $('#status').textContent()).trim().toLowerCase(),expectedStatus(c))
    safe(await $('#app').innerText())
    assert.equal(await $('#copy').isDisabled(),!!c.blocked,'Incorrect copy state')
  }
  async function auditDownload(c,cli){
    await $('#export').click()
    try{
      assert.equal(await $('#candidate').isDisabled(),!!c.blocked,'Incorrect export state')
      const [download]=await Promise.all([page.waitForEvent('download'),$('#audit').click()])
      const data=readFileSync(await download.path())
      await download.delete()
      safe(data.toString())
      assert.equal(hash(data),cli.auditHash,'Browser and CLI audits differ')
    } finally {await page.keyboard.press('Escape')}
  }
  async function navigation(view,c,want){
    const panel=view==='compare'?'#issues':'#findings'
    const tab='#tab-'+view
    await $(tab).click()
    const jumps=$(panel+' [data-jump]')
    const found=sorted(await jumps.evaluateAll(els=>els.map(el=>Number(el.dataset.jump))))
    safe(await $('#panel').innerText())
    if(!c.primary.length){
      assert.deepEqual(found,[],'Stale jumps after correction')
      return 0
    }
    includesNumbers(panel,found,want)
    for(const n of want){
      if(!await $(panel).count())await $(tab).click()
      const jump=$(panel+' [data-jump="'+n+'"]').first()
      if(!(await jump.isVisible())){
        const details=jump.locator('xpath=ancestor::details[1]')
        if(await details.count())await details.locator('summary').click()
      }
      const title=[await jump.innerText(),await jump.getAttribute('aria-label'),await jump.getAttribute('title')].join(' ')
      assert.ok(new RegExp('\\b'+n+'\\b').test(title),panel+' has no readable label for '+n)
      await jump.click()
      const source=$('#src-lines .line[data-line="'+n+'"]')
      assert.equal(await source.count(),1,view+' did not reveal source '+n)
      assert.equal(await source.getAttribute('aria-pressed'),'true','Missing selection at '+n)
      const visible=await source.evaluate(el=>{
        const rect=el.getBoundingClientRect(), box=el.closest('#src-lines').getBoundingClientRect()
        return rect.bottom>Math.max(0,box.top) && rect.top<Math.min(innerHeight,box.bottom)
      })
      assert.ok(visible,'Selected line outside the visible source pane at '+n)
      safe(await $('#panel').innerText())
      if(view==='warning')await $(tab).click()
    }
    return want.length
  }
  for(const c of samples) {
    const rec={id:c.id,status:expectedStatus(c),sourceHash:hash(c.input)}
    summary.push(rec)
    let cli
    await check(c.id+' CLI',async()=>{cli=runCLI(c);rec.diagnostics=cli.labels})
    if(!cli)continue
    const want=sorted([...c.primary,...cli.lines])
    await check(c.id+' audit',async()=>{
      includesNumbers('Audit',cli.lines,c.primary)
      if(c.id==='crlf'||!c.primary.length)assert.deepEqual(cli.lines,c.primary,'Extra lines reported')
      if(c.id==='N01'||c.id==='L02'){
        const code=c.id==='N01'?'QINQ_UNVERIFIED':'MEDIA_MISMATCH'
        const expected=c.id==='N01'?[8,13]:[18]
        rec.primarySources=sorted(cli.audit.findings.filter(f=>f.code===code).map(f=>f.primaryLine))
        assert.deepEqual(rec.primarySources,expected,'Main references should identify the actual setting')
      }
      if(c.id==='omission'||c.id==='L02'){
        const n=c.id==='omission'?32:38
        assert.equal(cli.audit.statements[n-1].status,'intentionally omitted')
        assert(cli.audit.findings.some(f=>f.lines.includes(n)&&/log|omi[ts]/i.test(f.code+' '+f.message)),'Missing omitted setting notice')
      }
    })
    await check(c.id+' CLI console',async()=>includesNumbers('CLI',consoleLines(cli.log),want))
    await check(c.id+' Markdown',async()=>includesNumbers('Report',reportLines(cli.report),want))
    let loaded=false
    await check(c.id+' browser import',async()=>{await load(c);loaded=true})
    if(!loaded)continue
    await check(c.id+' browser exports',async()=>{await auditDownload(c,cli);rec.auditParity=true})
    await check(c.id+' Translation',async()=>{rec.translationJumps=await navigation('compare',c,want)})
    await check(c.id+' Findings',async()=>{rec.findingJumps=await navigation('warning',c,want)})
  }
  await check('Offline browser',async()=>{assert.deepEqual(errors,[])})
  await ctx.close()
  identify()
  console.log(JSON.stringify({buildId:manifest.buildId,browser:browserChannel,version:browser.version(),cases:summary,failures},null,2))
  if(failures.length)process.exitCode=1
} finally {
  if(browser)await browser.close()
  if(realpathSync(scratch).startsWith(scope)){
    for(const d of [out,scratch])if(existsSync(d)){
      for(const f of readdirSync(d))unlinkSync(join(d,f))
      rmdirSync(d)
    }
  }
}
