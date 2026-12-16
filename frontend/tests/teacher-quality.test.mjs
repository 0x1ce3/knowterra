import assert from 'node:assert/strict'
import { test } from 'node:test'
import { needsSupplement, scoreLabel, teacherOverview } from '../src/lib/teacher-quality.ts'

function report(rows, alerts = {}) {
  return { node_heatmap: rows, low_quality_pages: [], ...alerts }
}

const ready = { content_status: 'ready', quality_status: 'unscored', quality_total: null }

test('zero alerts leave twelve unscored lessons unscored', () => {
  const summary = teacherOverview(report(Array(12).fill(ready)), [])
  assert.deepEqual(summary.counts, { scored: 0, incomplete: 0, stale: 0, unscored: 12 })
  assert.equal(scoreLabel('unscored', null), '未评分')
  assert.equal(summary.pageAlerts.length, 0)
  assert.equal(summary.lessonAlerts.length, 0)
})

test('nine incomplete lessons remain visible independently of alerts and pending quizzes', () => {
  const rows = [
    ...Array.from({ length: 9 }, (_, i) => ({ ...ready, node_id: String(i), content_status: 'partial' })),
    { ...ready, practice_pending: true }, { ...ready, quality_status: 'scored', quality_total: 22 },
  ]
  const summary = teacherOverview(report(rows), [])
  assert.equal(summary.rows.length, 11)
  assert.equal(summary.counts.scored, 1)
  assert.equal(summary.partial.length, 9)
  assert.equal(summary.missing.length, 0)
  assert.equal(summary.rows[9].practice_pending, true)
  assert.equal(summary.rows[9].content_status, 'ready')
})

test('a total without evidence of a current score cannot override explicit quality status', () => {
  const entries = [{ quality_status: 'stale', quality_total: 25 },
    { quality_status: 'incomplete', quality_total: null },
    { quality_status: 'scored', quality_total: null }, { quality_status: 'scored', quality_total: 20 }]
  const summary = teacherOverview(report(entries), [])
  assert.deepEqual(summary.counts, { scored: 1, stale: 1, incomplete: 2, unscored: 0 })
  assert.deepEqual(summary.rows.map(row => scoreLabel(row.quality_status, row.quality_total)),
    ['评分过期', '评分不完整', '评分不完整', '20 / 25'])
})

test('a whole-lesson warning never creates an alert for every page', () => {
  const lesson = { node_id: 'a', quality_total: 15, reason: '未定位' }
  const page = { node_id: 'b', page_id: 'hook-1', quality_total: 19 }
  const summary = teacherOverview(report([lesson, page], {
    low_quality_lessons: [lesson], low_quality_pages: [page],
  }), [])
  assert.deepEqual(summary.lessonAlerts, [lesson])
  assert.deepEqual(summary.pageAlerts, [page])
})

test('older projects retain readable static blocks and detect partial pages even with a ready flag', () => {
  const nodes = [
    { id: 'old', blocks: [{}] }, { id: 'new', blocks: [] },
    { id: 'degraded', lesson: { status: 'ready', pages: [{ degraded: true }] } },
    { id: 'partial', lesson: { pages: [{ placeholder: true }] } },
    { id: 'withheld', lesson: { pages: [], generation_stats: { withheld_pages: 1 } } },
    { id: 'done', lesson: { status: 'ready', pages: [{}], practice_pending: true } },
  ]
  const summary = teacherOverview(report(nodes.map(n => ({ node_id: n.id, quality_total: null }))), nodes)
  assert.deepEqual(summary.partial.map(r => r.node_id), ['degraded', 'partial', 'withheld'])
  assert.deepEqual(summary.missing.map(r => r.node_id), ['new'])
  assert.equal(needsSupplement(nodes.at(-1).lesson), false)
  assert.equal(summary.rows.at(-1).practice_pending, true)
  assert.equal(summary.rows[0].content_status, 'ready')
})

test('inline assessment failure is separate from both missing pages and deferred practice', () => {
  const mixed = teacherOverview(report([{ ...ready, content_status: 'partial', practice_only: true },
    { ...ready, content_status: 'partial' }, { ...ready, practice_pending: true }]), [])
  assert.equal(mixed.pendingLabel, '正文待补 1 节 · 仅补测验 1 节 · 待生成 0 节')
  assert.equal(mixed.partial.length, 2)
  assert.equal(mixed.rows[2].practice_only, false)
})
