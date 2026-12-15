// Node 24: node --test frontend/tests/ecology.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { ecologyFor } from '../src/lib/island-plan.ts'

test('coverage thresholds use underlying counts, not rounded HUD percentages', () => {
  for (const [explored, stage] of [[0,0],[1,1],[30,1],[31,2],[60,2],[61,3],[99,3],[100,4]]) {
    assert.equal(ecologyFor({ explored, mastered: 0, total: 100 }).stage, stage)
  }
  assert.equal(ecologyFor({ explored: 999, mastered: 0, total: 1000 }).stage, 3)
})

test('exploring every node does not earn the mastery crown', () => {
  assert.deepEqual(ecologyFor({ explored: 4, mastered: 1, total: 4 }),
    { coverage: 1, mastery: 0.25, stage: 4 })
  assert.deepEqual(ecologyFor({ explored: 4, mastered: 4, total: 4 }),
    { coverage: 1, mastery: 1, stage: 4 })
})

test('empty worlds remain dormant and mastery implies exploration', () => {
  assert.deepEqual(ecologyFor({ explored: 0, mastered: 0, total: 0 }),
    { coverage: 0, mastery: 0, stage: 0 })
  assert.equal(ecologyFor({ explored: 0, mastered: 1, total: 4 }).coverage, 0.25)
})
