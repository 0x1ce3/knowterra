import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {activeVista, vistaSite, walls, vistas, sockets, habitats, landforms, planIslands} from '../src/lib/island-plan.ts'

const read = name => JSON.parse(readFileSync(new URL('../src/asset-lab/models/'+name+'.json',import.meta.url)))
const profiles = ['grove','fjord','mesa',...Object.keys(landforms)]
const children = profiles.map(id=>({id,children:[]}))
const scopes = new Map(children.map(m=>[m.id,{visibleIds:['a','b','c','d']}]))
function plan(query='') {
  const params = new URLSearchParams(query)
  params.set('landforms', profiles.join(','))
  return planIslands({id:'root',children},scopes,params,'course')
}

test('ten habitats vary independently of eight reliefs without changing slots or seeds',()=>{
  const base=plan()
  assert.equal(base.size,8)
  assert.equal(Object.keys(habitats).length,10)
  for(const habitat of Object.keys(habitats)){
    const preview=plan('habitat='+habitat)
    for(const [id,island] of base) assert.deepEqual(preview.get(id),{...island,habitat})
  }
})

test('unknown habitat values cannot load files or change an adjacent island',()=>{
  const base=plan()
  const preview=plan('habitats=__proto__,dream,../file,constructor')
  for(const [id,island] of base) {
    assert.deepEqual(preview.get(id),id==='fjord'?{...island,habitat:'dream'}:island)
  }
})

test('baked growth centres clear all learning pads, reserved paths and landmarks',()=>{
  const sites=read('planting'),forms=read('landforms')
  const legacy={grove:read('valley').anchors,...read('climates')}
  for(const key of profiles){
    const {anchors,paths={},landmark=[0,1,-1.3]}=forms[key]??{anchors:legacy[key]}
    assert.ok(sites[key].length>=14 && sites[key].length<=24)
    for(const [x,y,z] of sites[key]){
      const distance=([a,,b])=>Math.hypot(x-a,z-b)
      assert.ok([x,y,z].every(Number.isFinite))
      assert.ok(distance(landmark)>3.64)
      assert.ok(anchors.every(a=>distance(a)>2.43))
      assert.ok(Object.values(paths).flat().every(a=>distance(a)>1.12))
    }
  }
})

test('each coast has three separated, grounded waterfall lips on its actual mesh',async()=>{
  const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js')
  const {Raycaster,Vector3}=await import('three')
  const lips=read('spillways')
  const ray=new Raycaster(new Vector3(),new Vector3(0,-1,0))
  for(const name of profiles){
    const data=readFileSync(new URL('../src/asset-lab/models/'+name+'.glb',import.meta.url))
    const {scene}=await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.length),'')
    scene.updateMatrixWorld(true)
    assert.equal(lips[name].length,3)
    for(const [i,[x,y,z]] of lips[name].entries()){
      if(i) assert.ok(x-lips[name][i-1][0]>3)
      ray.ray.origin.set(x,15,z)
      const hit=ray.intersectObject(scene.getObjectByName('Valley')??scene,true)[0]
      assert.ok(hit && Math.abs(hit.point.y-y)<.02,name+' lip '+i)
    }
  }
})

test('wetland thickets leave dry routes and open bays',()=>{
  const sites=read('planting').lagoon
  const {paths,exclusion}=read('landforms').lagoon
  assert.ok(exclusion.length<24)
  assert.ok(sites.every(([,y])=>y>=.37))
  assert.ok(sites.some(([x,,z],i)=>sites.slice(i+1).some(([u,,v])=>Math.hypot(u-x,v-z)<1.55)))
  assert.ok(Object.values(paths).flat().every(([,y])=>y>.08))
})
test('local cliff and vista choices keep original paths and reject non-catalog IDs',()=>{
  const base=plan()
  for(const wall of Object.keys(walls)) for(const vista of Object.keys(vistas)){
    const next=plan('walls='+wall+'&vistas='+vista)
    for(const [key,item] of base) assert.deepEqual(next.get(key),key==='grove'?{...item,wall,vista}:item)
  }
  assert.deepEqual(plan('walls=constructor&vistas=__proto__'),base)
  assert.equal(activeVista({habitat:'cloud'}),'falls')
  assert.equal(activeVista({habitat:'cloud',vista:'none'}),'none')
})

test('both detail levels share the same reserved vista outside landmark radius',()=>{
  const sites=read('planting')
  for(const [key,item] of plan()){
    const i=vistaSite(sites[key],item)
    assert.ok(i>=0 && i<14,key)
    assert.equal(i,vistaSite(sites[key].slice(0,14),item))
  }
  assert.equal(vistaSite([],plan().get('grove')),-1)
})

test('cliff sockets intersect each of the sixteen near and far terrain meshes',async()=>{
  const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js')
  const {Raycaster,Vector3}=await import('three')
  const ray=new Raycaster(new Vector3(),new Vector3(0,0,-1))
  for(const key of profiles) for(const prefix of ['','atlas-']){
    const data=readFileSync(new URL('../src/asset-lab/models/'+prefix+key+'.glb',import.meta.url))
    const {scene}=await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.length),'')
    scene.updateMatrixWorld(true)
    for(const [x,z] of sockets[key]){
      ray.ray.origin.set(x,-1.1,16)
      const hit=ray.intersectObject(scene.getObjectByName('Valley')??scene,true)[0]
      assert.ok(hit && Math.abs(hit.point.z-z)<.34,prefix+key+' socket '+x)
    }
  }
})
