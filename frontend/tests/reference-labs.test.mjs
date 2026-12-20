import assert from 'node:assert/strict'
import test from 'node:test'
import examples from '../prototypes/V4.7-实验交互/src/experiments.json' with { type: 'json' }
import { partialSum, triangle, waveAt, probability } from '../prototypes/V4.7-实验交互/src/experiment-runtime.js'

test('the Fourier prediction plots all three nonzero harmonics and the transfer changes the period', () => {
  const series = examples.find(lab => lab.model.kind === 'triangle-series')
  const [original, transfer] = series.tasks
  const model = original.model
  assert.equal(model.terms, 3)
  assert.equal(String(2 * model.terms - 1), original.answer)
  const expected = 2.5 - 4 * (1 + 1/9 + 1/25) / Math.PI ** 2
  assert.ok(Math.abs(partialSum(0, model, model.halfPeriod, model.terms) - expected) < 1e-12)
  assert.equal(transfer.model.halfPeriod, 3)
  assert.equal(transfer.answer, '3')
  for (const x of [-3.25, -1, .25, 1, 3]) {
    assert.ok(Math.abs(triangle(x, transfer.model, 3) - triangle(x + 6, transfer.model, 3)) < 1e-12)
  }
})

test('sine-state interval probabilities agree with independently integrated density in the two examples', () => {
  const wave = examples.find(lab => lab.model.kind === 'sine-state')
  assert.ok(Math.abs(probability(1, 25) - (.25 - 1/(2 * Math.PI))) < 1e-12)
  assert.equal(wave.tasks[1].model.side, 'right')
  for (const model of [wave.model, wave.tasks[1].model]) {
    const { width, mode, side } = model
    for (const percent of [0, 25, 50, 63, 100]) {
      const b = width * percent / 100
      const start = side === 'right' ? b : 0
      const dx = ((side === 'right' ? width : b) - start) / 2048
      let area = 0
      for (let i = 0; i < 2048; i++) area += waveAt(start + (i + .5) * dx, width, mode).density * dx
      const left = probability(mode, percent)
      assert.ok(Math.abs((side === 'right' ? 1 - left : left) - area) < 1e-7)
    }
  }
})
