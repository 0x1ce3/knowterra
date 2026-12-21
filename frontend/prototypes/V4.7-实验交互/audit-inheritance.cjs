// Read-only V4.8D.0 comparison. Use an isolated local server with the model off.
// Does not publish, submit, enqueue jobs or touch the user's browser profile.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

async function main() {
  const [, , base, fieldId, calculusId] = process.argv
  assert.match(base || '', /^http:\/\/127\.0\.0\.1:\d+$/)
  assert.ok(fieldId && calculusId, 'Pass the two local project IDs')
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge' })
  const out = process.env.KT_AUDIT_DIR
  if (out) fs.mkdirSync(out, { recursive: true })
  const desktop = { width:1440, height:900 }, narrow = { width:390, height:844 }
  const errors = [], hits = new Set(), rows = []
  function record(name, result) {
    rows.push({ name, result })
    console.log(name, JSON.stringify(result))
    if (out) fs.writeFileSync(path.join(out,'checks.json'), JSON.stringify(rows,null,2))
  }
  try {
    const page = await browser.newPage({viewport:desktop,reducedMotion:'reduce',serviceWorkers:'block'})
    page.setDefaultTimeout(9000)
    const get = async url => {
      const res = await page.request.get(base + '/api/' + url, { maxRedirects: 0 })
      assert.equal(res.status(),200)
      return res.json()
    }
    assert.equal((await get('status')).model_configured,false)
    const field = await get('projects/' + encodeURIComponent(fieldId))

    page.on('pageerror',err=>errors.push(err.message))
    page.on('response',r=>{if(r.status()>=400) errors.push([r.status(),new URL(r.url()).pathname])})
    await page.route('**/*', route=>{
      const req=route.request(), {origin,pathname}=new URL(req.url())
      if (origin===base && req.method()==='GET') {
        if(pathname.startsWith('/api/')) hits.add(pathname.split('/').at(-1))
        return route.continue()
      }
      if(origin===base && req.method()==='POST' && pathname.endsWith('/progress') && req.postDataJSON().action==='open')
        return route.fulfill({ json:{progress:{explored:false,mastered:false,attempts:0,selected_option:null}} })
      errors.push([req.method(),pathname])
      return route.abort()
    })
    const role=(r,name)=>page.getByRole(r,{name,exact:typeof name==='string'})
    const btn=name=>role('button',name)
    const tab=name=>role('tab',name)
    const pause=()=>page.waitForTimeout(450)
    const shot=async name=>{
      if(!out)return
      await page.screenshot({path:path.join(out,name+'.png'), mask:[page.locator('aside[aria-label="AI 助教"] [aria-live=polite]')]})
    }
    const go=async (project,atlas)=>{
      const start=Date.now()
      try {
        await page.goto(base+'/?project='+encodeURIComponent(project)+(atlas?'&atlas='+atlas:''))
        await btn(/^切换到/).waitFor()
        if(atlas==='landscape') await page.locator('[data-atlas-root]').waitFor()
        if(atlas==='classic') await btn('学习路径与跨层传送').waitFor()
      } catch(error) {
        record('load-failure',{project,atlas,ms:Date.now()-start,errors})
        await shot('load-failure').catch(()=>{})
        throw error
      }
      if(process.env.KT_AUDIT_LOCATE==='1') record('load',{project,atlas,ms:Date.now()-start})
      await pause()
    }
    const oldNav=async()=> {
      await btn(/^导览/).click()
      await page.getByLabel('地图探索进度').waitFor()
      await pause()
    }
    const groupButtons=page.locator('.directory section button[aria-expanded]')
    const stats=()=>page.evaluate(()=>{
      const pins = Array.from(document.querySelectorAll('[data-pos]'))
      const rect = e=>e.querySelector('button').getBoundingClientRect()
      const onscreen = pins.filter(e=>{
        const r=rect(e)
        return getComputedStyle(e).visibility==='visible' && r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight
      })
      const overlaps=onscreen.reduce((n,e,i)=>{
        const a=rect(e)
        return n+onscreen.slice(i+1).filter(f=>{
          const b=rect(f)
          return Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top) && Math.min(a.right,b.right)>Math.max(a.left,b.left)
        }).length
      },0)
      const xy=pins.map(e=>e.dataset.pos.split(',').map(Number))
      let min=Infinity,near=0
      for(let i=0;i<xy.length;i++)for(let j=0;j<i;j++) {
        const d=Math.hypot(xy[i][0]-xy[j][0],xy[i][1]-xy[j][1])
        min=Math.min(min,d)
        if(d<2)near++
      }
      return {pins: pins.length, visible:onscreen.length, minXY:+min.toFixed(3),nearerThan2:near,overlaps,
        glass:document.querySelectorAll('[data-atlas-root] [data-glass-ready]').length,
        overflow:document.documentElement.scrollWidth-innerWidth}
    })
    const labels=()=>page.locator('[data-site]').evaluateAll(els=>els.map(e=>e.getAttribute('data-site')))
    const oldState=async()=>({
      sites:await labels(), path:await page.getByLabel('地图层级').innerText(),
      guides:await page.locator('[aria-label="本层导览"] button').count(),
      crossLinks:await btn(/星际航线/).count(), prepare:await btn('预生成本章').count(),
      seed:await page.getByLabel('世界种子').count()
    })
    const names=await get('projects')
    record('manifest',names.map(x=>x.title))
    await auditCourses(get, names, record)
    // Each optional pass uses its own page. The known misses are data,
    // not reasons to skip the remaining regression targets.
    if (process.env.KT_AUDIT_LOCATE === '1') {
      await auditLocations(page,go,get,names,groupButtons,btn,record)
      record('errors',errors)
      assert.deepEqual(errors,[])
      return
    }
    if (process.env.KT_AUDIT_FRAMES === '1') {
      await auditFrames(page,go,fieldId,groupButtons,btn,record)
      assert.deepEqual(errors,[])
      return
    }
    if (process.env.KT_AUDIT_LEARNING === '1') {
      await go(fieldId,'landscape')
      const groups = groupButtons
      const link = field.cross_links[0]
      const target = field.regions.flatMap(r=>r.nodes).find(n=>n.id.endsWith('circular-axis'))
      const pin = id=>page.locator('[data-selected] [data-lesson-id="'+id+'"]')
      const select = async id=>{
        const row=page.locator('[data-course-node="'+id+'"]')
        await row.locator('..').getByRole('button',{name:/^定位/}).click()
      }
      const sent = [], polled=[]
      // Exercise the production timer and request cancellation without
      // letting the browser submit a single job to the local service.
      await page.route('**/orchestrate',async route=>{
        const req=route.request()
        const id=req.url().split('/').at(-2)
        if(req.method()==='POST'){
          sent.push(id)
          return route.fulfill({status:202,json:{chapter_id:id,ordered_nodes:[],queued_nodes:[],skipped_ready:[]}})
        }
        polled.push(id)
        const active=sent.length>0
        await route.fulfill({json:{chapter_id:id,summary:{ready:1,running:+active,queued:0,failed:0,pending:+!active},nodes:[{},{}]}})
      })
      await groups.first().click()
      await btn('预生成本章').click()
      await page.getByText(/本章预生成.*1.*2/).waitFor()
      assert.deepEqual(sent,[link.target_scope.id])
      await pause()
      await btn('返回全图').click()
      const polls=polled.length
      await page.waitForTimeout(2350)
      assert.equal(polled.length,polls)
      record('chapter-stopped',{sent,polls})
      await btn('学习路径与跨层传送').click()
      await page.getByLabel('搜索章节或知识点').fill(target.title)
      await page.locator('[data-journey-node="'+target.id+'"]').click()
      await pin(target.id).waitFor()
      await pause()
      const point=await pin(target.id).boundingBox()
      const pos=await pin(target.id).locator('..').getAttribute('data-pos')
      const prior=page.getByLabel('相邻知识点').getByRole('button').first()
      await prior.click()
      await pause()
      assert.equal(await pin(target.id).count(),0)
      await btn('返回上一视角').click()
      await pin(target.id).waitFor()
      await pause()
      const restored=await pin(target.id).boundingBox()
      assert.equal(await pin(target.id).locator('..').getAttribute('data-pos'),pos)
      assert.ok(Math.abs(restored.x-point.x)<1 && Math.abs(restored.y-point.y)<1)
      record('return',{id:target.id,point,restored})
      await btn('返回全图').click()
      await btn(/跨章关联/).click()
      await page.locator('[data-scope]').waitFor()
      await page.locator('.directory .terra-route-row').getByRole('button',{name:link.source_title,exact:true}).click()
      await pin(link.source).waitFor()
      await btn('返回上一视角').click()
      await page.locator('[data-scope="world"]').waitFor()
      record('linked',{from:link.source, to:link.target})
      await groups.first().click()
      await page.emulateMedia({reducedMotion:'no-preference'})
      const keys=await page.locator('[data-course-node]').evaluateAll(es=>es.slice(0,3).map(e=>e.dataset.courseNode))
      for (const id of keys) await select(id)
      await page.waitForTimeout(2250)
      await pin(keys.at(-1)).waitFor()
      await pin(keys.at(-1)).focus()
      record('interrupt',{selected:keys.at(-1),relations:await page.locator('[data-relation]').count(),...await stats()})
      await shot('14-last-jump')
      await page.emulateMedia({reducedMotion:'reduce'})
      await page.setViewportSize(narrow)
      await pause()
      await btn('学习路径与跨层传送').click()
      await page.getByLabel('搜索章节或知识点').fill(target.title)
      await page.locator('[data-journey-node="'+target.id+'"]').click()
      await pause()
      await pin(target.id).waitFor()
      await pin(target.id).click({trial:true})
      const mobile=await stats()
      assert.ok(mobile.visible && !mobile.overflow && !mobile.overlaps)
      record('mobile-journey',mobile)
      await shot('15-mobile-warp')
      record('errors',errors)
      assert.deepEqual(errors,[])
      return
    }
    await go(fieldId)
    record('first-visit',{switchTo:await btn(/^切换到/).getAttribute('aria-label')})
    await go(fieldId,'classic')
    await oldNav()
    record('classic-root',await oldState())
    await shot('01-classic')
    const section=field.exploration_map.children.reduce((a,b)=>a.children.length>b.children.length?a:b)
    await btn('本层目录').click()
    await page.locator('[aria-label="本层目录"] button').filter({hasText:section.title}).click()
    await btn('返回上层地图').waitFor()
    if(!await page.getByLabel('地图探索进度').isVisible())await oldNav()
    await pause()
    record('classic-chapter',await oldState())
    await shot('02-classic-chapter')
    if(await btn(/星际航线/).count()) {
      await btn(/星际航线/).click()
      record('cross-link-buttons',await page.locator('.terra-routes button').count()-1)
    }
    await btn('学习路径与跨层传送').click()
    const target=field.regions.flatMap(r=>r.nodes).find(n=>n.id.endsWith('circular-axis'))
    assert.ok(target, 'Use the magnetic field baseline with the circular-axis lesson')
    const term=target.title
    await page.getByLabel('搜索章节或知识点').fill(term)
    await pause()
    const destination=btn(/^传送至 /).first()
    record('journey',await destination.innerText())
    await shot('09-classic-route')
    await destination.click()
    await btn('打开微课').waitFor()
    await pause()
    record('classic-warp',await oldState())
    await shot('10-classic-warp')
    assert.ok((await labels()).includes(target.id), 'Classic route must include the selected course node')
    await btn('打开微课').click()
    await btn('关闭文档').waitFor()
    const classicTitle=await page.locator('.terra-sanctum-backdrop').getAttribute('aria-label')
    record('classic-read',classicTitle)
    assert.equal(classicTitle,term)
    await btn('关闭文档').click()
    await btn('切换到连续大陆').click()
    await groupButtons.first().waitFor()
    await pause()
    record('new-root',await stats())
    await shot('03-landscape')
    await btn('返回全图').click()
    await pause()
    const layers = []
    for (const op of ['全图','拉近','拉近','拉近','拉远','拉远','拉远']) {
      if (op !== '全图') await btn(op).click()
      await pause()
      const view = await stats()
      assert.ok(view.visible > 0 && view.overlaps === 0 && view.overflow === 0)
      layers.push([op,view.pins,view.visible,await page.locator('[data-lesson-id]:visible').count()])
    }
    record('zoom-no-click',layers)
    assert.equal(layers[0][1],2)
    assert.ok(layers[1][1]>2 && layers[1][1]<28)
    assert.ok(layers[3][3]>0)
    assert.equal(layers.at(-1)[1],2)
    await btn('回到全图').click()
    await pause()
    for(let i=0;i<await groupButtons.count();i++){
      const b=groupButtons.nth(i)
      if(await b.getAttribute('aria-expanded')==='false') await b.click()
      await pause()
      record('group'+i,{ count:await page.locator('[data-course-node]').count(),...await stats() })
      if(i===0) await shot('04-landscape-chapter')
    }
    await page.getByLabel('搜索知识点').fill(term)
    await pause()
    record('new-search',await page.locator('[data-course-node]').allInnerTexts())
    await btn('定位'+term).click()
    await pause()
    record('located',await stats())
    const pin=page.locator('[data-pos]').getByRole('button',{name:term,exact:true,includeHidden:true}).first()
    record('selected-pin',{title:term,visible:await pin.isVisible()})
    assert.ok(await pin.isVisible())
    await shot('11-located')
    assert.equal(await page.locator('[data-course-node]').first().getAttribute('data-course-node'),target.id)
    await page.locator('[data-course-node]').first().click()
    await btn('关闭文档').waitFor()
    const newTitle=await page.locator('.terra-sanctum-backdrop').getAttribute('aria-label')
    record('new-read',newTitle)
    assert.equal(newTitle,classicTitle)
    await btn('关闭文档').click()
    await page.setViewportSize(narrow)
    await pause()
    record('narrow',await stats())
    await shot('05-mobile')
    await page.setViewportSize(desktop)
    await go(calculusId,'classic')
    await page.getByLabel('群岛航线').waitFor()
    record('archipelago',await labels())
    await btn('下一分区').click()
    await pause()
    record('archipelago-next',await labels())
    const calc=await get('projects/'+encodeURIComponent(calculusId))
    const weak=calc.regions.flatMap(r=>r.nodes).find(n=>n.weak_count>0)
    if(weak) {
      await btn('学习路径与跨层传送').click()
      await page.getByLabel('搜索章节或知识点').fill(weak.title)
      await pause()
      await shot('12-classic-weak')
      record('classic-weak',{wrong:weak.weak_count,text:await btn(/^传送至 /).first().innerText()})
    }
    await go(calculusId,'landscape')
    await groupButtons.first().waitFor()
    record('calc-overview',{groups:await groupButtons.count(),...await stats()})
    if(weak) {
      await page.getByLabel('搜索知识点').fill(weak.title)
      await pause()
      const results=page.locator('[data-course-node]')
      await shot('13-new-weak')
      record('new-weak',{wrong:weak.weak_count,text:await results.evaluateAll((els,id)=>els.find(e=>e.dataset.courseNode===id)?.innerText,weak.id)})
      await page.getByLabel('搜索知识点').clear()
    }
    await btn('打开行囊').click()
    await tab(/^资料/).click()
    await btn(new RegExp('PDF|PPTX')).first().click()
    await page.getByPlaceholder('搜索页码或关键词...').fill('1')
    record('materials',await page.getByPlaceholder('搜索页码或关键词...').inputValue())
    await page.keyboard.press('Escape')
    await btn('打开行囊').click()
    await btn('新建工程').click()
    await page.getByLabel('选择资料文件').waitFor({state:'attached'})
    record('new-project',{multi:await page.locator('input[type=file]').first().evaluate(e=>e.multiple)})
    await page.keyboard.press('Escape')
    await btn('模型配置').click()
    await page.getByRole('heading',{name:'模型配置'}).waitFor()
    record('settings',{formFields:await page.getByRole('dialog').locator('input').count()})
    await page.keyboard.press('Escape')
    await btn('教师工作台').click()
    await page.getByLabel('班级节点热力图').waitFor()
    record('heatmap',await page.getByLabel('班级节点热力图').locator('tbody tr').count())
    await tab('预警与错因').click()
    await pause()
    await tab('单节质检').click()
    await page.getByLabel('选择质检微课').waitFor()
    await pause()
    record('quality-requests',{quality:hits.has('lesson-quality'),versions:hits.has('versions')})
    await tab('知识核对').click()
    await page.getByLabel('查找核对项').waitFor()
    await btn('讲解正文').click()
    await pause()
    record('teacher',await page.getByLabel('教师工作台视图').allInnerTexts())
    await shot('06-teacher')
    await page.keyboard.press('Escape')
    await go('binary-tree-traversal','landscape')
    await page.getByLabel('搜索知识点').fill('先序遍历')
    await page.locator('[data-course-node="traversal-pre"]').click()
    await tab('基础讲解').waitFor()
    await btn('全屏阅读').click()
    await page.locator('[data-fullscreen]').waitFor()
    await btn('退出全屏阅读').click()
    const theme=btn(/^(深色|浅色)$/)
    if(await theme.getAttribute('aria-label')==='深色')await theme.click()
    await btn('关联到问答').click()
    const tutor=page.locator('aside[aria-label="AI 助教"]')
    await tutor.waitFor()
    await pause()
    const follow=()=>tutor.getByText(/跟随阅读|固定讲解页/).allInnerTexts()
    record('reader-and-tutor',await page.evaluate(()=>['.terra-sanctum-backdrop > .terra-sanctum','.terra-tutor-panel'].map(s=>{
      const e=document.querySelector(s)
      return {dark:document.documentElement.classList.contains('dark'),scheme:getComputedStyle(e).colorScheme,glass:e.querySelectorAll('[data-glass-ready]').length}
    })))
    record('tutor-before',await follow())
    await shot('07-tutor')
    await page.getByLabel('讲解分页').getByRole('button').last().click()
    await pause()
    record('tutor-after',await follow())
    await btn('关闭 AI 助教').click()
    await tab('交互实验').click()
    await pause()
    record('lab',await page.locator('[data-lesson-scroll]').evaluate(e=>({buttons:e.querySelectorAll('button').length, glass:e.querySelectorAll('[data-glass-ready]').length,lens:e.querySelectorAll('[data-lab-lens]').length})))
    await tab('测验').click()
    await page.getByLabel('独立测验').waitFor()
    await btn('我的答卷').click()
    await pause()
    record('practice',{groups:await page.getByLabel('测验分组').count(),history:hits.has('submission-history')})
    await btn('关闭文档').click()
    await go('data-structures')
    if(await btn('切换到原地图').isVisible())await btn('切换到原地图').click()
    await btn('适应画布').waitFor()
    record('flat',await page.locator('.react-flow__node').count())
    record('errors',errors)
    assert.deepEqual(errors,[])
  } finally { await browser.close() }
}
main().catch(e=>{console.error(e);process.exitCode=1})

