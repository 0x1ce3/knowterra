import assert from 'node:assert/strict'
import { test } from 'node:test'
import { groupAuditHints, pageRoutes } from '../src/lib/audit-groups.ts'

test('page routes distinguish archived pages, visual checks, physical and printed page numbers', () => {
  assert.deepEqual(pageRoutes({}), [])
  const frame = {material_id:'a', page:22, printed_number:7, text_group:[21,22,23,24],
    status:'mapped', media_pending:true, node_ids:['period'], review_nodes:['period']}
  const rows = pageRoutes({page_ledger:[frame, {...frame, status:'archive', material_id:'b', text_group:[22]}]})
  assert.equal(rows[0].title,'第 22 页 · 印刷页 7')
  assert.match(rows[0].reason,/目标待核.*2\/4 帧.*图文待核/)
  assert.match(rows[1].reason,/归档资料/)
  assert.equal(rows[1].refs[0].material_id,'b')
})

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
