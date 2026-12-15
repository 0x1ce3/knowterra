export type TreeChildren = Record<string, [string | null, string | null]>
export type Order = 'pre' | 'in' | 'post'
export type TraversalPhase = 'enter' | 'visit' | 'after_left' | 'finish' | 'check' | 'pushed' | 'processed' | 'split'
export type Tree = { root: string; children: TreeChildren }

export type FramePhase = TraversalPhase | 'left' | 'right' | 'popped' | 'printLeaf' | 'enqueueLeft' | 'printQueue'

export interface Frame {
  node: string
  action: string
  phase?: FramePhase
  pointer?: string | null
  output: string[]
  path?: string[]
  returnedFrom?: string
  pending?: string[]
  heights?: Record<string, number>
  lists?: Array<{ name: string; values: string[] }>
}

export function ordered({ root, children }: Tree, order: Order) {
  function visit(node: string | null): string[] {
    if (node === null) return []
    const [left, right] = children[node]
    const first = visit(left)
    const second = visit(right)
    if (order === 'pre') return [node, ...first, ...second]
    if (order === 'in') return [...first, node, ...second]
    return [...first, ...second, node]
  }
  return visit(root)
}

export function recursiveFrames(tree: Tree, order: Order, mode: 'orders' | 'leaves' | 'height' | 'expression', labels: Record<string, string>) {
  const frames: Frame[] = []
  const path: string[] = []
  const output: string[] = []
  const heights: Record<string, number> = {}
  const label = (node: string) => Object.hasOwn(labels, node) ? labels[node] : node
  const push = (node: string, action: string, phase?: Frame['phase']) =>
    frames.push({ node, action, phase, path: [...path], output: [...output], heights: { ...heights } })
  function visit(node: string | null): number {
    if (node === null) return 0
    const [left, right] = tree.children[node]
    const named = label(node)
    path.push(node)
    const operator = mode === 'expression' && (left !== null || right !== null)
    const preorder = (mode === 'orders' || mode === 'expression') && order === 'pre'
    push(node, mode === 'leaves' ? `进入 ${named}，检查左右孩子是否都为空。` : preorder ? `进入 ${named}。下一步先输出当前结点，再处理它的左子树。` :
      `进入 ${named}。先看左孩子，完成左边后回到当前结点。`, 'enter')
    if (mode === 'leaves') {
      if (left === null && right === null) {
        push(node, `检查 ${named}，左右都为空，满足叶结点条件。`, 'check')
        output.push(named)
        push(node, `输出叶结点 ${named}。`, 'printLeaf')
      } else push(node, `检查 ${named}：至少有一个孩子，继续走子树。`, 'check')
    }
    if (mode === 'expression' && order === 'in' && operator) output.push('(')
    if ((mode === 'orders' || mode === 'expression') && order === 'pre') {
      output.push(named)
      push(node, `进入时访问 ${named}。`, 'visit')
    }
    const l = visit(left)
    if ((mode === 'orders' || mode === 'expression') && order === 'in') output.push(named)
    const returned = left === null ? '左孩子为空' : `从 ${label(left)} 返回 ${named}`
    const resume = preorder
      ? `${named} 进入时已输出，返回后接着处理右子树，输出不变。`
      : (mode === 'orders' || mode === 'expression') && order === 'in' ? `现在输出 ${named}。` : '继续处理右子树。'
    push(node, `${returned}。${resume}`, 'after_left')
    if (left !== null) frames[frames.length - 1].returnedFrom = left
    const r = visit(right)
    const height = Math.max(l, r) + 1
    if (mode === 'height') {
      heights[node] = height
      push(node, `${named} 的高度 = max(${l}, ${r}) + 1 = ${height}。`, 'finish')
    } else {
      if ((mode === 'orders' || mode === 'expression') && order === 'post') output.push(named)
      if (mode === 'expression' && order === 'in' && operator) output.push(')')
      push(node, `从 ${named} 返回。${(mode === 'orders' || mode === 'expression') && order === 'post' ? '两侧已完成，现在输出它。' : ''}`, 'finish')
    }
    path.pop()
    return height
  }
  visit(tree.root)
  return frames
}

