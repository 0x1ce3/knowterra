// Real Playwright mouse events (trusted input) in a browser with local files.
// No CDP video recording or pixel readbacks during measurement.
const {chromium}=require('./browser.cjs')
const fs=require('fs'),path=require('path'),{pathToFileURL}=require('url'),assert=require('node:assert/strict')
const viewport={width:1440,height:900}
async function test(b,baseline){
 const p=await b.newPage({offline:true,viewport,deviceScaleFactor:1})
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 p.on('console',e=>{if(e.type()==='error')errors.push(e.text())})
 const location=path.resolve(baseline?'../V4.5.1-山海行纪':'.','知洲 · 山海行纪.html')
 const version=baseline?'4.5.1':'4.5.2'
 await p.goto(pathToFileURL(location).href+(baseline?'?style=original':''))
 await p.waitForFunction(()=>window.mapStats?.().frame>4,null,{timeout:60000})
 await p.waitForSelector('.directory[data-glass-ready]')
 assert.equal(await p.locator('html').getAttribute('data-glass'),'original')
 await p.mouse.move(540,390)
 await p.waitForTimeout(1300)
 const phases=[]
 await p.evaluate(()=>{
   const map=document.querySelector('.map-canvas')
   let active=false, events=0,steps=[],last=0,missed=0,started
   const ready=new WeakSet()
   window.begin=()=>{
     steps=[];events=0;missed=0;last=mapStats().frame;active=true;started=Date.now()
   }
   window.endMeasure=()=>{active=false;return {steps,events,missed,started,ended:Date.now()}}
   map.addEventListener('pointermove',e=>{if(active&&e.isTrusted&&e.buttons===2)events++})
   requestAnimationFrame(function measure(t){
     if(active){
       const {frame,a,e,time,x,y,deferred}=mapStats()
       if(frame!==last){
         steps.push({t,a,e,time,x,y,deferred,w:map.width,h:map.height})
         last=frame
       }
       if([...document.querySelectorAll('.directory,.reader,.map-tools,.head-tools')].some(el=>{
         if(el.hasAttribute('data-glass-ready')){ready.add(el);return false}
         return ready.has(el)
       }))missed++
     }
     requestAnimationFrame(measure)
   })
 })
 async function record(label){
   const {events,steps,missed,started,ended}=await p.evaluate(()=>endMeasure())
   assert(steps.length>=3)
   const t=steps.map(x=>x.t)
   const gaps=t.slice(1).map((x,i)=>x-t[i]).sort((a,b)=>a-b)
   const r=n=>+n.toFixed(2)
   const a=steps.slice(1).reduce((n,x,i)=>n+Math.abs(x.a-steps[i].a),0)
   const phase={label,events,started,ended,frames:steps.length,ms:r(t.at(-1)-t[0]),fps:r(1000*gaps.length/(t.at(-1)-t[0])),
     p95:r(gaps[Math.ceil(gaps.length*.95)-1]),max:r(gaps.at(-1)),over50:gaps.filter(n=>n>50).length,
     angleDistance:r(a),readyLossFrames:missed}
   if(!baseline)assert.equal(missed,0)
   assert(steps.every(s=>s.w===1440&&s.h===900))
   assert(steps.at(-1).time>steps[0].time)
   if(label.startsWith('环顾')){assert(events>=90);assert(a>6)}
   phases.push(phase)
   console.log(version,label,phase.fps,phase.p95,phase.over50,events)
   return steps.at(-1)
 }
 for(let i=0;i<2;i++){
   const start=await p.evaluate(()=>mapStats())
   await p.mouse.down({button:'right'})
   await p.evaluate(()=>begin())
   await p.mouse.move(1090,420,{steps:40})
   await p.mouse.move(350,373,{steps:55})
   await p.mouse.move(540,390,{steps:18})
   await p.mouse.up({button:'right'})
   await p.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok(0)))))
   await record('环顾 '+(i+1))
   await p.waitForTimeout(480)
   const end=await p.evaluate(()=>mapStats())
   assert(Math.abs(end.a-start.a)<.01&&Math.abs(end.e-start.e)<.01,'Drift on release')
 }
 for(const name of ['时间复杂度','二叉树遍历','归并排序','时间复杂度','二叉树遍历','归并排序']){
   await p.locator('.index .topic').getByText(name,{exact:true}).evaluate(el=>{window.begin();el.click()})
   await p.waitForFunction(()=>mapStats().flying)
   await p.waitForFunction(()=>!mapStats().flying)
   await record(name)
   assert.equal(await p.locator('article h1').innerText(),name)
 }
 assert.deepEqual(errors,[])
 const result={version,viewport,errors,phases,sha256:require('crypto').createHash('sha256').update(fs.readFileSync(location)).digest('hex')}
 await p.close()
 return result
}
;(async()=>{
 const b=await chromium.launch({channel:'msedge',args:['--enable-gpu']})
 try{
   const results=[]
   const reverse=process.argv.includes('--reverse')
   for(const old of reverse?[false,true]:process.argv.includes('--head')?[false]:[true,false])results.push(await test(b,old))
   fs.writeFileSync('screens/'+(reverse?'drag-reverse':results.length===1?'drag-head':'drag')+'.json',JSON.stringify(results,null,2))
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
