import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bearing, magnification, flightStep, portalProgress, viewKey, readView, chartLayout } from '../src/lib/atlas-flight.ts'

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

test('portal zoom advances monotonically and reverses across the handoff',()=>{
  for(let i=0;i<=100;i++){
    const t=i/100
    const step=portalProgress(t,true,true)
    const back=portalProgress(1-t,false,false)
    assert.ok(Math.abs(step.dolly+back.dolly-1)<1e-8)
    assert.ok(step.dolly>=portalProgress(t-.01,true,true).dolly)
    assert.ok(Math.abs(step.arc+back.arc)<1e-8)
  }
  assert.equal(portalProgress(1,true,true).arc,0)
  assert.equal(portalProgress(0,true,false).pose,0)
})
test('camera bookmarks isolate courses, maps and mobile; corrupted values ignored',()=>{
  const keys=[['a','x',true],['a','x',false],['b','x',true],['a','y',true]]
  assert.equal(new Set(keys.map(k=>viewKey(...k))).size,4)
  const valid=[0,1,2,9,77,85,1.3]
  assert.deepEqual(readView(JSON.stringify(valid)),valid)
  for(const raw of ['bad','{}','[]','[0,0,0,0,0,0,1]','[0,0,0,1,3,9,-2]','[1,1,1,1,3,8,1e400]'])
    assert.equal(readView(raw),undefined)
})

test('chart bookmarks follow the actual islands, independent of learning progress', () => {
  const islands = ['a', 'b', 'c'].map((id, coastSlot) => ({id, island:{seed:5, coastSlot}}))
  const key = sites => viewKey('course', 'root', false, chartLayout(sites))
  assert.equal(key(islands), key(islands.map(s => ({...s, percent: 50}))))
  assert.notEqual(key(islands), key(islands.slice(0, 2)))
  assert.notEqual(key(islands), key(islands.map(s => ({...s, island:{...s.island,seed:33}}))))
  assert.notEqual(key(islands), viewKey('course', 'root', false))
  assert.equal(key([{id:'lesson'}]), viewKey('course', 'root', false))
})
