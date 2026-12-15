// UI-9.3 offline browser checks. Run against the local fixture DB only, after
// accept_world.py and the production build. Use Playwright on NODE_PATH.
// node scripts/accept_world_browser.cjs <output directory> [localhost port]
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const dir = process.argv[2]
const origin = 'http://127.0.0.1:' + Number(process.argv[3] || 8773)
const report = JSON.parse(fs.readFileSync(path.join(dir, 'report.json')))
assert.equal(report.mode, 'offline-fixture')

// world-view reports renderer.info.render.frame only after renderer.render().
function profile(host) {
  return host.evaluate(element => new Promise(resolve => {
    const start = performance.now()
    const first = Number(element.dataset.frames)
    let frame = first
    const times = []
    const resolutions = new Set()
    const models = new Set()
    const observer = new MutationObserver(() => {
      const data = element.dataset
      if (+data.frames === frame) return
      frame = +data.frames
      times.push(performance.now())
      // The sky is a separate, lower-resolution 2D canvas.
      const canvas = element.querySelector('canvas[data-world-renderer=webgl]') ||
        element.querySelector('canvas[style*=relative]') || element.querySelector('canvas:only-of-type')
      resolutions.add(canvas.width + 'x' + canvas.height)
      models.add([data.coasts, data.habitats, data.wonders].join('|'))
    })
    observer.observe(element, { attributes: true, attributeFilter: ['data-frames'] })
    setTimeout(() => {
      observer.disconnect()
      const gaps = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b)
      const data = element.dataset
      const [geometry, textures, triangles] = data.resources.split('/').map(Number)
      resolve({
        fps: Number(((frame - first) * 1000 / (performance.now() - start)).toFixed(1)),
        p95_ms: gaps[Math.ceil(gaps.length * .95) - 1], max_ms: gaps.at(-1),
        over33_ms: gaps.filter(g => g > 100 / 3).length,
        resolutions: [...resolutions], models: [...models], draws: +data.draws,
        geometry, textures, triangles,
      })
    }, 3000)
  }))
}

