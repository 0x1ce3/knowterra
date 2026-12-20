import assert from 'node:assert/strict'
import test from 'node:test'
import { courseWorld, chapterScope, chapterForArea, routeNeighbors } from '../src/lib/course-world.ts'
import { routeSteps, routeSearch } from '../src/lib/study-route.ts'
import { locateZones } from '../src/lib/spatial-zones.ts'
import { mergeCompletedLesson, mergePrefetched, readingKey } from '../src/lib/lesson-sync.ts'
import { buildGeography } from '../src/lib/course-geography.ts'

const area = (id, node_ids, children = []) => ({id, title:id, node_ids, children})
const node = (id, title, parent_id, level='leaf', teaching_role='lesson') =>
  ({id, title, parent_id, level, teaching_role, blocks: [], origin:{revision:'r1'}})
function fixture(){
  return { id:'test', created_at:'today', format:'custom', regions:[
    {id:'text', title:'讲义',nodes:[
      node('c','树的结构',null,'chapter','container'),node('s','二叉树','c','section','lesson'),
      node('a','插入','s'),node('b','插入',null),node('ref','图',null,'leaf','reference'),
      node('other','待核',null,'leaf','review'),node('missing','缺图',null),
    ]}, {id:'examples',title:'习题课',nodes:[node('x','例题','s')]}],
    exploration_map:area('课',[],[area('树',['c'],[area('一般树',['ref']),area('二叉树',['s','a','x'])]),area('图',['a','b','other'])]),
    edges:[{source:'a',target:'x',relation:'prerequisite'},{source:'b',target:'x',relation:'application'}],
    study_route:{ids:['b','s','a','x'],reasons:{x:'应用'},parallel:{a:['b']},stages:{},conflicts:[]},
    progress:{a:{explored:true,attempts:1}},atlas_world:{version:'atlas-1',seed:'fixed',by_map:{},islands:{}} }
}
test('one authoritative binding across areas, same names, parents, regions, guides, and the unassigned list',()=>{
  const p=fixture(), w=courseWorld(p)
  assert.deepEqual(w.sections.map(s=>s.ids),[['s','a','x'],['b'],['missing']])
  assert.deepEqual(w.areas.get('map:树').children.map(c=>c.id),['map:二叉树'])
  assert.deepEqual(w.index.scopes.get('图').ids,['b','other'])
  assert.equal(w.byId.get('x').region.id,'examples')
  assert.deepEqual(w.byId.get('x').ancestors.map(n=>n.id),['c','s'])
  assert.ok(routeSearch(w,'x','树的结构 习题课 例题'))
  assert.equal(routeSearch(w,'b','树 插入'),false)
  assert.equal(w.byId.get('missing').unassigned,true)
  assert.deepEqual(w.references.map(r=>r.node.id),['ref','other'])
  assert.equal(w.atlas,undefined)
  assert.equal(w.seed,'fixed')
  assert.deepEqual(chapterScope(p,w,p.exploration_map.children[0]).nodes.map(n=>n.id),['s','a','x'])
  assert.equal(chapterScope(p,w,p.exploration_map.children[1]),null)
  for (const [id,entry] of w.byId) {
    assert.equal(w.entries.get(id).node,entry.node)
    if(entry.unassigned) continue
    assert.equal(w.index.paths.get(id),w.index.owners.get(id))
    assert.equal(locateZones(w.sheets,entry.path,id).length,entry.path.length)
  }
})
test('original classification, prerequisites and suggested order remain different concepts',()=>{
  const p=fixture(), w=courseWorld(p)
  const route=routeSteps(w.index,p.edges,p.progress,p.study_route,w.destinations)
  assert.deepEqual(route.order,w.order)
  assert.deepEqual(route.pending,['b','s','x','missing'])
  assert.deepEqual([...route.prerequisites.get('x')],['a'])
  assert.equal(w.byId.get('x').path.at(-1).id,'二叉树')
  assert.equal(w.byId.get('x').area.direct[2],'x')
  assert.equal(w.entries.get('c').region,p.regions[0])
})
test('a stale job can only supply the requested content, never remap a lesson or move its records',()=>{
  const p=fixture(), snap=structuredClone(p), live=courseWorld(p)
  const old=live.byId.get('a').node, fresh=snap.regions[0].nodes[2]
  Object.assign(fresh,{parent_id:null, title:'stale',weak_count:99, lesson:{status:'ready',pages:[]}})
  snap.progress={}
  const before=buildGeography(p,live)
  for(const result of [mergeCompletedLesson(p,snap,'a',old),mergePrefetched(p,snap)]){
    const w=courseWorld(result), n=w.byId.get('a').node
    assert.equal(n.parent_id,'s')
    assert.equal(n.title,'插入')
    assert.equal(n.weak_count,undefined)
    assert.equal(n.lesson.status,'ready')
    assert.equal(result.progress,p.progress)
    assert.equal(readingKey('local','u',p.id,n),readingKey('local','u',p.id,old))
    assert.deepEqual(buildGeography(result,w),before)
  }
})
test('flat legacy and lessons on the root are neither assigned invented ancestors nor lost',()=>{
  const p=fixture()
  delete p.exploration_map
  const flat=courseWorld(p)
  assert.equal(flat.index.unassigned.length,0)
  assert.equal(flat.byId.size,5)
  assert.deepEqual(flat.byId.get('x').path,[])
  p.exploration_map=area('root',['b'],[area('tree',['c','a','s','x'])])
  const w=courseWorld(p)
  assert.deepEqual(w.byId.get('b').path.map(m=>m.id),['root'])
  assert.equal(w.byId.get('b').unassigned,false)
  assert.equal(w.byId.get('missing').unassigned,true)
})

test('a deep section uses the ancestor chapter, flat projects use the exact region only',()=>{
  const p=fixture(), w=courseWorld(p)
  assert.equal(chapterForArea(p,w,w.byId.get('x').area).id,'c')
  assert.equal(chapterForArea(p,w,w.byId.get('missing').area),null)
  assert.equal(chapterForArea(p,w,w.byId.get('b').area),null)
  assert.equal(chapterForArea({...p,format:'builtin'},w,w.byId.get('x').area),null)
  delete p.exploration_map
  const flat=courseWorld(p)
  const r=chapterForArea(p,flat,flat.byId.get('a').area)
  assert.equal(r.id,'text')
  assert.deepEqual(r.nodes.map(n=>n.id),['s','a','b','missing'])
})

test('navigation distinguishes direct requirements, cross-links and unrelated lessons with the same title',()=>{
  const p=fixture(),w=courseWorld(p)
  p.cross_links=[{source:'x',target:'a'},{source:'x',target:'s'},{source:'x',target:'ref'}]
  const sides=routeNeighbors(w,p,['x'])
  assert.deepEqual([...sides.get('a')],['先修'])
  assert.deepEqual([...sides.get('b')],['关联'])
  assert.deepEqual([...sides.get('s')],['关联'])
  assert.equal(sides.has('ref'),false)
  assert.equal(sides.has('missing'),false)
  assert.deepEqual([...routeNeighbors(w,p,['a']).get('x')],['后续'])
  assert.deepEqual([...routeNeighbors(w,p,['a','x','s']).keys()],['b'])
})
