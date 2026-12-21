import {villages} from '../prototypes/V4.7-实验交互/src/settlement.js'
import {land,terrainFor,noise} from '../prototypes/V4.7-实验交互/src/land.js'
import {kinds,layoutOf} from '../prototypes/V4.7-实验交互/src/composition.js'
import {Scene} from 'three'
import {courseDirectory} from '../src/lib/study-route.ts'
import {expand} from '../prototypes/V4.7-实验交互/src/capacity.js'
import {buildGeography,snapshot,surveyKey} from '../src/lib/course-geography.ts'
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
 const {height,nativeHeight}=land(scene,{value:0},new Set(),t)
 const geo=buildGeography(p,courseDirectory(p),height)
 return {t,geo,scene,height,nativeHeight}
}
function minDist(list){
 return Math.min(...list.map(p=>Math.min(...list.filter(q=>q!==p).map(q=>Math.hypot(p[0]-q[0],p[1]-q[1])))))
}
test('a large course occupies the new coastline, with one walkable stop per lesson',()=>{
 const {geo,t,height,nativeHeight}=bake(course(384))
 const settlements=villages(t,nativeHeight,[],noise)
 assert.ok(settlements.filter(v=>!v.inland).length>=5)
 for(const {homes,street} of settlements) {
   assert.ok(homes.length>=2 && street.length>=2)
   for(const [x,y,z] of [...homes,...street])assert.equal(nativeHeight(x,y),z)
 }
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

test('six distinct interior water systems, harbour foundations and sailing lanes',()=>{
 const charts=[]
 for(const shape of kinds){
   const {height:h}=bake(course(28),shape)
   const z=(x,y)=>h(...h.global(x,y))
   for(const [x,y] of layoutOf(shape).ports) assert.ok(z(x,y)<0,shape)
   for(const [x,y,a,b] of [[-5,-51,9,1.72],[36.87,-29.5,1.48,4.9],[42,-43,9,2.8],[52,-41,4.6,2]]){
     for(let t=0;t<6.28;t+=.05)assert.ok(z(x+a*Math.cos(t),y+b*Math.sin(t))<0,shape+' '+x)
   }
   const chart=[]
   for(let y=-18;y<=18;y++)for(let x=-20;x<=20;x++)chart.push(z(x,y)>0)
   for(const prior of charts)assert.ok(prior.filter((wet,i)=>chart[i]!==wet).length>130,shape)
   charts.push(chart)
 }
 assert.equal(charts.length,6)
})

test('append, reorder and duplicate sources preserve old lesson positions across size thresholds',()=>{
 const p=course(6)
 const source={project_id:'foreign',node_id:'id0',revision:'r1'}
 p.regions[0].nodes[0].origin=source
 p.progress['0n0']={mastered:true}
 const {geo,t,height}=bake(p)
 const prior=snapshot(p,courseDirectory(p),geo,t)
 const next=course(384)
 next.progress=structuredClone(p.progress)
 next.regions[0].nodes[0].origin={...source,revision:'r2'}
 next.regions[1].nodes[0].origin={...source}
 next.regions.reverse()
 const profile=expand(terrainFor(next),prior)
 assert.ok(profile.radius>200)
 const later=land(new Scene(),{value:0},new Set(),profile)
 const d=courseDirectory(next)
 const g=buildGeography(next,d,later.height,prior)
 for(const [id,landmark] of geo.lessons){
   assert.deepEqual(g.lessons.get(id),landmark,id)
   const [x,y,z]=landmark.pos
   assert.equal(height(x,y)+.85,z)
 }
 assert.equal(g.lessons.size,384)
 assert.ok(minDist([...g.lessons.values()].map(p=>p.pos))>6)
 assert.deepEqual(p.progress,next.progress)
 assert.notEqual(surveyKey(p,t.kind),surveyKey({...p,id:'foreign'},t.kind))
 assert.notEqual(surveyKey(p,t.kind),surveyKey({...p,created_at:'later'},t.kind))
 assert.deepEqual(expand(profile,{scale:2,radius:1e7}),profile)
})

test('water depth falls to open sea at the survey rim without flattening the shallows',()=>{
 const textures=new Set()
 land(new Scene(),{value:0},textures,terrainFor(course(28),'sound'))
 const {data,width:n}=[...textures].find(t=>t.image.data.length===t.image.width**2).image
 for(let i=0;i<n;i++){
   for(const k of [i,n*(n-1)+i,i*n,i*n+n-1])assert.equal(data[k],0)
 }
 assert.ok(data.some(v=>v>180 && v<240))
 assert.ok(data.some(v=>v>=250))
})
