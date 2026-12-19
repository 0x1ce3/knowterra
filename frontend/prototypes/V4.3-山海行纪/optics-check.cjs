const {chromium}=require(process.env.TEMP+'/knowterra-ui-check/node_modules/playwright')
const {strict:assert}=require('node:assert')
;(async()=>{
const b=await chromium.launch({channel:'msedge',args:['--enable-gpu']})
try{
 const p=await b.newPage({offline:true,viewport:{width:1440,height:900}})
 await p.goto(require('url').pathToFileURL(process.cwd()+'/知洲 · 山海行纪.html').href)
 await p.waitForFunction(()=>window.mapStats?.().frame>3)
 await p.emulateMedia({reducedMotion:'reduce'})
 await p.waitForTimeout(450)
 const px=async()=>p.locator('.index').screenshot()
 const a=await px(),c=await px()
 console.log(await p.locator('.index').evaluate(e=>[getComputedStyle(e).backdropFilter,document.querySelector('feImage').getAttribute('href').length]))
 assert(a.equals(c),'not stationary')
 await p.addStyleTag({content:'.index{backdrop-filter:blur(5px) saturate(147%)!important}'})
 await p.waitForTimeout(160)
 const plain=await px()
 require('fs').writeFileSync('screens/glass.png',a)
 require('fs').writeFileSync('screens/plain.png',plain)
 console.log('lens changes background',!a.equals(plain),a.length,plain.length)
 const diff=await p.evaluate(async ([one,two])=>{
    const canvas=document.createElement('canvas')
    canvas.width=196;canvas.height=720
    const ctx=canvas.getContext('2d',{willReadFrequently:true})
    const sample=async data=>{let img=new Image();img.src='data:image/png;base64,'+data
     await img.decode();ctx.drawImage(img,0,0);return ctx.getImageData(0,0,196,720).data}
    const x=await sample(one),y=await sample(two)
    let center=0,outside=0,inside=0,big=0,all=0,max=0
    for(let i=0;i<x.length;i+=4){
      const d=Math.abs(x[i]-y[i])+Math.abs(x[i+1]-y[i+1])+Math.abs(x[i+2]-y[i+2])
      if(d>8){big++;if(i/4%196>22&&i/4%196<174&&i/784>22&&i/784<684)center++;if((i/4)%196<16||(i/4)%196>179)outside++;else inside++}if(d>0)all++;max=Math.max(max,d)
    }
    return {big,all,max,outside,inside,center}
 },[a.toString('base64'),plain.toString('base64')])
 console.log(diff)
 assert(diff.big>500,'no refraction');assert(diff.center < diff.big*.02,'displacement escaped rim')
}finally{await b.close()}
})()