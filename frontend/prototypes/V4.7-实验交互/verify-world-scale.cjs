// Isolated browser replay. No project is written and no job is enqueued.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const [, ,base,id]=process.argv
const out=process.env.KT_AUDIT_DIR
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/)
assert.ok(out&&id)
fs.mkdirSync(out,{recursive:true})
function curriculum(p) {
  const regions=Array.from({length:16},(_,i)=>({
    id:'scope'+i,title:'分区 '+(i+1),
    nodes:Array.from({length:24},(_,j)=>({id:'n'+i+'-'+j,title:'观察 '+i+' · '+j,
      teaching_role:'lesson',level:'leaf',blocks:[],summary:'',source_pages:[1],source_refs:[],weak_count:0}))
  }))
  const ids=regions.flatMap(r=>r.nodes.map(n=>n.id))
  return {...p,regions,title:'384 点分区压力样本',edges:ids.slice(1).map((v,i)=>({source:ids[i],target:v,relation:'prerequisite'})),
    atlas_world:null,study_route:null,exploration_summary:null,progress:{},cross_links:[],
    exploration_map:{id:'whole',title:'全课',node_ids:[],children:regions.map(r=>({id:'map-'+r.id,title:r.title,node_ids:r.nodes.map(n=>n.id),children:[]}))}}
}
async function run(){
 const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'msedge'})
 try{
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'})
  page.setDefaultTimeout(30000)
  const failures=[]
  const get=async url=>(await page.request.get(base+'/api/'+url,{maxRedirects:0})).json()
  assert.equal((await get('status')).model_configured,false)
  const p=await get('projects/'+id)
  let fake=false
  const fixture=curriculum(p)
  page.on('pageerror',e=>{failures.push(e.message);console.error(e.message)})
  await page.route('**/*',r=>{
    const u=new URL(r.request().url())
    if(u.origin!==base||r.request().method()!=='GET'){
      failures.push(r.request().method()+' '+u.pathname)
      return r.abort()
    }
    if(fake&&u.pathname==='/api/projects/'+id)return r.fulfill({json:fixture})
    return r.continue()
  })
  await page.addInitScript(()=>{
    window.__THREE_DEVTOOLS__=new EventTarget()
    window.__THREE_DEVTOOLS__.addEventListener('observe',({detail:r})=>{
      if(!r.isWebGLRenderer||!r.domElement.matches('[data-atlas-source]'))return
      const render=r.render,frames=[],moves=[]
      let x,y,z
      r.render=function(...args){
        const res=render.apply(this,args)
        const camera=args[1].position
        const now=performance.now()
        if(x!==camera.x||y!==camera.y||z!==camera.z)moves.push(now)
        ;({x,y,z}=camera)
        frames.push(now)
        window.stats={moves,memory:{...r.info.memory},triangles:r.info.render.triangles,frames}
        return res
      }
    })
  })
  const button=name=>page.getByRole('button',{name,exact:true})
  const go=async shape=>{
    const start=Date.now()
    await page.goto(base+'/?project='+encodeURIComponent(id)+'&atlas=landscape&landform='+shape)
    await page.waitForFunction(()=>window.stats?.frames.length && document.querySelector('[data-pos]'))
    console.log('first',shape,Date.now()-start)
    await page.waitForTimeout(550)
  }
  const shot=async name=>page.screenshot({path:path.join(out,name+'.png')})
  const groups=page.locator('.directory section button[aria-expanded]')
  for(const kind of ['basin','sound','highlands','cities','isles','valley']){
    await go(kind)
    await button('仅看风景').click()
    await page.waitForTimeout(520)
    await shot(kind)
  }
  fake=true
  await go('cities')
  await shot('large')
  assert.equal(await groups.count(),16)
  const rows=[]
  for(let i=0;i<16;i++){
    await groups.nth(i).click()
    const result=await page.evaluate(async()=>{
      const rows=Array.from(document.querySelectorAll('[data-course-node]'))
      const found=[]
      const tick=()=>new Promise(resolve=>requestAnimationFrame(resolve))
      for(const entry of rows){
        const id=entry.dataset.courseNode
        entry.parentElement.querySelector('button[aria-label^="定位"]').click()
        for(let k=0;k<12;k++){
          await tick()
          const el=document.querySelector('[data-selected] [data-lesson-id="'+id+'"]')
          if(!el)continue
          const b=el.getBoundingClientRect()
          if(b.left>0&&b.right<innerWidth&&b.y>0&&b.bottom<innerHeight&&el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))){
            found.push([id,el.closest('[data-pos]').dataset.pos])
            break
          }
        }
      }
      return found
    })
    console.log('group',i,result.length)
    rows.push(...result)
    if(i===1||i===9)await shot('detail-'+i)
  }
  fs.writeFileSync(path.join(out,'anchors.json'),JSON.stringify(rows))
  assert.equal(new Set(rows.map(r=>r[0])).size,384)
  assert.equal(new Set(rows.map(r=>r[1].split(',').slice(0,2).join(','))).size,384)
  await page.emulateMedia({reducedMotion:'no-preference'})
  const measured=await page.evaluate(async()=>{
    const buttons=Array.from(document.querySelectorAll('.directory section button[aria-expanded]'))
    const rows=[]
    for(const index of [0,12,3,10,0]){
      const first=window.stats.frames.length,from=window.stats.moves.length
      const start=performance.now()
      buttons[index].click()
      await new Promise(resolve=>setTimeout(resolve,2000))
      const times=window.stats.frames.slice(first)
      const dt=times.slice(1).map((t,i)=>t-times[i]).sort((a,b)=>a-b)
      // Preserve the original fixed window, including any 24 Hz idle
      // tail. Also measure actual camera travel and first-response delay.
      const moving=window.stats.moves.slice(from)
      const motionMs=moving.at(-1)-moving[0]
      const motionFps=motionMs>0?+((moving.length-1)*1000/motionMs).toFixed(1):null
      rows.push({index,firstMs:Math.round(moving[0]-start),motionMs:Math.round(motionMs),motionFps,fps:+(times.length*1000/(performance.now()-start)).toFixed(1),
        p95:dt[Math.ceil(dt.length*.95)-1],max:dt.at(-1),over50:dt.filter(t=>t>50).length,memory:window.stats.memory})
    }
    return rows
  })
  console.log('flights',JSON.stringify(measured))
  fs.writeFileSync(path.join(out,'flights.json'),JSON.stringify(measured,null,2))
  assert.deepEqual(failures,[])
  assert.ok(measured.every(row=>row.motionFps>0),'every route must actually move the camera')
  assert.equal(measured[0].memory.geometries,measured.at(-1).memory.geometries)
  assert.equal(measured[0].memory.textures,measured.at(-1).memory.textures)
  console.log('384 unique projected and hit-testable stops, no write requests')
 } finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
