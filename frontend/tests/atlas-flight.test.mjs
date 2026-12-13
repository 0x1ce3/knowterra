import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bearing, magnification, flightStep } from '../src/lib/atlas-flight.ts'

test('crossing north takes the short arc in both directions', () => {
  assert.equal(bearing(Math.PI-.1, -Math.PI+.1, .5), Math.PI)
  assert.equal(bearing(-Math.PI+.1, Math.PI-.1, .5), -Math.PI)
})

test('return retraces the same apparent magnification', () => {
  for (const t of [0,.1,.35,.6,1]) {
    assert.ok(Math.abs(magnification(.4, 2, t) - magnification(2, .4, 1-t)) < 1e-8)
  }
})

test('a delayed asset or a hidden tab cannot skip the approach', () => {
  assert.equal(flightStep(60, 800, 740, true),60)
  assert.equal(flightStep(60, 800, 740, false),94)
  assert.equal(flightStep(730, 16, 740, false),740)
  assert.equal(flightStep(0, -8, 740, false),0)
})
