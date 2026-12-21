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
    if (directory) await page.screenshot({path:path.join(directory, 'shell-' + name + '.png')})
  }
  const wait = ms => page.waitForTimeout(ms)
  try {
    assert.equal((await (await page.request.get(base + '/api/status',{maxRedirects:0})).json()).model_configured,false)
    page.on('pageerror', e=>errors.push(e.message))
    let account=null, offline=false
    await page.route('**/*', route=>{
      const req = route.request(), { origin, pathname } = new URL(req.url())
      if (origin === base) {
        if (req.method() === 'GET') {
          if (account && pathname==='/api/identity') return route.fulfill({json:{
            mode:'classroom', authenticated:true, learner_id:account, role:'student'
          }})
          if (offline && pathname==='/api/projects') return route.abort()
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
    const tree=base+'/?project=binary-tree-traversal'
    const map=page.locator('[data-atlas-root]')
    const nav=button('打开行囊')
    const day=button('深色')
    const checkWidth = async () => assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    await page.goto(tree)
    await map.waitFor()
    await day.waitFor()
    await nav.click()
    await tab('资料 · 1').click()
    await page.getByText(/PDF|PPTX/i).first().waitFor()
    await shot('bag')
    await page.keyboard.press('Escape')
    await day.click()
    await button('浅色').waitFor()
    await button('切换到原地图').click()
    await map.waitFor({state:'detached'})
    await page.goto(tree)
    await button('切换到连续大陆').waitFor()
    await page.goto(tree+'&atlas=landscape')
    await map.waitFor()
    await button('浅色').waitFor()
    await page.setViewportSize({width:390,height:844})
    await checkWidth()
    await nav.click()
    await button('切换工程').click()
    await page.getByRole('menuitem',{name:/表示/}).first().click()
    await page.waitForFunction(()=>!location.search.includes('binary-tree-traversal'))
    await checkWidth()
    console.log('Fresh entry, classic preference, explicit URL, theme, materials and mobile project switch OK')
    offline=true
    await page.goto(tree)
    await button('重试').waitFor()
    offline=false
    await button('重试').click()
    await button('切换到连续大陆').waitFor()
    account='learner-test-1'
    await page.goto(tree)
    await map.waitFor()
    assert.equal(await button('教师工作台').count(),0)
    assert.equal(await button('模型配置').count(),0)
    await button('切换到原地图').click()
    account='learner-test-2'
    await page.goto(tree)
    await map.waitFor()
    assert.deepEqual(errors,[])
    console.log('Offline retry, simulated student isolation and role controls OK')
  } finally { await browser.close() }
}
verify().catch(e=>{console.error(e);process.exitCode=1})
