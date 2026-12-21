import test from 'node:test'
import assert from 'node:assert/strict'
import { course } from '../prototypes/V4.7-实验交互/src/course.js'
import { courseDirectory, courseIndex, routeSteps, readingTargets, continuation, matchRoute } from '../src/lib/study-route.ts'
import { firstReadingPage, mergeCompletedLesson, mergePrefetched, mergeDeliveries, readingKey } from '../src/lib/lesson-sync.ts'

const node = (id, title = id, teaching_role = 'lesson') => ({
  id, title, teaching_role, blocks: [], source_refs: [], origin: { revision: 'source-1' },
})
const region = (id, nodes) => ({ id, title: id, nodes })
const project = regions => ({ id: 'real', created_at: '2026', regions, progress: {}, edges: [] })
const area = (id, node_ids, children = []) => ({ id, title: id, node_ids, children })

test('V4.7 course manifest has 8 complete groups / 20 distinct reading destinations, not 6 / 16', () => {
  const p = project(course.map(([title,,,items], i) => region(title,
    items.map(([name], j) => node(i + ':' + j, name)))))
  const { sections, byId, order } = courseDirectory(p)
  assert.equal(sections.length, 8)
  assert.equal(byId.size, 20)
  assert.equal(byId.get('6:1').node.title, '堆排序')
  assert.equal(byId.get('7:0').node.title, '路径压缩')
  assert.deepEqual(order, readingTargets(p.regions).map(n => n.id))
  for (const [id, entry] of byId) {
    assert.equal(sections[entry.group].ids[entry.position], id)
    assert.equal(entry.node, entry.region.nodes[entry.position])
  }
})

test('same name, parent lesson, missing pin, duplicate binding and explicit reference stay distinct', () => {
  const p = project([region('导论', [
    { ...node('intro'), level:'chapter', teaching_role:undefined, lesson:{ pages:[{ id:'intro-page' }] } },
    node('a','同名'),node('b','同名'),node('c','课程结构','container'),
    node('cover','封面','reference'),node('hold','图待核对','review'),
  ])])
  p.exploration_map=area('课',['c'],[area('章',['intro'],[area('节',['a','a','hold'])]),area('另一章',['a','cover'])])
  p.study_route={ ids:['a','a','hold','unknown'] }
  const { sections, byId, references, order }=courseDirectory(p)
  assert.deepEqual(order,['a','intro','b'])
  assert.deepEqual(sections.map(s=>s.ids),[['intro','a'],['b']])
  assert.equal(byId.get('intro').node.lesson.pages[0].id, 'intro-page')
  assert.deepEqual(byId.get('b').path,[])
  assert.ok(matchRoute(byId.get('a').path, '同名','章 节 同名'))
  assert.deepEqual(references.map(r=>r.node.id),['cover','hold'])
  const all = readingTargets(p.regions).map(n=>n.id)
  const spatial = courseIndex(p.exploration_map,p.regions[0].nodes)
  const path = routeSteps(spatial,[],{},p.study_route,all)
  assert.deepEqual(path.order,order)
  assert.equal(spatial.paths.has('intro'),false)
  assert.equal(spatial.paths.has('b'),false)
  assert.equal(spatial.owners.get('intro').at(-1).title,'章')
  assert.equal(path.nextByMap.get('课'),'a')
  p.progress={a:{mastered:true},intro:{explored:true}}
  assert.equal(continuation(p,'intro').id,'b')
  assert.equal(routeSteps(spatial,[],p.progress,p.study_route,all).nextByMap.size,0)
})

test('long flat import remains addressable regardless of marker pagination and server order', () => {
  const p=project(Array.from({length:16},(_,i)=>region('r'+i, Array.from({length:24},(_,j)=>node(i+'-'+j)))))
  p.edges=[{source:'15-23',target:'0-0',relation:'prerequisite'}]
  const { sections, byId, order }=courseDirectory(p)
  assert.equal(order.length,384)
  assert.equal(new Set(sections.flatMap(s=>s.ids)).size,384)
  assert.equal(byId.get('15-23').position,23)
  assert.ok(order.indexOf('15-23') < order.indexOf('0-0'))
  assert.equal(continuation(p,'0-0').id, order[0])
})

test('a background response only fills missing lessons, retaining foreground answers and publications', () => {
  const p=project([region('章', [node('a'),node('b'),node('c'),node('d','待核','review'),node('e')])])
  const [a,b,c,,e]=p.regions[0].nodes
  p.progress.a={attempts:3,mastered:true,assessment:{passed:1}}
  a.lesson={pages:[{id:'v2'}],published_at:'today',reviewed_by_teacher:true}
  b.lesson={pages:[{id:'repair'}],status:'partial'}
  e.blocks=[{type:'text',text:'旧内容'}]
  const stale=structuredClone(p)
  stale.progress={}
  for (const n of stale.regions[0].nodes) n.lesson={pages:[{id:'v1'}],status:'ready'}
  const merged=mergePrefetched(p,stale)
  assert.equal(merged.progress, p.progress)
  const result=merged.regions[0].nodes
  assert.equal(result[0],a)
  assert.equal(result[1],b)
  assert.equal(result[2].lesson.pages[0].id,'v1')
  assert.equal(c.lesson,undefined)
  assert.equal(result[3].lesson,undefined)
  assert.equal(result[4],e)
  assert.equal(mergePrefetched(merged,stale),merged)
})

