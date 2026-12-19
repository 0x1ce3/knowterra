const {chromium}=require(process.env.TEMP+'/knowterra-ui-check/node_modules/playwright')
const {strict:assert}=require('node:assert')
;(async()=>{
 const browser=await chromium.launch({channel:'msedge',args:['--enable-gpu']})
 try{
   const p=await browser.newPage({offline:true,viewport:{width:1440,height:900}})
   await p.goto(require('url').pathToFileURL((process.argv[2]||process.cwd())+'/知洲 · 山海行纪.html').href)
   await p.waitForFunction(()=>window.mapStats?.().frame>5)
   console.log(await p.evaluate(async()=>{
     const topics=[...document.querySelectorAll('.index .topic')]
     const frame=()=>new Promise(requestAnimationFrame)
     const times=[]
     let prev=null,last=-1
     for(const i of [0,1,3,6,11,14,9]){
       const entry=topics[i]
       entry.click()
       const start=performance.now()
       let begun=false
       do {
         const t=await frame()
         const {frame:n,flying}=window.mapStats()
         if(n!==last&&flying){
           if(prev!==null)times.push(t-prev)
           prev=t;last=n;begun=true
         }
         if(begun&&!flying)break
         if(t-start>4000)throw Error('timeout '+i)
       }while(true)
       if(document.querySelector('article h1').textContent!==entry.textContent)throw Error('navigation '+i)
       prev=null
     }
     times.sort((a,b)=>a-b)
     const ms=p=>+times[Math.floor(p*(times.length-1))].toFixed(2)
     return {intervals:times.length,median:ms(.5),p95:ms(.95),p99:ms(.99),over33ms:times.filter(t=>t>33.34).length,over50ms:times.filter(t=>t>50).length}
   }))
 }finally{await browser.close()}
})()
