// Diagnostic run, separate from theme-perf. Main-thread wall times include
// driver waits. They do not measure physical presentation or GPU execution.
const {chromium} = require('./browser.cjs')
const fs = require('node:fs')
const {pathToFileURL} = require('node:url')
const {createHash} = require('node:crypto')
const assert = require('node:assert/strict')
const path = require('node:path')

function install() {
  let active = false, row, rows, previousEnd
  const timers = new Map()
  const get = HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext=function(...args){
    const gl=get.apply(this,args)
    if(gl && args[0]==='webgl2' && !timers.has(gl)){
      const ext=gl.getExtension('EXT_disjoint_timer_query_webgl2')
      if (ext) timers.set(gl,{ext,pending:[],key:this.matches('.map-canvas')?'worldGpu':'glassGpu'})
    }
    return gl
  }
  function drain(gl,timer) {
    const {pending,ext,key}=timer
    const lost=gl.getParameter(ext.GPU_DISJOINT_EXT)
    while(pending.length) {
      const {sample,q}=pending[0]
      if(!lost&&!gl.getQueryParameter(q,gl.QUERY_RESULT_AVAILABLE)) break
      if(!lost) sample[key]=gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6
      gl.deleteQuery(q)
      pending.shift()
    }
  }
  const measure = (owner, name, field) => {
    const original = owner[name]
    owner[name] = function(...args) {
      if (!row) return original.apply(this,args)
      const key = field(this,args[0])
      const timer=timers.get(this)
      if(timer && !timer.query){
        timer.query=this.createQuery()
        this.beginQuery(timer.ext.TIME_ELAPSED_EXT,timer.query)
      }
      const start = performance.now()
      const result = original.apply(this,args)
      row[key] += performance.now() - start
      row[key+'Count']++
      return result
    }
  }
  measure(CanvasRenderingContext2D.prototype,'drawImage',(ctx,source) => {
    if(source.matches?.('[data-atlas-source]')) return 'atlas'
    if (ctx.canvas.parentElement?.hasAttribute('data-glass-host')) return 'blit'
    return 'other'
  })
  // Track immutable glass textures without synchronously asking the driver
  // for TEXTURE_BINDING_2D or waiting for a readback on every upload.
  const storage = new WeakMap(), bindings = new WeakMap()
  const proto = WebGL2RenderingContext.prototype
  const watch = (name,observe) => {
    const original = proto[name]
    proto[name] = function(...args) {
      const result = original.apply(this,args)
      if (!this.canvas.matches('.map-canvas')) {
        let state = bindings.get(this)
        if (!state) bindings.set(this,state={slot:this.TEXTURE0,units:new Map()})
        observe(state,...args)
      }
      return result
    }
  }
  watch('activeTexture',(state,unit)=>{state.slot=unit})
  watch('bindTexture',(state,target,texture)=>{
    if (target===proto.TEXTURE_2D) state.units.set(state.slot,texture)
  })
  watch('texStorage2D',(state,target,levels)=>{
    const tex = state.units.get(state.slot)
    if (target===proto.TEXTURE_2D && tex) storage.set(tex,levels)
  })
  watch('generateMipmap',(state,target)=>{
    if (!row || target!==proto.TEXTURE_2D) return
    const levels = storage.get(state.units.get(state.slot))
    if (levels) row.lowerLevels+=levels-1
    else row.untracked++
  })
  for(const name of ['drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced','generateMipmap','texSubImage2D']){
    measure(WebGL2RenderingContext.prototype,name,gl => {
      if (gl.canvas.matches?.('.map-canvas')) return 'map'
      return name.startsWith('draw') ? 'glass' : 'upload'
    })
  }
  const raf = window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame = callback => raf(t => {
    if (!active || !window.mapStats) return callback(t)
    const before = mapStats().frame
    for(const [gl,timer] of timers) drain(gl,timer)
    row = {lowerLevels:0,untracked:0}
    for (const k of ['atlas','map','glass','blit','upload','other']) {
      row[k] = row[k+'Count'] = 0
    }
    const start = performance.now()
    try { callback(t) }
    finally {
      const finish=performance.now()
      row.main = finish-start
      for(const [gl,timer] of timers){
        if(!timer.query) continue
        gl.endQuery(timer.ext.TIME_ELAPSED_EXT)
        timer.pending.push({sample:row,q:timer.query})
        timer.query=null
      }
      if (mapStats().frame !== before && row.glassCount) {
        row.between=previousEnd===null ? undefined : start-previousEnd
        rows.push(row)
        previousEnd=finish
      }
      row = null
    }
  })
  window.startCost = () => {rows=[];previousEnd=null;active=true}
  window.endCost = () => {
    active=false
    const report = {frames:rows.length}
    for (const key of [...Object.keys(rows[0]??{}).filter(k=>!k.endsWith('Gpu')),'worldGpu','glassGpu']) {
      const v=rows.map(r=>r[key]).filter(Number.isFinite).sort((a,b)=>a-b)
      if(key.endsWith('Gpu')) report[key+'Samples']=v.length
      if(!v.length)continue
      report[key]=[v.reduce((a,b)=>a+b,0)/v.length,v[Math.ceil(.95*v.length)-1],v.at(-1)].map(x=>+x.toFixed(3))
    }
    return report
  }
}

;(async()=>{
  const browser=await chromium.launch({channel:'msedge',args:['--enable-gpu']})
  const output={browser:browser.version(),fields:['mean','p95','max'],units:'call counts, JS wall ms, or GPU query intervals in ms (overlap across contexts; never sum)',cases:[]}
  const viewport={width:1440,height:900}
  try {
    for (const name of [...process.argv.slice(2),'知洲 · 山海行纪.html']) {
      const file=path.resolve(__dirname,name)
      const sha256=createHash('sha256').update(fs.readFileSync(file)).digest('hex')
      const p=await browser.newPage({offline:true,viewport,deviceScaleFactor:1})
      const errors=[]
      p.on('pageerror',e=>errors.push(e.message))
      await p.addInitScript(install)
      await p.goto(pathToFileURL(file).href+'?theme=dark')
      await p.waitForFunction(()=>window.mapStats?.().frame>5)
      const fly=async topic=>{
        await p.locator('.index .topic').getByText(topic,{exact:true}).evaluate(el=>el.click())
        await p.waitForFunction(topic=>!mapStats().flying && document.querySelector('article h1')?.textContent===topic,topic)
      }
      await fly('时间复杂度')
      await p.mouse.move(620,390)
      await p.waitForTimeout(750)
      for (const action of ['orbit','二叉树遍历','归并排序']) {
        await p.evaluate(()=>startCost())
        if (action==='orbit') {
          await p.mouse.down({button:'right'})
          for(let n=0;n<5;n++){
            await p.mouse.move(980,420,{steps:28})
            await p.mouse.move(365,380,{steps:36})
            await p.mouse.move(620,390,{steps:16})
          }
          await p.mouse.up({button:'right'})
        } else await fly(action)
        const metrics=await p.evaluate(()=>endCost())
        assert(metrics.frames>10)
        output.cases.push({sha256,action,metrics})
        console.log(sha256.slice(0,8),action,metrics.frames,'main',metrics.main,'map/glass intervals',metrics.worldGpu,metrics.glassGpu)
      }
      assert.deepEqual(errors,[])
      await p.close()
    }
    fs.writeFileSync('screens/frame-cost.json',JSON.stringify(output,null,2))
  } finally { await browser.close() }
})().catch(e=>{console.error(e);process.exitCode=1})
