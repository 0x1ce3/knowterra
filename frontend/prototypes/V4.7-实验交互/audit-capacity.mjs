// Run from repository root. Optional argument is the isolated local preview.
import { Scene } from 'three'
import {land,terrainFor} from './src/land.js'
import {courseDirectory} from '../../src/lib/study-route.ts'
import {buildGeography} from '../../src/lib/course-geography.ts'
import assert from 'node:assert/strict'

const seed='held-out-astronomy'
const base=process.argv[2]
async function get(path){
  assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/)
  const res=await fetch(base+'/api/'+path,{redirect:'error',headers:{Connection:'close'}})
  assert.ok(res.ok)
  return res.json()
}
function inspect(p,shape) {
  const directory=courseDirectory(p)
  const n=directory.order.length
  const terrain=terrainFor(p,shape,n)
  const {height}=land(new Scene(),{value:0},new Set(),terrain)
  // Integrate in map units, counting ground at the same threshold as a site.
  let dry=0
  const w=Math.ceil(1.2*height.width)
  for(let x=-w;x<=w;x++)for(let y=-w;y<=w;y++)if(height(x,y)>=.4)dry++
  const start=performance.now()
  const geo=buildGeography(p,directory,height)
  const placeMS=+(performance.now()-start).toFixed(1)
  const pts=[...geo.lessons.values()].map(l=>l.pos)
  const near=pts.map(p=>Math.min(...pts.filter(q=>q!==p).map(q=>Math.hypot(p[0]-q[0],p[1]-q[1])))).sort((a,b)=>a-b)
  assert.equal(n,pts.length)
  assert.ok(!n||near[0]>6)
  for(const [x,y,z] of pts)assert.equal(z,height(x,y)+.85)
  return {title:p.title,n,kind:terrain.kind,dry,min:+near[0]?.toFixed(2)||null,median:+near[n>>1]?.toFixed(2)||null,
    span:Math.round(geo.bounds.span),outer:pts.filter(([x,y])=>Math.hypot(x,y)>terrain.scale*76).length,placeMS}
}
if(base){
  assert.equal((await get('status')).model_configured,false)
  for(const item of await get('projects'))if(item.format==='custom'){
    const p=await get('projects/'+encodeURIComponent(item.id))
    const old=inspect({...p,regions:[],edges:[],exploration_map:null,study_route:null})
    const actual=inspect(p)
    console.log(JSON.stringify({...actual,unitDry:old.dry,ratio:+(actual.dry/old.dry).toFixed(2)}))
  }
}
for(const id of [seed,seed+'-b',seed+'-c']){
  let unit=0,last=0
  for(const n of [0,6,16,28,64,120,160,210,285,384]){
    const regions=Array.from({length:Math.ceil(n/24)},(_,i)=>({id:'g'+i,title:'章节',
      nodes:Array.from({length:Math.min(24,n-24*i)},(_,j)=>({id:i+'n'+j,title:'同名例题',level:'leaf'}))}))
    const result=inspect({id,title:id,format:'custom',regions,edges:[],progress:{}})
    if(!n) { unit=result.dry;continue }
    assert.ok(result.dry>last)
    last=result.dry
    console.log(JSON.stringify({...result,unitDry:unit,ratio:+(result.dry/unit).toFixed(2)}))
  }
}
