// Run against a local copy with model access disabled. Read the server manifest
// independently of the UI index. Block writes (including opening a new lesson).
const { chromium } = require('playwright')
const assert = require('node:assert/strict')

async function main() {
  const base = process.argv[2]
  assert.match(base ?? '', /^http:\/\/127\.0\.0\.1:\d+$/, 'Pass http://127.0.0.1:PORT for a local copy')
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge' })
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block',
    })
    const errors = []
    async function get(path) {
      const res = await page.request.get(base + '/api/' + path, { maxRedirects: 0 })
      assert.equal(res.status(), 200, path)
      return res.json()
    }
    assert.equal((await get('status')).model_configured, false, 'Disable the model on the isolated test server')
    const projects = (await get('projects')).filter(item => item.format === 'custom')
    assert.ok(projects.length, 'Load at least one imported course')
    page.on('pageerror', err => errors.push(err.message))
    page.on('response', res => {
      if (res.status() >= 400) errors.push([res.status(), new URL(res.url()).pathname])
    })
    await page.route('**/*', route => {
      const req = route.request()
      const { origin, pathname } = new URL(req.url())
      if (origin === base && req.method() === 'GET') return route.continue()
      if (origin === base && req.method() === 'POST' && pathname.endsWith('/progress') &&
          req.postDataJSON().action === 'open') {
        return route.fulfill({ json: { progress: {
          explored: false, mastered: false, attempts: 0, selected_option: null,
        } } })
      }
      errors.push([req.method(), pathname])
      return route.abort()
    })

    for (const project of projects) {
      const data = await get('projects/' + project.id)
      const raw = data.regions.flatMap(r => r.nodes)
      const teachable = raw.filter(n => !n.teaching_role || n.teaching_role === 'lesson')
      const expected = new Map(teachable.map(n => [n.id, n]))
      assert.equal(expected.size, teachable.length)
      const sources = raw.filter(n => ['reference', 'review'].includes(n.teaching_role))
      const visited = []
      let skippedPlaceholder = 0
      await page.goto(base + '/?atlas=landscape&project=' + encodeURIComponent(project.id))
      await page.getByLabel('搜索知识点').waitFor()
      const groups = page.locator('.directory section').filter({ has: page.locator('button[aria-expanded]') })
      for (const section of await groups.all()) {
        const header = section.locator('button[aria-expanded]').first()
        if (await header.getAttribute('aria-expanded') === 'false') await header.click()
        for (const entry of await section.locator('[data-course-node]').all()) {
          const id = await entry.getAttribute('data-course-node')
          const node = expected.get(id)
          assert.ok(node, id)
          visited.push(id)
          await entry.click()
          const dialog = page.getByRole('dialog', { name: node.title, exact: true })
          await dialog.waitFor()
          if (node.lesson) {
            await dialog.getByRole('tab', { name: '基础讲解' }).waitFor()
            const reader = dialog.getByRole('region', { name: '课程阅读区' })
            const first = node.lesson.pages.find(item => !item.placeholder)
            if (first) {
              // A dialog title alone also matches an unavailable placeholder.
              const article = reader.locator('article').first()
              await article.waitFor()
              const heading = await article.locator('header h3').first().innerText()
              assert.ok(node.lesson.pages.some(item => !item.placeholder && item.title === heading), id)
              if (node.lesson.pages[0].placeholder) skippedPlaceholder++
            } else {
              await reader.getByText(/该页暂不可用|暂无可阅读的讲解页/).first().waitFor()
            }
          } else if (!node.blocks.length) {
            await dialog.getByLabel('微课准备状态').waitFor()
          } else {
            assert.ok((await dialog.innerText()).includes(node.title), id)
          }
          await page.getByLabel('关闭文档').click()
          await dialog.waitFor({ state: 'detached' })
        }
      }
      assert.deepEqual(visited.sort(), [...expected.keys()].sort(), project.title)
      const refs = page.locator('[data-course-source]')
      assert.deepEqual((await refs.evaluateAll(rows => rows.map(n => n.dataset.courseSource))).sort(),
        sources.map(n => n.id).sort())

      async function openPage(button, ref) {
        const response = page.waitForResponse(r => r.url().endsWith('/materials/' + ref.material_id + '/pages/' + ref.page))
        await button.click()
        const source = await (await response).json()
        assert.equal(source.material_id, ref.material_id)
        assert.equal(source.number, ref.page)
        const dialog = page.getByRole('dialog')
        await dialog.getByText(source.filename, { exact: false }).first().waitFor()
        await page.keyboard.press('Escape')
        await dialog.waitFor({ state: 'hidden' })
      }
      for (const row of await refs.all()) {
        const id = await row.getAttribute('data-course-source')
        const node = sources.find(n => n.id === id)
        const links = row.getByRole('button')
        assert.equal(await links.count(), node.source_refs.length)
        for (const [i, ref] of node.source_refs.entries()) await openPage(links.nth(i), ref)
      }
      const unmapped = data.source_coverage?.unmapped ?? []
      if (unmapped.length) {
        await page.getByRole('button', { name: /未关联的原页/ }).click()
        const links = page.locator('[data-unmapped-page]')
        assert.equal(await links.count(), unmapped.length)
        for (const [i, ref] of unmapped.entries()) await openPage(links.nth(i), ref)
      }
      const status = {}
      for (const node of teachable) {
        const state = node.lesson?.status ?? (node.blocks.length ? 'legacy' : 'pending')
        status[state] = (status[state] ?? 0) + 1
      }
      console.log(JSON.stringify({ title: project.title, opened: visited.length, status, skippedPlaceholder,
        references: sources.length, unmappedPages: unmapped.length }))
    }
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