test('late prefetch never crosses a project switch, a source edit or a role change', () => {
  const p=project([region('r',[node('x')])])
  const snap=structuredClone(p)
  const target=snap.regions[0].nodes[0]
  target.lesson={status:'ready'}
  assert.equal(mergePrefetched(p,{...snap,id:'other'}),p)
  assert.equal(mergePrefetched(p,{...snap,created_at:'later'}),p)
  target.teaching_role='reference'
  assert.equal(mergePrefetched(p,snap),p)
  target.teaching_role='lesson'
  target.origin.revision='changed'
  assert.equal(mergePrefetched(p,snap),p)
})

test('a foreground response in flight cannot undo teacher publication, repair or progress', () => {
  const requested=node('a')
  requested.lesson={delivery_key:'before',status:'partial'}
  const original=project([region('unit',[requested])])
  const live={...original,progress:{a:{attempts:3,mastered:true}}}
  const next=structuredClone(original)
  next.regions[0].nodes[0].lesson={delivery_key:'after',status:'ready'}
  const applied=mergeCompletedLesson(live,next,'a',requested)
  assert.equal(applied.regions[0].nodes[0].lesson.delivery_key,'after')
  assert.equal(applied.progress,live.progress)
  const published=structuredClone(live)
  published.regions[0].nodes[0].lesson.published_at='teacher-published'
  assert.equal(mergeCompletedLesson(published,next,'a',requested),published)
  assert.equal(mergeCompletedLesson(applied,original,'a',requested),applied)
  assert.equal(mergeCompletedLesson(live,{...next,id:'other'},'a',requested),live)
  assert.equal(mergeCompletedLesson(published,next,'a').regions[0].nodes[0].lesson.delivery_key,'after')
})

test('partial lessons open real material before a placeholder and keep the original page IDs', () => {
  const pages = Object.freeze([{ id:'intro', placeholder:true }, { id:'source', degraded:true }, { id:'example' }])
  assert.equal(firstReadingPage(pages), 'source')
  assert.equal(firstReadingPage(pages, 'intro'), 'source')
  assert.equal(firstReadingPage(pages, 'obsolete'), 'source')
  assert.equal(firstReadingPage(pages, 'example'), 'example')
  assert.equal(firstReadingPage(pages.slice(0, 1)), 'intro')
  assert.equal(firstReadingPage([]), undefined)
})

test('bookmarks are stable across layout but isolated by identity, project, lesson and content version', () => {
  const a=node('x')
  a.lesson={delivery_key:'draft-1'}
  const key=readingKey('local','alice','p',a)
  assert.equal(key,readingKey('local','alice','p',{...a,level:'chapter',title:'同一内容换标题'}))
  for (const variant of [
    readingKey('classroom','alice','p',a), readingKey('local','bob','p',a),
    readingKey('local','alice','p2',a), readingKey('local','alice','p',{...a,id:'y'}),
    readingKey('local','alice','p',{...a,lesson:{delivery_key:'draft-2'}}),
    readingKey('local','alice','p',{...a,origin:{revision:'changed'}}),
  ]) assert.notEqual(variant,key)
})

test('chapter repair delivers an improved draft despite unchanged total, never over an open or published lesson', () => {
  const p = project([region('region', ['a','b','c','d','e'].map(id=>({...node(id),lesson:{status:'partial',pages:[]}})))])
  const [a,b,c,d,e] = p.regions[0].nodes
  c.lesson.reviewed_by_teacher=true
  d.lesson.published_at='today'
  const snapshot = structuredClone(p)
  for (const n of snapshot.regions[0].nodes) n.lesson={status:'ready',pages:[{id:'repaired'}]}
  const updated = {...e,lesson:{...e.lesson}}
  const live = {...p,progress:{a:{attempts:3}},regions:[region('region',[a,b,c,d,updated])]}
  const out = mergeDeliveries(live,snapshot,p,'b')
  assert.equal(out.regions[0].nodes[0].lesson.status,'ready')
  assert.deepEqual(out.regions[0].nodes.slice(1),[b,c,d,updated])
  assert.equal(out.progress, live.progress)
  assert.equal(mergeDeliveries(live,snapshot,{...p,created_at:'old'}),live)
  assert.equal(mergeDeliveries(live,{...snapshot,id:'other'},p),live)
})
