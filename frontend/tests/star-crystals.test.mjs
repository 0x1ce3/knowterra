import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { clearingFor, clearingProgress, planIslands } from '../src/lib/island-plan.ts'

const bytes = readFileSync(new URL('../src/asset-lab/models/star-crystals.glb', import.meta.url))
const gltf = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString())

test('all six families and three traversal variants ship as independent Blender meshes', () => {
  assert.equal(bytes.toString('ascii', 0, 4), 'glTF')
  assert.equal(bytes.readUInt32LE(8), bytes.length)
  assert.deepEqual(gltf.meshes.map(m => m.name).sort(),
    ['K01','K02','K03','K03in','K03post','K03pre','K04','K05','K06'])
  assert.ok(bytes.length < 256 * 1024)
  assert.ok(!gltf.textures?.length)
})

test('each core stays within its clearing and uses one vertex-colour draw', () => {
  for (const mesh of gltf.meshes) {
    assert.equal(mesh.primitives.length, 1)
    const part = mesh.primitives[0]
    const coords = gltf.accessors[part.attributes.POSITION]
    assert.equal(coords.count, gltf.accessors[part.attributes.COLOR_0].count)
    assert.ok(gltf.accessors[part.indices].count / 3 <= 1800, mesh.name)
    assert.ok(coords.min[1] > 0 && coords.max[1] < 3.2, mesh.name)
    for (const axis of [0,2]) assert.ok(coords.min[axis] > -1.65 && coords.max[axis] < 1.65)
  }
})

function plan(count, layout = 'coast-1') {
  const root = {id:'root',children:[{id:'a',children:[]}]}
  const scopes = new Map([['a',{visibleIds:Array.from({length:count},(_,i)=>String(i))}]])
  const atlas = {layout, seed:'test', by_map:{a:'a'}, islands:{a:{slot:0,coast:{profile:'mesa'}}}}
  return planIslands(root, scopes, new URLSearchParams(), 'p', atlas).get('a')
}

test('1–12 points get distinct berths without replacing old layouts or dropping overflow', () => {
  for (let n=1; n<=12; n++) {
    const island = plan(n)
    const seen = new Set()
    for (let i=0;i<n;i++) {
      const {slot,offset,count} = clearingFor(island,i)
      assert.ok(slot >= 0 && slot <= 3 && offset < count && count <= 3)
      seen.add(slot + '/' + offset)
    }
    assert.equal(seen.size,n)
  }
  assert.equal(plan(5,'legacy'), undefined)
  assert.equal(plan(13),undefined)
  assert.deepEqual(plan(4).slots,[0,1,2,3])
})

test('one mastered lesson cannot light the entire clearing', () => {
  assert.deepEqual(clearingProgress(plan(12),[2,0,0, 2,2,2, 1,1,1, 0,0,0]),[1,2,1,0])
  assert.deepEqual(clearingProgress(plan(5),[2,1, 2, 0, 1]),[1,2,0,1])
})
