import assert from 'node:assert/strict'
import { test } from 'node:test'
import { groupAuditHints } from '../src/lib/audit-groups.ts'

const hint = { material_id:'a', page:1, line:2, kind:'concept', text:'Closure', status:'translation',
  reason:'译名待核', lesson_status:'unassigned', node_ids:[], context_ids:['algebra'] }

test('compact repeated prompts retain their original order, pages and lines', () => {
  const items = [hint, {...hint,page:2,line:5}, {...hint,page:3,line:1}]
  assert.deepEqual(groupAuditHints(items), [items])
  assert.equal(items.length, 3)
})

test('homonyms, different materials, uncertain scopes and evidence stay separate', () => {
  for (const change of [{material_id:'b'}, {context_ids:['programming']}, {context_ids:[]},
      {lesson_status:'pending'}, {status:'matched'}, {alias:'闭包'}, {excerpt:'有解释'}, {kind:'code'}]) {
    const other = {...hint,page:2,...change}
    assert.deepEqual(groupAuditHints([hint,other]), [[hint],[other]])
  }
  const legacy = {...hint,context_ids:undefined}
  assert.equal(groupAuditHints([legacy,legacy]).length, 2)
})