async function run(page, name, result) {
  const item = report.cases[name]
  const endpoint = origin + '/api/projects/' + item.project_id
  const response = await page.request.get(endpoint)
  assert.ok(response.ok())
  const project = await response.json()
  assert.ok(project.title.startsWith('离线验证 · '))
  const host = page.locator('[data-phase=ready][data-frames]').first()
  const world = page.locator('[data-sectors]').first()
  const button = label => page.getByRole('button', { name: label, exact: true }).first()
  const shot = label => page.screenshot({ path: path.join(dir, name + '-' + label + '.png') })
  const check = async () => {
    await host.waitFor()
    assert.equal(await world.getAttribute('data-missing-sites'), '0')
    assert.equal(await page.locator('[data-world]').first().getAttribute('data-fallback-count'), '0')
  }
  await page.goto(origin + '/?project=' + item.project_id, { waitUntil: 'domcontentloaded' })
  await host.waitFor({ timeout: 20000 })
  await button('学习路径与跨层传送').click({ trial: true })
  result.ready_ms = Math.round(await page.evaluate(() => performance.now()))
  await page.waitForTimeout(1000)
  await check()
  await shot('root')
  result.idle = await profile(host)
  assert.ok(result.idle.fps > 0)
  if (name === 'slides') {
    await page.mouse.move(680, 460)
    await page.mouse.down({ button: 'right' })
    const drag = profile(host)
    const start = Date.now()
    while (Date.now() - start < 3050) {
      const t = (Date.now() - start) * .002
      await page.mouse.move(680 + 200 * Math.sin(t), 460 + 22 * Math.cos(t))
      await page.waitForTimeout(12)
    }
    await page.mouse.up({ button: 'right' })
    result.drag = await drag
    result.release = await profile(host)
    for (const mode of [result.drag, result.release]) {
      assert.deepEqual(mode.resolutions, result.idle.resolutions)
      assert.deepEqual(mode.models, result.idle.models)
    }
    const count = Number(await world.getAttribute('data-sectors'))
    const nav = page.getByRole('navigation', { name: '群岛航线' })
    const continents = project.exploration_map.children
    assert.equal(count, 2)
    assert.equal(continents.length, 6)
    assert.equal(await nav.isVisible(), true)
    for (const child of continents) assert.ok((await nav.innerText()).includes(child.title))
    result.sectors = []
    for (let i = 1; i <= count; ++i) {
      if (i > 1) {
        await button('下一分区').click()
        await page.locator('[data-sector="' + i + '"]').waitFor()
        await page.waitForTimeout(900)
      }
      await check()
      const ids = await page.locator('[data-site]').evaluateAll(nodes => nodes.map(n => n.dataset.site))
      result.sectors.push(ids)
      await shot('zone' + i)
    }
    const expected = project.exploration_map.children.map(child => 'map:' + child.id)
    assert.deepEqual(result.sectors.flat().sort(), expected.sort())
    assert.deepEqual(result.sectors.map(group => group.length), [3,3])
    await nav.getByRole('button', { name: /^群岛 1，/ }).press('Enter')
    await page.locator('[data-sector="1"]').waitFor()
    await check()
    await page.waitForTimeout(950)
    const tree = continents.find(c => c.title === '树')
    const treeLabel = page.locator('[data-site="map:' + tree.id + '"]')
    // Start from the original pose in case the orbit test moved a label off screen.
    await page.reload({ waitUntil: 'domcontentloaded' })
    await check()
    await treeLabel.click()
    await button('返回上层地图').waitFor()
    await check()
    await page.waitForTimeout(1300)
    result.treeBranches = await page.locator('[data-site]').evaluateAll(nodes => nodes.map(n => n.dataset.site))
    assert.deepEqual(result.treeBranches, tree.children.map(child => 'map:' + child.id))
    assert.equal(await nav.count(), 0)
    await shot('tree')
    await button('返回上层地图').click()
    await nav.waitFor()
    await check()
    await page.waitForTimeout(1000)
    await nav.getByRole('button', { name: /^群岛 2，/ }).click()
    await page.locator('[data-sector="2"]').waitFor()
    await check()
    await page.waitForTimeout(900)
  } else if (name === 'first8') {
    assert.equal(await world.getAttribute('data-sectors'), '1')
    assert.equal(await page.getByRole('navigation', { name: '群岛航线' }).count(), 0)
  }

  async function jump(title, id, capture) {
    await button('学习路径与跨层传送').click()
    await page.getByRole('searchbox').fill(title)
    if (capture) {
      await page.waitForTimeout(400)
      await shot('path')
    }
    const start = Date.now()
    await page.getByRole('button', { name: /传送至 / }).filter({ hasText: title }).first().click()
    await page.locator('[data-site="' + id + '"][data-located=true]').waitFor()
    const located = Date.now() - start
    await check()
    await page.waitForTimeout(450)
    return { id, located_ms: located, resources: await host.getAttribute('data-resources') }
  }
  result.first = await jump(item.first, item.node_id, true)
  result.layer = await profile(host)
  await shot('located')
  await button('打开微课').click()
  await page.getByRole('tab', { name: '测验' }).waitFor()
  await page.waitForTimeout(500)
  await shot('lesson')
  await page.getByRole('tab', { name: '测验' }).click()
  await page.getByRole('radio').first().waitFor()
  if (await button('重做本组').count()) await button('重做本组').click()
  await page.getByRole('radio').first().click()
  const submission = page.waitForResponse(r =>
    r.url().includes('/nodes/' + item.node_id + '/practice/0') && r.request().method() === 'POST')
  await button('提交这组测验').click()
  result.correct = (await (await submission).json()).result[0].correct
  assert.equal(result.correct, true)
  await page.waitForTimeout(500)
  await shot('quiz')
  await page.getByRole('tab', { name: '基础讲解' }).click()
  // A portalled sheet can close while the inline lesson is still open.
  await button('打开行囊').click()
  await button('收起行囊').click()
  await button('收起行囊').waitFor({ state: 'hidden' })
  await button('返回地图').click()
  await page.getByRole('tab', { name: '测验' }).waitFor({ state: 'hidden' })
  await check()
  await page.waitForTimeout(700)
  await shot('back')
  // Check navigation in place. Reloading first would reset a stuck camera.
  const layer = await host.getAttribute('data-rendered-map')
  await button('本层目录').click()
  await page.locator('[aria-label="本层目录"]').getByRole('button', { name: item.first }).first().click()
  await button('关闭文档').click()
  await button('返回上层地图').click()
  await page.waitForFunction(old => {
    const scene = document.querySelector('[data-frames]')
    return scene?.dataset.phase === 'ready' && scene.dataset.renderedMap !== old
  }, layer)
  result.returnedWithoutReload = true
  const refresh = page.waitForResponse(r => r.url().split('?')[0] === endpoint)
  await page.reload({ waitUntil: 'domcontentloaded' })
  result.mastered = (await (await refresh).json()).progress[item.node_id]?.mastered
  assert.equal(result.mastered, true)
  await check()
  await page.waitForTimeout(700)
  await shot('reopen')
  if (name !== 'slides') return

  result.jumps = []
  for (let i = 0; i < 10; i++) {
    result.jumps.push(i % 2 ? await jump(item.first, item.node_id) : await jump(item.last, item.last_id))
    if (!i) await shot('last')
  }
  const stable = [0, 1].map(parity => result.jumps.filter((_, i) => i % 2 === parity)
    .map(j => j.resources.split('/').slice(0, 2).join('/')))
  result.stable_after_warmup = stable.every(list => new Set(list.slice(1)).size === 1)
  assert.ok(result.stable_after_warmup)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await check()
  const mobileNav = page.getByRole('navigation', { name: '群岛航线' })
  await mobileNav.waitFor()
  for (let i = 1; i <= 2; i++) {
    if (i > 1) await mobileNav.getByRole('button', { name: /^群岛 2，/ }).click()
    await page.locator('[data-sector="' + i + '"]').waitFor()
    await check()
    await page.waitForTimeout(1100)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
    assert.equal(await mobileNav.locator('[aria-current="location"]').count(), 1)
    await shot('mobile' + i)
  }
  await page.setViewportSize({width:1440,height:900})
  await button('打开行囊').click()
  await button('新建工程').click()
  const input = page.getByLabel('选择资料文件')
  // Synthetic file bytes are used here only to test the picker, never submitted.
  const files = item.files.map(f => ({ name: f.name, mimeType: 'application/octet-stream', buffer: Buffer.from('a') }))
  await input.setInputFiles(files)
  await page.getByText('创建并生成 (' + files.length + ')', { exact: true }).waitFor()
  result.picker = []
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.waitForTimeout(450)
    const metrics = await page.getByRole('dialog').last().evaluate(dialog => {
      const s = dialog.querySelector('[data-slot=scroll-area-viewport]')
      s.scrollTop = s.scrollHeight
      return { width: dialog.clientWidth, overflow: dialog.scrollWidth - dialog.clientWidth,
        scroll: s.scrollTop, lastVisible: s.lastElementChild.getBoundingClientRect().bottom <= s.getBoundingClientRect().bottom + 1 }
    })
    result.picker.push(metrics)
    await shot('upload' + width)
    assert.ok(metrics.scroll > 0 && metrics.overflow === 0 && metrics.lastVisible)
  }
  await input.setInputFiles([{name:'legacy.ppt', mimeType:'application/octet-stream', buffer:Buffer.from('a')}])
  await page.getByText(/旧版 PPT/).waitFor()
  const paused = async () => {
    await page.waitForTimeout(800)
    const start = Number(await host.getAttribute('data-frames'))
    await page.waitForTimeout(900)
    return Number(await host.getAttribute('data-frames')) - start
  }
  result.dialog_frames = await paused()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').first().waitFor({ state: 'hidden' })
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  result.simulated_hidden_frames = await paused()
  await page.evaluate(() => {
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  result.reduced_motion_frames = await paused()
}

async function main() {
  const browser = await chromium.launch({ channel: process.env.KT_BROWSER || 'msedge', headless: true,
    args: ['--enable-gpu', '--disable-background-timer-throttling'] })
  const output = { commit: report.commit, browser: browser.version(), viewport: '1440x900', cases: {} }
  try {
    for (const name of ['slides', 'physics', 'traversal', 'first8']) {
      const result = output.cases[name] = { errors: [] }
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
      page.setDefaultTimeout(10000)
      page.on('pageerror', error => result.errors.push(error.message))
      page.on('console', event => { if (event.type() === 'error') result.errors.push(event.text().slice(0, 160)) })
      try {
        const status = await (await page.request.get(origin + '/api/status')).json()
        assert.equal(status.model_configured, false)
        await run(page, name, result)
        assert.deepEqual(result.errors, [])
      } catch (error) {
        result.failure = error.message.slice(0, 640)
        await page.screenshot({ path: path.join(dir, name + '-failure.png') })
        process.exitCode = 1
      } finally {
        console.log(name, result.failure || [result.ready_ms, result.idle.fps, result.first.located_ms, result.mastered])
        fs.writeFileSync(path.join(dir, 'browser.json'), JSON.stringify(output, null, 2))
        await page.close()
      }
    }
  } finally {
    await browser.close()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
