// Production UI, local offline copy. No messages, progress or credentials leave the browser.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const path = require('node:path')

async function verify() {
  const base = process.argv[2]
  assert.match(base || '', /^http:\/\/127\.0\.0\.1:\d+$/)
  const tree = '/api/projects/binary-tree-traversal'
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge' })
  try {
    const desktop = { width: 1440, height: 900 }
    const page = await browser.newPage({ viewport: desktop, serviceWorkers: 'block' })
    page.setDefaultTimeout(8000)
    const get = async name => (await page.request.get(base + name, { maxRedirects: 0 })).json()
    const status = await get('/api/status')
    assert.equal(status.model_configured, false, 'Only run on the model-off test server')
    const project = await get(tree)
    const practice = await get(tree + '/nodes/traversal-pre/practice/0')
    practice.result = null
    const errors = [], sent = []
    let learner = 'reader-a'
    const session = { id: 'offline-chat', title: '先序遍历', message_count: 2 }
    page.on('pageerror', e => errors.push(e.message))
    await page.route('**/*', async route => {
      const request = route.request(), { origin, pathname: url } = new URL(request.url())
      const ok = json => route.fulfill({json})
      if (origin === base) {
        if (request.method() === 'GET') {
          if (url === '/api/status') return ok({ ...status, model_configured: true })
          if (url === '/api/identity') return ok({ mode:'classroom', role:'student', learner_id:learner, authenticated:true })
          if (url === tree + '/sessions') return ok([])
          if (url === tree) return ok(project)
          if (url.endsWith('/lesson-review')) return ok({state:'learning',page:null,hint:null})
          if (/\/practice\/\d+$/.test(url)) return ok(practice)
          if (url.endsWith('/submission-history')) return ok({submissions:[]})
          return route.continue()
        }
        if (request.method() === 'POST') {
          if (url.endsWith('/progress') && request.postDataJSON().action === 'open')
            return ok({progress:{explored:false,mastered:false,attempts:0}})
          if (url === tree + '/sessions') return ok(session)
          if (url === tree + '/sessions/offline-chat/messages') {
            const q = request.postDataJSON()
            sent.push(q)
            return ok({ session,
              user_message:{id:'q',role:'user',node_id:q.node_id,text:q.question,citations:[]},
              assistant_message:{id:'a',role:'assistant',node_id:q.node_id,
                text:'看一下调用栈。回到父结点后，程序接下来执行哪一行？',
                citations:[{lesson_page_id:q.page_id,material_id:project.materials[0].id,
                  filename:project.materials[0].filename,page:2,format:'pdf'}]},
            })
          }
        }
      }
      errors.push(request.method() + ' ' + url)
      return route.abort()
    })
    await page.addInitScript(() => {
      const proto = CanvasRenderingContext2D.prototype
      const draw = proto.drawImage
      window.studyDraws = { lenses:0, headers:0 }
      proto.drawImage = function(...args) {
        if (this.canvas.closest('.terra-sanctum')) {
          if (this.canvas.matches('.study-contours')) window.studyDraws.headers++
          else if (this.canvas.matches('[data-lab-lens], [data-glass-host] > canvas')) window.studyDraws.lenses++
        }
        return draw.apply(this,args)
      }
    })
    const btn = name => page.getByRole('button',{name,exact:true})
    const tab = name => page.getByRole('tab',{name,exact:true})
    const reader = page.locator('.terra-sanctum-backdrop > .terra-sanctum')
    const tutor = page.locator('.terra-tutor-panel')
    const draft = page.locator('#tutor-question')
    const check = async (name, panels, theme) => {
      await page.waitForTimeout(650)
      const ready = []
      for (const el of panels) {
        const info = await el.evaluate(e => {
          const scroller = e.querySelector('[data-lesson-scroll]') ?? e
          return {scheme:getComputedStyle(e).colorScheme, overflow:scroller.scrollWidth-scroller.clientWidth,
            glass:[...e.querySelectorAll('[data-glass-ready]')].filter(g => g.offsetWidth > 0).length}
        })
        assert.equal(info.scheme,theme)
        assert.ok(info.overflow <= 1, name + ' overflow ' + info.overflow)
        assert.ok(info.glass >= 3, name + ' ' + JSON.stringify(info))
        ready.push(info.glass)
      }
      console.log(name, theme, 'ready glass controls', ready, 'overflow OK')
      if (process.env.KT_LAB_SHOTS) await page.screenshot({path:path.join(process.env.KT_LAB_SHOTS,name+'.png')})
    }
    async function open() {
      await page.goto(base + '/?atlas=landscape&project=binary-tree-traversal')
      await page.getByLabel('搜索知识点').fill('先序遍历')
      await page.locator('[data-course-node="traversal-pre"]').click()
      await tab('基础讲解').waitFor()
    }
    const ask = btn('带着当前状态提问')
    const close = btn('关闭 AI 助教')
    await open()
    await btn('关联到问答').click()
    const pageTitle = tutor.getByText(/跟随阅读/)
    const title = await pageTitle.innerText()
    await draft.fill('回到父结点后，程序停在哪里？')
    await check('reading-day',[reader,tutor],'light')
    await btn('下一页').click()
    assert.notEqual(await pageTitle.innerText(),title)
    await btn('深色').click()
    await check('reading-night',[reader,tutor],'dark')
    assert.match(await draft.inputValue(),/父结点/)
    const priorPage = title.split(' · ').at(-1)
    await close.click()
    await tab('交互实验').click()
    async function traversal() {
      await page.getByRole('combobox',{name:'选择实验或推导'}).click()
      await page.getByRole('option',{name:/在 D 返回/}).click()
    }
    await traversal()
    await btn('下一步').click()
    const step = page.getByRole('slider',{name:'演示进度'})
    assert.equal(await step.getAttribute('aria-valuenow'),'1')
    await ask.click()
    assert.match(await draft.inputValue(), /第 2 步/)
    assert.equal(sent.length,0)
    await check('tree-question',[reader,tutor],'dark')
    const swap = btn('切换到上一份草稿')
    await swap.click()
    assert.match(await draft.inputValue(), /父结点/)
    assert.equal(await tutor.getByText(/固定讲解页/).innerText(),'固定讲解页 · '+priorPage)
    await swap.click()
    assert.match(await draft.inputValue(), /第 2 步/)
    await tutor.getByRole('combobox',{name:'关联知识卡片'}).click()
    await page.getByRole('option',{name:/不关联卡片/}).waitFor()
    await page.keyboard.press('Escape')
    await draft.dispatchEvent('keydown', { key:'Enter', isComposing:true, bubbles:true })
    await draft.press('Shift+Enter')
    assert.equal(sent.length,0)
    await draft.press('Enter')
    await btn('回到讲解').waitFor()
    assert.equal(sent.length,1)
    assert.equal(sent[0].node_id,'traversal-pre')
    assert.equal(sent[0].page_id,'lab')
    await check('tree-reply',[reader,tutor],'dark')
    // Only count actual presentation copies. Animation callbacks alone say
    // nothing about GPU work. Allow the typing and glass springs to settle.
    await page.mouse.move(0,0)
    await page.waitForTimeout(1800)
    const draws = () => page.evaluate(() => ({...window.studyDraws}))
    const before = await draws()
    assert.ok(before.lenses > 0 && before.headers > 0)
    await page.waitForTimeout(1000)
    const rest = await draws()
    console.log('Idle study glass drawImage copies in 1 s', rest.lenses-before.lenses, 'header copies', rest.headers-before.headers)
    assert.deepEqual(rest, before)
    await btn('切换对话').hover()
    await page.waitForTimeout(400)
    assert.ok((await draws()).lenses > rest.lenses)
    const source = page.waitForResponse(response =>
      new URL(response.url()).pathname === tree + '/materials/' + project.materials[0].id + '/pages/2')
    await tutor.getByRole('button',{name:/第 2 页/}).click()
    assert.equal((await source).status(),200)
    await page.locator('[data-slot=dialog-content]').getByText(/第 2 页/).first().waitFor()
    await page.keyboard.press('Escape')
    await btn('切换对话').click()
    await page.getByRole('menuitem',{name:'删除会话 先序遍历'}).click()
    await btn('取消').click()
    await btn('回到讲解').click()
    await tab('交互实验').click()
    assert.equal(await step.getAttribute('aria-valuenow'),'1')
    await page.getByRole('combobox',{name:'选择实验或推导'}).click()
    await page.getByRole('option',{name:/Fourier/}).click()
    const n = page.getByRole('slider',{name:'非零余弦项数 N'})
    await n.press('ArrowRight')
    await ask.click()
    assert.match(await draft.inputValue(),/独立示例.*N = 2/)
    assert.equal(await tutor.getByText(/固定讲解页/).count(),0)
    assert.match(await tutor.getByRole('combobox').innerText(),/不关联/)
    await page.setViewportSize({width:390,height:844})
    await check('mobile-help',[tutor],'dark')
    await close.click()
    await page.setViewportSize(desktop)
    await tab('测验').click()
    const first = page.locator('#practice-0-0')
    await first.click()
    await check('quiz-night',[reader],'dark')
    await tab('交互实验').click()
    assert.equal(await n.getAttribute('aria-valuenow'),'2')
    await tab('测验').click()
    assert.equal(await first.getAttribute('aria-checked'),'true')
    for (const id of ['reader-b','reader-a']) {
      learner = id
      await open()
      await tab('测验').click()
      await first.waitFor()
      assert.equal(await first.getAttribute('aria-checked'),String(id === 'reader-a'))
      await tab('交互实验').click()
      await traversal()
      assert.equal(await step.getAttribute('aria-valuenow'),id === 'reader-a' ? '1' : '0')
    }
    practice.result = practice.questions.map((q,i)=>({selected_option:0,correct:false,answer_index:i === 2 ? 2 : 1,
      explanation:'回到最近一次调用的位置，对照这一步的返回值。',review_page:q.review_page}))
    learner='reader-c'
    await open()
    await tab('测验').click()
    await btn('请助教讲这道错题').first().click()
    assert.match(await draft.inputValue(),/重新打印 R/)
    await tutor.getByText(/固定讲解页.*回到 B/).waitFor()
    await close.click()
    await btn('回到对应讲解').first().click()
    await btn('返回错题').click()
    await btn('重练错题').waitFor()
    assert.equal(sent.length,1)
    // Replay the generic protocol outside the course corpus. The assistant
    // should get the student's selected option, never the hidden answer key.
    const { range } = await import('../../tests/fixtures/lesson-interactions.mjs')
    const node = project.regions.flatMap(r=>r.nodes).find(n=>n.id==='traversal-pre')
    const task = structuredClone(range)
    task.sources[0].material_id=project.materials[0].id
    node.lesson.pages=[{...node.lesson.pages[0], id:'range-replay',kind:'demo',title:task.title,
      introduction:task.goal,claim:task.goal,blocks:[task],sources:task.sources,code:null,images:[],trace:null}]
    learner='reader-d'
    await open()
    await tab('交互实验').click()
    await btn('减小').click()
    await ask.click()
    assert.match(await draft.inputValue(),/我选了「减小」/)
    assert.doesNotMatch(await draft.inputValue(),/增大|50\.80/)
    await draft.fill('保留这份手写问题')
    await close.click()
    await btn('再试一次').click()
    await btn('增大').click()
    await btn('前一格').click()
    await ask.click()
    assert.match(await draft.inputValue(),/100 度.*50\.00 元.*\+0\.50 元/)
    await check('generic-lab',[reader,tutor],'dark')
    await btn('切换到上一份草稿').click()
    assert.equal(await draft.inputValue(),'保留这份手写问题')
    assert.equal(sent.length,1)
    assert.deepEqual(errors,[])
    console.log('Follow, fixed page, editable experiment, mock reply, citation, draft/step account isolation, error review OK')
  } finally { await browser.close() }
}
verify().catch(error => {console.error(error); process.exitCode=1})
