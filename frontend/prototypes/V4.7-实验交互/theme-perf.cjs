// node theme-perf.cjs [--full] [--compare <git-sha> --rounds 3] [--theme dark] [--dpr 1.5] [--switch|--paced|--flight]
// No recording, pixel reads or heap probes in timed phases.
const fs = require('node:fs')
const path = require('node:path')
const {pathToFileURL} = require('node:url')
const {createHash} = require('node:crypto')
process.chdir(__dirname)
const {chromium} = require('./browser.cjs')

const viewport = {width:1440, height:900}
const full = process.argv.includes('--full')
const switches = process.argv.includes('--switch')
const paced = process.argv.includes('--paced')
const flight = process.argv.includes('--flight')
const option = name => process.argv.includes(name) ? process.argv[process.argv.indexOf(name)+1] : null
const revision = option('--compare')
if (flight && (!revision || switches || paced)) throw Error('Use --flight with --compare only')
if (paced && (!revision || switches)) throw Error('Use --paced with --compare, without --switch')
const rounds = Number(option('--rounds') ?? 1)
const onlyTheme = option('--theme')
const dpr = Number(option('--dpr') ?? 1)
if (process.argv.includes('--theme') && (!revision || !['light','dark'].includes(onlyTheme))) throw Error('Use --theme light|dark with --compare')
if (![1,1.5].includes(dpr)) throw Error('Supply --dpr 1 or 1.5')
const title = '知洲 · 山海行纪.html'
if (!Number.isInteger(rounds) || rounds < 1) throw new Error('Supply a positive --rounds count')
if (process.argv.includes('--compare') && !/^[a-f0-9]{7,40}$/i.test(revision)) throw new Error('Supply --compare <git-sha>')
const phaseMs = full || paced ? 10000 : 1500
const topics = ['时间复杂度', '二叉树遍历', '归并排序']
const round = n => +n.toFixed(2)
const samePose = (a,b) => a.every((v,i) => Math.abs(v-b[i]) < .001)

// Runs inside the page. The callback only polls the Three.js render counter.
// In particular, the application deliberately skips most callbacks when idle.
function installProbe() {
  const canvas = document.querySelector('.map-canvas')
  const gl = canvas.getContext('webgl2')
  const debug = gl.getExtension('WEBGL_debug_renderer_info')
  const state = () => {
    const {frame,time,x,y,h,a,e,z,rail,memory,calls,triangles} = window.mapStats()
    return {frame,time,pose:[x,y,h,a,e,z,rail], ...memory,calls,triangles,
      width:gl.drawingBufferWidth, height:gl.drawingBufferHeight}
  }
  const panels = [...document.querySelectorAll('.directory,.reader')]
  let phase, previous, oldestInput
  const phases = []
  function begin(name) {
    const start = state()
    previous = start
    oldestInput = null
    phase = {name,start,at:performance.now(),timestamps:[],inputMs:[],events:0,angle:0,missed:0,
      sizes:new Set(),geometries:new Set(),textures:new Set(),unready:0}
  }
  function sample() {
    if (!phase || window.mapStats().frame === previous.frame) return
    const s = state()
    const now = performance.now()
    phase.timestamps.push(now-phase.at)
    if (oldestInput !== null) {
      // Application-side input to a submitted world frame, not display scanout.
      phase.inputMs.push(now-oldestInput)
      oldestInput = null
    }
    phase.missed += s.frame-previous.frame-1
    phase.angle += Math.abs(s.pose[3]-previous.pose[3])
    phase.sizes.add(s.width+'x'+s.height)
    phase.geometries.add(s.geometries)
    phase.textures.add(s.textures)
    if (panels.some(el => !el.isConnected || !el.hasAttribute('data-glass-ready'))) phase.unready++
    previous = s
  }
  function end() {
    sample()
    const {at,sizes,geometries,textures,...fields} = phase
    phases.push({...fields,ms:performance.now()-at,end:state(),
      sizes:[...sizes],geometries:[...geometries],textures:[...textures]})
    phase = null
  }
  canvas.addEventListener('pointermove', e => {
    if (phase?.name === 'drag' && e.isTrusted && e.buttons === 2) {
      phase.events++
      oldestInput ??= e.timeStamp
    }
  })
  canvas.addEventListener('pointerup', e => {
    if (phase?.name === 'drag' && e.isTrusted && e.button === 2) {
      end()
      begin('release')
    }
  })
  requestAnimationFrame(function tick() {
    if (phase) sample()
    requestAnimationFrame(tick)
  })
  window.probe = {state,begin,end,phases}
  return {gpu:gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
    dpr:devicePixelRatio, theme:document.documentElement.dataset.theme ?? null,
    glass:document.documentElement.dataset.glass ?? null,
    modalOpen:!!document.querySelector('dialog[open],[aria-modal=true]'), warm:state()}
}