// Same input for both views. All measurements refer to the existing local data.
async function auditCourses(get, projects, record) {
  const { courseDirectory, courseIndex, routeSteps } = await import('../../src/lib/study-route.ts')
  const { spatialZones } = await import('../../src/lib/spatial-zones.ts')
  const { buildGeography } = await import('../../src/lib/course-geography.ts')
  const { activityDirectory } = await import('../../src/lib/reading-flow.ts')
  const { land, H, terrainFor } = await import('./src/land.js')
  const { Scene } = await import('three')
  // land() bakes the actual height field; H is the scene's own height lookup.
  for (const item of projects) {
    const p = await get('projects/' + encodeURIComponent(item.id))
    land(new Scene(), {value:0}, new Set(), terrainFor(p))
    const nodes = p.regions.flatMap(r => r.nodes)
    const targets = nodes.filter(n => !n.teaching_role || n.teaching_role === 'lesson')
    const dir = courseDirectory(p)
    const geo = buildGeography(p, dir, H)
    const ids = targets.map(n=>n.id)
    assert.deepEqual([...dir.order].sort(), [...ids].sort())
    assert.deepEqual([...geo.lessons.keys()].sort(), [...ids].sort())
    let classic
    if(p.exploration_map) {
      const root=p.exploration_map
      const index = courseIndex(root, nodes)
      const route = routeSteps(index, p.edges, p.progress, p.study_route, ids)
      assert.deepEqual(dir.order, route.order)
      const sheets = spatialZones(root,index.scopes,true,p.study_route)
      classic = { submaps:index.scopes.size-1, unassigned:index.unassigned.length,
        rootZones:sheets.get(root.id).zones.map(z=>z.children.length+z.leaves.length) }
    }
    const points=[...geo.lessons.values()].map(v=>v.pos)
    const pages=targets.flatMap(n=>n.lesson?.pages || [])
    const blocks=targets.flatMap(n=>n.blocks || []).concat(pages.flatMap(p=>p.blocks))
    let min=Infinity,near=0
    for(let i=0;i<points.length;i++)for(let j=0;j<i;j++) {
      const dist=Math.hypot(points[i][0]-points[j][0], points[i][1]-points[j][1])
      min=Math.min(min,dist)
      if(dist<2)near++
    }
    record('data/'+item.title, {classic,groups:dir.sections.map(s=>s.ids.length),targets:ids.length,
      uniqueXY:new Set(points.map(([x,y])=>x+','+y)).size, minXY:points.length>1?+min.toFixed(3):null,
      nearPairs:near, waterXY:points.filter(([x,y])=>H(x,y)<0).length,
      belowSurface:points.filter(([x,y,z])=>z<H(x,y)).length,
      route:p.study_route?.ids.length ?? 0, edges:p.edges.length, cross:p.cross_links?.length ?? 0,
      wrong:targets.reduce((s,n)=>s+(n.weak_count||0),0),
      states:targets.reduce((m,n)=>{const k=n.lesson?.status??'noLesson';m[k]=(m[k]??0)+1;return m},{}),
      placeholderFirst:targets.filter(n=>n.lesson?.pages[0]?.placeholder).length,
      pages:pages.length, placeholders:pages.filter(p=>p.placeholder).length,
      trees:blocks.filter(b=>b.type==='tree-representation').length,
      labs:blocks.filter(b=>b.type==='lab').length, enabled:targets.filter(n=>n.can_generate_lab).length,
      labTabs:targets.filter(n=>n.lesson && (activityDirectory(n.lesson.pages).length || n.can_generate_lab)).length,
      hasActivityBlocks:targets.filter(n=>[...n.blocks,...(n.lesson?.pages || []).flatMap(p=>p.blocks)]
        .some(b=>['lab','tree-representation','binary-traversal'].includes(b.type))).length})
  }
}

