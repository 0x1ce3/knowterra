const {chromium}=require('./browser.cjs')
const {pathToFileURL}=require('url'),assert=require('assert/strict'),fs=require('fs')
const url=file=>pathToFileURL(process.cwd()+'/'+file).href
const file='知洲 · 山海行纪.html'
;(async()=>{
 const browser=await chromium.launch({channel:'msedge',args:['--enable-gpu']})
 const evidence={}
 try {
 const page=await browser.newPage({offline:true,viewport:{width:1440,height:900}})
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 const wait=t=>page.waitForTimeout(t)
 const mouse=page.mouse
 page.setDefaultTimeout(60000)
 async function pull(loc,dx,dy){
   const b=await loc.boundingBox(),x=b.x+b.width/2,y=b.y+b.height/2
   await mouse.move(x,y);await wait(160);await mouse.down()
   await mouse.move(x+dx,y+dy,{steps:15});await wait(190)
   const held=await loc.evaluate(el=>({x:parseFloat(el.style.translate)||0,scale:el.style.scale}))
   await loc.evaluate(el=>{
      window.pullFrames=[]
      window.pullSettled=false
      const a=performance.now()
      function tick(t){
        window.pullFrames.push(parseFloat(el.style.translate)||0)
        if(t-a>350 && window.pullFrames.slice(-4).every(x=>x===0)){
          window.pullSettled=Math.round(t-a)
          return
        }
        if(t-a<4000)requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
   })
   await mouse.up();await page.waitForFunction(()=>window.pullSettled!==false,null,{timeout:5000})
   const frames=await page.evaluate(()=>window.pullFrames)
   const result={...held,settledMs:await page.evaluate(()=>window.pullSettled),min:Math.min(...frames),max:Math.max(...frames),rest:frames.at(-1)}
   console.log('spring',result)
   assert(Math.abs(held.x)>2&&held.scale)
   assert.equal(result.rest,0)
   assert(dx>0?result.min<0:result.max>0)
   return result
 }
 async function dragFilter(p,source,dest){
   const tab=n=>p.getByRole('radio',{name:n,exact:true})
   const a=await tab(source).boundingBox(),b=await tab(dest).boundingBox()
   await mouse.move(a.x+a.width/2,a.y+a.height/2)
   await mouse.down();await wait(230)
   await mouse.move(b.x+b.width/2,b.y+b.height/2,{steps:26})
   await wait(100)
   assert(await p.locator('.filters').evaluate(el=>el.hasAttribute('data-glass-moving')))
   await mouse.up();await wait(650)
   assert.equal(await tab(dest).getAttribute('aria-checked'),'true')
 }
 for(const variant of ['original']){
   const data=evidence[variant]={}
   await page.goto(url(file))
   await page.waitForFunction(()=>window.mapStats?.().frame>6)
   await wait(850)
   assert.equal(await page.evaluate(()=>document.documentElement.dataset.glass),variant)
   data.overflow=await page.locator('.chapters').evaluate(el=>el.scrollHeight-el.clientHeight)
   console.log(variant,data.overflow)
   await page.screenshot({path:'screens/'+variant+'-map.png'})
   data.pin=await pull(page.locator('.pin').filter({hasText:'树与二叉树'}),102,40)
   assert.equal(await page.locator('.pin').count(),6)
   await dragFilter(page,'全部','已读')
   assert.equal(await page.locator('.topic').count(),0)
   await mouse.move(754,632);await mouse.down();await mouse.move(479,632,{steps:10});await mouse.up()
   await wait(200)
   await dragFilter(page,'已读','全部')
   assert.equal(await page.locator('.topic').count(),16)
   await wait(200)
   data.visibility=await page.locator('.pin').evaluateAll(pins=>pins.map(el=>{
     const r=el.getBoundingClientRect()
     return [el.textContent,el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))]
   }))
   console.log('pan',data.visibility)
   assert(data.visibility.every(([,ok])=>ok))
   await page.getByTitle('回到全景').click();await wait(1540)
   await page.locator('.topic').getByText('栈',{exact:true}).click();await wait(2080)
   const next=page.locator('.experiment section button').last()
   for(let i=0;i<3;i++)await next.click()
   await mouse.move(808,531);await wait(1050)
   await page.screenshot({path:'screens/'+variant+'-stack.png'})
   data.close=await pull(page.locator('.close'),-94,-23)
   assert.equal(await page.locator('article').count(),1)
   await page.getByTitle('地图放大镜 · L').click()
   await wait(450)
   await page.getByTitle('关闭知识点').click()
   await wait(320)
   assert.equal(await page.locator('article,.inspector').count(),0)
 }
 assert.deepEqual(errors,[])
 console.log('PASS official preset, pull, lens close, filter drag, hit testing')
 fs.writeFileSync('screens/gestures.json',JSON.stringify(evidence,null,2))
 } finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
