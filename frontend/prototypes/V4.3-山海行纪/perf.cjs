const {chromium}=require(process.env.TEMP+'/knowterra-ui-check/node_modules/playwright');
(async()=>{let b=await chromium.launch({channel:'msedge',args:['--enable-gpu']});try{
let p=await b.newPage({offline:true,viewport:{width:1440,height:900}})
p.on('pageerror',console.error);p.on('console',m=>console.log(m.text().slice(0,900)))
await p.goto(require('url').pathToFileURL((process.argv[2]||process.cwd())+'/知洲 · 山海行纪.html').href)
await p.waitForFunction(()=>!!window.mapStats);await p.waitForTimeout(700)
await p.mouse.move(530,200);await p.mouse.down({button:"right"});console.log(await p.evaluate(async()=>{
 const c=document.querySelector('canvas'),gl=c.getContext('webgl2')
 const gpu=gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
 const before=window.mapStats(),start=performance.now()
 await new Promise(resolve=>{
 const move=t=>{
 let dt=t-start
 c.dispatchEvent(new PointerEvent('pointermove',{pointerId:1,buttons:2,clientX:530+dt*.45,clientY:200+37*Math.sin(dt*.0018)}))
 if(dt<3200)requestAnimationFrame(move);else resolve()
 }

 requestAnimationFrame(move)
 })
 if(Math.abs(window.mapStats().a-before.a)<5)throw Error("rotation not active");return {gpu,before,after:window.mapStats(),fps:(window.mapStats().frame-before.frame)*1000/(performance.now()-start)}
}))
await p.mouse.up({button:'right'})
await p.screenshot({path:'screens/angle.png'})
}finally{await b.close()}})()

