import test from 'node:test'
import assert from 'node:assert/strict'
import { courseIndex, routeSteps, continuation } from '../src/lib/study-route.ts'
import { spatialZones, locateZones } from '../src/lib/spatial-zones.ts'

const chapter = id => ({id:'island-'+id, title:id, children:[], node_ids:[id]})
const root = {id:'world',title:'工作坊',children:['road','river','scale'].map(chapter),node_ids:['units']}
const nodes = ['road','river','units','scale'].map(id=>({id,title:id,teaching_role:'lesson'}))
const index = courseIndex(root,nodes)
const plan = {ids:['scale','units','river','road'],stages:{scale:1,units:1,river:2,road:2},
  reasons:{},conflicts:[],parallel:{road:['river'],river:['road']}}

test('reverse import uses teaching stages and keeps old entrance IDs',()=>{
  const sheets=spatialZones(root,index.scopes,true,plan)
  assert.deepEqual(sheets.get('world').zones.map(z=>[...z.children.map(m=>m.title),...z.leaves]),
    [['scale'],['units'],['river','road']])
  assert.deepEqual(locateZones(sheets,index.paths.get('river'),'river'),[2,0])
  assert.deepEqual(locateZones(sheets,index.paths.get('scale'),'scale'),[0,0])
  assert.equal(root.children[0].title,'road')
})

test('after a jump, keep step numbers stable and suggest the earliest remaining stop',()=>{
  const progress={scale:{explored:true},river:{mastered:true}}
  const route=routeSteps(index,[],progress,plan)
  assert.deepEqual(route.pending,['units','road'])
  assert.equal(route.number.get('road'),4)
  assert.equal(route.nextByMap.get('world'),'units')
  const project={study_route:plan,regions:[{nodes}],progress}
  assert.equal(continuation(project,'river','road').id,'units')
  assert.equal(continuation(project,'units','scale').id,'road')
  progress.units={explored:true}
  assert.equal(continuation(project,'road','scale'),undefined)
})