function summarize({timestamps,ms,angle,inputMs,...p}) {
  const gaps = timestamps.slice(1).map((t,i) => t-timestamps[i]).sort((a,b) => a-b)
  const quantile = q => gaps.length ? round(gaps[Math.ceil(q*gaps.length)-1]) : null
  const frames = p.end.frame-p.start.frame
  inputMs.sort((a,b) => a-b)
  return {...p,ms:round(ms),frames,fps:round(frames*1000/ms),angle:round(angle),
    inputSamples:inputMs.length,inputP95:inputMs.length ? round(inputMs[Math.ceil(.95*inputMs.length)-1]) : null,
    firstRenderMs:timestamps.length ? round(timestamps[0]) : null,
    intervals:gaps.length,p50:quantile(.5),p95:quantile(.95),max:quantile(1),
    over33:gaps.filter(t => t>33.3).length,over50:gaps.filter(t => t>50).length}
}

async function navigate(page, name, timed=false) {
  const frame = await page.locator('.index .topic').getByText(name,{exact:true}).evaluate((el,timed) => {
    const frame = window.mapStats().frame
    if (timed) window.probe.begin(el.textContent.trim())
    el.click()
    return frame
  }, timed)
  await page.waitForFunction(({frame,name}) => {
    const s = window.mapStats()
    return s.frame>frame && !s.flying && document.querySelector('article h1')?.textContent === name
  }, {frame,name})
  if (timed) await page.evaluate(() => window.probe.end())
}

async function measure(page) {
  const restMs = paced ? 1000 : phaseMs
  await page.evaluate(() => window.probe.begin('idle'))
  await page.waitForTimeout(restMs)
  await page.evaluate(() => window.probe.end())
  await page.mouse.down({button:'right'})
  await page.evaluate(() => window.probe.begin('drag'))
  const start = performance.now()
  if (paced) {
    // Same 600 trusted inputs and five orbits regardless of throughput.
    // Do not batch late messages. A slow browser extends the run instead.
    const step = 1000/60
    let due = start
    for (let i=1;i<=600;i++) {
      due = Math.max(due+step,performance.now())
      const wait = due-performance.now()
      if (wait>0) await new Promise(resolve=>setTimeout(resolve,wait))
      const angle = (i%120)*Math.PI/60
      await page.mouse.move(620+Math.round(270*Math.sin(angle)),390+Math.round(20*Math.sin(angle)))
    }
  } else do {
    await page.mouse.move(980,420,{steps:28})
    await page.mouse.move(365,380,{steps:36})
    await page.mouse.move(620,390,{steps:16})
  } while (performance.now()-start < phaseMs)
  // The trusted pointerup event is the boundary between drag and release.
  await page.mouse.up({button:'right'})
  await page.waitForTimeout(restMs)
  await page.evaluate(() => window.probe.end())
  for (const name of topics.slice(1)) await navigate(page,name,true)
  return (await page.evaluate(() => window.probe.phases)).map(summarize)
}

async function switchTheme(page, from) {
  for (let n=0;n<6;n++) {
    const theme = n%2 ? from : (from==='light' ? 'dark' : 'light')
    // Include React, style invalidation and the first presentation of the new
    // lighting. Keep these independent of the steady-theme orbit timings.
    await page.evaluate(theme=>{
      window.probe.begin(theme)
      document.querySelector('.theme-toggle').click()
    },theme)
    await page.waitForFunction(theme=>document.documentElement.dataset.theme===theme &&
      mapStats().dusk===(theme==='dark'?1:0),theme)
    await page.evaluate(()=>window.probe.end())
    await page.waitForTimeout(450)
  }
  return (await page.evaluate(()=>window.probe.phases)).map(summarize)
}

