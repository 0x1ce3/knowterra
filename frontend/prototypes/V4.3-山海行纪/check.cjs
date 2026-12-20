const {chromium}=require(process.env.TEMP+'/knowterra-ui-check/node_modules/playwright');
(async()=>{let b=await chromium.launch({channel:'msedge',args:['--enable-gpu']});try{
let p=await b.newPage({offline:true,viewport:{width:1440,height:900}})
p.on('pageerror',m=>{console.error(m);process.exitCode=1});p.on('console',m=>console.log(m.text().slice(0,900)))
await p.goto(require('url').pathToFileURL(process.cwd()+'/知洲 · 山海行纪.html').href)
await p.waitForFunction(()=>window.mapStats?.().frame>2)
const shot=async name=>{await p.screenshot({path:'screens/'+name+'.png'})}
const wait=async()=>{await p.waitForTimeout(110);await p.waitForFunction(()=>!window.mapStats().flying);await p.waitForTimeout(65)}
await shot('map')
await p.keyboard.press('h');await wait();await shot('clear')
await p.keyboard.press('h')
await p.locator('.index').waitFor()
await p.getByText('时间复杂度',{exact:true}).click()
for(let i=0;i<16;i++){
 await wait()
 const n=await p.locator('article h1').innerText()
 console.log(i,n)
 await shot('stop'+i)
 if(i!==15)await p.keyboard.press('ArrowRight')
}
await p.keyboard.press('Escape');await wait();await shot('chapter')
await p.keyboard.press('Escape');await wait()
await p.setViewportSize({width:390,height:844});await wait();await shot('phone')
await p.getByTitle('知识目录').click()
await p.locator('.index').getByText('二叉树遍历',{exact:true}).click();await wait();await shot('mobile-note')
}finally{await b.close()}})()