// Optional measurement on the same chapter. Count Three.js submissions, not
// callbacks. Run separately from the reduced-motion path above.
async function auditFrames(page, go, fieldId, groupButtons, btn, record) {
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.addInitScript(() => {
    window.__THREE_DEVTOOLS__ = new EventTarget()
    window.__THREE_DEVTOOLS__.addEventListener('observe',({detail:r})=>{
      if(!r.isWebGLRenderer || !r.domElement.matches('[data-atlas-source]')) return
      const render=r.render, times=[]
      r.render=function(...args){
        const output=render.apply(this,args)
        times.push(performance.now())
        return output
      }
      const gl=r.getContext(), debug=gl.getExtension('WEBGL_debug_renderer_info')
      window.measureAtlas=()=>({
        frames:times.length,info:{...r.info.render},memory:{...r.info.memory},
        buffer:[gl.drawingBufferWidth,gl.drawingBufferHeight],
        gpu:debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : 'unknown'
      })
      window.phaseTimes=()=>times.slice()
      window.auditInterval=(start,first,phase)=>{
        const duration=performance.now()-start, info=window.measureAtlas(), times=window.phaseTimes().slice(first)
        const delta=times.slice(1).map((v,i)=>v-times[i]).sort((a,b)=>a-b)
        if(!delta.length) throw new Error('No frame interval to measure for '+phase)
        const q=p=>+delta[Math.ceil(delta.length*p)-1].toFixed(2)
        return {n:times.length,seconds:+(duration/1000).toFixed(3),fps:+(times.length*1000/duration).toFixed(1),
          p50:q(.5),p95:q(.95),max:q(1),over33:delta.filter(d=>d>33.3).length,
          over50:delta.filter(d=>d>50).length, frame:info.info.frame, calls:info.info.calls,
          triangles:info.info.triangles,buffer:info.buffer,memory:info.memory}
      }
    })
  })
  await go(fieldId,'landscape')
  await page.waitForFunction(()=>window.measureAtlas?.().frames>0)
  if(await btn('深色').isVisible()) await btn('深色').click()
  await groupButtons.first().click()
  await page.waitForTimeout(3600)
  const stats=()=>page.evaluate(()=>window.measureAtlas())
  record('device',await stats())
  for (const phase of ['idle','drag','release']) {
    if(phase==='drag'){
      // Keep the same 246px orbit. Labels move with course size, so select
      // a bare patch of map instead of right-clicking a lesson.
      const y=await page.evaluate(()=>{
        for(const h of [455,510,380,585,310,670,230]) {
          if(document.elementFromPoint(902,h)?.matches('[data-atlas-source]'))return window.dragY=h
        }
      })
      assert.ok(y)
      record('drag-origin',[902,y])
      await page.mouse.move(902,y)
      await page.locator('[data-atlas-source]').evaluate(el=>el.addEventListener('pointerdown',e=>window.auditPointer=e.pointerId,{once:true}))
      await page.mouse.down({button:'right'})
      assert.ok(await page.evaluate(()=>window.auditPointer), 'Expected the test drag to start on the canvas')
    }
    const result=await page.evaluate(async phase=>{
      const canvas=document.querySelector('[data-atlas-source]')
      const move=x=>canvas.dispatchEvent(new PointerEvent('pointermove',{
        clientX:x,clientY:window.dragY,button:2,pointerId:window.auditPointer,pointerType:'mouse',bubbles:true,
        buttons:2}))
      const start=performance.now(), first=window.measureAtlas().frames
      await new Promise(resolve=>{
        function next(){
          const elapsed=performance.now()-start
          if(elapsed>=10000)return resolve()
          if(phase==='drag')move(902+123*Math.sin(elapsed*.0025))
          requestAnimationFrame(next)
        }
        next()
      })
      return window.auditInterval(start,first,phase)
    },phase)
    if(phase==='drag') await page.mouse.up({button:'right'})
    record(phase,result)
  }
  // V4.9 folds the directory on a real drag. Restore the original, visible
  // directory before the timed hops; never click through hidden controls.
  if(await btn('课程目录').isVisible()){
    await btn('课程目录').click()
    await groupButtons.first().waitFor()
    await page.waitForTimeout(600)
    record('restored-index',true)
  }
  // Five two-second camera hops. Use DOM click to avoid counting pointer
  // scheduling outside this interval. Keep the original geometry and DPR.
  record('flights',await page.evaluate(async()=>{
    const buttons=Array.from(document.querySelectorAll('.directory section button[aria-expanded]'))
    const start=performance.now(), first=window.measureAtlas().frames
    for(let i=0;i<5;i++){
      buttons[(i+1)%2].click()
      await new Promise(resolve=>setTimeout(resolve,2000))
    }
    return window.auditInterval(start,first,'flights')
  }))
  await groupButtons.first().click()
  await page.waitForTimeout(2100)
  const delta=async()=>{
    await page.waitForTimeout(550)
    const start=await stats()
    await page.waitForTimeout(1200)
    return (await stats()).frames-start.frames
  }
  await page.locator('[data-course-node]').first().click()
  await btn('关闭文档').waitFor()
  record('reader-frames',await delta())
  await btn('关闭文档').click()
  await page.waitForTimeout(3100)
  const cycles=[]
  for(let i=0;i<10;i++){
    await groupButtons.nth((i+1)%2).click()
    await page.waitForTimeout(2020)
    cycles.push((await stats()).memory)
  }
  record('switch-memory',[cycles[0],cycles.at(-1)])
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))})
  record('simulated-hidden-frames',await delta())
  await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))})
  record('visible-frames',await delta())
  await page.emulateMedia({reducedMotion:'reduce'})
  record('reduced-frames',await delta())
}

