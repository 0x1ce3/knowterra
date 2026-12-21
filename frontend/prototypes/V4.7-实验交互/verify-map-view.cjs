// Isolated course copy, never enqueue a lesson or persist progress.
const {chromium} = require('playwright')
const assert = require('node:assert/strict')
const path = require('node:path')
const [, , base, project] = process.argv
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/)
assert.ok(project)

async function run() {
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge'})
  try {
    const page = await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'})
    const errors=[]
    const button=name=>page.getByRole('button',{name,exact:true})
    const shot=async name=>{
      await page.waitForTimeout(360)
      if (process.env.KT_LAB_SHOTS) await page.screenshot({path:path.join(process.env.KT_LAB_SHOTS,name+'.png')})
    }
    const drag=async (dx,dy,button='left')=>{
      await page.mouse.move(1030,618)
      await page.mouse.down({button})
      await page.mouse.move(1030+dx,618+dy,{steps:20})
      await page.mouse.up({button})
    }
    page.setDefaultTimeout(14000)
    page.on('pageerror',e=>errors.push(e.message))
    assert.equal((await (await page.request.get(base+'/api/status')).json()).model_configured,false)
    await page.route('**/*',route=>{
      const r=route.request()
      if (new URL(r.url()).origin===base && r.method()==='GET') return route.continue()
      errors.push(r.method()+' '+new URL(r.url()).pathname)
      return route.abort()
    })
    await page.goto(base+'/?atlas=landscape&project='+encodeURIComponent(project))
    await page.locator('[data-pos] button:visible').first().waitFor()
    const groups=page.locator('.directory section button[aria-expanded]')
    await groups.first().click()
    await shot('chapter')
    const list=page.getByLabel('课程目录',{exact:true}).first()
    const open=page.locator('#show')
    const size=async loc=>{const b=await loc.boundingBox();return Math.round(b.width*b.height)}
    const expanded=await size(page.locator('.directory'))
    await list.evaluate(el=>el.scrollTop=105)
    await drag(5,3)
    assert.ok(await list.isVisible())
    await drag(-535,-18)
    await open.waitFor()
    const compact=await size(open)
    assert.ok(compact<expanded*.12)
    assert.ok(await button('学习路径与跨层传送').isVisible())
    await shot('pan')
    await button('课程目录').click()
    assert.equal(await list.evaluate(el=>el.scrollTop),105)
    await button('固定目录').click()
    await drag(40,-6,'right')
    assert.ok(await list.isVisible())
    await shot('pinned')
    await button('固定目录').click()
    await page.getByLabel('搜索知识点').fill('磁')
    await page.keyboard.press('Escape')
    assert.ok(await list.isVisible())
    await page.keyboard.press('Escape')
    await open.waitFor()
    await button('课程目录').click()
    await page.mouse.move(930,635)
    await page.mouse.wheel(0,132)
    await open.waitFor()
    console.log({expanded,compact,errors})
    assert.deepEqual(errors,[])
  } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
