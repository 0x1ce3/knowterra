import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { portals, asPortal, arrangePortals } from '../src/lib/atlas-portals.ts'
import { themes } from '../src/lib/realm-themes.ts'

const gates = Object.keys(portals)

test('reserve choices before semantics, avoid sibling collisions and keep the result stable', () => {
  const group = Array.from({length:12}, (_, i) => ({id:String(i), title:'树'}))
  group[8].requested = group[9].requested = 'G06'
  const first = arrangePortals('a', group)
  assert.equal(first.get('8'), 'G06')
  assert.deepEqual(first, arrangePortals('a', [...group].reverse()))
  assert.equal(new Set(first.values()).size, 12)
  assert.equal(arrangePortals('a', [...group, {id:'extra', title:'树'}]).size, 13)
})

test('a local fallback uses lesson meaning before room affinity', () => {
  for (const key of ['constructor','../G04', ['G03'],null,'G13']) assert.equal(asPortal(key), undefined)
  const choices = arrangePortals('s', [
    {id:'forest', title:'树的表示', requested:'G99', room:'paper'},
    {id:'other', title:'复习', room:'paper'},
  ])
  assert.equal(choices.get('forest'), 'G06')
  assert.equal(choices.get('other'), 'G09')
})

test('room and portal IDs can be selected independently for every pairing', () => {
  const rooms = Object.values(themes).flatMap(group=>Object.keys(group))
  assert.equal(rooms.length, 16)
  assert.equal(gates.length, 12)
  for(const room of rooms) for(const requested of gates) {
    const choices = arrangePortals('s', [{id:'entry', title:'树', room, requested}])
    assert.equal(choices.get('entry'), requested)
  }
})

for (const id of gates) test(id+' stays within the two-mesh rendering budget', () => {
  const bytes = readFileSync(new URL('../src/asset-lab/models/gate-'+id+'.glb',import.meta.url))
  assert.ok(bytes.length < 256*1024)
  const gltf = JSON.parse(bytes.toString('utf8',20,20+bytes.readUInt32LE(12)))
  assert.deepEqual(gltf.nodes.map(n=>n.name).sort(), ['Focus','Frame'])
  const primitives = gltf.meshes.flatMap(m=>m.primitives)
  assert.equal(primitives.length,2)
  const poses=primitives.flatMap(p=>p.targets??[])
  assert.equal(poses.length,1)
  assert.ok(gltf.accessors[poses[0].POSITION].max.some(v=>v>0.001))
  assert.ok(!gltf.textures?.length)
  let triangles = 0
  for(const part of primitives) {
    triangles += gltf.accessors[part.indices].count/3
    const {min,max} = gltf.accessors[part.attributes.POSITION]
    assert.ok(min[1] >= -.21 && max[1] <= 3 && max[1] > min[1])
    for(const axis of [0,2]) assert.ok(min[axis] > -1.7 && max[axis] < 1.7)
  }
  assert.ok(triangles <= 8000)
})
