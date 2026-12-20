import type { KnowledgeAudit } from './api'

type Item = KnowledgeAudit['items'][number]

export function pageRoutes(data: KnowledgeAudit) {
  const states = { mapped: '已关联学习目标', archive: '归档资料', overview: '仅导览引用', unassigned: '缺少归属', correction_pending: '勘误待核' }
  return (data.page_ledger ?? []).map(page => ({
    status: 'route', kind: 'page', refs: [page],
    title: [`第 ${page.page} 页`, page.printed_number && `印刷页 ${page.printed_number}`].filter(Boolean).join(' · '),
    reason: [states[page.status], page.review_nodes.length > 0 && '目标待核',
      page.text_group.length > 1 && `同文展开第 ${page.text_group.indexOf(page.page) + 1}/${page.text_group.length} 帧`,
      page.media_pending && '图文待核'].filter(Boolean).join(' · '),
  }))
}

// A group is a presentation convenience. Course counts and source records stay intact.
export function groupAuditHints(items: Item[]) {
  const groups = new Map<string, Item[]>()
  const rows: Item[][] = []
  for (const item of items) {
    if (item.kind !== 'concept' || !['translation', 'uncovered'].includes(item.status)
        || !item.context_ids?.length || item.excerpt) {
      rows.push([item])
      continue
    }
    const key = JSON.stringify([
      item.material_id, item.context_ids, item.status, item.reason, item.lesson_status,
      item.text.normalize('NFKC').trim().replace(/\s+/g, ' '), item.alias,
    ])
    const existing = groups.get(key)
    if (existing) {
      existing.push(item)
    } else {
      const row = [item]
      groups.set(key, row)
      rows.push(row)
    }
  }
  return rows
}
