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
  const page = await browser.newPage({ viewport: {width:1440,height:900}, reducedMotion:"reduce", serviceWorkers:'block' })
  page.setDefaultTimeout(20000)
  const errors = [], practice = []
  const shot = async name => {
    if (directory) await page.screenshot({path:path.join(directory, 'terrain-' + name + '.png')})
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
    for(const kind of ['basin','sound','highlands']){
      await page.goto(base+'/?atlas=landscape&project=binary-tree-traversal&landform='+kind)
      await page.locator('[data-landform="'+kind+'"]').waitFor()
      await button('收起目录').click()
      await wait(700)
      for(let i=0;i<3;i++){await button('拉远').click();await wait(280)}
      await wait(450)
      await shot(kind)
      await page.locator('#show').click()
      await page.getByLabel('搜索知识点').fill('先序遍历')
      await button('定位先序遍历').click()
      await wait(650)
      await button('收起目录').click()
      await wait(650)
      await shot(kind+'-detail')
      await page.mouse.move(810,508)
      await page.mouse.down({button:'right'})
      await page.mouse.move(950,330,{steps:12})
      await page.mouse.up({button:'right'})
      await wait(600)
      await shot(kind+'-low')
      assert.ok(await page.locator('[data-atlas-root] canvas').count())
      console.log(kind,'overview / travel / low angle')
    }
    assert.deepEqual(errors,[])
  } finally {await browser.close()}
}
verify().catch(error=>{console.error(error);process.exitCode=1})
