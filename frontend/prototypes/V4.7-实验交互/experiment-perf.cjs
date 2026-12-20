// Normal motion, same canvas and scene before, during and after the lab.
// Slider timings measure pointermove capture to SVG path mutation,
// not GPU FPS. Actual world frames use WebGLRenderer.info.render.frame.
const {chromium}=require('./browser.cjs')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const base=process.argv.includes('--base'), repeat=process.argv.includes('--repeat')
const file=require('node:url').pathToFileURL(process.cwd()+(base?'/screens/aa7e01c.html':'/知洲 · 山海行纪.html'))
const viewport={width:1440,height:900}
;(async()=>{
  const browser=await chromium.launch({channel:'msedge',args:['--enable-gpu']})
  const errors=[]
  const sha256=require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  const report={browser:browser.version(),sha256,viewport,rounds:[],errors}
  try{
    const p=await browser.newPage({viewport,deviceScaleFactor:1,offline:true,reducedMotion:'no-preference'})
    p.on('pageerror',e=>errors.push(e.message))
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    await p.goto(file.href+'?theme=light')
    const wait=ms=>p.waitForTimeout(ms)
    const sample=()=>p.evaluate(()=>{
      const {frame,memory,triangles,time,x,y,z,e,a,rail}=mapStats()
      const canvas=document.querySelector('.map-canvas')
      return {frame,time,...memory,triangles,pose:[x,y,z,e,a,rail],width:canvas.width,height:canvas.height,canvases:document.querySelectorAll('canvas').length}
    })
    await p.waitForFunction(()=>window.mapStats?.().frame>5&&!mapStats().flying)
    p.setDefaultTimeout(8000)
    await wait(500)
    const baseline=report.baseline=await sample()
    await wait(1000)
    report.beforeFrames=(await sample()).frame-baseline.frame
    assert.ok(report.beforeFrames>0)
    assert.equal(baseline.width,1440)
    assert.equal(baseline.height,900)
    const open=()=>p.getByTitle('打开通用实验台').click()
    const dialog=p.getByRole('dialog')
    for(let round=0;round<5;round++){
      await open()
      if(round===0)await dialog.getByRole('radio',{name:'Fourier 级数'}).click()
      await dialog.locator('.lab-panel[data-glass-ready]').waitFor()
      await wait(380)
      const start=await sample()
      if(!round)await wait(1000)
      const before=await sample()
      const track=dialog.locator('[data-control=terms] [data-slot=slider-track]')
      const bounds=await track.boundingBox()
      assert.ok(bounds.width>100)
      const target=dialog.locator('[data-control=terms] [role=slider]')
      const initial=await target.inputValue()
      const from=Number(initial)<=8 ? .05 : .95
      const x=bounds.x+from*bounds.width,y=bounds.y+bounds.height/2
      await p.mouse.move(x,y)
      await p.mouse.down()
      await p.evaluate(()=>{
        const path=document.querySelector('.lab-line')
        const view={latencies:[],pending:null}
        window.pathProbe=view
        const track=document.querySelector('[data-control=terms]')
        // Count changed d attributes, not every mouse event. HTML controls
        // have discrete ticks, so time between ticks is not latency.
        const input=()=>{view.pending=performance.now()}
        track.addEventListener('pointermove',input,true)
        const observer=new MutationObserver(()=>{
          if(view.pending===null)return
          view.latencies.push(performance.now()-view.pending)
          view.pending=null
        })
        observer.observe(path,{attributes:true,attributeFilter:['d']})
        view.stop=()=>{observer.disconnect();track.removeEventListener('pointermove',input,true);return view.latencies}
      })
      await p.mouse.move(bounds.x+(1-from)*bounds.width,y,{steps:42})
      await p.mouse.up()
      await wait(220)
      const after=await sample()
      const final=await target.inputValue()
      const latency=await p.evaluate(()=>pathProbe.stop())
      latency.sort((a,b)=>a-b)
      const data={idleFrames:before.frame-start.frame,dragFrames:after.frame-before.frame,
        changedPaths:latency.length,initial,final,inputToDOMp95ms:+latency[Math.floor(latency.length*.95)]?.toFixed(2),over50:latency.filter(n=>n>50).length}
      report.rounds.push(data)
      assert.notEqual(final,initial)
      assert.ok(latency.length>=5)
      assert.equal(after.time,start.time)
      assert.equal(after.frame,start.frame)
      await p.keyboard.press('Escape')
      await dialog.waitFor({state:'detached'})
      await wait(530)
      const end=await sample()
      data.resumeFrames=end.frame-after.frame
      assert.ok(data.resumeFrames>0)
      for(const field of ['pose','geometries','textures','width','height','canvases','triangles'])assert.deepEqual(end[field],baseline[field],field)
      report.end=end
    }
    await p.locator('.index .topic').getByText('二叉树遍历',{exact:true}).click()
    await p.waitForFunction(()=>mapStats().flying)
    await open()
    await wait(150)
    const frozen=await sample()
    await wait(340)
    assert.deepEqual((await sample()).pose,frozen.pose)
    await p.keyboard.press('Escape')
    await p.waitForFunction(()=>!mapStats().flying)
    assert.notDeepEqual((await sample()).pose,frozen.pose)
    assert.equal(await p.locator('article h1').innerText(),'二叉树遍历')
    report.resumedFlight=true
    assert.deepEqual(errors,[])
    console.log('PASS normal motion, five round trips and flight interruption',JSON.stringify(report))
  }finally{
    fs.writeFileSync('screens/experiment-perf'+(base?'-base':repeat?'-repeat':'')+'.json',JSON.stringify(report,null,2))
    await browser.close()
  }
})().catch(err=>{console.error(err);process.exitCode=1})
