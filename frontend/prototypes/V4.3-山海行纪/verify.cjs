const {chromium}=require(process.env.TEMP+'/knowterra-ui-check/node_modules/playwright')
const assert=require('node:assert/strict')
;(async()=>{
const b=await chromium.launch({channel:'msedge',args:['--enable-gpu']})
try{
 const p=await b.newPage({offline:true,viewport:{width:1440,height:900}})
 const errors=[]
 p.on('pageerror',m=>errors.push(m.message));p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
 await p.goto(require('url').pathToFileURL(process.cwd()+'/知洲 · 山海行纪.html').href)
 const position=()=>p.evaluate(()=>{const {x,y,a,z,e,h}=window.mapStats();return [x,y,a,z,e,h]})
 async function settled(){await p.waitForTimeout(100);await p.waitForFunction(()=>!mapStats().flying)}
 const hit=async name=>p.getByText(name,{exact:true}).first().click()
 await p.waitForFunction(()=>window.mapStats?.().frame>2)
 await p.mouse.move(735,412);await p.mouse.down();await p.mouse.move(785,445,{steps:8});await p.mouse.up()
 const world=await position()
 await hit('树与二叉树');await settled()
 const area=await position()
 await hit('二叉树遍历');await settled()
 await hit('下一步');await p.keyboard.press('ArrowRight');await p.waitForTimeout(180);await p.keyboard.press('ArrowLeft');await settled()
 assert(await p.locator('article').getByText('2 / 6').isVisible())
 await hit('标记已读');await p.keyboard.press('Escape');await settled()
 assert.deepEqual(area,await position())
 await p.keyboard.press('Escape');await settled()
 assert.deepEqual(world,await position())
 console.log('PASS flight interrupt, traversal state and both returns')
 await p.reload();await p.waitForFunction(()=>window.mapStats?.().frame>2)
 assert.equal(await p.locator('.index .topic').count(),16)
 await hit('归并排序');await settled()
 assert(await p.locator('.index .topic[aria-current=step]').getByText('归并排序').isVisible().catch(()=>false)||await p.locator('article h1').innerText()==='归并排序')
 await p.getByTitle('回到全景').click();await settled()
 await p.getByTitle('知识目录').click()
 assert.equal(await p.locator('.index').count(),0)
 await p.getByTitle('知识目录').click()
 assert(await p.evaluate(()=>JSON.parse(localStorage.ktV4).includes('二叉树遍历')))
 console.log('PASS saved state')
 await p.emulateMedia({reducedMotion:'reduce'});await p.waitForTimeout(230)
 const t=await p.evaluate(()=>mapStats().time)
 await p.waitForTimeout(360);assert.equal(await p.evaluate(()=>mapStats().time),t)
 await p.setViewportSize({width:390,height:844});await settled()
 for(const name of ['树与二叉树','线性结构','算法分析','图结构','查找与排序','散列']){
   await p.locator('.strip').getByText(name,{exact:true}).click()
   await settled()
   for(const btn of await p.locator('.pin').all()){
     const box=await btn.boundingBox()
     assert(box && box.x>=0&&box.x+box.width<=390&&box.y>55&&box.y<779,name+JSON.stringify(box))
   }
   await p.keyboard.press('Escape');await settled()
 }
 console.log('PASS reduced motion, mobile districts and 16 projected pins')
 assert.deepEqual(errors,[])
 console.log('PASS console')
}finally{await b.close()}
})()

