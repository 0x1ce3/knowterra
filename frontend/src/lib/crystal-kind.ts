import type { Block, KnowledgeNode } from '../lib/api'
import { recursiveFrames, waitingFrames, type Tree } from '../lib/binary-traversal'
export const families = {
  K01: '结构枝晶',
  K02: '概念单晶',
  K03: '过程轨道晶',
  K04: '推导层晶',
  K05: '辨析对晶',
  K06: '迁移门晶',
}
export const states = { unseen: '未探索', active: '探索中', explored: '已探索', complete: '已掌握' }
export type Crystal = {
  id: keyof typeof families
  status: keyof typeof states
  step?: number
  total?: number
}
export function crystalKind(blocks: Block[], transfer = false): Crystal['id'] {
  if (blocks.some((b) => b.type === 'binary-traversal')) return 'K03'
  if (blocks.some((b) => b.type === 'tree-representation')) return 'K01'
  if (blocks.some((b) => b.type === 'formula')) return 'K04'
  if (blocks.some((b) => b.type === 'diagram' && b.layout === 'compare')) return 'K05'
  if (blocks.some((b) => b.type === 'steps')) return 'K03'
  return transfer ? 'K06' : 'K02'
}
export function trace(block: Extract<Block, { type: 'binary-traversal' }>) {
  if (!['orders', 'queue', 'leaves', 'stack'].includes(block.mode)) return []
  const { root, children } = block
  const seen = new Set<string>()
  function check(node: string | null): boolean {
    if (node === null) return true
    if (typeof node !== 'string' || seen.has(node) || seen.size >= 64 || !Object.hasOwn(children, node))
      return false
    const pair = children[node]
    if (!Array.isArray(pair) || pair.length !== 2) return false
    seen.add(node)
    return check(pair[0]) && check(pair[1])
  }
  if (!root || !children || !check(root) || seen.size !== Object.keys(children).length) return []
  const tree: Tree = { root, children }
  const order = block.default_order ?? 'pre'
  const frames =
    block.mode === 'queue' || block.mode === 'stack'
      ? waitingFrames(tree, order, block.mode === 'queue')
      : recursiveFrames(tree, order, block.mode === 'leaves' ? 'leaves' : 'orders', block.labels ?? {})
  return frames.filter((f, i) => f.output.length > (frames[i - 1]?.output.length ?? 0))
}

export function teachingCrystal(node: KnowledgeNode, compareOrders = false) {
  const blocks = [...node.blocks, ...(node.lesson?.pages.flatMap(page=>page.blocks) ?? [])]
  if (compareOrders || /辨析|能否唯一|唯一性|判断.*唯一/.test(node.title)) return 'K05'
  if (/迁移|综合应用|换个场景/.test(node.title)) return 'K06'
  return crystalKind(blocks,/应用|综合/.test(node.title))
}
