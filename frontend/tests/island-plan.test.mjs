import test from 'node:test'
import assert from 'node:assert/strict'
import { planIslands, mounts, wonders, habitats, assembleIsland } from '../src/lib/island-plan.ts'

const maps = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, children: [] }))
const scopes = new Map(maps.map(m => [m.id, { visibleIds: ['one'] }]))
function fixture() {
  const profiles = ['mesa', 'grove', 'whale', 'book', 'fjord']
  return {
    seed: 'stable', layout: 'coast-1',
    by_map: Object.fromEntries(maps.map(m => [m.id, m.id])),
    islands: Object.fromEntries(maps.map(({id}, slot) => [id, { slot, coast: {profile: profiles[slot]} }])),
  }
}
const plan = (atlas, children = maps.slice(0,4)) =>
  planIslands({ id: 'root', children }, scopes, new URLSearchParams(), 'id', atlas)

test('one saved choice changes only the selected continent', () => {
  const atlas = fixture()
  const a = plan(atlas)
  atlas.islands.a.coast.profile = 'fjord'
  const b = plan(atlas)
  assert.equal(a.get('a').climate, 'mesa')
  assert.equal(b.get('a').climate, 'fjord')
  for (const id of ['b','c','d']) assert.deepEqual(a.get(id), b.get(id))
  assert.equal(b.get('c').landmark, 'L01')
  assert.equal(b.get('d').landmark, 'L02')
})

test('reopening, reordering and adding a fifth coast keeps seed, slots and assets', () => {
  const atlas = fixture()
  const first = plan(atlas)
  const changed = plan(structuredClone(atlas), [...maps].reverse())
  for (const [id, item] of first) assert.deepEqual(changed.get(id), item)
  assert.equal(changed.get('e').coastSlot, 4)
})

test('unknown profiles, missing layout and duplicate slots preserve safe presets', () => {
  for (const bad of ['constructor', 'https://example.invalid', null]) {
    const atlas = fixture()
    atlas.islands.a.coast.profile = bad
    assert.deepEqual(plan(atlas), plan(undefined))
  }
  const atlas = fixture()
  atlas.islands.b.slot = 0
  assert.equal(plan(atlas).get('a').coastSlot, undefined)
  delete atlas.layout
  assert.equal(plan(atlas).get('a').landmark, 'L01')
})

test('all terrain and wonder pairs resolve a single mounted landmark without changing study slots', () => {
  for (const terrain of Object.keys(mounts)) for (const wonder of Object.keys(wonders)) {
    for (const habitat of Object.keys(habitats)) {
      const query = new URLSearchParams({map:'a',terrain,wonder,habitat})
      const item = planIslands({id:'root', children:maps}, scopes, query, 'id').get('a')
      assert.equal(item.relief ?? item.climate, terrain)
      assert.equal(item.wonder, wonder)
      assert.equal(item.landmark, undefined)
      assert.equal(item.habitat, habitat)
      assert.deepEqual(item.slots,[3])
    }
  }
})

test('slot overrides are independent, reversible, and reject unknown assets', () => {
  const base = Object.freeze(plan(fixture()).get('c'))
  const preview = assembleIsland(base,'scroll',{flora:'dream',falls:false,air:'cloud'})
  assert.deepEqual([preview.flora,preview.falls,preview.air],['dream',false,'cloud'])
  assert.equal(preview.landmark,undefined)
  assert.equal(base.landmark,'L01')
  assert.deepEqual(assembleIsland(base,'__proto__',{flora:'bad',air:'constructor',falls:'off'}),base)
})