async function checkPause(page, hidden) {
  // Trigger visibilitychange in a foreground page so the app's own guard runs.
  // This simulates visibility and does not test actual OS/browser throttling.
  const visibility = hide => page.evaluate(hide => {
    if (hide) Object.defineProperties(document,{
      hidden:{configurable:true,value:true},visibilityState:{configurable:true,value:'hidden'}
    })
    else {delete document.hidden; delete document.visibilityState}
    document.dispatchEvent(new Event('visibilitychange'))
  },hide)
  if (hidden) await visibility(true)
  else await page.emulateMedia({reducedMotion:'reduce'})
  await page.waitForTimeout(200)
  const before = await page.evaluate(() => window.mapStats())
  await page.waitForTimeout(400)
  const after = await page.evaluate(() => window.mapStats())
  if (hidden) await visibility(false)
  else await page.emulateMedia({reducedMotion:'no-preference'})
  await page.waitForFunction(t => window.mapStats().time>t,after.time)
  return {frames:after.frame-before.frame,clockDelta:after.time-before.time,resumed:true}
}

async function drift(page) {
  // Use the same two destinations with reduced motion for the untimed resource check.
  await page.emulateMedia({reducedMotion:'reduce'})
  const cdp = await page.context().newCDPSession(page)
  const samples = []
  for (let trip=0; trip<=10; trip++) {
    if (trip) {
      await navigate(page,topics[1])
      await navigate(page,topics[2])
    }
    await page.waitForTimeout(80)
    const s = await page.evaluate(() => window.probe.state())
    const sample = {trip,geometries:s.geometries,textures:s.textures,calls:s.calls,triangles:s.triangles,pose:s.pose}
    if (trip % 5 === 0) {
      await cdp.send('HeapProfiler.collectGarbage')
      sample.jsHeapBytes = (await cdp.send('Runtime.getHeapUsage')).usedSize
      Object.assign(sample,await cdp.send('Memory.getDOMCounters'))
    }
    samples.push(sample)
  }
  await cdp.detach()
  return samples
}

async function test(browser,theme,file=path.resolve(theme ? '.' : '../V4.6-山海行纪',title)) {
  const url = pathToFileURL(file)
  if (theme) url.searchParams.set('theme',theme)
  const page = await browser.newPage({offline:true,viewport,deviceScaleFactor:dpr,reducedMotion:'no-preference'})
  const result = {version:theme?'4.7':'4.6',requestedTheme:theme,
    startedAt:new Date().toISOString(),
    sha256:createHash('sha256').update(fs.readFileSync(file)).digest('hex'),errors:[]}
  page.on('pageerror',e => result.errors.push(e.message))
  page.on('console',m => {if (m.type()==='error') result.errors.push(m.text())})
  try {
    await page.goto(url.href)
    await page.waitForFunction(() => window.mapStats?.().frame>4)
    await navigate(page,topics[0])
    await page.waitForSelector('.directory[data-glass-ready]')
    await page.waitForSelector('.reader[data-glass-ready]')
    await page.mouse.move(620,390)
    await page.waitForTimeout(1000)
    Object.assign(result,await page.evaluate(installProbe))
    if (switches) {
      result.phases = await switchTheme(page,result.theme)
      for (const phase of result.phases) {
        if (!phase.intervals || phase.unready || phase.missed || !samePose(phase.start.pose,phase.end.pose)
          || phase.sizes.length!==1 || phase.sizes[0]!==viewport.width*dpr+'x'+viewport.height*dpr)
          result.errors.push('Theme change failed: '+phase.name)
      }
      return result
    }
    if (flight) {
      // Isolate a direct jump without preceding right-button pressure.
      for (const name of topics.slice(1)) await navigate(page,name,true)
      result.phases = (await page.evaluate(() => window.probe.phases)).map(summarize)
      for (const p of result.phases) {
        if (!p.intervals || p.unready || p.missed || p.sizes.length!==1 ||
            p.sizes[0]!==viewport.width*dpr+'x'+viewport.height*dpr ||
            Math.hypot(p.end.pose[0]-p.start.pose[0],p.end.pose[1]-p.start.pose[1])<=10)
          result.errors.push('Direct flight failed: '+p.name)
      }
      return result
    }
    const phases = result.phases = await measure(page)
    const [idle,drag,release] = phases
    if (paced) {
      result.checks = {
        trajectory:drag.events===600 && drag.inputSamples>0 && drag.angle>25 && drag.angle<=27.01,
        noDrift:samePose(idle.start.pose,release.end.pose),
        rendered:phases.length===5 && phases.every(p=>p.intervals>0 && p.missed===0 && !p.unready &&
          p.sizes.length===1 && p.sizes[0]===viewport.width*dpr+'x'+viewport.height*dpr)
      }
      for (const [key,ok] of Object.entries(result.checks)) if (!ok) result.errors.push('Check failed: '+key)
      return result
    }
    const hidden = result.syntheticHidden = await checkPause(page,true)
    const reduced = result.reducedMotion = await checkPause(page,false)
    const trips = result.reducedMotionRoundTrips = await drift(page)
    const base = trips[0]
    result.checks = {
      theme:result.theme===(theme??"light"),
      resolution:result.dpr===dpr && phases.every(p => p.sizes.length===1 &&
        p.sizes[0]===viewport.width*dpr+'x'+viewport.height*dpr),
      rendered:phases.length===5 && phases.every(p => p.intervals>0 && p.missed===0 && p.end.time>p.start.time),
      orbit:drag.name==='drag' && drag.events>0 && drag.inputSamples>0 && drag.angle>3 && release.name==='release',
      noDrift:samePose(idle.start.pose,release.start.pose) && samePose(release.start.pose,release.end.pose),
      // WebGL 的 renderer.info.memory.geometries 可能在首次进入新视锥时懒加载，
      // 因此不能把“可见几何体数量”当成主题切换的泄漏证据。三角形总量、纹理数
      // 与跨主题的回程状态才是这里要锁定的资源口径。
      models:[idle,drag,release].every(p =>
        p.textures.length===1 && p.textures[0]===idle.start.textures &&
        p.start.triangles===idle.start.triangles && p.end.triangles===idle.start.triangles
      ) && idle.start.triangles===release.end.triangles,
      flights:phases.slice(3).every(p => Math.hypot(p.end.pose[0]-p.start.pose[0],p.end.pose[1]-p.start.pose[1])>10),
      panels:phases.every(p => !p.unready),
      pauses:[hidden,reduced].every(p => !p.frames && !p.clockDelta && p.resumed),
      returns:trips.every(p => p.geometries===base.geometries && p.textures===base.textures &&
        p.triangles===base.triangles && samePose(p.pose,base.pose))
    }
    for (const [key,ok] of Object.entries(result.checks)) if (!ok) result.errors.push('Check failed: '+key)
  } catch (error) {
    result.errors.push(error.message)
  } finally { result.finishedAt=new Date().toISOString();await page.close() }
  return result
}

