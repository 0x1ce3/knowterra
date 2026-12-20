import type { KnowledgeNode, NodeHeatmapItem, ProjectAnalytics, QualityStatus } from './api'

export const qualityLabels = {
  unscored: '未评分', stale: '评分过期', incomplete: '评分不完整', scored: '已评分',
} satisfies Record<QualityStatus, string>

export function scoreLabel(status: QualityStatus | undefined, total: number | null) {
  if (status && status !== 'scored') return qualityLabels[status]
  return total == null ? (status === 'scored' ? '评分不完整' : '未评分') : total + ' / 25'
}

export function needsSupplement(lesson: NonNullable<KnowledgeNode['lesson']>) {
  return Boolean(lesson.publication_issue || lesson.generation_stats?.withheld_pages
    || lesson.status === 'partial' || lesson.status === 'failed'
    || lesson.pages.some(page => page.placeholder || page.degraded))
}

export function teacherOverview(analytics: ProjectAnalytics, nodes: KnowledgeNode[]) {
  const byId = new Map(nodes.map(node => [node.id, node]))
  const counts = { unscored: 0, stale: 0, incomplete: 0, scored: 0 }
  const rows = analytics.node_heatmap.map(row => {
    const node = byId.get(row.node_id)
    const lesson = node?.lesson
    // An older server may report a score without state, or store a degraded page as ready.
    const content = row.content_status ?? (lesson ? needsSupplement(lesson) ? 'partial' : 'ready'
      : node?.blocks.length ? 'ready' : 'missing')
    const quality = row.quality_status === 'scored' && row.quality_total == null
      ? 'incomplete' : row.quality_status ?? (row.quality_total == null ? 'unscored' : 'scored')
    counts[quality]++
    return {
      ...row, content_status: content, quality_status: quality,
      practice_only: row.practice_only ?? lesson?.practice_only ?? false,
      practice_pending: row.practice_pending ?? lesson?.practice_pending ?? false,
    } satisfies NodeHeatmapItem
  })
  const partial = rows.filter(row => row.content_status === 'partial')
  const missing = rows.filter(row => row.content_status === 'missing')
  const lessonAlerts = analytics.low_quality_lessons ?? []
  const pageAlerts = analytics.low_quality_pages
  const quizOnly = partial.filter(row => row.practice_only).length
  const pendingLabel = [`正文待补 ${partial.length - quizOnly} 节`, quizOnly && `仅补测验 ${quizOnly} 节`,
    `待生成 ${missing.length} 节`].filter(Boolean).join(' · ')
  return { rows, counts, partial, missing, pendingLabel, lessonAlerts, pageAlerts }
}