export function waitingFrames(tree: Tree, order: Order, queue: boolean, labels: Record<string, string> = {}) {
  const name = (id: string) => Object.hasOwn(labels, id) ? labels[id] : id
  const frames: Frame[] = []
  const output: string[] = []
  const pending: Array<{ node: string; revisit?: boolean }> = []
  function push(node: string, action: string, phase: FramePhase, pointer?: string | null) {
    frames.push({ node, action, phase, pointer: pointer ? name(pointer) : pointer, output: [...output],
      pending: pending.map(item => item.revisit ? `${name(item.node)}（回访）` : name(item.node)) })
  }
  if (!queue && order === 'in') {
    let current: string | null = tree.root
    while (current !== null || pending.length) {
      while (current !== null) {
        pending.push({ node: current })
        const parent: string = current
        push(parent, `压入 ${name(parent)}，保留返回位置。`, 'pushed', parent)
        current = tree.children[parent][0]
        push(current ?? parent, `沿 ${name(parent)} 的左指针移动。`, 'left', current)
      }
      const { node } = pending.pop()!
      push(node, `左侧处理完毕，弹出 ${name(node)}。输出暂时不变。`, 'popped', node)
      output.push(name(node))
      push(node, `打印 ${name(node)}。`, 'processed', node)
      current = tree.children[node][1]
      push(current ?? node, `沿 ${name(node)} 的右指针移动。`, 'right', current)
    }
    return frames
  }
  pending.push({ node: tree.root })
  push(tree.root, `把根 ${name(tree.root)} 放入${queue ? '队列' : '栈'}。`, 'pushed')
  while (pending.length) {
    const { node, revisit } = (queue ? pending.shift() : pending.pop())!
    const [left, right] = tree.children[node]
    if (queue) {
      push(node, `取出队首 ${name(node)}。`, 'popped', node)
      output.push(name(node))
      push(node, `打印 ${name(node)}。`, 'printQueue', node)
      if (left) pending.push({ node: left })
      push(node, left ? `左孩子 ${name(left)} 入队。` : '左孩子为空，跳过。', 'enqueueLeft', node)
      if (right) pending.push({ node: right })
      push(node, right ? `右孩子 ${name(right)} 入队。` : '右孩子为空，跳过。', 'processed', node)
      continue
    }
    const postVisit = order === 'post'
    if (!postVisit || revisit) output.push(name(node))
    if (!revisit) {
      if (postVisit) pending.push({ node, revisit: true })
      const next = [right, left]
      for (const child of next) if (child !== null) pending.push({ node: child })
    }
    push(node, postVisit
      ? (revisit ? `两棵子树都已处理，回访并输出 ${name(node)}。` : `先记下回访 ${name(node)}，再把它的孩子安排到栈顶。`)
      : `栈顶弹出并输出 ${name(node)}。先右后左压栈。`, 'processed')
  }
  return frames
}

export function reconstruct(first: string[], inorder: string[], order: 'pre' | 'post') {
  if (!first.length || first.length > 40 || first.length !== inorder.length ||
      new Set(first).size !== first.length || new Set(inorder).size !== inorder.length) {
    throw new Error('请输入两条等长、包含 1–40 个不同结点的序列。')
  }
  const frames: Frame[] = []
  const children = Object.create(null) as TreeChildren
  function visit(input: string[], middle: string[]): string | null {
    if (!input.length) return null
    const node = order === 'pre' ? input[0] : input[input.length - 1]
    const cut = middle.indexOf(node)
    if (cut < 0) throw new Error(`${node} 不在对应的中序区段 [${middle.join(' ')}] 中，序列不配套。`)
    const rest = order === 'pre' ? input.slice(1) : input.slice(0, -1)
    frames.push({
      node, phase: 'split',
      action: `取${order === 'pre' ? '先序首项' : '后序末项'} ${node} 为根。中序左边有 ${cut} 个结点，右边有 ${middle.length - cut - 1} 个。`,
      output: [],
      lists: [
        { name: order === 'pre' ? '当前先序' : '当前后序', values: input },
        { name: '当前中序', values: middle },
        { name: '左子树中序', values: middle.slice(0, cut) },
        { name: '右子树中序', values: middle.slice(cut + 1) },
      ],
    })
    children[node] = [visit(rest.slice(0, cut), middle.slice(0, cut)), visit(rest.slice(cut), middle.slice(cut + 1))]
    return node
  }
  return { tree: { root: visit(first, inorder)!, children }, frames }
}
