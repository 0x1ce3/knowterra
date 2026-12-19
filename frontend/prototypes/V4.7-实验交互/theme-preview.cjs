const {chromium}=require('./browser.cjs')
const {pathToFileURL}=require('node:url'),path=require('node:path')
;(async()=>{
 const browser=await chromium.launch({channel:'msedge',args:['--enable-gpu']})
 try{
 const p=await browser.newPage({viewport:{width:1440,height:900},offline:true,reducedMotion:'reduce'})
 p.on('console',e=>{if(e.type()==='error'||e.type()==='warning')console.log(e.text().slice(-500))})
 p.on('pageerror',e=>console.error(e.message))
 await p.goto(pathToFileURL(path.resolve('知洲 · 山海行纪.html')).href+'?theme=dark')
 await p.waitForFunction(()=>window.mapStats?.().frame>0)
 await p.waitForFunction(()=>document.documentElement.dataset.theme==='dark' && document.documentElement.dataset.glass==='adapted')
 async function shot(name){
   await p.waitForTimeout(520)
   console.log(name,await p.evaluate(()=>[mapStats().dusk,mapStats().programs,mapStats().memory.geometries,document.querySelectorAll('[data-glass-ready]').length]))
   await p.screenshot({path:'screens/'+name+'.png'})
 }
 await shot('dark-world')
 for(const [n,file] of [['时间复杂度','dark-time'],['二叉树遍历','dark-tree'],['栈','dark-stack']]){
   await p.locator('.index .topic').getByText(n,{exact:true}).evaluate(el=>el.click())
   if(n==='二叉树遍历')await p.getByText('下一步',{exact:true}).first().click()
   if(n==='栈')await p.getByText('入栈 A',{exact:true}).click()
   await shot(file)
 }
 await p.locator('.theme-toggle').click()
 await p.waitForFunction(()=>document.documentElement.dataset.theme==='light' && document.documentElement.dataset.glass==='original')
 await p.waitForFunction(()=>window.mapStats?.().dusk===0)
 await p.mouse.move(614,450)
 await shot('light-stack')
 await p.getByTitle('回到全景').click()
 await p.mouse.move(614,450)
 await shot('light-world')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
