import { test } from 'node:test'
import assert from 'node:assert/strict'
import { recursiveFrames, waitingFrames, ordered } from '../src/lib/binary-traversal.ts'
import { traversalLines, searchLines, lineLabel } from '../src/lib/lesson-media.ts'

const empty = [null, null]
const tree = {root:'A', children:{A:['B','C'], B:['D','F'], C:['G','I'], D:empty, F:['E',null],
  G:[null,'H'], I:empty, E:empty, H:empty}}

test('inorder uses distinct action, pointer, stack and output snapshots', () => {
  const frames = waitingFrames(tree, 'in', false)
  assert.deepEqual(frames.slice(4,9).map(f => [f.phase,f.pointer,f.pending.join(''),f.output.join('')]), [
    ['pushed','D','ABD',''], ['left',null,'ABD',''], ['popped','D','AB',''],
    ['processed','D','AB','D'], ['right',null,'AB','D'],
  ])
  assert.equal(frames.filter(f=>f.phase==='popped').map(f=>f.node).join(''),'DBEFAGHCI')
  assert.deepEqual(frames.at(-1).output, ordered(tree,'in'))
  assert.deepEqual(frames.at(-1).pending,[])
  assert.equal(frames.at(-1).pointer,null)
  for (const order of ['pre','post']) assert.deepEqual(waitingFrames(tree, order,false).at(-1).output, ordered(tree,order))
})

test('queue checkpoint after B includes both children and leaves exclude one-sided nodes', () => {
  const frames=waitingFrames(tree,'pre',true)
  assert.equal(frames.at(-1).output.join(''),'ABCDFGIEH')
  assert.equal(frames.find(f=>f.node==='B' && f.phase==='processed').pending.join(''),'CDF')
  assert.equal(frames.find(f=>f.node==='B' && f.phase==='printQueue').pending.join(''),'C')
  const leaves=recursiveFrames(tree,'pre','leaves',{})
  assert.equal(leaves.at(-1).output.join(''),'DEHI')
  assert.equal(leaves.find(f=>f.node==='D' && f.phase==='check').output.length,0)
  assert.equal(leaves.filter(f=>f.phase==='printLeaf').length,4)
  const labeled=waitingFrames(tree,'in',false,{D:'丁'})
  assert.equal(labeled[4].node,'D')
  assert.equal(labeled[4].pending.at(-1),'丁')
  assert.equal(labeled[7].output[0],'丁')
})

test('line numbers follow source actions, ignoring comments, blanks and unrelated code', () => {
  const code='// Push(S,T);\nPush(S,T);\nT=T->Left;\n\nT=Pop(S);\nprintf(T);\nT=T->Right;'
  assert.deepEqual(traversalLines(code,'stack','in',{pushed:1}),{pushed:2,left:3,popped:5,processed:6,right:7})
  assert.deepEqual(traversalLines(code+'\nT=Pop(S);','stack','in'),{})
  assert.deepEqual(traversalLines('other();','stack','in',{pushed:1}),{})
  assert.equal(lineLabel(3,18),'原页文本第 20 行')
  assert.equal(lineLabel(3),'片段第 3 行')
  assert.deepEqual(searchLines('return mid;'),{})
  assert.deepEqual(searchLines('left=1;\nwhile(left<=right){\nright=mid-1;\nleft=mid+1;\nreturn mid;\n}\nreturn -1;'),
    {smaller:3,larger:4,found:5,missing:7})
})

test('queue and leaf highlights track print and enqueue separately', () => {
  const code='AddQ(Q,BT);\nT=DeleteQ(Q);\nprintf(T);\nAddQ(Q,T->Left);\nAddQ(Q,T->Right);'
  assert.deepEqual(traversalLines(code,'queue','pre'),{pushed:1,popped:2,printQueue:3,enqueueLeft:4,processed:5})
  const leaf=traversalLines('if (!BT->Left && !BT->Right)\n printf(BT);','leaves','pre')
  assert.deepEqual(leaf,{check:1,printLeaf:2})
})
