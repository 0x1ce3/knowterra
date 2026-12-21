import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildGeography, geographyKey, zoomLayer, lessonClusters } from '../src/lib/course-geography.ts'
import { courseDirectory } from '../src/lib/study-route.ts'

function fixture() {
  const nodes = Array.from({ length: 15 }, (_, i) => ({
    id: `lesson-${i + 1}`,
    title: `知识点 ${i + 1}`,
    level: 'leaf',
    parent_id: i > 0 ? `lesson-${i}` : null,
    blocks: [],
  }))
  return {
    id: 'geography-fixture', created_at: '2026-12-06T00:00:00Z',
    title: '稳定课程', format: 'custom', progress: {}, edges: [
      { source: 'lesson-1', target: 'lesson-2', relation: 'prerequisite' },
      { source: 'lesson-5', target: 'lesson-11', relation: 'extension' },
    ], cross_links: [], study_route: { ids: nodes.map(node => node.id) },
    regions: [
      { id: 'region-a', title: '第一洲', nodes: nodes.slice(0, 5) },
      { id: 'region-b', title: '第二洲', nodes: nodes.slice(5, 10) },
      { id: 'region-c', title: '第三洲', nodes: nodes.slice(10) },
    ],
    exploration_map: { id: 'world', title: '稳定课程', node_ids: [], children: [] },
    atlas_world: { seed: 'stable-geography' },
  }
}

function coordinates(map) {
  return [...map.values()].map(item => item.pos.join(','))
}

test('every lesson receives a unique deterministic coordinate', () => {
  const project = fixture()
  const directory = courseDirectory(project)
  const first = buildGeography(project, directory)
  const second = buildGeography(structuredClone(project), courseDirectory(project))
  assert.equal(first.lessons.size, 15)
  assert.equal(new Set(coordinates(first.lessons)).size, 15)
  assert.deepEqual(coordinates(first.lessons), coordinates(second.lessons))
  assert.equal(first.key, geographyKey(project, directory))
})

test('background progress and lesson text never change the geography seed or positions', () => {
  const project = fixture()
  const before = buildGeography(project, courseDirectory(project))
  const updated = structuredClone(project)
  updated.progress['lesson-7'] = { explored: true, mastered: false, attempts: 1, selected_option: null }
  updated.regions[1].nodes[1].lesson = { status: 'ready', pages: [{ id: 'formal-1', text: 'generated later' }] }
  const after = buildGeography(updated, courseDirectory(updated))
  assert.equal(before.key, after.key)
  assert.deepEqual(coordinates(before.lessons), coordinates(after.lessons))
})

test('adding a lesson to an existing region keeps every existing coordinate', () => {
  const project = fixture()
  const before = buildGeography(project, courseDirectory(project))
  const added = { id: 'lesson-new', title: '后台补齐的知识点', level: 'leaf', parent_id: null, blocks: [] }
  project.regions[0].nodes.push(added)
  project.study_route.ids.push(added.id)
  project.progress[added.id] = undefined
  const after = buildGeography(project, courseDirectory(project))
  for (const [id, landmark] of before.lessons) assert.deepEqual(after.lessons.get(id)?.pos, landmark.pos)
})

test('hierarchical child lessons stay close to their local parent without losing uniqueness', () => {
  const project = fixture()
  const geography = buildGeography(project, courseDirectory(project))
  const parent = geography.lessons.get('lesson-6').pos
  const child = geography.lessons.get('lesson-7').pos
  assert.ok(Math.hypot(parent[0] - child[0], parent[1] - child[1]) <= 5)
  assert.notEqual(parent.join(','), child.join(','))
})

test('appending a chapter preserves existing course anchors, progress identity and coastline', async () => {
  const { Scene } = await import('three')
  const { H, land, terrainFor } = await import('../prototypes/V4.7-实验交互/src/land.js')
  const current = fixture()
  current.progress['lesson-15'] = {explored:true, mastered:true, attempts:2}
  const appended = structuredClone(current)
  appended.regions.push({id:'region-d',title:'补充例题',nodes:[
    {id:'lesson-16',title:'知识点 1',level:'leaf',blocks:[]},
  ]})
  appended.study_route.ids.push('lesson-16')
  appended.edges.push({source:'lesson-15',target:'lesson-16',relation:'prerequisite'})
  assert.deepEqual(terrainFor(current),terrainFor(appended))
  land(new Scene(),{value:0},new Set(),terrainFor(current))
  const before = buildGeography(current,courseDirectory(current),H)
  const after = buildGeography(appended,courseDirectory(appended),H)
  for (const [id,anchor] of before.lessons) assert.deepEqual(after.lessons.get(id),anchor,id)
  assert.equal(after.lessons.size,16)
  assert.deepEqual(current.progress,appended.progress)
})

