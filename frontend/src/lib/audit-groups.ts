import type { KnowledgeAudit } from './api'

type Item = KnowledgeAudit['items'][number]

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