;(async () => {
  const files = {current:path.resolve(title)}
  if (revision) {
    const {execFileSync}=require('node:child_process')
    const prefix=execFileSync('git',['rev-parse','--show-prefix'],{encoding:'utf8'}).trim()
    files.base=path.resolve('screens',revision+'.html')
    fs.writeFileSync(files.base,execFileSync('git',['show',revision+':'+prefix+title],{maxBuffer:8e6}))
  }
  const out = (revision ? 'screens/atlas-compare' : 'screens/theme-perf') +
    (onlyTheme ? '-'+onlyTheme : '') + (dpr===1 ? '' : '-hidpi') + (switches ? '-switch' : paced ? '-paced' : flight ? '-flight' : '') + '.json'
  const browser = await chromium.launch({channel:'msedge',args:['--enable-gpu']})
  const report = {browser:'Headless Edge '+browser.version(),offline:true,viewport,deviceScaleFactor:dpr,
    course:'数据结构',topics,phaseMs,revision,rounds,paced,units:'FPS / p95 ms / count >50 ms',results:[]}
  try {
    for (let i=0;i<rounds;i++) {
      const order = revision ? [['light','base'],['light','current'],['dark','current'],['dark','base']]
        : [[null,'previous'],['light','current'],['dark','current']]
      // Interleave themes, reversing the base/current order on pass two.
      if (i%2) order.reverse()
      if (i%3===2) order.push(...order.splice(0,2))
      for (const [theme,variant] of order) {
        if (switches && !theme) continue
        if (onlyTheme && onlyTheme!==theme) continue
        const run = await test(browser,theme,files[variant])
        Object.assign(run,{variant,round:i+1})
        if (report.results.some(r=>r.variant===variant && r.sha256!==run.sha256)) throw Error('Build changed during measurement')
        report.results.push(run)
        fs.writeFileSync(out,JSON.stringify(report,null,2))
        const phases = run.phases?.map(p => p.name+' '+[p.fps,p.p95,p.over50].join('/')).join('  ')
        console.log(i+1,variant,run.version,theme ?? 'original',phases ?? '',run.errors.length ? run.errors : 'PASS')
        if (run.errors.length) process.exitCode=1
      }
    }
  } finally { await browser.close() }
})().catch(e => {console.error(e); process.exitCode=1})
