import type { Block, LessonPage, LessonPageKind } from './api'
import type { Frame } from './binary-traversal'

// A source-page match alone is not enough if there are two different exercises on it.
export function pairedTraversal(page: LessonPage, pages: LessonPage[]) {
  if (page.placeholder || page.degraded || page.sources?.length !== 1) return
  const ref = page.sources[0]
  const matches = (s: typeof ref) => s.material_id === ref.material_id && s.page === ref.page
  const related = pages.filter(p => !p.placeholder && !p.degraded && p.sources?.length === 1 && matches(p.sources[0]))
  const labs = related.flatMap(p => p.blocks.flatMap(block =>
    block.type === 'binary-traversal' && block.mode === 'orders' ? [{ page: p, block }] : []))
  if (labs.length !== 1) return
  const { page: lab, block } = labs[0]
  if (Object.keys(block.labels ?? {}).length || !lab.code || !matches(lab.code.source)) return
  const images = related.flatMap(p => p.images.filter(image => matches(image.source)))
  return { lab, block, code: lab.code, image: images.length === 1 ? images[0] : undefined }
}

export function matchWalk(steps: Array<{ title:string; text:string }>, frames: Frame[], order: "pre" | "in" | "post" = "pre") {
  const result: Frame[] = []
  let previous = -1
  for (const step of steps) {
    const id = step.title.match(/(?:回到|返回到?|进入|在|访问|输出)\s*([A-Za-z]\d*)\b/)?.[1]
    if (!id) return
    const returning = /回到|返回/.test(step.title)
    if (order !== 'pre' && !/访问|输出/.test(step.title)) return
    if (order === 'post' && returning) return
    const phase = order === 'post' ? 'finish' : order === 'in' || returning ? 'after_left' : 'visit'
    const index = frames.findIndex(f => f.node === id && f.phase === phase)
    if (index <= previous) return
    const frame = frames[index]
    const sequence = step.text.match(/输出(?:栏)?(?:仍是|变成|为|是|仍为)\s*([A-Za-z]\d*(?:\s+[A-Za-z]\d*)*)\b/)
    if (!sequence || sequence[1].split(/\s+/).join(' ') !== frame.output.join(' ')) return
    if (returning && !frame.returnedFrom) return
    result.push(frame)
    previous = index
  }
  return result
}

export function derivation(page: LessonPage) {
  const blocks = page.blocks
  if (page.placeholder || page.degraded || !blocks.some(b => b.type === 'formula') ||
      blocks.some(b => !['text', 'formula', 'steps'].includes(b.type))) return
  const items: Block[] = []
  for (const block of blocks) {
    if (block.type === 'steps') {
      block.steps.forEach(s => items.push({ type:'text', title:block.title + ' · ' + s.title, text:s.text }))
    } else items.push(block)
  }
  return items.length > 1 ? items : undefined
}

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
  const pair = children?.[root]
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

const stageKinds = {
  why: 'hook', what: 'formal', how: 'demo', interact: 'demo', warning: 'counter',
} satisfies Record<NonNullable<LessonPage['stage']>, LessonPageKind>

export function resolvePageKind(page: LessonPage): LessonPageKind | null {
  return page.kind ?? (page.stage ? stageKinds[page.stage] : null)
}

// A preview can omit an unavailable screen. Look up the exact ID again when
// the saved lesson arrives, even if the index or the action length changes.
export function reviewIndex(pages: LessonPage[], id: string | null) {
  const exact = id ? pages.findIndex(page => page.id === id) : -1
  return exact >= 0 ? exact : Math.max(0, pages.findIndex(page => resolvePageKind(page) === 'formal'))
}

export function readingRole(page: LessonPage) {
  return page.reading_role === 'extension' ? '选学' : page.reading_role === 'support' ? '辅助' : '必学'
}

function follows(first: LessonPage, next: LessonPage, number: number) {
  if (resolvePageKind(next) !== resolvePageKind(first)) return false
  if (next.continuation_of) return next.continuation_of === first.id
  // Before continuation_of existed, the second-screen suffix was added
  // to the first 38 characters of the ID. Equal titles never imply a link.
  const sources = first.sources ?? []
  const other = next.sources ?? []
  if (sources.length !== other.length || sources.some((source, i) =>
    source.material_id !== other[i].material_id || source.page !== other[i].page)) return false
  return next.id === (number === 2 ? first.id.slice(0, 38) + '-continued' : first.id + '-continued-' + number)
}

export interface ReadingScreen {
  start: number
  position: number
  count: number
  label: string
}

export function readingScreens(pages: LessonPage[]) {
  const screens: ReadingScreen[] = []
  for (let start = 0; start < pages.length;) {
    const first = pages[start]
    let end = start + 1
    while (end < pages.length && follows(first, pages[end], end - start + 1)) end++
    for (let i = start; i < end; i++) {
      const page = pages[i]
      const position = i - start + 1
      const block = page.blocks[0]
      const topic = block?.type === 'steps' ? block.steps[0]?.title : block?.title
      const label = position === 1 || page.title !== first.title ? page.title
        : topic && topic !== first.title ? topic : first.title + (position === 2 ? '（续）' : `（续 ${position - 1}）`)
      screens.push({ start, position, count: end - start, label })
    }
    start = end
  }
  return screens
}

// On a generated continuation, the route and introduction already identify
// the next block. Never fold a substantive claim into that navigation text.
export function isScreenCue(page: LessonPage, screen: ReadingScreen) {
  return screen.position > 1 && (page.claim === '继续核对后续步骤。' || page.claim === '接着看下一部分。' ||
    Boolean(page.blocks[0] && page.claim === '继续：' + page.blocks[0].title))
}
