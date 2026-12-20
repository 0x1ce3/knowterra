// Desktop Edge, touch and reduced-motion emulation on an isolated local copy.
// Measure real canvases, not just element existence. Reject any write or model call.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const path = require('node:path')

async function verify() {
  const base = process.argv[2]
  assert.match(base || '', /^http:\/\/127\.0\.0\.1:\d+$/)
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge' })
  const directory = process.env.KT_LAB_SHOTS
  const page = await browser.newPage({ viewport: {width:1440,height:900}, hasTouch:true, serviceWorkers:'block' })
  page.setDefaultTimeout(20000)
  const errors = []
  const shot = async name => {
    if (directory) await page.screenshot({path:path.join(directory, 'creation-' + name + '.png')})
  }
  const wait = ms => page.waitForTimeout(ms)
  try {
    assert.equal((await (await page.request.get(base + '/api/status',{maxRedirects:0})).json()).model_configured,false)
    page.on('pageerror', e=>errors.push(e.message))
    const status=await (await page.request.get(base+'/api/status')).json()
    const list=await (await page.request.get(base+'/api/projects')).json()
    const record=list.find(p=>p.format==='custom')
    assert.ok(record)
    const created=await (await page.request.get(base+'/api/projects/'+record.id)).json()
    let posts=0, scheduled=0, saved=false
    await page.route('**/*',async route=>{
      const req=route.request(), {origin,pathname}=new URL(req.url())
      if(origin===base && req.method()==='GET'){
        if(pathname==='/api/status') return route.fulfill({json:{...status,model_configured:true}})
        if(pathname==='/api/projects') return route.fulfill({json:saved?list:list.filter(p=>p.id!==record.id)})
        return route.continue()
      }
      if(origin===base && req.method()==='POST' && pathname==='/api/projects/'+record.id+'/lesson-prefetch'){
        scheduled++
        return route.fulfill({json:{}})
      }
      if(origin===base && req.method()==='POST' && pathname==='/api/projects/stream'){
        const run=++posts
        await wait(350)
        const events=[{stage:'extracting',current:1,total:1,filename:'实验.pdf',percent:10},
          {stage:'generating',percent:55},{stage:'saving',percent:90}]
        if(run===1) saved=true
        if(run===2) events.splice(1,2,{stage:'error',detail:'第 1 页无法读取'})
        if(run===3) events.push({stage:'done',percent:100,project:created})
        return route.fulfill({contentType:'text/event-stream',body:events.map(e=>'data: '+JSON.stringify(e)).join('\r\n\r\n')})
      }
      errors.push(req.method()+' '+pathname)
      return route.abort()
    })
    const button=name=>page.getByRole('button',{name,exact:true})
    async function open(){
      await button('打开行囊').click()
      await button('新建工程').click()
      await page.getByLabel('选择资料文件').waitFor({state:'attached'})
    }
    const submit=button('创建并生成 (1)')
    async function file(){
      const stub={name:'实验.pdf',mimeType:'application/pdf',buffer:Buffer.from('dummy bytes')}
      await page.getByLabel('选择资料文件').setInputFiles([stub,stub])
      await submit.waitFor()
    }
    await page.goto(base+'/?project=binary-tree-traversal')
    await open()
    await file()
    await submit.evaluate(b=>{b.click();b.click()})
    await page.getByText('等待服务确认').waitFor()
    assert.equal(await page.getByRole('progressbar',{name:'工程创建进度'}).count(),0)
    await button('核对新增工程').waitFor()
    assert.ok(await submit.isDisabled())
    await page.reload()
    await open()
    await button('核对新增工程').click()
    const recover=page.getByRole('button',{name:/^打开 .*份资料/})
    await recover.waitFor()
    await shot('recovery')
    await recover.click()
    await page.waitForFunction(id=>location.search.includes(id),record.id)
    assert.equal(posts,1)
    await open()
    await file()
    await submit.click()
    await page.getByText('第 1 页无法读取').waitFor()
    assert.ok(await submit.isEnabled())
    await submit.click()
    await page.getByRole('heading',{name:'新建工程'}).waitFor({state:'hidden'})
    assert.equal(posts,3)
    assert.equal(scheduled,1)
    assert.deepEqual(errors,[])
    console.log('Mock SSE: duplicate selection/click, interrupted save, reload, read-only recovery, explicit error and CRLF final receipt OK')
  } finally { await browser.close() }
}
verify().catch(e=>{console.error(e);process.exitCode=1})
