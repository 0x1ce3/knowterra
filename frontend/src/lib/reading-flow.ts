import type { Block, LessonImage, LessonPage, MaterialSummary, Prediction, SourceRef } from './api'
import { isInteractionBlock } from './interaction.ts'
import type { Frame } from './binary-traversal'
import { derivation } from './reading-layout.ts'

export type ReadingFlowPart = 'explanation' | 'source-image' | 'source-code' | 'derivation' | 'experiment'

// These are the activities the lesson actually supplies. A single equation or
// a title containing a subject name is never a licence to invent a simulation.
export function isExperimentBlock(_page: LessonPage, block: Block) {
  return block.type === 'lab' || block.type === 'binary-traversal' ||
    block.type === 'tree-representation' || block.type === 'prediction'
}

export function proofRuns(page: LessonPage) {
  const runs = new Map<number, { items: Block[]; end: number }>()
  if (page.placeholder || page.degraded || !page.blocks.some(b => b.type === 'formula')) return runs
  for (let start = 0; start < page.blocks.length;) {
    let end = start
    while (end < page.blocks.length && ['text', 'formula', 'steps'].includes(page.blocks[end].type)) end++
    const items = derivation({ ...page, blocks: page.blocks.slice(start, end) })
    if (items) runs.set(start, { items, end })
    // The intervening question, diagram or model stays in its original position.
    start = end + 1
  }
  return runs
}

export function activityLabel(page: LessonPage, valid?: boolean[]) {
  if (page.placeholder) return
  if (page.trace) return '查找推演'
  for (const [index, block] of page.blocks.entries()) {
    if (valid && !valid[index]) continue
    switch (block.type) {
      case 'binary-traversal': return '二叉树推演'
      case 'tree-representation': return '树形结构'
      case 'lab':
        if (block.view === 'bfs') return '广度优先'
        if (block.view === 'chain-insert') return '链表插入'
        if (!isInteractionBlock(block)) return '核对原文'
        return { range: '数值实验', compare: '证据对照', relation: '关系判断' }[block.activity.kind]
    }
  }
  if (proofRuns(page).size) return '分步推导'
  if (page.blocks.some(b => b.type === 'steps' && b.steps?.length)) return '逐步推演'
  if (page.blocks.some((b, i) => b.type === 'prediction' && (!valid || valid[i]))) return '随堂预测'
  if (page.blocks.some(b => b.type === 'diagram' && b.items?.length)) return '图解对照'
  if (valid?.includes(false)) return '核对原文'
}

export function hasExperiment(page: LessonPage) {
  return Boolean(activityLabel(page))
}

export function hasModel(page: LessonPage) {
  return !page.placeholder && (Boolean(page.trace) || page.blocks.some(b => b.type === 'lab' ||
    b.type === 'binary-traversal' || b.type === 'tree-representation'))
}

// Keep the original page and its separators intact. A bad source still has a
// destination, but the menu must not promise controls the reader will block.
export function activityDirectory(pages: LessonPage[], materials?: MaterialSummary[], nodeRefs: SourceRef[] = []) {
  return pages.flatMap((page, index) => {
    const refs = [...(page.sources ?? []), ...nodeRefs]
    const valid = materials && page.blocks.map(b => canBindLab(b, materials, refs))
    const label = activityLabel(page, valid)
    return label ? [{ page, label, number: index + 1 }] : []
  })
}

// Mirrors the phases emitted by the selected player. Otherwise an unreachable
// checkpoint would silently turn an exercise into an uninterrupted animation.
const phases: Record<Extract<Block, {type: 'binary-traversal'}>['mode'], readonly string[]> = {
  orders: ['enter', 'visit', 'after_left', 'finish'],
  expression: ['enter', 'visit', 'after_left', 'finish'],
  leaves: ['enter', 'check', 'after_left', 'finish'],
  height: ['enter', 'after_left', 'finish'],
  stack: ['pushed', 'processed'],
  queue: ['pushed', 'processed'],
  reconstruct: ['split'],
}

