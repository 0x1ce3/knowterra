const {chromium}=require('./browser.cjs')
const assert=require('node:assert/strict')
const entry=require('url').pathToFileURL(process.cwd()+'/知洲 · 山海行纪.html').href
;(async()=>{
 const browser=await chromium.launch({channel:'msedge',args:['--enable-gpu']})
 try{
 for(const fallback of [false,true]){
   const p=await browser.newPage({offline:true,viewport:{width:1440,height:900},reducedMotion:'reduce'})
   const errors=[]
   p.on('pageerror',m=>errors.push(m.message));p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
   if(fallback)await p.addInitScript(()=>{
     const get=HTMLCanvasElement.prototype.getContext
     HTMLCanvasElement.prototype.getContext=function(...args){
       if(args[0]==='webgl2'&&!this.matches('.map-canvas'))return null
       return get.apply(this,args)
     }
   })
   await p.goto(entry)
   const settle=async()=>{await p.waitForTimeout(240);await p.waitForFunction(()=>!mapStats().flying)}
   const row=t=>p.locator('.index .topic').getByText(t,{exact:true}).click()
   await p.waitForFunction(()=>window.mapStats?.().frame>=1)
   await settle()
   if(fallback){
     assert.equal(await p.locator('[data-glass-ready]').count(),0)
     assert.equal(await p.getByTitle('地图放大镜 · L').count(),0)
   }
   await p.locator('.pin').filter({hasText:'线性结构'}).click();await settle()
   await p.locator('.pin').filter({hasText:'栈'}).click();await settle()
   const op=()=>p.locator('.buffer button').last().click()
   for(let i=0;i<3;i++)await op()
   assert.equal(await p.locator('.slots [data-next]').innerText(),'C')
   if(!fallback){await p.mouse.move(720,530);await p.waitForTimeout(310);await p.screenshot({path:'screens/stack.png'})}
   await op()
   await row('队列')
   for(let i=0;i<3;i++)await op()
   assert.equal(await p.locator('.slots [data-next]').innerText(),'A')
   await row('栈')
   assert.match(await p.locator('.buffer p').innerText(),/取出了 C/)
   assert.equal(await p.locator('.slots [data-next]').innerText(),'B')
   await p.getByTitle('关闭知识点').click()
   await p.getByTitle('回到全景').click()
   await settle()
   if(!fallback){
     for(const [width,height] of [[1280,720],[1050,680],[820,720],[390,844],[360,740],[320,568]]){
       await p.setViewportSize({width,height});await settle()
       if(!await p.locator('.index').count())await p.getByTitle('知识目录').click()
       await row('二叉树遍历');await settle()
       await p.locator('.experiment section button').last().click()
       const inspect=await p.evaluate(()=>{
         // GlassLayer reserves a transparent canvas gutter for its shadows.
         // Test the actual control/content boxes and scrollable text instead.
         const list=['.reader','header','nav','.actions','.note-body','.note-head','.experiment']
         const issues=[]
         for(const selector of list){
           const el=document.querySelector(selector)
           const {x,y,right,bottom}=el.getBoundingClientRect()
           if(x<-.1||right>innerWidth+.1||(selector==='.note-body'&&el.scrollWidth-el.clientWidth>2)||Array.from(el.querySelectorAll('button,h1,h3,p')).some(child=>{let r=child.getBoundingClientRect();return r.left<-.1||r.right>innerWidth+.1})||(!['.experiment'].includes(selector)&&(y<0||bottom>innerHeight)))issues.push([selector,x,y,right,bottom,el.scrollWidth,el.clientWidth])
         }
         return issues
       })
       console.log(width,height,JSON.stringify(inspect))
       assert.deepEqual(inspect,[])
       await p.getByTitle('回到全景').click();await settle()
     }
   }
   assert.deepEqual(errors,[])
   console.log('PASS pin navigation, stack vs queue, state retention, console, fallback =',fallback)
   await p.close()
 }
 }finally{await browser.close()}
})()