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
  page.setDefaultTimeout(8000)
  const errors = [], practice = []
  const shot = async name => {
    if (directory) await page.screenshot({path:path.join(directory, 'glass-' + name + '.png')})
  }
  const wait = ms => page.waitForTimeout(ms)
  try {
    assert.equal((await (await page.request.get(base + '/api/status',{maxRedirects:0})).json()).model_configured,false)
    page.on('pageerror', e=>errors.push(e.message))
    await page.route('**/*', route=>{
      const req = route.request(), { origin, pathname } = new URL(req.url())
      if (origin === base) {
        if (req.method() === 'GET') {
          if (/\/practice\/\d+/.test(pathname)) practice.push(pathname)
          return route.continue()
        }
        if (req.method()==='POST' && pathname.endsWith('/progress') && req.postDataJSON().action==='open')
          return route.fulfill({json:{progress:{explored:false,mastered:false,attempts:0}}})
      }
      errors.push(req.method()+' '+pathname)
      return route.abort()
    })
    await page.addInitScript(()=>{
      window.draws = 0
      const draw = CanvasRenderingContext2D.prototype.drawImage
      CanvasRenderingContext2D.prototype.drawImage = function(...args) {
        if(this.canvas.matches('[data-lab-lens], [data-segments] > canvas')) window.draws++
        return draw.apply(this,args)
      }
    })
    const search = page.getByLabel('搜索知识点')
    const tab = name => page.getByRole('tab',{name,exact:true})
    const button = name => page.getByRole('button',{name,exact:true})
    const field = page.locator('.directory-filter')
    const option = name => field.getByRole('radio',{name,exact:true})
    const bar = page.getByRole('tablist',{name:'微课内容'})
    const picker = page.getByRole('combobox',{name:'选择实验或推导'})
    const read = tab('基础讲解'), lab = tab('交互实验'), quiz = tab('测验')
    const step = page.getByRole('slider',{name:'演示进度'})
    const track = step.locator('xpath=ancestor::*[@data-lab-slider]')
    const selected = async el => assert.equal(await el.getAttribute('aria-selected'),'true')
    const center = async el=>{
      const r=await el.boundingBox()
      assert.ok(r)
      return [r.x+r.width/2,r.y+r.height/2]
    }
    const glide = async el=>page.mouse.move(...await center(el),{steps:9})
    const start = async el=>{ await page.mouse.move(...await center(el)); await page.mouse.down() }
    const settle = async host=>{
      await wait(150)
      await page.waitForFunction(el=>!el.hasAttribute('data-glass-moving') && !el.hasAttribute('data-glass-traveling'),await host.elementHandle())
    }
    const startTime=Date.now()
    await page.goto(base+'/?atlas=landscape&project=binary-tree-traversal')
    await search.fill('先序遍历')
    await page.locator('[data-course-node="traversal-pre"]').waitFor()
    const searchable=Date.now()-startTime
    await button('清空搜索').click()
    assert.equal(await search.inputValue(),'')
    assert.ok(await search.evaluate(e=>document.activeElement===e))
    await page.locator('.directory-search[data-glass-ready]').waitFor()
    console.log('Search result / optics ready in ms',searchable,Date.now()-startTime)
    await wait(450)
    await start(option('全部'))
    await glide(option('未读'))
    await wait(260)
    assert.ok(await field.evaluate(e=>e.hasAttribute('data-glass-moving')))
    await shot('directory')
    await page.mouse.up()
    await settle(field)
    assert.equal(await option('未读').getAttribute('aria-checked'),'true')
    await option('全部').click()
    await search.fill('先序遍历')
    await search.press('Escape')
    assert.equal(await search.inputValue(),'')
    await search.fill('先序遍历')
    await page.locator('[data-course-node="traversal-pre"]').click()
    await read.waitFor()
    await wait(600)
    const prior = practice.length
    await start(read)
    await glide(quiz)
    await wait(250)
    assert.ok(await bar.evaluate(e=>e.hasAttribute('data-glass-moving')))
    await selected(read)
    await glide(lab)
    await wait(200)
    await shot('tabs')
    await page.mouse.up()
    await settle(bar)
    await selected(lab)
    assert.equal(practice.length,prior)
    await start(lab)
    await glide(quiz)
    const [x,y] = await center(quiz)
    await page.mouse.move(x,y+110)
    await page.mouse.up()
    await settle(bar)
    await selected(lab)
    assert.equal(practice.length,prior)
    await picker.click()
    await page.getByRole('option',{name:/在 D 返回/}).waitFor()
    await wait(700)
    assert.ok(await page.locator('[data-study-options] > canvas').evaluate(c=>c.width>0 && c.style.width!=='0px'))
    await shot('picker')
    await page.getByRole('option',{name:/在 D 返回/}).click()
    await step.waitFor()
    await page.locator('[data-study-options]').waitFor({state:'detached'})
    await wait(400)
    for (const width of [1440,1366,1280,1536,390]) {
      await page.setViewportSize({width,height:width===390?844:900})
      await wait(350)
      await step.evaluate(e=>e.scrollIntoView({block:'center'}))
      await wait(450)
      const box=await track.boundingBox()
      assert.ok(box.width>=96, 'narrow track: '+box.width)
      assert.ok(await track.locator('canvas').evaluate(c=>{
        const pixels=c.getContext('2d').getImageData(0,0,c.width,c.height).data
        return pixels.some((v,i)=>i%4===3&&v>30)
      }))
      const scroll=page.locator('[data-lesson-scroll]').first()
      const overflow = await scroll.evaluate(e => {
        const right=e.getBoundingClientRect().right
        return {pixels:e.scrollWidth-e.clientWidth,over:[...e.querySelectorAll('*')].filter(x=>x.getBoundingClientRect().right>right+1).map(x=>[x.nodeName,x.getAttribute('data-slot'),x.parentElement?.getAttribute('aria-label'),Math.round(x.getBoundingClientRect().right-right)])}
      })
      assert.ok(overflow.pixels<=1,JSON.stringify(overflow))
      await step.press('Home')
      await page.mouse.move(box.x+8,box.y+20)
      await page.mouse.down()
      await page.mouse.move(box.x+box.width*.12,box.y+20,{steps:7})
      await wait(280)
      assert.equal(await track.getAttribute('data-pressed'),'true')
      if(width===1440||width===390) await shot('scrub-'+width)
      await page.mouse.up()
      assert.equal(await track.getAttribute('data-pressed'),null)
      const changed=Number(await step.getAttribute('aria-valuenow'))
      assert.ok(changed>0)
      await step.press('ArrowLeft')
      assert.equal(Number(await step.getAttribute('aria-valuenow')),changed-1)
      console.log(width,'track',box.width,'px; seek',changed,'keyboard OK')
    }
    await page.setViewportSize({width:1440,height:900})
    await wait(400)
    const saved=await step.getAttribute('aria-valuenow')
    const cdp=await page.context().newCDPSession(page)
    const touch=async (type,el)=>{
      const point=el?await center(el):null
      await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:point?[{x:point[0],y:point[1]}]:[]})
    }
    for (const cancel of [true,false]) {
      await touch('touchStart',lab)
      await touch('touchMove',read)
      await wait(240)
      await touch(cancel?'touchCancel':'touchEnd')
      await settle(bar)
      await selected(cancel?lab:read)
    }
    await read.press('ArrowRight')
    await picker.waitFor()
    await selected(lab)
    assert.equal(await step.getAttribute('aria-valuenow'),saved)
    await page.emulateMedia({ reducedMotion:'reduce' })
    await read.click()
    await lab.click()
    await selected(lab)
    await step.press('Home')
    await step.press('ArrowRight')
    assert.equal(await step.getAttribute('aria-valuenow'),'1')
    await page.mouse.move(5,5)
    await wait(1800)
    const count = await page.evaluate(()=>window.draws)
    await wait(900)
    assert.equal(await page.evaluate(()=>window.draws),count)
    assert.equal(practice.length,prior)
    assert.deepEqual(errors,[])
    console.log('Mouse release/cancel, touch release/cancel, keyboard, state, reduced motion and idle OK. No additional quiz request.')
  } catch(e) {
    console.error(errors)
    await shot('failure').catch(()=>{})
    throw e
  } finally { await browser.close() }
}
verify().catch(e=>{ console.error(e); process.exitCode=1 })
