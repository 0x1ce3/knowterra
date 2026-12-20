import assert from 'node:assert/strict'
import { test } from 'node:test'
import { studyOrder, reward, directions, courseIndex, progressFor, routeSteps, matchRoute } from '../src/lib/study-route.ts'

const edge = (source, target, label='先修') => ({source,target,label})
const chain = [edge('a','b'),edge('b','c')]
test('a late standalone theory does not preempt the opening island',()=>{
  const nodes=['theory','example','later'].map(id=>({id,title:id,teaching_role:'lesson'}))
  const root={id:'root',title:'课',node_ids:['later'],children:[
    {id:'first',title:'节',node_ids:['theory','example'],children:[]}]}
  const index=courseIndex(root,nodes)
  assert.deepEqual(routeSteps(index,[],{}).pending,['theory','example','later'])
  assert.deepEqual(routeSteps(index,[edge('later','theory'),edge('theory','example')],{}).pending,
    ['later','theory','example'])
})
test('teachable sections survive, pure references and unresolved targets stay off the route', () => {
  const nodes = [
    {id:'cover',title:'封面',level:'leaf',teaching_role:'reference'},
    {id:'group',title:'知识点',level:'section',teaching_role:'container'},
    {id:'exercise',title:'例题',level:'leaf',teaching_role:'lesson'},
    {id:'rule',title:'公式',level:'section',teaching_role:'lesson'},
    {id:'review',title:'待核',level:'leaf',teaching_role:'review'},
  ]
  const root = {id:'root',title:'知识点',node_ids:nodes.map(n=>n.id),children:[]}
  const index = courseIndex(root,nodes)
  assert.deepEqual(index.ids,['exercise','rule'])
  const links=[{source:'rule',target:'exercise',relation:'prerequisite',label:'使用公式'}]
  assert.deepEqual(routeSteps(index,links,{}).pending,['rule','exercise'])
  assert.deepEqual(routeSteps(index,[{...links[0],relation:'parallel',label:'无先修'}],{}).pending,index.ids)
})
test('honour prerequisites, preserve course order on ties and skip learned nodes', () => {
  assert.deepEqual(studyOrder(['c','b','a'],chain,()=>false),['a','b','c'])
  assert.deepEqual(studyOrder(['c','b','a'],chain,id=>id==='a'),['b','c'])
  assert.deepEqual(studyOrder(['c','a'],[edge('a','c','延伸')],()=>false),['c','a'])
})
test('cycles and external prerequisites never lock exploration', () => {
  assert.deepEqual(studyOrder(['b','a'],[...chain,edge('b','a'),edge('x','b')],()=>false),['b','a'])
})
test('route uses real local edges only, without fabricating a neighbour', () => {
  const sites = ['complete','active','unseen'].map((status,i)=>({status,id:'abc'[i],next:i===1}))
  assert.deepEqual(directions(sites,chain),{from:sites[0],next:sites[1],to:sites[2]})
  assert.deepEqual(directions(sites,[edge('x','b')]),{from:undefined,next:sites[1],to:undefined})
})
test('opening, restoring and revisiting do not replay a reward', () => {
  assert.equal(reward('unseen','active'),false)
  assert.equal(reward('explored','explored'),false)
  assert.equal(reward('complete','complete'),false)
  assert.equal(reward('active','explored'),true)
  assert.equal(reward('explored','complete'),true)
  assert.equal(reward('unseen','complete'),true)
})

