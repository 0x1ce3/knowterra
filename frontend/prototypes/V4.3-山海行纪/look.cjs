const {chromium}=require(process.env.TEMP+'/knowterra-ui-check/node_modules/playwright');
(async()=>{let b=await chromium.launch({channel:'msedge',args:['--enable-gpu']});try{
let p=await b.newPage({offline:true,viewport:{width:1440,height:900}})
p.on('pageerror',console.error);p.on('console',m=>console.log(m.text().slice(0,900)))
await p.goto(require('url').pathToFileURL(process.cwd()+'/知洲 · 山海行纪.html').href)
async function shot(name,t=700){await p.waitForTimeout(t);await p.screenshot({path:'screens/'+name+'.png'})}
await shot('map',1350)
console.log(await p.evaluate(()=>window.mapStats?.()))
await p.keyboard.press('h');await shot('clear')
if(process.argv[2]){
await p.keyboard.press('h');await p.getByText('图结构').click();await shot('city',1250)
await p.getByText('图的表示').click();await shot('study');await p.getByText('标记已读').click()
await p.keyboard.press('Escape');await p.waitForTimeout(1200)
await p.setViewportSize({width:390,height:844});await shot('phone')
}
}finally{await b.close()}})()
