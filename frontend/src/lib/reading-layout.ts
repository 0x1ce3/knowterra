import type { Block, LessonPage } from './api'

// Only replace a standalone, unambiguous two-branch example. Longer diagrams
// and accompanying prose keep their original code fence and whitespace.
export function forkLabels(block: Block) {
  if (block.type !== 'text') return
  const match = /^\s*```tree[ \t]*\r?\n +(\S+)\s*\r?\n *\/ *\\ *\r?\n *(\S+) +(\S+) *\r?\n```\s*$/.exec(block.text)
  if (match && match.slice(1).every(label => Array.from(label).length <= 3)) return match.slice(1)
}

export function companionIndex(blocks: Block[], hook: boolean) {
  const question = blocks.findIndex(block => block.type === 'prediction')
  const example = blocks.findIndex((block, index) => (question < 0 || index < question)
    && (block.type === 'diagram' || forkLabels(block)))
  if (example !== -1) return example
  if (hook && blocks.length === 1 && question === 0) return question
  return -1
}

type Binary = Extract<Block, { type: 'binary-traversal' }>

// A hook may refer to the tree illustrated later on the same source page.
// Never copy visit numbers, traversal choices, or answers into the question.
export function sharedExample(page: LessonPage, pages: LessonPage[]) {
  if (page.kind !== 'hook' || page.sources?.length !== 1 || !page.introduction.includes('树')) return
  const source = page.sources[0]
  const examples = pages.filter(p => p.kind === 'demo' && !p.placeholder && !p.degraded &&
    p.sources?.length === 1 && p.sources[0].material_id === source.material_id && p.sources[0].page === source.page)
    .flatMap(p => p.blocks.filter((b): b is Binary => b.type === 'binary-traversal' && b.mode === 'orders'))
  if (examples.length !== 1) return
  const { root, children } = examples[0]
  const pair = children[root]
  if (!Array.isArray(pair) || !pair[0] || !pair[1]) return
  // Mere co-occurrence can also describe a different tree, or reversed children.
  const text = page.introduction.replace(/\s+/g, '').replace(/根节点/g, '根结点')
  const [left, right] = pair
  if (![root, left, right].every(id => /^[A-Za-z0-9]{1,2}$/.test(id))) return
  if (!text.includes(`根结点${root}有两个孩子${left}和${right}`) &&
      !text.includes(`根结点${root}的左孩子是${left}，右孩子是${right}`)) return
  return treeSketch(root, children)
}

export function treeSketch(root: string, children: Binary['children'], labels?: Record<string, string>) {
  const nodes: { label: string; x: number; y: number }[] = []
  const edges: { from: number; to: number }[] = []
  const seen = new Set<string>()
  const count = Object.keys(children).length
  if (count < 2 || count > 13) return
  function place(label: string | null, depth: number): number | undefined {
    if (label === null || depth > 4 || seen.has(label) || !Object.hasOwn(children, label)
      || Array.from(labels?.[label] ?? label).length > (count > 6 ? 2 : 3)) return
    seen.add(label)
    const pair = children[label]
    if (!Array.isArray(pair) || pair.length !== 2) return
    const [left, right] = pair
    const a = place(left, depth + 1)
    const index = nodes.length
    nodes.push({ label: labels?.[label] ?? label, x: 40 + 280 * index / (count - 1), y: 40 + depth * (count <= 3 ? 118 : 62) })
    const b = place(right, depth + 1)
    if (a !== undefined) edges.push({ from: index, to: a })
    if (b !== undefined) edges.push({ from: index, to: b })
    return index
  }
  const origin = place(root, 0)
  const slots = Object.values(children).flat().filter(id => id !== null)
  if (origin === undefined || nodes.length !== count || slots.length !== count - 1) return
  return { origin, nodes, edges, height: Math.max(...nodes.map(n => n.y)) + 40 }
}

export function routeLabel(pages: Pick<LessonPage, 'title'>[], index: number) {
  const title = pages[index].title
  const occurrences = pages.slice(0, index).filter(p => p.title === title).length
  return occurrences ? title + '（续' + (occurrences > 1 ? ' ' + occurrences : '') + '）' : title
}
