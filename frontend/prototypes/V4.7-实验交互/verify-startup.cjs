// Fresh context per attempt. All clocks use the navigation time origin.
// Measure resource completion, first world WebGL context, first Three render,
// and when a map pin is visible. These timestamps overlap, do not add them.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
async function run() {
  const [base, project] = process.argv.slice(2)
  assert.match(base ?? '', /^http:\/\/127\.0\.0\.1:\d+$/)
  assert.ok(project)
  const errors = []
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge' })
  try {
    for (let i=1;i<=10;i++) {
      const page = await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'})
      try {
        const status = await page.request.get(base+'/api/status',{maxRedirects:0})
        assert.equal((await status.json()).model_configured,false)
        page.on('pageerror',e=>errors.push(e.message))
        await page.route('**/*',route=>{
          const request=route.request()
          if(new URL(request.url()).origin===base && request.method()==='GET')return route.continue()
          errors.push(request.method()+' '+new URL(request.url()).pathname)
          return route.abort()
        })
        await page.addInitScript(()=>{
          const times=window.ktLoading={}
          function read(){
            if(!times.root && document.querySelector('[data-atlas-root]')) times.root=performance.now()
          }
          const observe=new MutationObserver(()=>{
            read()
            if(times.root)observe.disconnect()
          })
          observe.observe(document,{childList:true,subtree:true})
          const context=HTMLCanvasElement.prototype.getContext
          HTMLCanvasElement.prototype.getContext=function(...args){
            if(this.hasAttribute('data-atlas-source')&&!times.context)times.context=performance.now()
            return context.apply(this,args)
          }
          window.__THREE_DEVTOOLS__=new EventTarget()
          window.__THREE_DEVTOOLS__.addEventListener('observe',({detail:r})=>{
            if(!r.isWebGLRenderer||!r.domElement.matches('[data-atlas-source]'))return
            const draw=r.render
            r.render=function(...args){
              times.firstStart=performance.now()
              const result=draw.apply(this,args)
              times.firstEnd=performance.now()
              r.render=draw
              return result
            }
          })
        })
        await page.goto(base+'/?atlas=landscape&project='+encodeURIComponent(project),{waitUntil:'commit'})
        await page.waitForFunction(()=>{
          if (!window.ktLoading?.firstEnd)return false
          if(!Array.from(document.querySelectorAll('[data-pos] button')).some(el=>
            getComputedStyle(el).visibility==='visible' && el.getBoundingClientRect().width>0)) return false
          window.ktLoading.visible=performance.now()
          return true
        },undefined,{timeout:9000})
        const row=await page.evaluate(()=>{
          const entries=performance.getEntriesByType('resource')
          const last=pattern=>Math.max(0,...entries.filter(r=>pattern.test(new URL(r.name).pathname)).map(r=>r.responseEnd))
          const t=window.ktLoading
          return Object.fromEntries(Object.entries({api:last(/^\/api\//),static:last(/^\/assets\//),...t,
            setup:t.firstStart-t.context, render:t.firstEnd-t.firstStart}).map(([k,v])=>[k,Math.round(v)]))
        })
        console.log(i,JSON.stringify(row))
        if(!row.api||!row.static||!row.root||!row.setup||row.visible>9000) errors.push('bad timing on run '+i)
      } catch(error) {
        errors.push(i+': '+error.message)
      } finally {await page.close()}
    }
    assert.deepEqual(errors,[])
  } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
