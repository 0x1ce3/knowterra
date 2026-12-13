import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { landforms, planIslands } from '../src/lib/island-plan.ts'

const file = name => new URL('../src/asset-lab/models/'+name,import.meta.url)
const surfaces = JSON.parse(readFileSync(file('landforms.json')))
const names = ['grove','fjord','mesa',...Object.keys(landforms)]
const maps = names.map(id => ({id, children:[]}))
const root = {id:'all',children:maps}
const scopes = new Map(maps.map(m=>[m.id,{visibleIds:['a','b','c','d']}]))
const saved = {layout:'coast-1',seed:'demo',by_map:Object.fromEntries(names.map(id=>[id,id])),
  islands:Object.fromEntries(names.map((profile,slot)=>[profile,{slot,coast:{profile}}]))}

test('eight approved silhouettes resolve to paired terrain models with a bounded distant mesh',()=>{
  const plan = planIslands(root,scopes,new URLSearchParams(),'demo',saved)
  assert.equal(plan.size,8)
  let bytes=0
  for(const id of names) {
    const island = plan.get(id)
    assert.equal(island.relief ?? island.climate,id)
    assert.ok(statSync(file(id+'.blend')).size>1024)
    for(const prefix of ['atlas-','']) {
      const buf=readFileSync(file(prefix+id+'.glb'))
      assert.equal(buf.toString('ascii',0,4),'glTF')
      const gltf=JSON.parse(buf.subarray(20,20+buf.readUInt32LE(12)))
      const triangles=gltf.meshes.flatMap(m=>m.primitives).reduce((n,p)=>n+gltf.accessors[p.indices].count/3,0)
      assert.ok(triangles>100 && triangles<(prefix?22000:75000), id+' '+triangles)
      if(prefix) bytes+=buf.length
    }
  }
  assert.ok(bytes<3000000)
})

test('new baked trails connect all four clearings without a gap or a missing endpoint',()=>{
  for (const id of Object.keys(landforms)) {
    const {anchors,paths}=surfaces[id]
    assert.equal(anchors.length,4)
    assert.equal(Object.keys(paths).length,6)
    for(const [pair,points] of Object.entries(paths)) {
      const [a,b]=pair.split('-')
      assert.deepEqual(points[0],anchors[a])
      assert.deepEqual(points.at(-1),anchors[b])
      points.slice(1).forEach((p,i)=>assert.ok(Math.hypot(...p.map((x,j)=>x-points[i][j]))<.63,id))
    }
  }
})

test('preview selection is local, deterministic and ignores unknown inputs',()=>{
  const snapshot = JSON.stringify(saved)
  const plan=planIslands(root,scopes,new URLSearchParams('landforms=spine,constructor'),'demo',saved)
  assert.equal(plan.get('grove').relief,'spine')
  assert.equal(plan.get('fjord').climate,'fjord')
  assert.equal(JSON.stringify(saved),snapshot)
})