function journeyFixture() {
  const map=(id,title,node_ids,children=[])=>({id,title,node_ids,children})
  const bst=map('bst','二叉搜索树',['section2','insert','find'])
  const binary=map('binary','二叉树',['section1'],[bst])
  const tree=map('tree','树',['chapter','basic'],[binary])
  const graph=map('graph','图',['other'])
  const root=map('world','数据结构',['course'],[tree,graph])
  const nodes=[
    ['course','数据结构','domain'],['chapter','树','chapter'],
    ['section1','二叉树','section'],['section2','二叉搜索树','section'],
    ['basic','树的度'],['find','查找算法'],['insert','插入算法'],['other','插入算法']
  ].map(([id,title,level='leaf'])=>({id,title,level}))
  return courseIndex(root,nodes)
}
test('a deep lesson retains every return point, with no overview in the denominator',()=>{
  const index=journeyFixture()
  assert.deepEqual(index.paths.get('insert').map(m=>m.id),['world','tree','binary','bst'])
  assert.deepEqual(index.scopes.get('tree').targets,['basic','insert','find'])
  assert.deepEqual(index.scopes.get('bst').visibleIds,['insert','find'])
  assert.deepEqual(index.scopes.get('binary').visibleIds,[])
  assert.equal(index.ids.length,4)
})
test('the course follows prerequisite order through intermediate maps and advances on completion',()=>{
  const index=journeyFixture()
  const edges=[edge('find','insert'),edge('find','insert'),edge('other','find','跨章延伸')]
  const progress={basic:{explored:true}}
  const r=routeSteps(index,edges,progress)
  assert.deepEqual(r.pending,['find','insert','other'])
  assert.deepEqual([...r.prerequisites.get('insert')],['find'])
  for(const map of index.paths.get('find'))assert.equal(r.nextByMap.get(map.id),'find')
  progress.find={mastered:true}
  assert.equal(routeSteps(index,edges,progress).nextByMap.get('world'),'insert')
  progress.insert={explored:true}
  const finished=routeSteps(index,edges,progress)
  assert.equal(finished.nextByMap.has('tree'),false)
  assert.equal(finished.nextByMap.get('world'),'other')
})
test('chapter aliases and cross-links never inflate progress or historical errors',()=>{
  const {scopes}=journeyFixture()
  const p={insert:{mastered:true},chapter:{explored:true},section1:{mastered:true}}
  const weak=new Map([['insert',2],['chapter',3],['section1',1],['other',8]])
  const m=id=>progressFor(scopes.get(id).targets,p,weak)
  assert.deepEqual([m('bst').percent,m('binary').percent,m('tree').percent,m('world').percent],[50,50,33,25])
  assert.equal(m('tree').masteredPercent,33)
  assert.equal(m('tree').weakCount,2)
  assert.equal(m('world').weakCount,10)
  assert.equal(progressFor([],{},weak).percent,0)
})
test('homonyms can be disambiguated by ancestor titles and full-width separators',()=>{
  const {paths}=journeyFixture()
  assert.ok(matchRoute(paths.get('insert'),'插入算法','树 ＞ 二叉树 → 插入'))
  assert.ok(!matchRoute(paths.get('other'),'插入算法','树 插入'))
  assert.ok(matchRoute(paths.get('other'),'插入算法','图/插入'))
})
test('pure groups, duplicate references and legacy single-lesson maps stay navigable',()=>{
  const root={id:'root',node_ids:[],title:'课',children:[{id:'empty',title:'组',node_ids:[],children:[
    {id:'unit',title:'节',node_ids:['one','one'],children:[]}]}]}
  const index=courseIndex(root,[{id:'one',title:'节',level:'section'}])
  assert.deepEqual(index.ids,['one'])
  assert.equal(index.paths.get('one').length,3)
  assert.deepEqual(routeSteps(index,[],{one:{explored:true}}).pending,[])
})
test('keeps teachable nodes omitted by the spatial map in an explicit fallback list',()=>{
  const root={id:'root',node_ids:['placed','overview'],title:'课',children:[]}
  const nodes=[
    {id:'placed',title:'已上图',teaching_role:'lesson'},
    {id:'overview',title:'本层导览',level:'chapter'},
    {id:'missing',title:'未上图',teaching_role:'lesson'},
    {id:'reference',title:'原文参考',teaching_role:'reference'},
  ]
  const index=courseIndex(root,nodes)
  assert.deepEqual(index.ids,['placed'])
  assert.deepEqual(index.unassigned,['missing'])
  assert.equal(index.paths.has('missing'),false)
})
