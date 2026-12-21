// Browser-only regression against the local production build, with no writes or model calls.
// Optional second argument is the ID of the imported course containing gauss-theorem.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const path = require('node:path')

async function main() {
  const [, , base, calculus] = process.argv
  assert.match(base ?? '', /^http:\/\/127\.0\.0\.1:\d+$/)
  const tree = 'binary-tree-traversal'
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge' })
  try {
    const desktop = { width: 1440, height: 900 }
    const mobile = { width: 390, height: 844 }
    const page = await browser.newPage({ viewport: desktop, reducedMotion: 'reduce', serviceWorkers: 'block' })
    page.setDefaultTimeout(8000)
    const errors = []
    const get = async name => {
      const result = await page.request.get(base + '/api/' + name, { maxRedirects: 0 })
      assert.equal(result.status(), 200)
      return result.json()
    }
    assert.equal((await get('status')).model_configured, false, 'Use an isolated offline server')
    const project = await get('projects/' + tree)
    page.on('pageerror', e => errors.push(e.message))
    let fixture
    await page.route('**/*', route => {
      const request = route.request()
      const { origin, pathname } = new URL(request.url())
      if (origin === base && request.method() === 'GET') {
        if (fixture && pathname === '/api/projects/' + tree) return route.fulfill({ json: fixture })
        return route.continue()
      }
      if (origin === base && pathname.endsWith('/progress') && request.method() === 'POST'
        && request.postDataJSON().action === 'open') {
        return route.fulfill({ json: { progress: {
          explored: false, mastered: false, attempts: 0, selected_option: null,
        } } })
      }
      errors.push(request.method() + ' ' + pathname)
      return route.abort()
    })
    await page.addInitScript(() => {
      const ctx = CanvasRenderingContext2D.prototype
      const draw = ctx.drawImage
      window.lensDraws = 0
      ctx.drawImage = function(...args) {
        if (this.canvas.hasAttribute('data-lab-lens')) window.lensDraws++
        return draw.apply(this, args)
      }
    })

    const tab = name => page.getByRole('tab', { name, exact: true })
    const lab = tab('交互实验')
    const btn = name => page.getByRole('button', { name, exact: typeof name === 'string' })
    const byText = text => page.getByText(text, { exact: true }).first().waitFor()
    const scroll = page.locator('[data-lesson-scroll]')
    const options = page.getByRole('group', { name: '预测选项' }).getByRole('button')
    const slider = name => page.getByRole('slider', { name })
    const value = name => slider(name).getAttribute('aria-valuenow')
    async function shot(name) {
      if (!process.env.KT_LAB_SHOTS) return
      await page.waitForTimeout(450)
      await page.screenshot({ path: path.join(process.env.KT_LAB_SHOTS, 'kt48c-' + name + '.png') })
    }
    async function select(name) {
      await page.getByRole('combobox', { name: '选择实验或推导' }).click()
      await page.getByRole('option', { name }).click()
    }
    async function load(id) {
      await page.goto(base + '/?atlas=landscape&project=' + encodeURIComponent(id))
      await page.getByLabel('搜索知识点').waitFor()
    }
    async function open(id) {
      const entry = page.locator('[data-course-node="' + id + '"]')
      for (const section of await page.locator('.directory section').all()) {
        if (await entry.count()) break
        const toggle = section.locator('button[aria-expanded]').first()
        if (await toggle.count() && await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
      }
      await entry.click()
      await tab('基础讲解').waitFor()
      await lab.click()
    }
    async function narrow(name) {
      await page.setViewportSize(mobile)
      await scroll.evaluate(el => { el.scrollTop = 0 })
      await page.waitForTimeout(400)
      const overflow = await scroll.evaluate(el => el.scrollWidth - el.clientWidth)
      assert.ok(overflow <= 1, name + ' overflows by ' + overflow)
      if (name === 'mobileproof') await checkFormula()
      await shot(name)
      await page.setViewportSize(desktop)
    }

    async function checkFormula() {
      const formula = scroll.locator('.katex-display').first()
      await formula.waitFor()
      await page.evaluate(() => document.fonts.ready)
      const [width, total, text] = await formula.evaluate(el =>
        [el.clientWidth, el.scrollWidth, el.querySelector('.katex-html').textContent])
      assert.equal(text.split('=').length, 3)
      assert.ok(total <= width + 1, 'Equation extends beyond the reading column')
      console.log('Gauss equation: both equal signs, visible width / total width', width, total)
    }

    await load(tree)
    await open('traversal-pre')
    const jump = btn('跳到预测点')
    const slide = scroll.locator('img[src*="binary-tree-traversal-slides/pages/2/image"]').first()
    await slide.waitFor()
    await page.waitForFunction(() => [...document.images].some(im =>
      im.src.includes('binary-tree-traversal-slides/pages/2/image') && im.naturalWidth > 0))
    await shot('traversal')
    const position = await jump.boundingBox()
    assert.ok(position.y > 0 && position.y + position.height < desktop.height)
    const timeline = slider('演示进度').first()
    await timeline.press('End')
    await scroll.getByText(/已停在预测点/).waitFor()
    const checkpointStep = await timeline.getAttribute('aria-valuenow')
    await timeline.press('Home')
    await jump.click()
    assert.equal(await timeline.getAttribute('aria-valuenow'), checkpointStep)
    assert.ok(Number(checkpointStep) < Number(await timeline.getAttribute('aria-valuemax')))
    await btn(/重新打印 B/).click()
    await page.getByText(/刚从 D 返回 B/).first().waitFor()
    const code = scroll.locator('[aria-label="执行代码"] [aria-current="step"]')
    assert.equal(await code.count(), 0)
    assert.equal(await scroll.getByText(/B 的左递归刚返回/).count(), 0)
    await shot('wrong')
    await btn('再试一次').click()
    await btn(/调用 F/).click()
    await byText('订正正确。')
    assert.match(await code.innerText(), /->Right/)
    await page.locator('button[aria-pressed=true]').filter({ hasText: 'D 和返回箭头' }).waitFor()
    await shot('correct')
    await btn('回到刚才的讲解').click()
    await lab.click()
    await byText('订正正确。')
    await load(tree)
    await open('traversal-pre')
    await byText('订正正确。')
    await btn('交换根的左右子树').click()
    await byText('课件原例 · 当前为变式，暂停同步')
    assert.equal(await jump.count(), 0)
    assert.equal(await scroll.locator('[aria-label="执行代码"]').count(), 0)
    await btn('交换根的左右子树').click()
    await page.getByRole('radio', { name: '中序', exact: true }).click()
    await byText('课件原例 · 当前为变式，暂停同步')
    assert.equal(await jump.count(), 0)
    await page.getByRole('radio', { name: '先序', exact: true }).click()
    await select(/^4 ·/)
    await btn(/^2 · 回到 B/).click()
    await btn('在实验中推演').click()
    await btn(/重新打印 B/).waitFor()
    await narrow('mobile')
    console.log('Tree: source, hint, code, annotation, correction, reload, alternate tree, guided step OK. Button y =', position.y)

    await select(/Fourier/)
    const terms = '非零余弦项数 N'
    await slider(terms).waitFor()
    await page.waitForTimeout(550)
    const renderer = await page.evaluate(() => document.createElement('canvas').getContext('webgl2') !== null)
    const draws = () => page.evaluate(() => window.lensDraws)
    const start = await draws()
    if (renderer) assert.ok(start > 0, 'Expected WebGL2 lens rendering')
    await page.waitForTimeout(500)
    assert.equal(await draws(), start, 'Reduced-motion lenses should idle')
    assert.equal(await value(terms), '1')
    await slider(terms).press('ArrowRight')
    assert.equal(await value(terms), '2')
    await page.waitForTimeout(200)
    if (start) assert.ok((await draws()) > start, 'Lens follows the slider')
    console.log('Glass lens draws at rest over 500ms: 0, renderer:', start ? 'WebGL2' : 'native fallback')
    await shot('fourier')
    await tab('原题预测').click()
    assert.equal(await value(terms), '3')
    await btn(/3 次/).click()
    await btn('再试一次').click()
    await btn(/5 次/).click()
    await byText('订正正确')
    await tab('换例迁移').click()
    assert.equal(await value('半周期 L'), '3')
    await btn('B cos(πx/3)').click()
    await byText('预测正确')
    await select(/波函数/)
    await btn(/^1 · 拖动右边界/).click()
    await page.getByText(/9\.085%/).waitFor()
    await shot('wave')
    await narrow('mobilewave')
    await tab('换例迁移').click()
    assert.equal(await value('正弦阶数 n'), '2')
    await btn(/−1\/2/).click()
    await btn('再试一次').click()
    await btn(/^C.*1\/2/).click()
    await byText('订正正确')
    await tab('原题预测').click()
    await btn(/区间长一半/).click()
    await btn('对照提示调参').click()
    await page.getByText(/请恢复题设后作答/).waitFor()
    assert.equal(await btn(/密度左右对称/).isDisabled(), true)
    await btn('再试一次').click()
    assert.equal(await value('右边界 b/a (%)'), '50')
    await btn(/密度左右对称/).click()
    await byText('订正正确')
    await select(/Fourier/)
    await byText('预测正确')
    await tab('观察与推导').click()
    assert.equal(await value(terms), '2')
    console.log('Reference models: numeric change, fixed question settings, retries, transfer and independent restore OK')

    let total = 0
    await page.getByLabel('关闭文档').click()
    for (const node of project.regions.flatMap(r => r.nodes)) {
      const block = node.lesson.pages.flatMap(p => p.blocks).find(b => b.type === 'binary-traversal')
      if (!block?.prediction) continue
      await open(node.id)
      await jump.click()
      await options.first().waitFor()
      assert.equal(await options.count(), block.prediction.options.length, node.id)
      await options.nth(block.prediction.answer_index).click()
      await page.getByText(/^(订正|预测)正确。$/).first().waitFor()
      await page.getByLabel('关闭文档').click()
      total++
    }
    assert.equal(total, 12)
    console.log('Built-in traversal prediction checkpoints submitted:', total)

    if (calculus) {
      await load(calculus)
      await open('gauss-theorem')
      await shot('gauss')
      await options.nth(1).click()
      await btn('再试一次').click()
      await options.first().click()
      await byText('订正正确。')
      await select(/^5 ·/)
      const proof = page.getByRole('navigation', { name: '推导步骤' })
      const step = proof.getByRole('button').nth(1)
      await step.click()
      await scroll.locator('.katex').first().waitFor()
      await checkFormula()
      await shot('proof')
      await narrow('mobileproof')
      await btn('读这一页').click()
      assert.equal(await step.getAttribute('aria-current'), 'step')
      console.log('Imported Gauss theorem: corrected prediction, second derivation step, formula and reading position OK')
    } else console.log('No calculus project supplied. Skipped imported course case.')

    // From here on the network response is a synthetic protocol fixture. Never
    // count it toward real course coverage or write it to the project store.
    const { range, coached, relation } = await import('../../tests/fixtures/lesson-interactions.mjs')
    fixture = structuredClone(project)
    const node = fixture.regions.flatMap(r => r.nodes).find(n => n.id === 'traversal-pre')
    const stale = structuredClone(range)
    stale.sources[0].page = 18
    const records = [range, coached, relation, stale]
    const refs = records.slice(0, 3).flatMap(b => b.sources)
    fixture.materials = refs.map(ref => ({ ...project.materials[0], id: ref.material_id, page_count: 17 }))
    node.source_refs = refs.map(({ material_id, page }) => ({ material_id, page }))
    node.lesson.pages = records.map((block, i) => ({
      ...node.lesson.pages[0], id: 'protocol-' + i, kind: 'demo', title: block.title,
      claim: block.goal, introduction: '离线协议回放', sources: [], images: [], code: null,
      trace: null, blocks: [block],
    }))
    await load(tree)
    await open(node.id)
    await btn('减小').click()
    await btn('再试一次').click()
    await btn('增大').click()
    await byText('订正正确 · 增大')
    await btn('前一格').click()
    const reading = scroll.locator('[aria-label="当前读数讲解"]')
    assert.match(await reading.innerText(), /50\.00/)
    await btn(/^以 100.*为参照/).click()
    await select(/^2 · 证据对照/)
    await btn('材料乙').click()
    await btn('独立试一题').click()
    await btn('材料甲').click()
    await byText('预测正确 · 材料甲')
    await btn('回看原题').click()
    await byText('预测正确 · 材料乙')
    await select(/^3 · 关系判断/)
    await btn('S').click()
    await byText('预测正确 · S')
    await select(/^4 · 核对原文/)
    await page.getByText(/实验数据或出处待核/).waitFor()
    assert.equal(await options.count(), 0)
    const sourceButtons = scroll.locator('[aria-label="课件依据"] button')
    assert.equal(await sourceButtons.count(), refs.length)
    assert.equal(await sourceButtons.filter({ hasText: '第 18 页' }).count(), 0)
    await select(/^1 ·/)
    await byText('订正正确 · 增大')
    assert.match(await reading.innerText(), /50\.00/)
    await load(tree)
    await open(node.id)
    await byText('订正正确 · 增大')
    assert.match(await reading.innerText(), /50\.00/)
    node.lesson.delivery_key = 'new-delivery'
    await load(tree)
    await open(node.id)
    await btn('减小').waitFor()
    assert.equal(await reading.count(), 0)
    console.log('Synthetic replay: range, compare, transfer, relation, stale evidence, reload and new delivery OK')

    fixture = undefined
    await load(tree)
    if (await btn('深色').count()) await btn('深色').click()
    await open('traversal-in')
    await select(/Fourier/)
    assert.equal(await value(terms), '1', 'Other node must not inherit the previous slider')
    await shot('darkfourier')
    const tick = page.locator('[data-slot=chart] text').first()
    const contrast = await tick.evaluate(el => {
      function luminance(rgb) {
        const [r,g,b] = rgb.match(/\d+/g).slice(0,3).map(v => +v / 255)
          .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)
        return .2126*r + .7152*g + .0722*b
      }
      const ink = luminance(getComputedStyle(el).fill)
      const paper = luminance(getComputedStyle(el.closest('[data-slot=card]')).backgroundColor)
      return (Math.max(ink,paper)+.05)/(Math.min(ink,paper)+.05)
    })
    assert.ok(contrast >= 4.5, 'Chart scale must be legible')
    console.log('Dark chart scale contrast:', contrast.toFixed(2))

    // Exercise the same production UI with WebGL2 denied, including focus and keyboard use.
    await page.addInitScript(() => {
      const get = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function(type, ...args) {
        return type === 'webgl2' ? null : get.call(this,type,...args)
      }
    })
    await load(tree)
    await open('traversal-in')
    await select(/Fourier/)
    await slider(terms).waitFor()
    await page.waitForTimeout(350)
    const opacity = await slider(terms).evaluate(el => getComputedStyle(el.closest('[data-slot="slider"]')).opacity)
    assert.equal(opacity,'1')
    await slider(terms).press('ArrowRight')
    assert.equal(await value(terms),'2')
    console.log('No WebGL2: Shadcn slider visible and keyboard changes N')

    assert.deepEqual(errors, [])
    console.log('Browser errors = 0. No writes, no model requests.')
  } finally {
    await browser.close()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
