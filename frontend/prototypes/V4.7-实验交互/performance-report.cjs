// Summarize completed captures only. No browser or model calls here.
// Run the commands in README.md first. Use separate files for each device.
const fs = require('node:fs')
const assert = require('node:assert/strict')
const {createHash} = require('node:crypto')
process.chdir(__dirname)
const read = name => JSON.parse(fs.readFileSync('screens/'+name+'.json','utf8'))
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const desktop = read('atlas-compare')
const hidpi = read('atlas-compare-dark-hidpi')
const paced = read('atlas-compare-dark-paced')
const toggle = read('atlas-compare-light-switch')
const cost = read('frame-cost')
const parity = read('frame-parity')
const retina = read('frame-parity-hidpi')
const hash = {base:sha('screens/'+desktop.revision+'.html'), current:sha('知洲 · 山海行纪.html')}
const variants = Object.keys(hash)
const themes = {dark:'深色',light:'浅色'}
const names = {idle:'静置',drag:'右键环顾',release:'松手后',orbit:'右键环顾'}
const median = xs => {
  assert(xs.length && xs.every(Number.isFinite))
  const sorted = [...xs].sort((a,b)=>a-b)
  return +((sorted[(xs.length-1)>>1]+sorted[xs.length>>1])/2).toFixed(2)
}
const total = xs => xs.reduce((n,v)=>n+v,0)
const md = []
const line = (text='') => md.push(text)
const row = cells => line('| '+cells.join(' | ')+' |')
const table = (labels,left=1) => {
  row(labels)
  row(labels.map((_,i)=>i<left?'---':'---:'))
}
const pair = fn => variants.map(fn).join(' → ')
const runs = (batch,theme,variant) => batch.results.filter(r=>r.theme===theme && r.variant===variant)
for (const batch of [desktop,hidpi,paced,toggle]) {
  assert.equal(batch.browser,desktop.browser)
  assert.equal(batch.revision,desktop.revision)
  assert.deepEqual(batch.viewport,desktop.viewport)
  assert.deepEqual(batch.topics,desktop.topics)
  assert.equal(batch.course,desktop.course)
  assert.equal(batch.results.length,batch.rounds*(batch===desktop ? 4 : 2))
  for (const r of batch.results) {
    assert.equal(r.sha256,hash[r.variant], 'Mismatched build in '+r.theme)
    assert.equal(r.gpu,desktop.results[0].gpu)
    assert.deepEqual(r.errors,[])
    assert.equal(r.phases.length,batch===toggle ? 6 : 5)
    assert(r.startedAt && r.finishedAt)
    if (batch!==toggle) {
      assert(Object.values(r.checks).every(Boolean))
      assert.deepEqual(r.phases.map(p=>p.name),['idle','drag','release',...batch.topics.slice(1)])
      if (batch===paced) {
        assert.equal(r.phases[1].events,600)
        assert.equal(r.theme,'dark')
        assert(r.phases[1].ms>=batch.phaseMs*.95)
      } else assert(r.phases.slice(0,3).every(p=>p.ms>=batch.phaseMs*.95),'Short measurement')
    }
  }
}
assert(desktop.rounds>=3 && hidpi.rounds>=3 && desktop.phaseMs===10000 && hidpi.phaseMs===10000)
assert.equal(hidpi.deviceScaleFactor,1.5)
assert.equal(desktop.deviceScaleFactor,1)
assert(paced.paced && paced.rounds>=3 && paced.deviceScaleFactor===1)
assert(!desktop.paced && !hidpi.paced)
assert.deepEqual(parity.sha256,Object.values(hash))
assert.deepEqual(retina.sha256,Object.values(hash))
for (const batch of [parity,retina]) {
  assert.equal(batch.cases.length,8)
  for (const c of batch.cases) for (const d of Object.values(c.changes))
    assert(d.meanAbs<.1 && d.peak<=3, c.theme+' '+c.name)
}