test('16 chapters with 384 anchors fit the actual baked dry terrain with unique XY and height', async () => {
  const { Scene } = await import('three')
  const { H, land, terrainFor } = await import('../prototypes/V4.7-实验交互/src/land.js')
  const p = fixture()
  p.edges = []
  p.regions = Array.from({length:16}, (_,i) => ({
    id: 'r'+i, title:'同名章', nodes:Array.from({length:24}, (_,j) => ({
      id: 'p'+i+'-'+j, title:'同名例题', level:'leaf', blocks:[]
    }))
  }))
  p.study_route.ids = p.regions.flatMap(r => r.nodes.map(n=>n.id))
  const coastlines = []
  for (const shape of ['basin','sound','highlands']) {
    const profile = terrainFor(p, shape)
    assert.equal(profile.kind,shape)
    land(new Scene(),{value:0},new Set(),profile)
    const sample = []
    for (let x=-71;x<=71;x+=2) for (let y=-65;y<=65;y+=2) sample.push(H(...H.global(x,y))>0)
    for (const before of coastlines) assert.ok(sample.filter((wet,i)=>wet!==before[i]).length>130)
    coastlines.push(sample)
    // These are the native sailing channels. Project all three through the same
    // transform as the ship meshes before probing the world surface.
    for (const [x,y] of [[0,0],[-5,-51],[36.87,-29.5]]) assert.ok(H(...H.global(x,y))<0)
    const geo = buildGeography(p,courseDirectory(p),H)
    const placed = [...geo.lessons.values()]
    assert.equal(geo.regions.size,16)
    assert.equal(placed.length,384)
    for (const [i,{pos:[x,y,z]}] of placed.entries()) {
      assert.ok(H(x,y) >= .4 && z > H(x,y))
      for (let j=0;j<i;j++) assert.ok(Math.hypot(placed[j].pos[0]-x,placed[j].pos[1]-y)>6)
    }
    const expanded = buildGeography(p,courseDirectory(p),H)
    assert.deepEqual(expanded,geo)
  }
  assert.deepEqual(terrainFor(p),terrainFor({...p, progress:{anything:true}},'bad'))
  assert.equal(terrainFor({format:'builtin'}).kind,'basin')
})

test('nested districts, same-name lessons and progress stay attached to the original map', () => {
  const p = fixture()
  const children = p.regions.map((r,i)=>({id:'part'+i,title:'同名',node_ids:r.nodes.map(n=>n.id),children:[]}))
  p.exploration_map.children = [{id:'book',title:'书',node_ids:[],children}]
  const d = courseDirectory(p)
  const geo = buildGeography(p,d)
  assert.equal(geo.regions.size,4)
  assert.equal(geo.lessons.size,15)
  assert.equal(d.byId.get('lesson-6').area.id,'map:part1')
  p.progress['lesson-6']={mastered:true}
  assert.deepEqual(buildGeography(p,courseDirectory(p)),geo)
  children[0].node_ids.push(children[1].node_ids.shift())
  assert.notEqual(geographyKey(p,courseDirectory(p)),geo.key)
})

test('zoom exposes districts then lessons without a click and back at both footprint limits', () => {
  for (const span of [54,108,145]) {
    assert.equal(zoomLayer(span,span),'chapters')
    assert.equal(zoomLayer(Math.min(span,108)/1.25,span),'districts')
    assert.equal(zoomLayer(23,span),'lessons')
    assert.equal(zoomLayer(160,span),'chapters')
  }
})

test('dense points preserve every id and the original atlas partition order', () => {
  const ids = Array.from({length:24},(_,i)=>'p'+i)
  assert.deepEqual(lessonClusters(ids).map(a=>a.length),[8,8,8])
  const bins = lessonClusters(ids,new Map(ids.map((id,i)=>[id,i%2])))
  assert.ok(bins.every(b=>b.length===12))
  assert.deepEqual(bins[0],ids.filter((_,i)=>i%2===0))
  assert.deepEqual(bins.flat().sort(),[...ids].sort())
  assert.deepEqual(lessonClusters(ids.slice(0,10)),[])
})

test('terrain light follows exploration and correction, never leaks across reset or rebuilds on a poll', async () => {
  const { BufferGeometry } = await import('three')
  const { explorationField } = await import('../prototypes/V4.7-实验交互/src/land.js')
  const geometry = new BufferGeometry()
  const bake = explorationField(geometry)
  const attr = geometry.getAttribute('discovery')
  const stops = [[0,0,0],[18,0,0]]
  const center = Math.floor(attr.count / 2)
  assert.equal(bake(stops,[]),true)
  assert.ok(attr.getX(center)>0 && attr.getY(center)===0)
  const version = attr.version
  assert.equal(bake(structuredClone(stops),[]),false)
  assert.equal(attr.version,version)
  stops[0][2] = 1
  bake(stops,[])
  const explored = attr.getY(center)
  assert.ok(explored>0 && attr.getX(center)===0)
  const before = attr.array.slice()
  stops[0][2] = 2
  bake(stops,[[0,0,14,0,1]])
  assert.ok(attr.getY(center)>explored)
  assert.ok(attr.array.some((value,i)=>i%2 && i>center*2+40 && value>before[i]))
  assert.equal(attr.getY(center+56),0)
  bake([],[])
  assert.equal(attr.array.some(Boolean),false)
  geometry.dispose()
})
