import assert from 'node:assert/strict'
import { test } from 'node:test'
import { companionIndex, forkLabels, isScreenCue, readingRole, readingScreens, reviewIndex, sharedExample, treeSketch } from '../src/lib/reading-layout.ts'

const sources = [{ material_id: 'one', page: 2 }]
const hook = { kind: 'hook', introduction: '看图中的树，根结点 A 有两个孩子 B 和 C。', sources }
const children = { A: ['B', 'C'], B: [null, 'F'], F: [null, null], C: [null, null] }
const tree = { type: 'binary-traversal', mode: 'orders', root: 'A', children, labels: { A: '1', B: '2' } }
const demo = { kind: 'demo', sources, blocks: [tree] }

test('a unique illustrated example keeps left and right slots without exposing visit indices', () => {
  const sketch = sharedExample(hook, [hook, demo])
  assert.deepEqual(sketch.nodes.map(n => n.label), ['B', 'F', 'A', 'C'])
  assert.equal(sketch.edges.length, 3)
  assert.ok(sketch.nodes[1].x > sketch.nodes[0].x)
  assert.equal(sketch.nodes[sketch.origin].label, 'A')
})
test('no cross-file or ambiguous example, even with identical page numbers and names', () => {
  for (const pages of [[demo, demo], [{ ...demo, degraded: true }], [{ ...demo, placeholder: true }],
    [{ ...demo, blocks: [{ ...tree, children: undefined }] }],
    [{ ...demo, sources: [{ material_id: 'two', page: 2 }] }], [{ ...demo, sources: [] }]]) {
    assert.equal(sharedExample(hook, pages), undefined)
  }
  assert.equal(sharedExample({ ...hook, introduction: '图中的树，根结点 A 有两个孩子 C 和 B。' }, [demo]), undefined)
  assert.equal(treeSketch('A', { ...children, F: ['A', null] }), undefined)
  assert.equal(treeSketch('A', { ...children, B: [null, 'missing'] }), undefined)
})
test('only a standalone fork can replace the original tree text', () => {
  const block = { type: 'text', text: ['```tree','  A',' / \\', 'B   C', '```'].join('\n') }
  assert.deepEqual(forkLabels(block), ['A', 'B', 'C'])
  assert.equal(forkLabels({ ...block, text: block.text + '\n说明' }), undefined)
  assert.equal(companionIndex([block], false), 0)
  assert.equal(companionIndex([{ type: 'prediction' }, block], true), -1)
  assert.equal(companionIndex([{ type: 'prediction' }], true), 0)
  assert.equal(companionIndex([{ type: 'text', text: '定义' }], false), -1)
})
const first = { id: 'formal-1', kind: 'formal', title: '展开条件', blocks: [] }
const second = { ...first, id: 'formal-1-continued', blocks: [{ type:'text', title:'区分端点' }] }
const third = { ...first, id: 'formal-1-continued-3', continuation_of: first.id,
  blocks: [{ type:'steps', title:'逐项验证', steps: [{ title: '检查左端点' }] }] }
test('route uses real titles and disambiguates successive split pages without distinct block names', () => {
  const pages = [
    { ...hook, id:'hook-1', title:'为什么', blocks:[] },
    ...[first, second, third].map(page => ({ ...page, title:'规则', blocks:[{ type:'text', title:'规则' }] })),
  ]
  assert.deepEqual(readingScreens(pages).map(s => s.label), ['为什么', '规则', '规则（续）', '规则（续 2）'])
})
test('route uses teaching action identity, not repeated titles, and keeps every screen', () => {
  const pages = [first, second, third, { ...first, id: 'formal-2' }]
  assert.deepEqual(readingScreens(pages), [
    { start:0, position:1, count:3, label:'展开条件' },
    { start:0, position:2, count:3, label:'区分端点' },
    { start:0, position:3, count:3, label:'检查左端点' },
    { start:3, position:1, count:1, label:'展开条件' },
  ])
  const separate = [{ ...second, continuation_of:'formal-2' }, { ...second, kind:'demo' }, { ...third, continuation_of: null }]
  for (const page of separate) assert.equal(readingScreens([first, page])[1].start, 1)
})
test('a legacy suffix only groups screens with matching lesson sources', () => {
  const start = { ...first, sources: [{ material_id: 'net', page: 2 }] }
  const later = (material_id, page) => ({ ...second, sources: [{ material_id, page }] })
  for (const page of [second, later('net', 3), later('other', 2)])
    assert.equal(readingScreens([start, page])[1].start, 1)
  assert.equal(readingScreens([start, later('net', 2)])[1].start, 0)
})
test('long IDs support the old truncated suffix and new explicit links independent of the title', () => {
  const id = 'x'.repeat(46)
  const pages = [{ ...first, id }, { ...first, id: id.slice(0, 38) + '-continued' },
    { ...third, title:'新标题', id:'another-key', continuation_of:id }]
  assert.deepEqual(readingScreens(pages).map(s => s.label), ['展开条件', '展开条件（续）', '新标题'])
  assert.equal(readingScreens(pages)[2].start, 0)
})
test('a preview missing the first screen and the full lesson resolve the exact same review ID', () => {
  const intro = { ...hook, id:'hook-1', title:'引入', blocks:[] }
  const preview = [intro, third]
  const published = [intro, first, second, third]
  assert.equal(readingScreens(preview)[1].start, 1)
  assert.equal(reviewIndex(preview, third.id), 1)
  assert.equal(reviewIndex(published, third.id), 3)
  assert.equal(reviewIndex(published, 'missing'), 1)
  assert.equal(reviewIndex([hook, {stage:'what'}], null), 1)
})
test('core stays the default and only a known continuation cue is redundant with navigation', () => {
  assert.deepEqual([{}, {reading_role:'support'}, {reading_role:'extension'}, {reading_role:'other'}].map(readingRole),
    ['必学','辅助','选学','必学'])
  const screens = readingScreens([first, second])
  assert.equal(isScreenCue({ ...second, claim:'继续：区分端点' }, screens[1]), true)
  assert.equal(isScreenCue({ ...second, claim:'继续：区分端点并检查函数的定义域' }, screens[1]), false)
  assert.equal(isScreenCue({ ...first, claim:'继续核对后续步骤。' }, screens[0]), false)
})