// A stale or incomplete response must never reach the recursive tree player.
function usableTree(block: Extract<Block, {type: 'tree-representation' | 'binary-traversal'}>) {
  const { root, children } = block
  if (typeof root !== 'string' || !root || !children || typeof children !== 'object' || Array.isArray(children)) return false
  const binary = block.type === 'binary-traversal'
  const size = Object.keys(children).length
  if (size > (binary ? 40 : 60)) return false
  const pending = [root]
  const seen = new Set<string>()
  while (pending.length) {
    const id = pending.pop()!
    if (seen.has(id) || !Object.hasOwn(children, id)) return false
    seen.add(id)
    const branches = children[id]
    if (!Array.isArray(branches) || (binary && branches.length !== 2)) return false
    for (const child of branches) {
      if (binary && child === null) continue
      if (typeof child !== 'string' || !child) return false
      pending.push(child)
    }
  }
  if (seen.size !== size) return false
  if (!binary) return block.challenge_node == null || seen.has(block.challenge_node)
  const { mode, prediction, default_order: order = 'pre' } = block
  if (!Object.hasOwn(phases, mode) || !['pre','in','post'].includes(order)) return false
  if (Object.entries(block.labels ?? {}).some(([key, label]) => !seen.has(key) || typeof label !== 'string')) return false
  if (!prediction) return true
  const phase = prediction.phase ?? 'after_left'
  if (!phases[mode].includes(phase) || (phase === 'visit' && order !== 'pre')) return false
  if (phase === 'pushed' && (mode === 'stack' ? order !== 'in' : prediction.node !== root)) return false
  return seen.has(prediction.node) && usablePrediction(prediction)
}

function usablePrediction(question: Prediction) {
  const { options, answer_index, hints } = question
  return Array.isArray(options) && options.length >= 2 && options.every(s => typeof s === 'string' && s.trim())
    && new Set(options.map(s => s.trim())).size === options.length
    && Number.isInteger(answer_index) && answer_index >= 0 && answer_index < options.length
    && typeof question.question === 'string' && !!question.question.trim()
    && typeof question.explanation === 'string' && !!question.explanation.trim()
    && (hints == null || (Array.isArray(hints) && hints.every(h => h === null || typeof h === 'string')))
}

// For an attached v2 lab check both exercises against the project's real
// material pages. A transfer can legitimately use another page of this node.
export function canBindLab(block: Block, materials: MaterialSummary[], refs: SourceRef[]) {
  if (block.type === 'prediction') return usablePrediction(block)
  if (block.type === 'binary-traversal' || block.type === 'tree-representation') return usableTree(block)
  if (block.type !== 'lab') return true
  if (block.view !== 'interaction') {
    if ((block.view !== 'chain-insert' && block.view !== 'bfs') || 'version' in block ||
        !Array.isArray(block.frames) || !block.frames.length) return false
    return block.frames.every(frame => {
      if (!Array.isArray(frame?.nodes) || !frame.nodes.length || !Array.isArray(frame.links)
        || !frame.nodes.every(n => typeof n?.id === 'string' && typeof n.label === 'string')) return false
      const ids = new Set(frame.nodes.map(n => n.id))
      return ids.size === frame.nodes.length && typeof frame.text === 'string'
        && frame.links.every(edge => ids.has(edge?.source) && ids.has(edge?.target) && edge.source !== edge.target)
        && [frame.focus, frame.queue, frame.visited].every(list => Array.isArray(list) && list.every(id => ids.has(id)))
        && (!frame.checkpoint || usablePrediction(frame.checkpoint))
    })
  }
  return isInteractionBlock(block) && [...block.sources, ...(block.variant?.sources ?? [])].every(
    source => materials.some(m => m.id === source.material_id && source.page <= m.page_count)
      && refs.some(ref => ref.material_id === source.material_id && ref.page === source.page))
}

// Bind an annotation only if the source, event and node are unambiguous.
// A miss means "no annotation selected", never a fallback to the first label.
export function traversalNote(slide: LessonImage, frame?: Frame) {
  if (!frame || !(frame.returnedFrom || frame.phase === 'visit')) return -1
  const matches = slide.notes.flatMap((note, i) => {
    const tokens = note.label.match(/[A-Za-z]\d*/g)
    if (tokens?.length !== 1 || tokens[0] !== (frame.returnedFrom ?? frame.node)) return []
    if (frame.returnedFrom ? note.detail.match(/回到\s*([A-Za-z]\d*)\b/)?.[1] !== frame.node
      : !/打印|输出|访问/.test(note.label)) return []
    return [i]
  })
  return matches.length === 1 ? matches[0] : -1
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

// Experiment denotes dedicated focus mode. Inline controls use the same data.
export function readingFlowParts(page: LessonPage, experiment = false): ReadingFlowPart[] {
  const parts: ReadingFlowPart[] = []
  if (page.title || page.claim || page.introduction || contextBlocksFor(page).length > 0) parts.push('explanation')
  if (evidenceImagesFor(page, experiment || page.stage === 'interact').length > 0) parts.push('source-image')
  if (page.code) parts.push('source-code')
  if (page.blocks.some(block => block.type === 'formula' || block.type === 'steps')) parts.push('derivation')
  if (experiment && hasExperiment(page)) parts.push('experiment')
  return parts
}

export function readingFlowKey(projectId: string, nodeId: string, pageId: string, deliveryKey: string) {
  return `reading-flow:${projectId}:${nodeId}:${pageId}:${deliveryKey}`
}
