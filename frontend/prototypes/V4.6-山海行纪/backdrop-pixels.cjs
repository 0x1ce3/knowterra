// Offline pixel probe. Do not run during FPS tests: GPU readbacks affect timing.
const {chromium}=require('./browser.cjs')
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict')
const {pathToFileURL}=require('node:url'), {createHash}=require('node:crypto')
const base=process.argv.includes('--base')
const file=path.join(__dirname,base?'screens/baseline.html':'知洲 · 山海行纪.html')
const out=path.join(__dirname,'screens',base?'backdrop-pixels-base.json':'backdrop-pixels.json')
const report={
  file:path.basename(file),sha256:createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
  viewport:{width:1440,height:900},errors:[],phases:[],
  definition:'Sample the rendered glass itself on each camera-changing rAF. Count an update when at least two of six interior 3x3 RGB patches differ from the previous sample by MAE >= 0.5 on the 0-255 scale. Longest gap includes phase boundaries. Optical changes can also affect this proxy. Not an FPS benchmark.'
}

function install(){
  const panes=['directory','reader']
  const pts=[[.29,.29],[.66,.32],[.38,.46],[.7,.58],[.31,.68],[.57,.73]]
  // One tiny readback for both panes. Ignore text, lights near the rim and CSS overlays.
  const strip=document.createElement('canvas')
  strip.width=3; strip.height=panes.length*pts.length*3
  const ctx=strip.getContext('2d',{willReadFrequently:true})
  const round=x=>+x.toFixed(2)
  let active, events=0, last, previous, samples
  document.querySelector('.map-canvas').addEventListener('pointermove',e=>{
    if(active&&e.isTrusted&&e.buttons===2) events++
  })
  window.beginPixels=label=>{
    active=label; events=0; last=window.mapStats(); previous=null; samples=[]
  }
  requestAnimationFrame(function tick(t){
    requestAnimationFrame(tick)
    if(!active)return
    const m=window.mapStats()
    if(m.frame===last.frame||['x','y','a','e','h','z'].every(k=>m[k]===last[k]))return
    last=m
    ctx.clearRect(0,0,strip.width,strip.height)
    const counts=[0,0]
    panes.forEach((name,i)=>{
      const c=document.querySelector('.'+name+'[data-glass-ready] > canvas')
      if(!c?.width||!c.height){counts[i]=-1;return}
      pts.forEach(([x,y],j)=>ctx.drawImage(c,Math.round(c.width*x)-1,Math.round(c.height*y)-1,
        3,3,0,(i*pts.length+j)*3,3,3))
    })
    const bytes=ctx.getImageData(0,0,3,strip.height).data
    for(let i=0;i<panes.length;i++)for(let j=0;j<pts.length;j++){
      const start=36*(i*pts.length+j)
      if(bytes[start+3]<220)counts[i]=-1
      if(!previous||counts[i]<0)continue
      let delta=0
      for(let k=start;k<start+36;k++)if(k%4!==3)delta+=Math.abs(bytes[k]-previous[k])
      if(delta>=.5*27)counts[i]++
    }
    previous=bytes
    samples.push({t,counts})
  })
  window.endPixels=()=>{
    const label=active; active=null
    if(samples.length<3)throw Error('Too few camera frames: '+label)
    const first=samples[0].t, end=samples.at(-1).t
    const result={label,events,cameraFrames:samples.length,ms:round(end-first)}
    panes.forEach((name,i)=>{
      const changes=samples.filter(s=>s.counts[i]>=2).map(s=>s.t)
      const times=[first,...changes,end]
      const gaps=times.slice(1).map((v,k)=>v-times[k])
      result[name]={missing:samples.filter(s=>s.counts[i]<0).length,updates:changes.length,
        percent:round(100*changes.length/(samples.length-1)),hz:round(1000*changes.length/(end-first)),
        longestGapMs:round(Math.max(...gaps)),changeTimesMs:changes.map(t=>round(t-first))}
    })
    return result
  }
}

;(async()=>{
  const browser=await chromium.launch({channel:'msedge',args:['--enable-gpu']})
  try{
    report.browser=browser.version()
    const p=await browser.newPage({offline:true,viewport:report.viewport,deviceScaleFactor:1})
    p.on('pageerror',e=>report.errors.push(e.message))
    p.on('console',e=>{if(e.type()==='error')report.errors.push(e.text())})
    await p.goto(pathToFileURL(file).href)
    await p.waitForFunction(()=>window.mapStats?.().frame>4,null,{timeout:60000})
    assert.equal(await p.locator('html').getAttribute('data-glass'),'original')
    await p.evaluate(install)
    const finish=async()=>{
      const s=await p.evaluate(()=>window.endPixels())
      report.phases.push(s)
      console.log(s.label,s.cameraFrames,...[s.directory,s.reader].map(q=>[q.percent+'%',q.hz+'Hz',q.longestGapMs+'ms',q.missing+' missing'].join(' ')))
    }
    const visit=async(name,measure=true)=>{
      await p.locator('.index .topic').getByText(name,{exact:true}).evaluate((el,label)=>{
        if(label)window.beginPixels(label)
        el.click()
      },measure?name:null)
      await p.waitForFunction(()=>window.mapStats().flying)
      await p.waitForFunction(()=>!window.mapStats().flying)
      if(measure)await finish()
      assert.equal(await p.locator('article h1').innerText(),name)
      await p.waitForTimeout(900)
    }
    await visit('时间复杂度',false)
    await p.waitForSelector('.reader[data-glass-ready]')
    await p.waitForSelector('.directory[data-glass-ready]')
    await p.mouse.move(520,420)
    await p.waitForTimeout(800)
    await p.mouse.down({button:'right'})
    await p.evaluate(()=>window.beginPixels('right-drag'))
    await p.mouse.move(936,398,{steps:82})
    await p.mouse.move(520,420,{steps:82})
    await finish() // Never credit a refresh after button release.
    await p.mouse.up({button:'right'})
    assert(report.phases[0].events>100)
    await p.waitForTimeout(900)
    await visit('二叉树遍历')
    await visit('归并排序')
    for(const s of report.phases)for(const k of ['directory','reader']){
      assert.equal(s[k].missing,0,s.label+' missing '+k)
      if(!base){
        assert(s[k].updates>=2,s.label+' frozen '+k)
        if(s.label==='right-drag')assert(s[k].percent>=90,k+' stutters on drag')
        // The quintic camera is almost stationary at either endpoint. Check
        // only the central 60% here. atlas-sync covers every pose separately.
        const a=s.ms*.2,b=s.ms*.8
        const t=[a,...s[k].changeTimesMs.filter(x=>x>a&&x<b),b]
        const gap=Math.max(...t.slice(1).map((x,i)=>x-t[i]))
        assert(gap<95,s.label+' '+k+' mid-motion freeze '+gap)
      }
    }
  }catch(e){report.errors.push(e.message)}
  finally{
    await browser.close()
    fs.mkdirSync(path.dirname(out),{recursive:true})
    fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n')
  }
  assert.deepEqual(report.errors,[])
})().catch(e=>{console.error(e);process.exitCode=1})
