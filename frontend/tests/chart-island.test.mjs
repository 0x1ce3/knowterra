import test from 'node:test'
import assert from 'node:assert/strict'
import { Color, Raycaster, Vector3 } from 'three'
import { chartIsland, coastline, SAND } from '../src/lib/chart-island.ts'

const island = { id: 'trees', seed: 338, climate: 'grove', slots: [0, 1] }

test('course progress preserves the coast and changing a profile changes the silhouette', () => {
  const original = coastline(island)
  assert.deepEqual(coastline({...island, progress: [2, 2]}), original)
  assert.notDeepEqual(coastline({...island, climate: 'fjord'}), original)
  assert.notDeepEqual(coastline({...island, id: 'graphs'}), original)
})

test('each island has a solid sand top, a raised edge and a non-interactive sea', () => {
  for (const shape of [{}, {climate:'fjord'}, {climate:'mesa'}, {landmark:'L01'}, {landmark:'L02'},
    ...['crescent', 'caldera', 'lagoon', 'spine', 'bloom'].map(relief => ({relief}))]) {
    const group = chartIsland({...island, ...shape})
    const [land, sea] = group.children
    const {position, color} = land.geometry.attributes
    assert.equal(land.material.map, null)
    assert.equal(land.material.toneMapped, false)
    assert.ok(land.userData.unique && sea.userData.unique)
    const count = coastline({...island, ...shape}).length
    for (let i = 0; i < count; ++i) {
      assert.equal(new Color().fromBufferAttribute(color, i).getHex(), SAND)
      assert.ok(position.getY(i) > .5)
    }
    const ray = new Raycaster(new Vector3(0, 8, 0), new Vector3(0, -1, 0))
    assert.equal(ray.intersectObject(group, true)[0].object, land)
    assert.equal(ray.intersectObject(sea).length, 0)
  }
})
