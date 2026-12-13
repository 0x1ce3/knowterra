import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {habitats, landforms, planIslands} from '../src/lib/island-plan.ts'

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
