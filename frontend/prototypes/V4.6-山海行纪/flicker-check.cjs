// node flicker-check.cjs [--base-only | --head-only]
// Each page runs alone, offline, with an empty storage profile. Only inspect
// ready state at animation-frame boundaries. A tinted button can temporarily
// lift/reapply its fill in the SAME task to sample its colour.
const fs = require('node:fs')
const path = require('node:path')
const {pathToFileURL} = require('node:url')
const {createHash} = require('node:crypto')
const assert = require('node:assert/strict')
const {chromium} = require('./browser.cjs')
const html = '知洲 · 山海行纪.html'
const pages = [['official',html,'']]
// Track element identity, not the current DOM slot. A newly mounted pin/card
// needs one successful draw to join the cohort. An unmounted or hidden pin
// cannot flash and does not count. N consecutive missing frames on one host
// are one loss, with the duration and frame count retained in the report.
function installProbe() {
  const seen = new Map(), names = new WeakMap(), stages = []
  let serial = 0, phase, frame = 0
  const label = el => {
    if (!names.has(el)) {
      const type = ['directory','reader','strip-card','head-tools','map-tools','pin','save','close','inspector']
        .find(c => el.classList.contains(c)) || el.getAttribute('aria-label') || el.tagName
      names.set(el, type + '#' + (++serial))
    }
    return names.get(el)
  }
  function sample(now) {
    frame++
    phase.frames++
    const visible = new Set()
    let dropped = false
    for (const el of document.querySelectorAll('[data-glass-host]')) {
      if (el.closest('.waypoint')?.style.visibility === 'hidden') continue
      if (el.hidden || !el.getClientRects().length || getComputedStyle(el).visibility !== 'visible') continue
      visible.add(el)
      const name = label(el)
      const active = seen.get(el)
      if (el.hasAttribute('data-glass-ready')) {
        if (active) active.recoveredMs = Math.round(now - active.start)
        seen.set(el, null)
        phase.readySamples[name] = (phase.readySamples[name] || 0) + 1
      } else if (seen.has(el)) {
        dropped = true
        if (active) active.frames++
        else {
          const loss = {name, start:now, frame, frames:1, color:getComputedStyle(el).backgroundColor}
          phase.losses.push(loss)
          seen.set(el, loss)
        }
      }
    }
    for (const el of seen.keys()) if (!visible.has(el)) seen.delete(el)
    if (dropped) phase.framesWithLoss++
    requestAnimationFrame(sample)
  }
  function start(action) {
    phase = {action, frames:0, framesWithLoss:0, readySamples:{}, losses:[]}
    stages.push(phase)
  }
  start('idle')
  window.probe = {start, stages}
  requestAnimationFrame(sample)
}

async function measure(browser, [variant, file, query]) {
  const input = path.resolve(__dirname, file)
  const viewport = {width:1440, height:900}
  const page = await browser.newPage({viewport, offline:true, reducedMotion:'no-preference'})
  page.setDefaultTimeout(9000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  const wait = ms => page.waitForTimeout(ms)
  try {
    await page.goto(pathToFileURL(input).href + query)
    await page.waitForFunction(() => window.mapStats?.().frame > 6, null, {timeout:60000})
    await page.waitForSelector('.directory[data-glass-ready]')
    await page.waitForSelector('.pin[data-glass-ready]')
    await wait(720)
    await page.evaluate(installProbe)
    await wait(320)
    async function run(action, command, ms=490) {
      await page.evaluate(a => window.probe.start(a), action)
      await command()
      await wait(ms)
    }
    const lens = page.locator('.inspector')
    const toggle = () => page.getByRole('button', {name:'地图放大镜', exact:true}).click()
    const flight = async () => {
      await wait(100)
      await page.waitForFunction(() => !window.mapStats().flying)
    }
    await run('open-lens', toggle)
    await run('drag-lens', async () => {
      const b = await lens.boundingBox()
      const x = b.x + b.width/2, y = b.y + b.height/2
      await page.mouse.move(x,y)
      await page.mouse.down()
      await wait(110)
      await page.mouse.move(x-135,y+98,{steps:15})
      await wait(110)
      await page.mouse.up()
      assert.ok(Math.abs((await lens.boundingBox()).x - b.x) > 60, 'Lens has not moved')
    })
    await run('close-lens', toggle)
    assert.equal(await lens.count(), 0)
    await run('flight', async () => {
      await page.locator('.topic').getByText('二叉树遍历', {exact:true}).click()
      await page.waitForSelector('.reader[data-glass-ready]')
      await flight()
    })
    await run('experiment', () => page.getByText('下一步', {exact:true}).click())
    assert.match(await page.locator('.experiment').innerText(), /2\s*\/\s*6/)
    await run('read', () => page.getByText('标记已读', {exact:true}).click())
    await run('lens-with-reader', async () => {
      await toggle()
      await page.waitForSelector('.inspector[data-glass-ready]')
    })
    await run('close-with-reader', toggle)
    await run('zoom', async () => {
      const readZoom = () => page.evaluate(() => window.mapStats().z)
      const before = await readZoom()
      await page.getByTitle('缩小', {exact:true}).click()
      await wait(200)
      assert.ok(await readZoom() < before, 'Zoom unchanged')
    }, 1350)
    await run('return', async () => {
      await page.getByTitle('关闭知识点').click()
      await flight()
    })
    assert.equal(await page.locator('.reader').count(), 0)
    const stages = await page.evaluate(() => window.probe.stages)
    const sum = fn => stages.reduce((n,s) => n+fn(s),0)
    const summary = {frames:sum(s => s.frames), framesWithLoss:sum(s => s.framesWithLoss), losses:sum(s => s.losses.length)}
    const result = {variant, file, query, sha256:createHash('sha256').update(fs.readFileSync(input)).digest('hex'),
      browser:browser.version(), viewport, definition:'rAF ready to fallback transitions per continuous visible host, no first mounts', summary, stages, errors}
    fs.mkdirSync(path.join(__dirname, 'screens'), {recursive:true})
    fs.writeFileSync(path.join(__dirname, 'screens', 'flicker-'+variant+'.json'), JSON.stringify(result,null,2)+'\n')
    console.log(variant, summary, stages.filter(s => s.losses.length).map(s => s.action+'='+s.losses.length).join(' '))
    assert.deepEqual(errors,[])
    const requireReady = (stage, name) => {
      const samples = stages.find(s => s.action===stage).readySamples
      assert.ok(Object.entries(samples).some(([k,n]) => k.startsWith(name+'#') && n>=2), stage+' missing '+name)
    }
    for (const type of ['head-tools','map-tools','directory','pin']) requireReady('idle',type)
    for (const type of ['directory','reader','save','close']) requireReady('read',type)
    requireReady('drag-lens','inspector')
    requireReady('lens-with-reader','inspector')
    if (variant === 'baseline') assert.ok(summary.losses>0, 'Control did not reproduce flickering')
    else assert.equal(summary.losses,0,variant+' lost readiness')
  } finally { await page.close() }
}

;(async () => {
  const browser = await chromium.launch({channel:'msedge', args:['--enable-gpu']})
  try {
    for (const entry of pages) {
      if (process.argv.includes('--base-only') && entry[0]!=='baseline') continue
      if (process.argv.includes('--head-only') && entry[0]==='baseline') continue
      await measure(browser,entry)
    }
  } finally { await browser.close() }
})().catch(e => { console.error(e); process.exitCode=1 })
