import type { LessonImage, LessonPage, SourceRef } from '@/lib/api'

export type ReadingFlowPart = 'explanation' | 'source-image' | 'source-code' | 'derivation' | 'experiment'

/**
 * Blocks that require the interactive lab surface. Keeping this predicate in a
 * small shared module lets the reader and its tests use the same contract.
 */
export function isExperimentBlock(page: LessonPage, block: LessonPage['blocks'][number]) {
  return block.type === 'lab' || block.type === 'binary-traversal' || (page.kind == null && (
    block.type === 'tree-representation' || block.type === 'prediction'
  ))
}

export function hasExperiment(page: LessonPage) {
  return !page.placeholder && Boolean(page.trace || page.blocks.some(block => isExperimentBlock(page, block)))
}

export function contextBlocksFor(page: LessonPage) {
  return page.blocks.filter(block => !isExperimentBlock(page, block))
}

export function experimentBlocksFor(page: LessonPage) {
  return page.blocks.filter(block => isExperimentBlock(page, block))
}

/**
 * Prefer model-provided annotated images. For experiment pages that only have
 * source references, expose the original material page as an unannotated
 * evidence image instead of silently dropping the visual source.
 */
export function evidenceImagesFor(page: LessonPage, fallback = true): LessonImage[] {
  if (page.images.length > 0 || !fallback) return page.images
  const refs: SourceRef[] = [...(page.sources ?? []), ...(page.code ? [page.code.source] : [])]
  const unique = refs.filter((source, index) => refs.findIndex(item =>
    item.material_id === source.material_id && item.page === source.page) === index)
  return unique.map(source => ({
    source,
    caption: `课件原图 · 第 ${source.page} 页`,
    notes: [],
  }))
}

/**
 * The visible order of the integrated reader. This is deliberately data based
 * rather than tied to a page count, so a long lesson can add screens without
 * losing the evidence chain.
 */
export function readingFlowParts(page: LessonPage, experiment = false): ReadingFlowPart[] {
  const parts: ReadingFlowPart[] = []
  if (page.title || page.claim || page.introduction || contextBlocksFor(page).length > 0) parts.push('explanation')
  if (evidenceImagesFor(page).length > 0) parts.push('source-image')
  if (page.code) parts.push('source-code')
  if (page.blocks.some(block => block.type === 'formula' || block.type === 'steps')) parts.push('derivation')
  if (experiment && hasExperiment(page)) parts.push('experiment')
  return parts
}

export function readingFlowKey(projectId: string, nodeId: string, pageId: string, deliveryKey: string) {
  return `reading-flow:${projectId}:${nodeId}:${pageId}:${deliveryKey}`
}
