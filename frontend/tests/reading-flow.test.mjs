import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activityDirectory, activityLabel, canBindLab, hasModel, proofRuns, traversalNote, contextBlocksFor, evidenceImagesFor, experimentBlocksFor, hasExperiment, isExperimentBlock, readingFlowKey, readingFlowParts } from '../src/lib/reading-flow.ts'

function page(overrides = {}) {
  return {
    id: 'demo-1', title: '二叉树遍历', kind: 'demo', introduction: '先看原图，再按步骤推演。', claim: '每次访问都要记录当前结点。',
    images: [{ source: { material_id: 'ppt', page: 3 }, caption: '原图' }],
    code: { language: 'python', text: 'visit(root)', source: { material_id: 'ppt', page: 3 } },
    blocks: [
      { type: 'formula', title: '规则', latex: 'x = 1' },
      { type: 'binary-traversal', title: '逐步实验', mode: 'orders', nodes: [], steps: [], output: [] },
    ],
    ...overrides,
  }
}

test('real lesson directory includes scripted predictions, steps and models, not placeholders or named lookalikes', () => {
  const title = '波函数与 Fourier 级数'
  const question = page({ kind: 'hook', title, blocks: [{type:'prediction'}] })
  const tree = page({ kind:'demo', title, blocks:[{type:'tree-representation'}] })
  const legacy = page({ blocks:[{type:'lab',view:'bfs'}] })
  const justText = page({ title, blocks:[{type:'text',text:'x'},{type:'diagram',items:[]}] })
  const formula = page({ title, blocks:[{type:'formula',latex:'x'}] })
  const step = page({ title, blocks:[{type:'steps',steps:[{text:'A'}]}] })
  const directory = activityDirectory([question,tree,legacy,{...tree,placeholder:true},justText,formula,step])
  assert.deepEqual(directory.map(e=>[e.number,e.label]), [[1,'随堂预测'],[2,'树形结构'],[3,'广度优先'],[7,'逐步推演']])
  assert.deepEqual(directory.map(e=>hasModel(e.page)), [false,true,true,false])
  assert.equal(activityLabel(page({trace:{values:[1,2]},blocks:[]})), '查找推演')
})

test('a long mixed proof keeps both sequences in order, split only at the intervening activity', () => {
  const formula = {type:'formula', latex:'f(x)=x', title:'式'}
  const first = {type:'text', text:'读条件。'.repeat(800),title:'条件'}
  const steps = Array.from({length:40},(_,i)=>({title:String(i),text:'保留步骤'+i}))
  const mixed = page({blocks:[first,formula,{type:'prediction'},formula,{type:'steps',title:'推导',steps},{type:'diagram',items:[]}]})
  const runs = proofRuns(mixed)
  assert.deepEqual([...runs.keys()],[0,3])
  assert.equal(runs.get(0).items[0].text,first.text)
  assert.equal(runs.get(0).end,2)
  assert.deepEqual(runs.get(3).items.slice(1).map(i=>i.text),steps.map(s=>s.text))
  assert.equal(runs.get(3).end,5)
  assert.equal(proofRuns({...mixed,degraded:true}).size,0)
  assert.equal(proofRuns(page({blocks:[formula,{type:'prediction'},formula]})).size,0)
})

test('tree and prediction blocks cannot run with missing parameters, cycles or invalid choices', () => {
  const children = Object.fromEntries(Array.from({length:40},(_,i)=>[String(i),[i<39?String(i+1):null,null]]))
  const tree = {type:'binary-traversal',mode:'orders',root:'0',children}
  const ok = b=>canBindLab(b,[],[])
  assert.equal(ok(tree),true)
  for (const children of [null,{}, {'0':['0',null]}, {'0':['2',null]}, {'0':['1','1'],'1':[null,null]}]) {
    assert.equal(ok({...tree, children}),false)
  }
  const q = {type:'prediction',options:['A','B'],question:'为什么？'.repeat(100),explanation:'依据'.repeat(200),answer_index:0}
  assert.equal(ok(q),true)
  assert.equal(ok({...q,answer_index:2}),false)
  assert.equal(ok({...q,options:['A','A ']}),false)
  assert.equal(ok({...q,question:42}),false)
  assert.equal(ok({...q,hints:[{}]}),false)
  assert.equal(ok({...tree,prediction:{...q,node:'missing'}}),false)
  assert.equal(ok({...tree,default_order:'desc'}),false)
  assert.equal(ok({...tree,labels:{x:'other'}}),false)
  assert.equal(ok({...tree,prediction:{...q,node:'39',phase:'visit'}}),true)
  assert.equal(ok({...tree,default_order:'in',prediction:{...q,node:'39',phase:'visit'}}),false)
  assert.equal(ok({...tree,mode:'queue',prediction:{...q,node:'39',phase:'pushed'}}),false)
  assert.equal(ok({...tree,mode:'queue',prediction:{...q,node:'0',phase:'pushed'}}),true)
  assert.equal(ok({...tree,mode:'height',prediction:{...q,node:'0',phase:'processed'}}),false)
  assert.equal(ok({type:'lab',view:'bfs',frames:[]}),false)
})