// Exercise the dedicated locate control, independently of direct directory
// reading. Count a pin only if a real pointer can hit it after the camera settles.
async function auditLocations(page, go, get, projects, groups, btn, record) {
  let first
  const failures=[]
  const travel=process.env.KT_AUDIT_TRAVEL === '1'
  if(travel) await page.emulateMedia({reducedMotion:'no-preference'})
  for (const item of projects) {
    const p = await get('projects/' + encodeURIComponent(item.id))
    if (p.format !== 'custom') continue
    const nodes=p.regions.flatMap(r=>r.nodes).filter(n=>!n.teaching_role||n.teaching_role==='lesson')
    const expected=new Map(nodes.map(n=>[n.id,n]))
    await go(item.id,'landscape')
    await groups.first().waitFor()
    const inspected=[]
    for(let i=0;i<await groups.count();i++){
      const g=groups.nth(i)
      if(await g.getAttribute('aria-expanded')==='false') await g.click()
      const entries=page.locator('[data-course-node]')
      for(const entry of await entries.all()) {
        const id=await entry.getAttribute('data-course-node')
        const node=expected.get(id)
        assert.ok(node,id)
        if (!first) first={project:item.id,title:node.title}
        await entry.locator('..').getByRole('button',{name:'定位'+node.title,exact:true}).click()
        const measure=()=>page.locator('[data-pos] button').evaluateAll((els,{title,id})=>{
          const matches=els.filter(e=>e.getAttribute('aria-label')===title && e.dataset.lessonId===id)
          if(matches.length!==1) return {visible:false,hit:false,ambiguous:matches.length}
          const el=matches[0], rect=el.getBoundingClientRect()
          const x=rect.left+rect.width/2, y=rect.top+rect.height/2
          const visible=getComputedStyle(el).visibility==='visible' && rect.width>0 && rect.height>0 &&
            rect.left>=0 && rect.right<=innerWidth && rect.top>=0 && rect.bottom<=innerHeight
          return {visible,hit:visible&&el.contains(document.elementFromPoint(x,y)),x,y}
        },{title:node.title,id})
        await page.waitForTimeout(travel?2200:300)
        let m=await measure()
        if(!m.hit) {
          await page.waitForTimeout(500)
          m=await measure()
        }
        const row={id,title:node.title,visible:m.visible,hit:m.hit,ambiguous:m.ambiguous}
        if(m.hit){
          await page.mouse.click(m.x,m.y)
          const dialog=page.getByRole('dialog',{name:node.title,exact:true})
          await dialog.waitFor()
          assert.equal(await dialog.getAttribute('data-reading-node'),id)
          row.opened=true
          const pages=node.lesson?.pages.filter(p=>!p.placeholder) || []
          if(pages.length){
            const heading=await dialog.locator('article header h3').first().innerText()
            assert.ok(pages.some(p=>p.title===heading),id)
            row.article=true
          }
          await btn('关闭文档').click()
          await dialog.waitFor({state:'hidden'})
        }
        inspected.push(row)
      }
    }
    assert.deepEqual(inspected.map(n=>n.id).sort(),[...expected.keys()].sort())
    failures.push(...inspected.filter(row=>!row.opened).map(row=>item.id+'/'+row.id))
    const count=k=>inspected.filter(n=>n[k]).length
    record('locate/'+p.title,{all:inspected.length,visible:count('visible'),hit:count('hit'),
      opened:count('opened'),article:count('article'),missed:inspected.filter(x=>!x.hit)})
  }
  // Include all misses in checks.json, but never sign off on a partial run.
  if (failures.length) assert.fail('Unreachable pins: ' + failures.join(', '))
  // This part uses a fresh app document with scene creation unavailable.
  await page.addInitScript(()=>{
    const original=HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext=function(kind,...args) {
      return kind.startsWith('webgl') ? null : original.call(this,kind,...args)
    }
  })
  await go(first.project,'landscape')
  await page.getByText('三维地图不可用，仍可从目录阅读').waitFor()
  await page.getByLabel('搜索知识点').fill(first.title)
  await page.locator('[data-course-node]').first().click()
  await page.getByRole('dialog',{name:first.title,exact:true}).waitFor()
  record('no-webgl',first.title)
}
