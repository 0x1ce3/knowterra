// Compare actual displayed pixels, including the map under both glass layers.
// Run after theme-perf.cjs --compare <sha>, separate from frame timing.
const {chromium}=require('./browser.cjs')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {pathToFileURL}=require('node:url'),{createHash}=require('node:crypto')
const {PNG}=require('playwright-core/lib/utilsBundle')
const viewport={width:1440,height:900}
const dpr=process.argv.includes('--hidpi')?1.5:1
const base=process.argv.slice(2).find(arg=>arg!=='--hidpi') || 'screens/aa7e01c.html'
const files=[base,'知洲 · 山海行纪.html'].map(f=>path.resolve(__dirname,f))

async function capture(browser,theme,file){
  const page=await browser.newPage({offline:true,viewport,deviceScaleFactor:dpr,reducedMotion:'reduce'})
  try{
    await page.goto(pathToFileURL(file).href+'?theme='+theme)
    await page.waitForSelector('.directory[data-glass-ready]')
    const shots=[]
    for(const name of ['全景','时间复杂度','二叉树遍历','归并排序']){
      if(name!=='全景'){
        await page.locator('.index .topic').getByText(name,{exact:true}).evaluate(el=>el.click())
        await page.waitForFunction(n=>document.querySelector('article h1')?.textContent===n&&!mapStats().flying,name)
        await page.waitForSelector('.reader[data-glass-ready]')
      }
      await page.evaluate(()=>document.fonts.ready.then(()=>true))
      await page.waitForTimeout(370)
      const regions=await page.evaluate(()=>{
        const data={}
        for(const c of document.querySelectorAll('.directory > canvas,.reader > canvas,.head-tools > canvas,.map-tools > canvas')){
          const label=['directory','reader','head-tools','map-tools'].find(s=>c.parentElement.classList.contains(s))
          data[label]=c.toDataURL().split(',')[1]
        }
        return data
      })
      const panes=Object.fromEntries(Object.entries(regions).map(([k,png])=>[k,PNG.sync.read(Buffer.from(png,'base64'))]))
      const {x,y,a,e,h,z,triangles,time}=await page.evaluate(()=>mapStats())
      assert.equal(time,0)
      const screenshot=await page.screenshot({animations:'disabled'})
      shots.push({name,pose:[x,y,a,e,h,z],triangles,images:{...panes,viewport:PNG.sync.read(screenshot)}})
    }
    return shots
  }finally{await page.close()}
}

function difference(a,b){
  assert.equal(a.width,b.width)
  assert.equal(a.height,b.height)
  let total=0,peak=0,changed=0
  for(let i=0;i<a.data.length;i+=4){
    let diff=0
    for(let k=i;k<i+4;k++){
      const d=Math.abs(a.data[k]-b.data[k])
      total+=d
      diff=Math.max(diff,d)
    }
    if(diff)changed++
    peak=Math.max(peak,diff)
  }
  return {pixels:a.width*a.height,changed,meanAbs:total/a.data.length,peak}
}

;(async()=>{
  const browser=await chromium.launch({channel:'msedge',args:['--enable-gpu']})
  const out={browser:browser.version(),viewport,dpr,sha256:files.map(f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex')),cases:[]}
  try{
    for(const theme of ['light','dark']){
      const before=await capture(browser,theme,files[0])
      const after=await capture(browser,theme,files[1])
      for(const [i,{name,pose,images,triangles}] of before.entries()){
        assert.deepEqual(after[i].pose,pose)
        assert.equal(after[i].triangles,triangles)
        assert.deepEqual(Object.keys(images),Object.keys(after[i].images))
        assert(Object.keys(images).length>=(i===0?4:5))
        const changes=Object.fromEntries(Object.entries(images).map(([key,image])=>[key,difference(image,after[i].images[key])]))
        out.cases.push({theme,name,triangles,changes})
        console.log(theme,name,Object.entries(changes).map(([k,x])=>k+' '+x.changed+'/'+x.pixels+' max '+x.peak).join('  '))
      }
    }
    for(const c of out.cases) for(const d of Object.values(c.changes)) assert(d.meanAbs<.1&&d.peak<=3,c.theme+' '+c.name)
  }finally{
    await browser.close()
    fs.writeFileSync('screens/frame-parity'+(dpr===1?'':'-hidpi')+'.json',JSON.stringify(out,null,2))
  }
})().catch(e=>{console.error(e);process.exitCode=1})
