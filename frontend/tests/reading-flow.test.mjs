import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contextBlocksFor, evidenceImagesFor, experimentBlocksFor, hasExperiment, isExperimentBlock, readingFlowKey, readingFlowParts } from '../src/lib/reading-flow.ts'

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