line('# V4.7 地图与液态玻璃性能实测')
line()
line(desktop.browser+'，'+desktop.results[0].gpu+'。离线打开《'+desktop.course+'》单文件，视口 '+desktop.viewport.width+'×'+desktop.viewport.height+'。同机交替执行两份构建，箭头从旧版指向新版。')
line()
line('- 基线 '+desktop.revision+'，HTML SHA-256 为 '+hash.base+'。')
line('- 新版 HTML SHA-256 为 '+hash.current+'。')
line('- 按 Three.js 实际提交的场景帧计 FPS。每轮静置、右键和松手各约 '+desktop.phaseMs/1000+' 秒。右键按相同轨迹往返至达到时长，随后从「'+desktop.topics.join('」到「')+'」。完整轨迹数随设备吞吐变化。')
line('- FPS 和 p95 取各轮中位数，最长间隔取各轮最大值，超阈值次数跨轮求和。间隔从第一帧后开始计算，首帧单列。静置与松手后只播放环境动画，沿用约 24 FPS 的节能策略。')
line('- 延迟按右键事件时间戳至观察到新渲染帧计算，多事件合帧取最早输入。首帧和输入均止于浏览器提交，未测显示器扫描输出。')
line('- 松手时尚有未显示的位移会立即提交，计入环顾。松手后的首帧通常是下一次环境动画，不能拿它代替最后一次指针输入的延迟。运动中的首帧等待和帧间隔分开统计。')
line('- 交互目标为参考桌面逐轮达到 60 FPS，运动中避免出现超过 50 ms 的间隔。低功耗设备目标为 30 FPS，本次未测真机。功能检查通过与达到性能目标分别统计。')
line()
line('## 运动中的长帧')
line()
table(['DPR','主题','场景','最慢一轮 FPS','>33.3 ms 合计','>50 ms 合计','最长首帧等待 (ms)','最长帧间隔 (ms)'],3)
for(const batch of [desktop,hidpi]) for(const theme of Object.keys(themes)) {
  if(!runs(batch,theme,'current').length) continue
  for (const [label,indices] of [['右键环顾',[1]],['两段跨区',[3,4]]]) {
    const stat=(key,fn)=>pair(v=>fn(runs(batch,theme,v).flatMap(r=>indices.map(i=>r.phases[i][key]))))
    const max=values=>Math.max(...values)
    row([batch.deviceScaleFactor,themes[theme],label,stat('fps',xs=>Math.min(...xs)),
      stat('over33',total),stat('over50',total),stat('firstRenderMs',max),stat('max',max)])
  }
}
line()
function summary(batch) {
  table(['主题','场景','FPS','帧间隔 p95 (ms)','最长 (ms)','>33.3 ms','>50 ms','首帧中位 (ms)','输入 p95 (ms)'],2)
  for (const theme of Object.keys(themes)) {
    if (!batch.results.some(r=>r.theme===theme)) continue
    for (const {name} of batch.results[0].phases) {
      const stat=(key,fn=median)=>pair(v=>{
        const phases=runs(batch,theme,v).map(r=>r.phases.find(p=>p.name===name))
        assert.equal(phases.length,batch.rounds)
        return fn(phases.map(p=>p[key]))
      })
      row([themes[theme],names[name]??name,stat('fps'),stat('p95'),stat('max',ns=>Math.max(...ns)),
        stat('over33',total),stat('over50',total),stat('firstRenderMs'),name==='drag'?stat('inputP95'):'—'])
    }
  }
}
line('## 桌面原分辨率，'+desktop.rounds+' 轮')
line()
summary(desktop)
line()
line('## 高像素密度模拟，深色 '+hidpi.rounds+' 轮')
line()
line('同一台电脑，DPR '+hidpi.deviceScaleFactor+'，实际渲染 '+hidpi.results[0].phases[0].sizes.join('、')+'。本组以保留的 WebGL 画面为源，免去每帧全屏复制。单独记录，不能据此推断手机真机表现。')
line()
summary(hidpi)
line()
line('## 等量输入复核')
line()
line('深色、DPR 1，右键按住后发送 600 次浏览器鼠标移动，沿正弦路径往返五次。目标频率 60 Hz，等待每次输入返回，浏览器忙时允许延长。表中记录实际时长。两版均从原点回到原点，绝对转角累加会受合帧影响。静置与松手各一秒，仅用于隔开场景。')
line()
table(['轮次','构建','输入数','时长 (秒)','累计转角 (rad)','实际帧','FPS','帧间隔 p95 (ms)','输入 p95 (ms)','最大间隔 (ms)','>50 ms'],2)
for(const r of paced.results) {
  const p=r.phases[1]
  row([r.round,r.variant==='base'?'基线':'新版',p.events,(p.ms/1000).toFixed(2),p.angle,p.frames,p.fps,p.p95,p.inputP95,p.max,p.over50])
}
line()
line('等量输入后同样连续飞行两段，以下包含两次飞行，单独统计，不并入十秒连续输入组。')
line()
summary(paced)
line()
line('## 直接跨区')
line()
line('深色，打开「时间复杂度」后等待一秒，从目录依次跳到「二叉树遍历」与「归并排序」。不先做环顾，每版每个像素密度各三轮。与连续操作组分开，运行先后和系统负载仍可能造成差异。')
line()
for(const dpr of [1,1.5]) {
  const batch=read('atlas-compare-dark'+(dpr===1?'':'-hidpi')+'-flight')
  assert.equal(batch.browser,desktop.browser)
  assert.equal(batch.deviceScaleFactor,dpr)
  assert.equal(batch.revision,desktop.revision)
  assert.deepEqual(batch.viewport,desktop.viewport)
  assert.deepEqual(batch.topics,desktop.topics)
  assert(batch.rounds===3 && batch.results.length===6)
  for (const r of batch.results) {
    assert.equal(r.sha256,hash[r.variant])
    assert.equal(r.gpu,desktop.results[0].gpu)
    assert.equal(r.theme,'dark')
    assert.deepEqual(r.errors,[])
    assert.deepEqual(r.phases.map(p=>p.name),batch.topics.slice(1))
  }
  line('DPR '+dpr)
  line()
  summary(batch)
  line()
}
line('## 连续切换主题')
line()
line('阅读舱展开时，从浅色开始连续切换六次。计时从触发按钮到地图光照达到新主题终值。')
line()
table(['切至','每版次数','首帧中位 (ms)','帧间隔 p95 中位 (ms)','最长 (ms)','>33.3 ms','>50 ms'])
for (const theme of Object.keys(themes)) {
  const stat=(key,fn=median)=>pair(v=>fn(runs(toggle,'light',v).flatMap(r=>r.phases).filter(p=>p.name===theme).map(p=>p[key])))
  row([themes[theme],toggle.rounds*3,stat('firstRenderMs'),stat('p95'),stat('max',ns=>Math.max(...ns)),stat('over33',total),stat('over50',total)])
}
line()
line('## 深色分项诊断')
line()
line('另开浏览器测量同一次回调内的地图与玻璃工作，每版一轮。主线程耗时包含驱动等待。两次绘制之间的时间包含等待、输入、合成和主动合帧等，单凭此值不能归因到某一项。GPU 使用 EXT_disjoint_timer_query_webgl2，两个上下文的查询区间可能重叠，不能相加。过滤未返回的 GPU 查询，保留主线程样本。')
line()
line('纹理下级层数按每次生成 mipmap 的纹理分配级数减一，逐帧相加再取均值，用于核对分配范围。纹理大小随级别递减，不能把层数降幅当作耗时或显存降幅。')
line()
table(['场景','主线程帧数','地图 / 玻璃 GPU 样本','主线程 p95 (ms)','绘制间等待 p95 (ms)','地图 GPU p95 (ms)','玻璃 GPU p95 (ms)','地图直读均值','纹理下级层数均值','未跟踪的生成调用均值'])
for (const action of ['orbit',...desktop.topics.slice(1)]) {
  const stat=fn=>pair(v=>fn(cost.cases.find(c=>c.action===action && c.sha256===hash[v]).metrics))
  row([names[action]??action,stat(m=>m.frames),stat(m=>m.worldGpuSamples+' / '+m.glassGpuSamples),
    ...['main','between','worldGpu','glassGpu'].map(k=>stat(m=>m[k]?.[1]??'未测')),
    ...['atlasCount','lowerLevels','untracked'].map(k=>stat(m=>m[k][0]))])
}
line()
line('## 画面和实验回归')
line()
line('固定全景和三个知识点，关闭环境动画。下表记录新旧两版逐像素对照的结果，另用运动测试验证同步。')
line()
table(['DPR','截图对数','截图像素总数','变化像素','玻璃画布对数','画布变化像素','最大通道差值'])
for (const batch of [parity,retina]) {
  const viewports=batch.cases.map(c=>c.changes.viewport)
  const panes=batch.cases.flatMap(c=>Object.entries(c.changes).filter(([k])=>k!=='viewport').map(([,v])=>v))
  row([batch.dpr??1,viewports.length,total(viewports.map(x=>x.pixels)),total(viewports.map(x=>x.changed)),
    panes.length,total(panes.map(x=>x.changed)),Math.max(...[...panes,...viewports].map(x=>x.peak))])
}
line()
const trips=desktop.results.flatMap(r=>r.reducedMotionRoundTrips)
const sizes=[...new Set(trips.map(t=>[t.geometries,t.textures,t.triangles].join(' / ')))]
const orbit=desktop.results[0].phases[1]
line('- 相同视角环顾前后 '+orbit.start.triangles+' 个三角形，初次进入新视野时几何缓存从 '+orbit.start.geometries+' 变为 '+orbit.end.geometries+'，纹理 '+orbit.end.textures+' 张。每组减少动效下往返 '+(desktop.results[0].reducedMotionRoundTrips.length-1)+' 次，返程机位的几何体 / 纹理 / 三角形为 '+sizes.join('、')+'，无姿态漂移。模拟页面隐藏和减少动效静置时，环境时钟与绘制增量均为 0。计数只涵盖 Three.js 资源。')
const flicker=read('flicker-official')
assert.equal(flicker.sha256,hash.current)
const pixels=read('pixels')
assert.equal(pixels.length,2)
for (const p of pixels) assert.equal(p.sha256,hash.current)
line('- 玻璃就绪状态监测 '+flicker.summary.frames+' 帧，丢失 '+flicker.summary.losses+' 次。两套主题实际取样 '+total(pixels.map(x=>x.canvases))+' 个画布样本，空白 '+total(pixels.map(x=>x.empty))+' 个。')
line()
table(['模拟视口','DPR','取景','运动帧','可见玻璃画布检查','同帧写入','首次出现错误','背景读取不足帧'],3)
for (const file of ['atlas-sync','atlas-sync-hidpi','atlas-sync-mobile']) {
  const sync=read(file)
  assert.equal(sync.sha256,hash.current)
  assert.deepEqual(sync.errors,[])
  const hosts=sync.phases.flatMap(s=>Object.values(s.hosts))
  assert.equal(sync.preserved,true)
  if (sync.viewport.width===1440) {
    assert(sync.phases.some(p=>p.label==='resized-dark'))
    assert.equal(sync.ends.length,3)
    assert(sync.ends.every(e=>e.frames===1 && e.same && e.drift===0 && Math.abs(e.delta-.16)<1e-6))
  }
  row([sync.viewport.width+'×'+sync.viewport.height,sync.dpr,sync.preserved?'直接':'共享',total(sync.phases.map(p=>p.frames)),
    ...['total','current','firstMiss'].map(k=>total(hosts.map(h=>h[k]))),total(sync.phases.map(p=>p.shortReads))])
}
line()
line('两个桌面分辨率都验证了暗色窗口缩放后拖动。额外用合成的最后一次移动和结束事件（松手、取消、丢失捕获）检查右键位移，三种情况各验证一次，最后位置在事件处理时提交，随后两个动画帧没有回跳。')
line()
const backdrop=read('backdrop-pixels')
assert.equal(backdrop.sha256,hash.current)
assert.deepEqual(backdrop.errors,[])
line('另测目录和阅读舱多处局部像素。每个镜头中央 60% 时段统计最长未检出变化的间隔，避开镜头起止的低速段。相近帧的抽样点可能相同。读回像素会影响速度，本项不计入帧率。')
line()
table(['场景','运动帧','目录变动率','阅读舱变动率','目录中段间隔 (ms)','阅读舱中段间隔 (ms)','缺失'])
for(const phase of backdrop.phases) {
  const {directory,reader,ms}=phase
  const gap=p=>{
    const from=ms*.2,to=ms*.8,times=[from,...p.changeTimesMs.filter(t=>t>from && t<to),to]
    return Math.max(...times.slice(1).map((t,i)=>t-times[i])).toFixed(1)
  }
  row([phase.label==='right-drag'?'右键环顾':phase.label,phase.cameraFrames,directory.percent+'%',reader.percent+'%',
    gap(directory),gap(reader),directory.missing+reader.missing])
}
line()
line('每组五次打开 Fourier 实验并拖动，按指针事件到曲线 SVG 路径更新计算，独立于 GPU 帧率。每次仅 13 个样本，p95 取该次最大值。中途打开实验会暂停飞行，关闭后恢复并到达「二叉树遍历」。保留新版首测，另用同一脚本顺序重测基线和新版。')
line()
table(['构建','轮次','曲线更新数','延迟 p95 (ms)','>50 ms','实验期间地图帧','关闭后恢复帧'])
for (const [suffix,variant,label] of [['','current','新版首测'],['-base','base','基线'],['-repeat','current','新版复测']]) {
  const lab=read('experiment-perf'+suffix)
  assert.equal(lab.sha256,hash[variant])
  assert.deepEqual(lab.errors,[])
  assert(lab.resumedFlight && lab.rounds.length===5)
  lab.rounds.forEach((r,i)=>row([label,i+1,r.changedPaths,r.inputToDOMp95ms,r.over50,r.idleFrames+r.dragFrames,r.resumeFrames]))
}
line()
line('## 原始轮次核对')
line()
line('以下均为同一版浏览器的 1440×900 视口测试，按执行顺序列出。列内依次为 FPS、p95 毫秒、最大毫秒、超过 50 毫秒次数。')
line()
table(['开始 (UTC)','DPR','轮次','主题','构建','右键输入数','右键环顾','二叉树遍历','归并排序'],5)
for(const r of [...desktop.results,...hidpi.results]) {
  row([r.startedAt,r.dpr,r.round,themes[r.theme],r.variant==='base'?'基线':'新版',r.phases[1].events,
    ...[1,3,4].map(i=>{const p=r.phases[i];return [p.fps,p.p95,p.max,p.over50].join(' / ')})])
}
console.log(md.join('\n'))
