// Browser-only observation. Track source reads and actual glass canvas writes
// between camera frames, including very small moves near the end of a flight.
const {chromium}=require('./browser.cjs')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {pathToFileURL}=require('node:url'), {createHash}=require('node:crypto')
const file=path.resolve('知洲 · 山海行纪.html')
const mobile=process.argv.includes('--mobile'),dpr=process.argv.includes('--hidpi')?1.5:1
const report={dpr,sha256:createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
  phases:[],errors:[],viewport:mobile?{width:390,height:844}:{width:1440,height:900}}
function install(){
  const draw=CanvasRenderingContext2D.prototype.drawImage
  const records=new WeakMap(),reads=new Map()
  CanvasRenderingContext2D.prototype.drawImage=function(source,...args){
    const value=draw.call(this,source,...args)
    if(!window.mapStats)return value
    const frame=mapStats().frame
    if(source.matches?.('[data-atlas-source]')){
      reads.set(frame,(reads.get(frame)||0)+1)
    }else if(this.canvas.parentElement?.hasAttribute('data-glass-host')){
      records.set(this.canvas,frame)
    }
    return value
  }
  const names=['directory','reader','head-tools','map-tools','pin','strip-card','inspector']
  const selector=names.map(n=>'.'+n+'[data-glass-ready] > canvas').join(',')
  let active,last,seen=new Set(),armed=false
  window.beginSync=label=>{
    // Arm after the world loop is installed. A pointer event mutates
    // the pose before the next WebGL draw; observe it after that draw.
    if(!armed){requestAnimationFrame(check);armed=true}
    active={label,frames:0,hosts:{},shortReads:0,misses:[]}
    last=mapStats()
  }
  window.endSync=()=>{const result=active;active=null;return result}
  function check(){
    requestAnimationFrame(check)
    if(!active)return
    const m=mapStats()
    if(m.frame===last.frame||['x','y','a','e','h','z'].every(k=>m[k]===last[k]))return
    last=m;active.frames++
    let fresh=0
    const now=new Set()
    for(const c of document.querySelectorAll(selector)){
      const el=c.parentElement
      const key=names.find(n=>el.classList.contains(n))
      if(el.closest('[data-pos]')?.style.visibility==='hidden'||!el.offsetWidth||!el.offsetHeight)continue
      const group=active.hosts[key]??={total:0,current:0,firstMiss:0}
      group.total++
      if(records.get(c)===m.frame){group.current++;fresh++}
      else {
        if(!seen.has(c))group.firstMiss++
        if(active.misses.length<6)active.misses.push({key,frame:m.frame,previous:records.get(c),reads:reads.get(m.frame),at:active.frames})
      }
      now.add(c)
    }
    if((reads.get(m.frame)||0)<fresh)active.shortReads++
    seen=now
  }
}
;(async()=>{
 const b=await chromium.launch({channel:'msedge',args:['--enable-gpu']})
 try{
   const p=await b.newPage({offline:true,viewport:report.viewport,deviceScaleFactor:dpr})
   p.on('pageerror',e=>report.errors.push(e.message))
   p.on('console',e=>{if(e.type()==='error')report.errors.push(e.text())})
   await p.addInitScript(install)
   await p.goto(pathToFileURL(file).href)
   await p.waitForSelector(mobile?'.strip-card[data-glass-ready]':'.directory[data-glass-ready]')
   report.preserved=await p.evaluate(()=>document.querySelector('.map-canvas').getContext('webgl2').getContextAttributes().preserveDrawingBuffer)
   assert.equal(report.preserved,true)
   const phase=async(label,fn)=>{
     await p.waitForTimeout(550)
     await p.evaluate(l=>beginSync(l),label)
     await fn()
     const results=await p.evaluate(()=>endSync())
     report.phases.push(results)
     console.log(label,results.frames,results.shortReads,Object.entries(results.hosts).map(([k,o])=>k+' '+o.current+'/'+o.total+' firstMiss='+o.firstMiss).join(' '))
   }
   const drag=async(button='right')=>{
     const x=mobile?135:512
     await p.mouse.move(x,345)
     assert.equal(await p.evaluate(x=>document.elementFromPoint(x,345).classList.contains('map-canvas'),x),true)
     await p.mouse.down({button})
     await p.mouse.move(mobile?290:863,435,{steps:55})
     await p.mouse.move(x,345,{steps:55})
   }
   for(const label of mobile?['mobile','mobile2','mobile3']:['world','collapsed','lens','reader']){
     if(label==='collapsed')await p.getByTitle('知识目录').click()
     if(label==='lens'){
       await p.getByTitle('知识目录').click()
       await p.keyboard.press('l')
     }
     if(label==='reader'){
       await p.keyboard.press('Escape')
       await p.locator('.topic').getByText('时间复杂度',{exact:true}).evaluate(el=>el.click())
       await p.waitForFunction(()=>!mapStats().flying&&document.querySelector('.reader[data-glass-ready]'))
     }
     await phase(label,()=>drag())
     await p.mouse.up({button:'right'})
   }
   if(!mobile){
   for(const name of ['二叉树遍历','归并排序']){
     await phase(name, async()=>{
       await p.locator('.topic').getByText(name,{exact:true}).evaluate(el=>el.click())
       await p.waitForFunction(()=>mapStats().flying)
       await p.waitForFunction(()=>!mapStats().flying)
     })
   }
   await phase('pan',()=>drag('left'))
   await p.mouse.up({button:'left'})
   await phase('zoom',async()=>{await p.mouse.wheel(0,-330);await p.waitForTimeout(950)})
   // Cross the copy budget in both directions with the same WebGL context.
   // On the dark map, check what the student sees immediately on release,
   // even if the last input and the end event arrive between two RAFs.
   await p.emulateMedia({reducedMotion:'reduce'})
   await p.locator('.theme-toggle').evaluate(el=>el.click())
   await p.waitForFunction(()=>mapStats().dusk===1)
   await p.evaluate(()=>{window.syncMap=document.querySelector('.map-canvas')})
   const size=dpr===1?{width:1984,height:1120}:{width:1120,height:720}
   await p.setViewportSize(size)
   await p.waitForFunction(({width,height})=>syncMap.width===width*devicePixelRatio &&
     syncMap.height===height*devicePixelRatio,size)
   await phase('resized-dark',()=>drag())
   await p.mouse.up({button:'right'})
   await p.setViewportSize(report.viewport)
   await p.waitForTimeout(450)
   report.ends=[]
   for(const end of ['pointerup','pointercancel','lostpointercapture']){
     await p.evaluate(()=>{
       syncMap.addEventListener('pointerdown',e=>{window.syncId=e.pointerId},{once:true})
     })
     await p.mouse.move(520,370)
     await p.mouse.down({button:'right'})
     const released=await p.evaluate(async end=>{
       const canvas=document.querySelector('.map-canvas')
       const before=mapStats()
       // Force a pending delta; the normal pointerup paths in the timing and
       // motion checks use trusted input and need not race the last move.
       const init={bubbles:true,pointerId:window.syncId,pointerType:'mouse',clientX:552,clientY:370}
       canvas.dispatchEvent(new PointerEvent('pointermove',{...init,buttons:2}))
       canvas.dispatchEvent(new PointerEvent(end,{...init,button:2}))
       const after=mapStats()
       await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
       const gl=canvas.getContext('webgl2')
       return {end,same:canvas===window.syncMap,preserved:gl.getContextAttributes().preserveDrawingBuffer,
         delta:after.a-before.a,frames:after.frame-before.frame,drift:mapStats().a-after.a}
     },end)
     await p.mouse.up({button:'right'})
     report.ends.push(released)
     assert(released.same && released.preserved===report.preserved && released.frames===1)
     assert(Math.abs(released.delta-32*.005)<1e-6 && released.drift===0)
   }
   }
   const expect=mobile?['strip-card','head-tools','map-tools','pin']:['directory','inspector','reader','pin','head-tools','map-tools']
   for(const name of expect)assert(report.phases.some(s=>s.hosts[name]?.total>3),'not exercised '+name)
   for(const s of report.phases){
     assert(s.frames>10)
     assert.equal(s.shortReads,0)
     for(const [k,x] of Object.entries(s.hosts)) assert.equal(x.current,x.total,s.label+' '+k)
   }
 }catch(e){report.errors.push(e.message)}
 finally{await b.close();fs.writeFileSync('screens/atlas-sync'+(mobile?'-mobile':dpr>1?'-hidpi':'')+'.json',JSON.stringify(report,null,2))}
 assert.deepEqual(report.errors,[])
})().catch(e=>{console.error(e);process.exitCode=1})
