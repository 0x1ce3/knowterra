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
    await page.addInitScript(()=>{
      window.__THREE_DEVTOOLS__=new EventTarget()
      window.__THREE_DEVTOOLS__.addEventListener('observe',({detail:r})=>{
        if(!r.isWebGLRenderer || !r.domElement.matches('[data-atlas-source]'))return
        const render=r.render
        r.render=function(scene,camera,...args){
          window.mapCamera=camera
          return render.call(this,scene,camera,...args)
        }
      })
    })
    const inspect=async (phase,min=1)=>{
      const stats=await page.evaluate(()=>{
        const camera=window.mapCamera, rects=[]
        let names=0, drift=0, blocked=0, overlap=0
        for(const el of document.querySelectorAll('[data-pos]')){
          if(getComputedStyle(el).visibility!=='visible')continue
          const b=el.querySelector('button'),r=b.getBoundingClientRect()
          const x=r.left+r.width/2,y=r.top+r.height/2
          const p=camera.position.clone().set(...el.dataset.pos.split(',').map(Number)).project(camera)
          drift=Math.max(drift,Math.hypot(x-(1+p.x)*innerWidth/2,y-(1-p.y)*innerHeight/2))
          if(!b.contains(document.elementFromPoint(x,y)))blocked++
          if(rects.some(t=>r.left<t.right&&r.right>t.left&&r.top<t.bottom&&r.bottom>t.top))overlap++
          if(r.width>40)names++
          rects.push(r)
        }
        return {visible:rects.length,names,drift,blocked,overlap}
      })
      console.log(phase,JSON.stringify(stats))
      assert.ok(stats.visible>=min && stats.names<=(page.viewportSize().width<620?2:4))
      assert.ok(stats.drift<1 && !stats.blocked && !stats.overlap)
    }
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
    await inspect('chapter',3)
    const icon=page.locator('[data-compact] button:visible').first()
    if(await icon.count()){
      await icon.hover()
      await page.waitForTimeout(240)
      await inspect('hover')
    }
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
    await inspect('pan')
    const scenery=async (name,esc)=>{
      const canvas=await page.locator('canvas[data-atlas-source]').elementHandle()
      await button('仅看风景').click()
      await button('恢复地图导航').waitFor()
      assert.equal(await page.locator('[data-pos], .directory:visible, .terra-world-header:visible, .terra-tutor-trigger:visible').count(),0)
      await shot(name)
      if(esc)await page.keyboard.press('Escape')
      else await button('恢复地图导航').click()
      await button('仅看风景').waitFor()
      assert.ok(await canvas.evaluate(el=>el.isConnected))
      assert.ok(await page.locator('.terra-world-header').isVisible())
      await page.waitForTimeout(320)
      await inspect('resume')
    }
    await scenery('scenery',true)
    await button('课程目录').click()
    assert.equal(await list.evaluate(el=>el.scrollTop),105)
    await button('固定目录').click()
    await drag(40,-6,'right')
    assert.ok(await list.isVisible())
    await shot('pinned')
    await inspect('pinned')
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
    await page.setViewportSize({width:390,height:844})
    await page.reload()
    await page.locator('[data-pos] button:visible').first().waitFor()
    await shot('phone')
    await inspect('phone')
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await scenery('phone-scenery',false)
    if (process.env.KT_LAB_SHOTS) {
      // Identical source, viewport, directory action and pan for all three
      // art directions. The comparison override must stay local to this URL.
      await page.setViewportSize({width:1440,height:900})
      for (const kind of ['basin','sound','highlands']) {
        await page.goto(base+'/?atlas=landscape&project='+encodeURIComponent(project)+'&landform='+kind)
        await page.locator('[data-landform="'+kind+'"] [data-pos] button:visible').first().waitFor()
        await groups.first().click()
        await page.waitForTimeout(420)
        await drag(-535,-18)
        await open.waitFor()
        await shot('city-'+kind)
        await inspect(kind)
        await button('仅看风景').click()
        await button('恢复地图导航').waitFor()
        await shot('scenery-'+kind)
      }
    }
    console.log({expanded,compact,errors})
    assert.deepEqual(errors,[])
  } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