test('a full legacy queue can play, a dangling queue entry or edge cannot', () => {
  const nodes = Array.from({ length: 12 }, (_, i) => ({ id: String(i), label: '第' + i + '项' }))
  const frame = { id: 'step', text: '检查入队顺序。'.repeat(200), nodes, focus: ['0'],
    queue: nodes.map(n => n.id), visited: [], links: [{ source: '0', target: '1' }] }
  const ok = f => canBindLab({type:'lab',view:'bfs',frames:[f]},[],[])
  assert.equal(ok(frame),true)
  assert.equal(ok({...frame,links:[{source:'0',target:'12'}]}),false)
  assert.equal(ok({...frame,queue:['x']}),false)
  assert.equal(ok({...frame,nodes:[null]}),false)
})

test('notes require a unique node, matching return target and phase', () => {
  const a = {label:'第一次输出 A', detail:'先输出 A。'}
  const d = {label:'D 和返回箭头',detail:'沿箭头回到 B。'}
  const slide = {notes:[a,d]}
  const ret = {node:'B',returnedFrom:'D',phase:'after_left'}
  assert.equal(traversalNote(slide,ret),1)
  assert.equal(traversalNote({notes:[d,d]},ret),-1)
  assert.equal(traversalNote({notes:[{...d,detail:'回到 B1。'}]},ret),-1)
  assert.equal(traversalNote(slide,{phase:'enter',node:'A'}),-1)
  assert.equal(traversalNote(slide,{phase:'visit',node:'A'}),0)
})

test('integrated lab flow retains explanation, source, derivation and experiment parts', () => {
  const current = page()
  assert.equal(hasExperiment(current), true)
  assert.deepEqual(readingFlowParts(current, true), ['explanation', 'source-image', 'source-code', 'derivation', 'experiment'])
  assert.equal(experimentBlocksFor(current).length, 1)
  assert.equal(contextBlocksFor(current).length, 1)
  assert.equal(isExperimentBlock(current, current.blocks[1]), true)
  assert.equal(isExperimentBlock(current, current.blocks[0]), false)
})

test('reading flow excludes experiments from the normal explanation context', () => {
  const current = page()
  assert.deepEqual(contextBlocksFor(current).map(block => block.type), ['formula'])
  assert.deepEqual(experimentBlocksFor(current).map(block => block.type), ['binary-traversal'])
  assert.deepEqual(readingFlowParts(current, false), ['explanation', 'source-image', 'source-code', 'derivation'])
})

test('source references provide an original image when a lab page has no annotated image', () => {
  const current = page({ images: [], sources: [{ material_id: 'ppt', page: 8 }], code: null })
  const images = evidenceImagesFor(current)
  assert.equal(images.length, 1)
  assert.deepEqual(images[0].source, { material_id: 'ppt', page: 8 })
  assert.equal(images[0].notes.length, 0)
  assert.equal(readingFlowParts(current, true).includes('source-image'), true)
})

test('reading flow key isolates page and delivery scope for state restoration', () => {
  assert.equal(readingFlowKey('p', 'n', 'formal-1', 'lesson-1'), 'reading-flow:p:n:formal-1:lesson-1')
  assert.notEqual(readingFlowKey('p', 'n', 'formal-1', 'lesson-1'), readingFlowKey('p', 'n', 'formal-2', 'lesson-1'))
})

test('the activity menu checks source binding before advertising playable content', async () => {
  const { range } = await import('./fixtures/lesson-interactions.mjs')
  const entry = page({ blocks: [range], sources: [] })
  const materials = [{ id: 'rates', page_count: 1 }]
  const label = (item, refs) => activityDirectory([item], materials, refs)[0]?.label
  assert.equal(label(entry, range.sources), '数值实验')
  assert.equal(label(entry, []), '核对原文')
  assert.equal(label({ ...entry, sources: range.sources }, []), '数值实验')
  assert.equal(label({ ...entry, placeholder: true }, range.sources), undefined)
  const mixed = { ...entry, blocks: [range, {type:'steps', steps:[{text:'核对分界条件'}]}] }
  assert.equal(label(mixed, []), '逐步推演')
  const q = {type:'prediction',question:'先做哪一步？',options:['A','B'],answer_index:0,explanation:'先做 A'}
  assert.equal(label(page({blocks:[q]}), []), '随堂预测')
  assert.equal(label(page({blocks:[{...q,answer_index:3}]}), []), '核对原文')
})
