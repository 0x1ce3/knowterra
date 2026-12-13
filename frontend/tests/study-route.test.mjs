import assert from 'node:assert/strict'
import { test } from 'node:test'
import { studyOrder, reward, directions } from '../src/lib/study-route.ts'

const edge = (source, target, label='先修') => ({source,target,label})
const chain = [edge('a','b'),edge('b','c')]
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
