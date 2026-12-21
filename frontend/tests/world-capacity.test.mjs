import {land,terrainFor} from '../prototypes/V4.7-实验交互/src/land.js'
import {Scene} from 'three'
import {courseDirectory} from '../src/lib/study-route.ts'
import {buildGeography} from '../src/lib/course-geography.ts'
import assert from 'node:assert/strict'
import {test} from 'node:test'

function course(count,per=24,seed='new-linguistics-course'){
 const regions=Array.from({length:Math.ceil(count/per)},(_,i)=>({id:'g'+i,title:'同名章',
   nodes:Array.from({length:Math.min(per,count-per*i)},(_,j)=>({id:i+'n'+j,title:'同名例题',level:'leaf'}))}))
 return {id:seed,format:'custom',regions,edges:[],progress:{}}
}
function bake(p,shape){
 const t=terrainFor(p,shape)
 const scene=new Scene()
 const {height}=land(scene,{value:0},new Set(),t)
 const geo=buildGeography(p,courseDirectory(p),height)
 return {t,geo,scene,height}
}
function minDist(list){
 return Math.min(...list.map(p=>Math.min(...list.filter(q=>q!==p).map(q=>Math.hypot(p[0]-q[0],p[1]-q[1])))))
}
test('a large course occupies the new coastline, with one walkable stop per lesson',()=>{
 const {geo,t,height}=bake(course(384))
 const pts=[...geo.lessons.values()].map(l=>l.pos)
 assert.equal(pts.length,384)
 assert.ok(minDist(pts)>6.5)
 assert.ok(pts.filter(([x,y])=>Math.hypot(x,y)>t.scale*76).length>90)
 assert.ok(geo.bounds.span>300)
 for(const [x,y,z] of pts) assert.equal(z,height(x,y)+.85)
})
test('a large department and small satellite classes keep separate local centres',()=>{
 const p=course(81,81)
 p.regions.push(...course(4,4).regions.map(r=>({...r,id:'minor',nodes:r.nodes.map(n=>({...n,id:'second-'+n.id}))})))
 const {geo}=bake(p)
 const extent=r=>Math.max(...r.nodes.map(n=>geo.lessons.get(n.id).pos[0]))-Math.min(...r.nodes.map(n=>geo.lessons.get(n.id).pos[0]))
 assert.ok(extent(p.regions[0])>extent(p.regions[1])*2)
 assert.equal(geo.lessons.size,85)
 assert.equal(geo.regions.size,2)
})
