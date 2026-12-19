const {chromium}=require('./browser.cjs')
const fs=require('node:fs'),assert=require('node:assert/strict')
const registry=require('./liquid-glass.json')
const patched=registry.files.filter(f=>fs.readFileSync('src/'+f.target,'utf8')!==f.content)
assert.deepEqual(patched.map(f=>f.target.split('/').pop()).sort(),['engine.ts','glass-layer.tsx'])
const current=fs.readFileSync('src/components/liquid-glass/engine.ts','utf8')
const upstream=patched.find(f=>f.target.endsWith('engine.ts')).content
for(const [start,end] of [['export const PULL =','export const QUICK'],['const stepPull =','const aimOf ='],['const VERTEX =','function createEngine()'],['export const MIRROR =','export const GLOW_SMALL']]){
 const piece=src=>src.slice(src.indexOf(start),src.indexOf(end,src.indexOf(start)))
 if(start==='const VERTEX =')assert(current.includes(piece(upstream).trim()))
 else if(upstream.indexOf(end,upstream.indexOf(start))>0)assert.equal(piece(current),piece(upstream))
}
console.log('Official files unchanged:',registry.files.length-patched.length,'; shader and pull intact')
;(async()=>{
 const b=await chromium.launch({channel:'msedge',args:['--enable-gpu']})
 try{
 const p=await b.newPage({offline:true,viewport:{width:1440,height:900}})
 const errors=[]
 p.on('pageerror',m=>errors.push(m.message));p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
 await p.addInitScript(()=>{
   const get=HTMLCanvasElement.prototype.getContext,draw=CanvasRenderingContext2D.prototype.drawImage
   const contexts=new Set()
   const counts=window.lightTest={contexts:0,mapReads:0,draws:0}
   HTMLCanvasElement.prototype.getContext=function(...args){
     const c=get.apply(this,args)
     if(c&&args[0]==='webgl2'&&!contexts.has(c)){
       contexts.add(c);counts.contexts++
       if(!this.matches('.map-canvas')){
         const f=c.drawArrays
         c.drawArrays=function(...a){counts.draws++;return f.apply(this,a)}
       }
     }
     return c
   }
   CanvasRenderingContext2D.prototype.drawImage=function(...args){
      if(args[0]?.matches?.('.map-canvas'))counts.mapReads++
      return draw.apply(this,args)
   }
 })
 await p.goto(require('url').pathToFileURL(process.cwd()+'/知洲 · 山海行纪.html').href)
 const wait=ms=>p.waitForTimeout(ms)
 const shot=name=>p.screenshot({path:'screens/'+name+'.png'})
 const tally=()=>p.evaluate(()=>({...lightTest,hosts:document.querySelectorAll('[data-glass-host]:not(.filters)').length,ready:document.querySelectorAll('[data-glass-ready]').length}))
 await p.waitForFunction(()=>window.mapStats?.().frame>6)
 await wait(1120)
 const a=await tally()
 console.log('Map',a)
 assert.equal(a.contexts,2);assert.equal(a.hosts,9);assert.equal(a.ready,a.hosts)
 assert(a.mapReads>0&&a.draws>0)
 assert(await p.evaluate(()=>{const d=document.querySelector('.chapters'); return d.scrollHeight<=d.clientHeight+1}))
 const getPixels=()=>p.locator('.directory > canvas').evaluate(c=>{
   const ctx=c.getContext('2d'),w=c.width,h=c.height,px=ctx.getImageData(0,0,w,h).data
   const rows=[]
   for(let i=20;i<h-20;i+=17)for(let j=20;j<w-20;j+=12)rows.push(...px.slice((i*w+j)*4,(i*w+j)*4+3))
   return rows
 })
 const f1=await getPixels()
 await shot('glass')
 await p.getByTitle('地图放大镜 · L').click()
 await p.waitForSelector('.inspector[data-glass-ready]')
 await wait(430)
 const lens=p.locator('.inspector'),r=await lens.boundingBox()
 await p.mouse.move(r.x+r.width/2,r.y+r.height/2)
 await p.mouse.down();await p.mouse.move(1154,594,{steps:22});await wait(190)
 await shot('magnifier')
 await p.mouse.up()
 const x=(await lens.boundingBox()).x
 await p.keyboard.press('ArrowLeft')
 assert((await lens.boundingBox()).x<x)
 await p.keyboard.press('Escape')
 assert.equal(await lens.count(),0)
 await p.mouse.move(810,409);await p.mouse.down({button:'right'})
 for(let i=0;i<36;i++){await p.mouse.move(810+4*i,409+1.3*i);await wait(13)}
 const mid=await tally(),f2=await getPixels()
 await p.mouse.up({button:'right'})
 await wait(2350)
 const delta=f1.reduce((k,v,i)=>k+Math.abs(v-f2[i]),0)/f1.length
 console.log('After drag',mid,'mean absolute RGB difference',delta.toFixed(2))
 assert(f1.length===f2.length&&delta>4&&mid.mapReads-a.mapReads>=5)
 await shot('angle')
 const c=await tally();await wait(400);const idle=await tally()
 console.log('Idle draw delta',idle.draws-c.draws)
 assert.equal(c.draws,idle.draws)
 await p.keyboard.press('h');await wait(510);await shot('plain');await p.keyboard.press('h')
 await p.locator('.index .topic').getByText('二叉树遍历',{exact:true}).click()
 await p.waitForSelector('.reader[data-glass-ready]');await wait(2000)
 const d=await tally()
 assert.equal(d.ready,d.hosts);assert.equal(d.contexts,2)
 console.log('Reader',d)
 for(let i=0;i<3;i++)await p.getByText('下一步',{exact:true}).click()
 await p.getByText('标记已读',{exact:true}).click()
 await p.mouse.move(782,608)
 await wait(560)
 await shot('traversal')
 assert.deepEqual(errors,[])
 console.log('PASS WebGL2 glass, live backdrop, idle stop, optical zoom, reader, no console errors')
 }finally{await b.close()}
})()