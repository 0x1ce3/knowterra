import test from 'node:test'
import assert from 'node:assert/strict'
import { courseIndex, routeSteps } from '../src/lib/study-route.ts'
import { spatialZones, locateZones, sceneKey, localCoasts } from '../src/lib/spatial-zones.ts'
import { planIslands, clearingFor, clearingLayout } from '../src/lib/island-plan.ts'

const map = (id, count, children=[])=>({
  id, title:id, children, node_ids:Array.from({length:count},(_,i)=>id+'-'+i),
})
function fixture(root) {
  const nodes=[]
  function visit(m) {
    for (const id of m.node_ids) nodes.push({id,title:id,level:'leaf'})
    m.children.forEach(visit)
  }
  visit(root)
  const index=courseIndex(root,nodes)
  const sheets=spatialZones(root,index.scopes)
  const sites=[...sheets.values()].flatMap(s=>s.zones.flatMap(zone=>zone.leaves))
  assert.equal(sites.length,new Set(sites).size)
  assert.deepEqual(new Set(sites),new Set(nodes.map(n=>n.id)))
  for(const id of sites) {
    const path=index.paths.get(id)
    const positions=locateZones(sheets,path,id)
    path.forEach((m,i)=>{
      const area=sheets.get(m.id).zones[positions[i]]
      if(i===path.length-1)assert.ok(area.leaves.includes(id))
      else assert.ok(area.children.includes(path[i+1]))
    })
  }
  return {index,sheets}
}

for(const count of [2,4,8,10,17])test(count+' continents, mixed root and a unique route back to every sector',()=>{
  const root=map('world',3,Array.from({length:count},(_,i)=>map('coast'+i,72)))
  const before=JSON.stringify(root)
  const {index,sheets}=fixture(root)
  const planned=new Set()
  for(const {children,leaves} of sheets.get(root.id).zones){
    assert.ok(children.length<=8 && (!children.length || !leaves.length))
    const sizes=new Map(children.map(m=>[m.id,sheets.get(m.id).zones[0].end]))
    const plans=planIslands({...root,children},index.scopes,new URLSearchParams(),'course',undefined,sizes)
    for(const id of plans.keys())planned.add(id)
  }
  assert.equal(planned.size,count)
  assert.equal(before,JSON.stringify(root))
})

for(const count of [1,4,5,8,12,13,24,30,31,60,61,72,201])test(count+' crystals have distinct, bounded landing points',()=>{
  const {sheets}=fixture(map('world',0,[map('coast',count)]))
  const {zones}=sheets.get('coast')
  assert.equal(zones.length,Math.ceil(count/12))
  const keys=new Set()
  for(const [i,{leaves}] of zones.entries()){
    keys.add(sceneKey('coast',i))
    const slots=clearingLayout(leaves.length)
    const anchors=leaves.map((_,j)=>clearingFor(slots,j))
    assert.ok(anchors.every(a=>a.slot>=0 && a.slot<4 && a.count<=3))
    assert.equal(new Set(anchors.map(a=>a.slot+'-'+a.offset)).size,leaves.length)
  }
  assert.equal(keys.size,zones.length)
  assert.equal(sceneKey('coast',0),'coast')
})

test('a distant prerequisite routes through real parents, without virtual chapters',()=>{
  const deep=map('deep',35)
  const parent=map('coast',4,[...Array.from({length:12},(_,i)=>map('gate'+i,3)),deep])
  const {index,sheets}=fixture(map('world',0,[parent]))
  const links=index.ids.filter(id=>id!=='deep-34').map(target=>({source:'deep-34',target,label:'先修'}))
  const next=routeSteps(index,links,{}).pending[0]
  assert.equal(next,'deep-34')
  const path=index.paths.get(next)
  assert.deepEqual(path.map(m=>m.id),['world','coast','deep'])
  assert.deepEqual(locateZones(sheets,path,next),[0,3,8])
  for(const id of ['deep','coast'])assert.ok(sheets.get(id).zones.every(z=>z.end-z.start<=4))
})
test('legacy duplicate references have one owner, classic mode keeps its full directory',()=>{
  const a=map('a',24), b=map('b',1)
  b.node_ids.push('a-0')
  const root=map('world',0,[a,b])
  const {index}=fixture(root)
  assert.equal(index.paths.get('a-0').at(-1),a)
  assert.equal(spatialZones(root,index.scopes,false).get('a').zones[0].leaves.length,24)
})

test('six starts a second archipelago and no group differs by more than one',()=>{
  for (let count=1; count<=40; count++) {
    const root=map('root',0,Array.from({length:count},(_,i)=>map('coast'+i,2)))
    const {sheets,index}=fixture(root)
    const groups=sheets.get(root.id).zones.map(z=>z.children)
    assert.equal(groups.length,count<6 ? 1 : Math.max(2,Math.ceil(count/8)))
    assert.deepEqual(groups.flat(),root.children)
    const sizes=groups.map(g=>g.length)
    assert.ok(Math.max(...sizes)<=8 && Math.max(...sizes)-Math.min(...sizes)<=1)
    if(count===6) assert.deepEqual(sizes,[3,3])
    if(count===7) assert.deepEqual(sizes,[4,3])
    assert.equal(spatialZones(root,index.scopes,false).get(root.id).zones.length,1)
  }
})

test('mixed root separates standalone lessons without moving chapters across groups',()=>{
  const root=map('root',2,Array.from({length:7},(_,i)=>map('chapter'+i,1)))
  const {sheets}=fixture(root)
  assert.deepEqual(sheets.get(root.id).zones.map(z=>[z.children.length,z.leaves.length]),[[4,0],[3,0],[0,2]])
})

test('a second archipelago uses nearby berths without changing saved art or course order',()=>{
  const saved = new Map([5,3,4].map(coastSlot=>[String(coastSlot),{coastSlot, seed:42, relief:'fjord'}]))
  const copy = structuredClone(saved)
  const group = localCoasts(saved)
  assert.deepEqual([...group.keys()],[...saved.keys()])
  assert.deepEqual([...group.values()].map(x=>x.coastSlot).sort(),[0,1,3])
  assert.deepEqual(saved,copy)
  for(const [id,item] of group) assert.deepEqual(item,{...saved.get(id),coastSlot:item.coastSlot})
  const legacy = new Map([['a',{seed:1}]])
  assert.equal(localCoasts(legacy),legacy)
})
