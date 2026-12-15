import assert from 'node:assert/strict'
import { test } from 'node:test'
import { companionIndex, forkLabels, routeLabel, sharedExample, treeSketch } from '../src/lib/reading-layout.ts'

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
test('route uses real titles and disambiguates successive split pages', () => {
  const pages = ['为什么', '规则', '规则', '规则'].map(title => ({ title }))
  assert.deepEqual(pages.map((_, i) => routeLabel(pages, i)), ['为什么', '规则', '规则（续）', '规则（续 2）'])
})
