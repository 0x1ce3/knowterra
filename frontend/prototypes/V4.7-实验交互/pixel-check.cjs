// Separate from timing tests. Sample actual pixels from each GL-blitted
// canvas on each observed rAF. A transparent pixel inside the glass means
// the fallback could show even if a ready attribute happened to survive.
const {chromium}=require('./browser.cjs')
const fs=require('fs'),assert=require('assert/strict'),{pathToFileURL}=require('url')
const file=pathToFileURL(process.cwd()+'/知洲 · 山海行纪.html')
const sha256=require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex')
;(async()=>{
 const b=await chromium.launch({channel:'msedge',args:['--enable-gpu']})
 const results=[]
 try{
 for(const variant of ['original','adapted']){
   const p=await b.newPage({viewport:{width:1440,height:900},offline:true})
   p.on('pageerror',e=>{console.error(e);process.exitCode=1})
   await p.goto(file.href+'?style='+variant)
   await p.waitForFunction(()=>window.mapStats?.().frame>5,null,{timeout:60000})
   assert.equal(await p.locator('html').getAttribute('data-glass'),variant)
   const wait=t=>p.waitForTimeout(t)
   await wait(650)
   await p.evaluate(()=>{
     const probe=document.createElement('canvas')
     probe.width=5;probe.height=5
     const ctx=probe.getContext('2d',{willReadFrequently:true})
     const known=new WeakSet()
     window.report={frames:0,canvases:0,empty:0,alphaMin:255,steadyDelta:0,actions:{}}
     window.action='initial'
     let prev=null
     function sample(){
       report.frames++
       const phase=report.actions[action]??={frames:0,canvases:0,empty:0}
       phase.frames++
       for(const el of document.querySelectorAll('[data-glass-host]:not(.filters)')){
         if(!el.getClientRects().length||getComputedStyle(el).visibility==='hidden')continue
         if(el.hasAttribute('data-glass-ready'))known.add(el)
         if(!known.has(el))continue
         const c=el.querySelector(':scope > canvas')
         const w=c.width,h=c.height
         // 5 x 5 interior patch away from the contour, centered horizontally.
         ctx.clearRect(0,0,5,5)
         if(w&&h)ctx.drawImage(c,Math.round(w*.5)-2,Math.round(h*.44)-2,5,5,0,0,5,5)
         const pixels=ctx.getImageData(0,0,5,5).data
         let alpha=0,luma=0
         for(let k=0;k<100;k+=4){
           alpha+=pixels[k+3]/25
           luma+=(.2126*pixels[k]+.7152*pixels[k+1]+.0722*pixels[k+2])/25
         }
         report.alphaMin=Math.min(report.alphaMin,Math.round(alpha))
         phase.canvases++;report.canvases++
         if(alpha<225){phase.empty++;report.empty++}
         if(el.matches('.directory')){
           if(prev!=null&&['read','lens','next','other'].includes(action))report.steadyDelta=Math.max(report.steadyDelta,Math.abs(luma-prev))
           prev=luma
         }
       }
       requestAnimationFrame(sample)
     }
     requestAnimationFrame(sample)
   })
   const run=async(action,fn,ms=550)=>{await p.evaluate(x=>window.action=x,action);await fn();await wait(ms)}
   await run('flight',()=>p.locator('.topic').getByText('二叉树遍历',{exact:true}).click(),2150)
   await run('next',()=>p.getByText('下一步',{exact:true}).click())
   await run('read',()=>p.getByText('标记已读',{exact:true}).click())
   await run('lens',()=>p.getByTitle('地图放大镜 · L').click())
   await run('other',async()=>{for(let n=0;n<5;n++){await p.keyboard.press('l');await wait(95)}})
   // With no more environment frames a late hover/lens repaint still
   // needs a valid map. Exercise this separately from tracking motion.
   await p.emulateMedia({reducedMotion:'reduce'})
   await wait(220)
   const stopped=await p.evaluate(()=>mapStats().frame)
   await run('lens',async()=>{
     await p.keyboard.press('l');await wait(180)
     await p.keyboard.press('ArrowRight');await wait(200)
     await p.keyboard.press('Escape')
   })
   assert.equal(await p.evaluate(()=>mapStats().frame),stopped)
   await p.emulateMedia({reducedMotion:'no-preference'})
   await run('zoom',async()=>{for(let n=0;n<4;n++){await p.getByTitle(n%2?'放大':'缩小',{exact:true}).click();await wait(180)}},1250)
   const out=await p.evaluate(()=>window.report)
   console.log(variant,out)
   results.push({variant,sha256,...out});await p.close()
 }
 fs.writeFileSync('screens/pixels.json',JSON.stringify(results,null,2))
 for(const run of results){assert(run.frames>50&&run.canvases>run.frames*3);assert.equal(run.empty,0);assert(run.steadyDelta<6)}
 } finally {await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
