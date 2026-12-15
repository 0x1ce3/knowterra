import assert from 'node:assert/strict'
import test from 'node:test'
import { recursiveFrames } from '../src/lib/binary-traversal.ts'
import { matchWalk, pairedTraversal, derivation } from '../src/lib/reading-layout.ts'

const children = { A:['B','C'], B:['D','F'], D:[null,null], F:[null,null], C:[null,null] }
const block = { type:'binary-traversal', mode:'orders', root:'A', children }
const frames = recursiveFrames(block,'pre','orders',{})
const steps = [{title:'在 D 处理子树',text:'输出仍是 A B D。'},
  {title:'回到 B 的下一行',text:'输出仍是 A B D。'},
  {title:'现在进入 F',text:'输出变成 A B D F。'}]

test('return pops D without duplicating B, then F is visited in a separate frame',()=>{
  const [d,b,f]=matchWalk(steps,frames)
  assert.deepEqual(d.path,['A','B','D'])
  assert.equal(b.returnedFrom,'D')
  assert.deepEqual(b.path,['A','B'])
  assert.deepEqual(b.output,d.output)
  assert.deepEqual(f.path,['A','B','F'])
  assert.deepEqual(f.output,['A','B','D','F'])
  assert.deepEqual(frames[frames.indexOf(b)+1].output,b.output)
  assert.equal(matchWalk([...steps].reverse(),frames),undefined)
  assert.equal(matchWalk([{title:'回到 B',text:'输出变成 A B D B。'}],frames),undefined)
  assert.equal(matchWalk([{title:'进入 F',text:'无法证明顺序'}],frames),undefined)
})

test('only pair one verified traversal on the same source',()=>{
  const source={material_id:'slide',page:3}
  const page = {sources:[source],blocks:[],images:[]}
  const lab = {...page,code:{source},blocks:[block]}
  assert.equal(pairedTraversal(page,[page,lab]).lab,lab)
  assert.equal(pairedTraversal(page,[page,lab,lab]),undefined)
  assert.equal(pairedTraversal(page,[{...lab,placeholder:true}]),undefined)
  assert.equal(pairedTraversal(page,[{...lab,code:{source:{...source,material_id:'other'}}}]),undefined)
})

test('step-by-step derivation retains every term and explanation, no shortcut past a prediction',()=>{
  const eq={type:'formula',title:'定义',latex:'x=1',text:'令 x 等于一'}
  const end={type:'text',title:'边界',text:'仅在给定条件下成立'}
  const page={blocks:[eq,{type:'steps',title:'代入',steps:[{title:'整理',text:'化简'}]},end]}
  assert.deepEqual(derivation(page),[eq,{type:'text',title:'代入 · 整理',text:'化简'},end])
  assert.equal(derivation({...page,placeholder:true}),undefined)
  assert.equal(derivation({blocks:[...page.blocks,{type:'prediction'}]}),undefined)
  assert.equal(derivation({blocks:[eq]}),undefined)
})

import { traversalLines } from '../src/lib/lesson-media.ts'

test('non-preorder walks require verified call order, visit and complete prefix', () => {
  const left = 'walk(t->left);', right = 'walk(t->right);', print = 'visit(t->data);'
  for (const [order,code,seq,phase] of [
    ['in',[left,print,right],'D B','after_left'],
    ['post',[left,right,print],'D F B','finish'],
  ]) {
    const lines = traversalLines(code.join('\n'), 'orders', order)
    const steps = [{title:'输出 B',text:'输出为 '+seq+'。'}]
    const frames = recursiveFrames(block,order,'orders',{})
    const [frame] = matchWalk(steps,frames,order)
    assert.equal(frame.phase,phase)
    assert.equal(lines[phase],code.indexOf(print)+1)
    assert.equal(matchWalk(steps,frames,order==='in'?'post':'in'),undefined)
    assert.deepEqual(traversalLines([...code,print].join('\n'),'orders',order),{})
    assert.deepEqual(traversalLines(code.join('\n').replace('t->right','s->right'),'orders',order),{})
    assert.equal(matchWalk([{title:'进入 B',text:steps[0].text}],frames,order),undefined)
  }
})
