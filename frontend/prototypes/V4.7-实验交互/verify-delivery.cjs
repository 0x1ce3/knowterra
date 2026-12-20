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
  const errors = [], practice = []
  const shot = async name => {
    if (directory) await page.screenshot({path:path.join(directory, 'workspace-' + name + '.png')})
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
    const button = name => page.getByRole('button',{name,exact:true})
    const tab = name => page.getByRole('tab',{name,exact:true})
    const scroll = page.locator('[data-lesson-scroll]')
    const side = scroll.getByRole('complementary',{ name:'本页图解与示例' })
    const pos = element => element.evaluate(e=>e.scrollTop)
    const setPos = (element,top) => element.evaluate((e,n)=>e.scrollTop=n,top)
    const widthCheck = async () => assert.ok(await scroll.evaluate(e=>e.scrollWidth<=e.clientWidth+1))
    await page.goto(base+'/?atlas=landscape&project=binary-tree-traversal')
    await page.getByLabel('搜索知识点').fill('先序遍历')
    await page.locator('[data-course-node="traversal-pre"]').click()
    await tab('交互实验').click()
    await side.waitFor()
    await page.waitForFunction(()=>document.querySelector('[aria-label="本页图解与示例"] img')?.naturalWidth>0)
    await wait(400)
    await widthCheck()
    await shot('wide')
    const [left, right] = await Promise.all([button('收起图解与示例').boundingBox(),side.boundingBox()])
    assert.ok(right.x > left.x+left.width && right.height < 900)
    // Force both columns to scroll. A test at 0 would miss a lost position.
    await page.setViewportSize({width:1440,height:440})
    await wait(400)
    await setPos(side,113)
    const offset = await pos(side)
    assert.ok(offset>0, 'Evidence fixture must scroll')
    await button('收起图解与示例').click()
    assert.ok(!await side.isVisible())
    await tab('基础讲解').click()
    await tab('交互实验').click()
    assert.ok(!await side.isVisible())
    await button('展开图解与示例').click()
    await wait(250)
    assert.ok(Math.abs(await pos(side)-offset)<2)
    await page.setViewportSize({width:390,height:844})
    await wait(380)
    await widthCheck()
    await button('跳到图解').scrollIntoViewIfNeeded()
    await setPos(scroll,38)
    await wait(100)
    const start = await pos(scroll)
    assert.ok(start>0, 'Body fixture must scroll')
    await button('跳到图解').click()
    await wait(300)
    await widthCheck()
    assert.ok(await pos(scroll)>start+150)
    await shot('narrow')
    await button('返回正文').click()
    assert.ok(Math.abs(await pos(scroll)-start)<3)
    assert.deepEqual(errors,[])
    console.log('Paired evidence, collapse/tab restore, column scroll, mobile jump/back and width OK',offset,start)
  } finally { await browser.close() }
}
verify().catch(e=>{console.error(e);process.exitCode=1})
