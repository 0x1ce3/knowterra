import { useReadingNumber, useReadingState } from '@/components/ReadingMemory'
import { MarkerType, Position, ReactFlow, ReactFlowProvider, useReactFlow, type Edge, type Node } from '@xyflow/react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { StudyButton as Button, AskExperiment } from '@/components/StudyGlass'
import { Input } from '@/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { Block } from '@/lib/api'
import { ordered, reconstruct, recursiveFrames, waitingFrames, type Frame, type Order, type Tree } from '@/lib/binary-traversal'
import { lineLabel, traversalLines } from '@/lib/lesson-media'
import { PredictionPrompt } from './PredictionPrompt'
import { StepControls } from './labs/StepControls'
import { TreeSketch } from './TreeSketch'
import { treeSketch } from '@/lib/reading-layout'

type TraversalBlock = Extract<Block, { type: 'binary-traversal' }>

function TreeDiagram({ tree, active, visible, labels, heights, path }: {
  path?: string[]
  tree: Tree; active: string; visible?: Set<string>; labels: Record<string, string>; heights?: Record<string, number>
}) {
  const container = useRef<HTMLDivElement>(null)
  const { fitView } = useReactFlow()
  const layout = useMemo(() => {
    const positions = new Map<string, { x: number; y: number }>()
    const links: Edge[] = []
    let column = 0
    function place(id: string | null, depth: number) {
      if (id === null) return
      const [left, right] = tree.children[id]
      place(left, depth + 1)
      // Inorder columns keep every left subtree to its parent's left, even if the right slot is empty.
      positions.set(id, { x: column++ * 86, y: depth * 76 })
      place(right, depth + 1)
      for (const [child, label] of [[left, '左'], [right, '右']] as const) {
        if (child === null) continue
        links.push({
          id: child, source: id, target: child, type: 'straight', label,
          style: { stroke: 'var(--muted-foreground)' },
          markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--muted-foreground)' },
          labelStyle: { fill: 'var(--foreground)' },
        })
      }
    }
    place(tree.root, 0)
    return { positions, links }
  }, [tree])

  useEffect(() => {
    const element = container.current
    if (!element) return
    let frame: number
    const fit = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => void fitView({ padding: 0.17 }))
    }
    fit()
    const resize = new ResizeObserver(fit)
    resize.observe(element)
    return () => {
      resize.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [layout, fitView])

  const nodes: Node[] = Array.from(layout.positions, ([id, position]) => {
    const show = !visible || visible.has(id)
    const label = Object.hasOwn(labels, id) ? labels[id] : id
    const height = heights && Object.hasOwn(heights, id) ? heights[id] : undefined
    return {
      id, position,
      sourcePosition: Position.Bottom, targetPosition: Position.Top,
      data: { label: show ? (height === undefined ? label : `${label} · 高 ${height}`) : '？' },
      style: { width: 68, padding: 6, fontSize: 16, fontWeight: 600, borderColor: path?.includes(id) || id === active ? 'var(--primary)' : 'var(--border)',
        background: id === active ? 'var(--primary)' : 'var(--card)',
        color: id === active ? 'var(--primary-foreground)' : 'var(--foreground)',
        opacity: show ? 1 : 0.45 },
    }
  })
  return (
    <div ref={container} className="terra-binary-diagram nodrag nowheel h-[clamp(16rem,35dvh,24rem)] rounded-lg border bg-gradient-to-b from-primary/5 to-card" aria-label="程序生成的树图">
      <ReactFlow nodes={nodes} edges={layout.links.map(edge => ({
        ...edge, hidden: Boolean(visible && !visible.has(edge.target)),
        ...(path?.includes(edge.target) ? { style: { stroke: 'var(--primary)', strokeWidth: 3 },
          markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--primary)' } } : {}),
      }))} fitView minZoom={0.25} maxZoom={1.4} panOnDrag={false} zoomOnScroll={false}
        zoomOnPinch={false} zoomOnDoubleClick={false} preventScrolling={false} nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} />
    </div>
  )
}

const instructions: Record<TraversalBlock['mode'], string> = {
  orders: '先看高亮结点。点「下一步」，对照下面的动作与输出。高亮表示程序现在处理谁，只有字母加入「输出」时才算记录它。换一种遍历，再看根什么时候进入输出。',
  stack: '保留当前遍历方式，点「下一步」。观察栈列表最右侧，它是下次先处理的位置。对照每步动作，找出结点什么时候进入栈、什么时候进输出。',
  queue: '点「下一步」取队列最左边的结点。看它进入输出，再看新发现的孩子怎样加到列表右端。请留意队列中原本就在等待的孩子。',
  leaves: '点「下一步」检查高亮结点。如果它的左右两边都没有孩子，字母才会出现在输出里。找到一个有单侧孩子的结点，看看它为何被跳过。',
  height: '点「下一步」直到叶结点旁出现「高 1」。再看父结点什么时候显示高度，并对照下方等式检查它使用了哪两个子树结果。',
  expression: '先用先序点到最后，观察第一个输出的运算符。再切换中序，检查输出中的括号包住了哪些符号。切换遍历方式会从头开始。',
  reconstruct: '先用已填好的课件序列。看下方如何取根、切开中序，再点「下一步」还原一个子树。想试自己的序列，改完两栏以后点击「用这两条序列重建」。',
}

const split = (text: string) => text.trim().split(/[\s,，]+/).filter(Boolean)

export type TraversalFocus = { line: number | null; frame?: Frame; hasCode: boolean; pending: boolean; changed: boolean }

export function BinaryTraversal({ block, onTraversal, codeText, firstLine, entry }: {
  entry?: { step: number }
  block: TraversalBlock
  onTraversal?: (focus: TraversalFocus) => void
  codeText?: string
  firstLine?: number | null
}) {
  const base = useMemo(() => ({ root: block.root, children: block.children }), [block.root, block.children])
  const startOrder = block.mode === 'reconstruct' && block.default_order !== 'post' ? 'pre' : block.default_order ?? 'pre'
  const orders: Order[] = block.mode === 'reconstruct' ? [startOrder]
    : ['orders', 'stack', 'expression'].includes(block.mode) ? ['pre', 'in', 'post'] : [startOrder]
  const [preset, setPreset] = useReadingNumber('BinaryTraversal.preset', orders.indexOf(startOrder), 0, orders.length - 1)
  const [customOrder, setCustomOrder] = useReadingState<Order>('BinaryTraversal.order', startOrder)
  const order = block.mode === 'reconstruct' ? customOrder : orders[preset]
  function setOrder(value: Order) {
    if (block.mode === 'reconstruct') setCustomOrder(value)
    else setPreset(orders.indexOf(value))
  }
  const [compact, setCompact] = useReadingState('BinaryTraversal.compact', () => Object.keys(base.children).length > 24)
  const [flip, setFlip] = useReadingNumber('BinaryTraversal.swap', 0, 0, ['reconstruct', 'expression'].includes(block.mode) ? 0 : 1)
  const swapped = flip === 1
  const board = useRef<HTMLDivElement>(null)
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    const el = board.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setNarrow(entry.contentRect.width < 500)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const [input, setInput] = useReadingState('BinaryTraversal.input', () => ordered(base, startOrder).join(' '))
  const [middle, setMiddle] = useReadingState('BinaryTraversal.middle', () => ordered(base, 'in').join(' '))
  const [submitted, setSubmitted] = useReadingState('BinaryTraversal.submitted', () => ({ input: ordered(base, startOrder), middle: ordered(base, 'in') }))
  const [error, setError] = useReadingState('BinaryTraversal.error', '')
  const tree = useMemo(() => {
    if (!swapped) return base
    const [left, right] = base.children[base.root]
    return { root: base.root, children: { ...base.children, [base.root]: [right, left] } } satisfies Tree
  }, [base, swapped])
  const rebuilt = useMemo(() => block.mode === 'reconstruct' ?
    reconstruct(submitted.input, submitted.middle, order === 'post' ? 'post' : 'pre') : null,
  [block.mode, submitted, order])
  const frames = useMemo(() => {
    if (rebuilt) return rebuilt.frames
    if (block.mode === 'stack' || block.mode === 'queue') return waitingFrames(tree, order, block.mode === 'queue', block.labels)
    if (block.mode === 'reconstruct') return []
    return recursiveFrames(tree, order, block.mode, block.labels ?? {})
  }, [rebuilt, block.mode, block.labels, tree, order])
  const originalSequences = block.mode !== 'reconstruct' ||
    (submitted.input.join(' ') === ordered(base, order).join(' ') && submitted.middle.join(' ') === ordered(base, 'in').join(' '))
  const guided = order === startOrder && !swapped && originalSequences
  const prediction = guided ? block.prediction : null
  const checkpoint = prediction ? frames.findIndex(item => item.node === prediction.node && item.phase === (prediction.phase ?? 'after_left')) : -1
  const [choice, setChoice] = useReadingNumber('BinaryTraversal.answer', -1, -1, (prediction?.options.length ?? 0) - 1)
  const answer = choice === -1 ? null : choice
  // A custom reconstruction is a free-form input. Never resume its cursor
  // against a different, default pair of sequences after closing the reader.
  const [cursor, setCursor] = useReadingNumber('BinaryTraversal.index', 0, 0, rebuilt ? 0 : frames.length - 1)
  const [customIndex, setCustomIndex] = useReadingState('BinaryTraversal.customIndex', 0)
  const setIndex = rebuilt ? setCustomIndex : setCursor
  const limit = checkpoint >= 0 && answer === null ? checkpoint : frames.length - 1
  const activeIndex = Math.min(rebuilt ? customIndex : cursor, limit)
  const frame = frames[activeIndex]
  const atCheckpoint = checkpoint >= 0 && activeIndex === checkpoint
  const lines = useMemo(() => codeText && guided ? traversalLines(codeText, block.mode, order, block.code_lines) : {},
    [codeText, guided, block.mode, order, block.code_lines])
  const phase = frame?.phase
  const awaiting = atCheckpoint && answer === null
  const codeLine = phase && !awaiting ? lines[phase] ?? null : null
  const hasCode = guided && Boolean(codeText && Object.values(lines).some(Boolean))
  const pending = checkpoint >= 0 && answer === null
  const promptBox = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    onTraversal?.({ line: codeLine, frame: guided ? frame : undefined, hasCode, pending, changed: !guided })
  }, [codeLine, guided, frame, hasCode, pending, onTraversal])
  useEffect(() => {
    if (!awaiting) return
    const id = requestAnimationFrame(() => promptBox.current?.scrollIntoView({ block: 'nearest' }))
    return () => cancelAnimationFrame(id)
  }, [awaiting])
  const appliedEntry = useRef<typeof entry>(undefined)
  useEffect(() => {
    if (!entry || appliedEntry.current === entry) return
    appliedEntry.current = entry
    setFlip(0)
    setOrder(startOrder)
    setChoice(-1)
    const stop = block.prediction
    const target = stop ? recursiveFrames(base, startOrder, 'orders', block.labels ?? {}).findIndex(f =>
      f.node === stop.node && f.phase === (stop.phase ?? 'after_left')) : -1
    setIndex(target < 0 ? entry.step : Math.min(target,entry.step))
  }, [entry, startOrder, base, block.prediction, block.labels])

  if (!frame) return null

  function move(next: number) {
    if (next === 0) setChoice(-1)
    setIndex(checkpoint >= 0 && answer === null ? Math.min(next, checkpoint) : next)
  }

  function changeOrder(value: string) {
    if (value !== 'pre' && value !== 'in' && value !== 'post') return
    setChoice(-1)
    setOrder(value)
    setIndex(0)
    if (block.mode === 'reconstruct') {
      const next = ordered(base, value)
      const nextMiddle = ordered(base, 'in')
      setInput(next.join(' '))
      setMiddle(nextMiddle.join(' '))
      setSubmitted({ input: next, middle: nextMiddle })
      setError('')
    }
  }

  function rebuildInput() {
    const next = { input: split(input), middle: split(middle) }
    try {
      reconstruct(next.input, next.middle, order === 'post' ? 'post' : 'pre')
      setSubmitted(next)
      setIndex(0)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '序列无法配套。')
    }
  }

  const canSwitch = ['orders', 'stack', 'expression', 'reconstruct'].includes(block.mode)
  const height = block.mode === 'height'
  const smallTree = narrow && block.mode === 'orders' && !Object.keys(block.labels ?? {}).length
    ? treeSketch(tree.root,tree.children) : undefined
  const [left, right] = (rebuilt?.tree ?? tree).children[frame.node]
  const display = (id: string | null) => id === null ? '空' :
    block.labels && Object.hasOwn(block.labels, id) ? block.labels[id] : id
  const prompt = '暂停预测 · 当前结点 ' + display(frame.node)
  const clue = frame.returnedFrom && block.mode === 'orders'
    ? '刚从 ' + display(frame.returnedFrom) + ' 返回 ' + display(frame.node) +
      '。先看已经输出了谁，再看这一层递归刚刚走完哪一侧。下一行还会执行访问操作吗？'
    : undefined
  return (
    <div className="space-y-3" aria-label={block.title}>
      {!prediction && block.mode !== 'orders' && <p className="text-sm leading-relaxed">{instructions[block.mode]}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" aria-pressed={compact} onClick={() => setCompact(!compact)}>静态步骤</Button>
            {canSwitch && (
              <ToggleGroup type="single" value={order} onValueChange={changeOrder} variant="outline">
                <ToggleGroupItem value="pre">先序</ToggleGroupItem>
                {block.mode !== 'reconstruct' && <ToggleGroupItem value="in">中序</ToggleGroupItem>}
                <ToggleGroupItem value="post">后序</ToggleGroupItem>
              </ToggleGroup>
            )}
            {block.mode !== 'reconstruct' && block.mode !== 'expression' && (
              <Button size="sm" variant="outline" aria-pressed={swapped}
                onClick={() => { setFlip(1 - flip); setIndex(0); setChoice(-1) }}>交换根的左右子树</Button>
            )}
            {checkpoint >= 0 && <Button size="sm" variant="outline" onClick={() => move(checkpoint)}>跳到预测点</Button>}
          </div>
          {rebuilt && (
            <form className="grid gap-2 sm:grid-cols-2" onSubmit={event => { event.preventDefault(); rebuildInput() }}>
              <label className="space-y-1 text-sm"><span>{order === 'post' ? '后序' : '先序'}（用空格分隔）</span>
                <Input value={input} onChange={event => setInput(event.target.value)} /></label>
              <label className="space-y-1 text-sm"><span>中序（用空格分隔）</span>
                <Input value={middle} onChange={event => setMiddle(event.target.value)} /></label>
              <div><Button type="submit" size="sm">用这两条序列重建</Button></div>
            </form>
          )}
          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      <div className="@container/walk">
      <div className="grid items-start gap-4 @[39rem]/walk:grid-cols-[minmax(16rem,1fr)_minmax(0,1.2fr)]">
        <div className="min-w-0 space-y-3">
          {prediction && atCheckpoint && <div ref={promptBox} className="scroll-my-4">
            <PredictionPrompt prediction={prediction} answer={answer} clue={clue} onAnswer={setChoice} onRetry={() => setChoice(-1)} />
          </div>}
          {hasCode && codeText && <div className="space-y-1.5">
            <div className="flex items-center justify-between text-sm font-semibold">
              <span>课件源代码</span>
              {codeLine && <Badge variant="secondary">{lineLabel(codeLine,firstLine)}</Badge>}
            </div>
            <pre className="max-h-52 overflow-auto rounded-lg bg-slate-950 py-2 font-mono text-xs leading-5 text-slate-200" aria-label="执行代码"><code>
              {codeText.split('\n').map((line, i) => <span key={i} aria-current={i+1===codeLine ? 'step' : undefined}
                ref={el => {
                  if (el && i+1 === codeLine && el.parentElement?.parentElement) {
                    const box = el.parentElement.parentElement
                    const offset = el.getBoundingClientRect().top - box.getBoundingClientRect().top
                    if (offset < 0 || offset+20 > box.clientHeight) box.scrollTop += offset - box.clientHeight/2
                  }
                }}
                className="block min-w-max pr-3 aria-[current=step]:bg-indigo-600 aria-[current=step]:text-white">
                <span className="inline-block w-8 pr-2 text-end opacity-65">{(firstLine ?? 1)+i}</span>{line || ' '}
              </span>)}
            </code></pre>
          </div>}
          <div className="space-y-3 rounded-lg border bg-card p-3 text-sm" aria-live="polite">
            {frame.path && <div className="flex flex-wrap items-center gap-1.5" aria-label="调用栈">
              <span className="mr-1 text-muted-foreground">调用栈</span>
              {frame.path.map((id, i) => <Badge key={id} variant={i === frame.path!.length - 1 ? 'default' : 'secondary'}>{display(id)}</Badge>)}
            </div>}
            <p className="leading-6">{awaiting ? prompt : frame.action}</p>
            {compact && !rebuilt && <p>结点 {display(frame.node)} · 左 {display(left)} · 右 {display(right)}</p>}
            {frame.pointer !== undefined && <p>当前指针 · {frame.pointer ?? '空'}</p>}
            {frame.pending && (
              <p>{block.mode === 'queue' ? '队首 → 队尾' : '栈底 → 栈顶'} · {frame.pending.join(' → ') || '空'}</p>
            )}
            {frame.lists?.map(list => <p key={list.name}>{list.name} · {list.values.join(' ') || '空'}</p>)}
            {!height && !rebuilt && <div className="flex flex-wrap items-center gap-1">
              <span className="mr-1">输出（已记录）</span>
              {frame.output.length ? frame.output.map((value, i) => <Badge key={i} variant="secondary">{value}</Badge>) : <span>空</span>}
            </div>}
          </div>
        </div>
        <div ref={board} className="order-first min-w-0 space-y-2 @[39rem]/walk:order-last">
        {compact ? (
          <ol className="nodrag nowheel max-h-64 space-y-2 overflow-y-auto rounded-md border p-3 text-sm" aria-label="步骤记录">
            {frames.slice(0, activeIndex + 1).map((step, i) => {
              const line = step.phase && (!awaiting || i < activeIndex) ? lines[step.phase] : null
              return <li key={i} aria-current={i === activeIndex ? 'step' : undefined}
                className="break-words aria-[current=step]:font-semibold">
                {i + 1}. {awaiting && i === activeIndex ? prompt : step.action} {line && lineLabel(line, firstLine)}
                {step.pointer !== undefined && <span> · 指针 {step.pointer ?? '空'}</span>}
                {step.pending && <span> · {block.mode === 'queue' ? '队列' : '栈'} {step.pending.join(' ') || '空'}</span>}
                {!height && !rebuilt && <span> · 输出 {step.output.join(' ') || '空'}</span>}
                {step.lists?.map(list => <span key={list.name}> · {list.name} {list.values.join(' ') || '空'}</span>)}
              </li>
            }).reverse()}
          </ol>
        ) : smallTree ? <TreeSketch title={'当前结点 · '+frame.node} tree={smallTree} path={frame.path} /> : <ReactFlowProvider>
          <TreeDiagram tree={rebuilt?.tree ?? tree} active={frame.node} path={frame.path} labels={block.labels ?? {}} heights={height ? frame.heights : undefined}
            visible={rebuilt ? new Set(frames.slice(0, activeIndex + 1).map(item => item.node)) : undefined} />
        </ReactFlowProvider>}
          <AskExperiment describe={() => [
            block.title, canSwitch && { pre: '先序', in: '中序', post: '后序' }[order],
            '第 ' + (activeIndex + 1) + ' 步', swapped && '已交换左右子树',
            awaiting ? prompt : frame.action,
            atCheckpoint && prediction && answer !== null && '我选了「' + prediction.options[answer] + '」',
            !awaiting && !height && !rebuilt && '当前输出 ' + (frame.output.join(' ') || '空'),
          ].filter(Boolean).join('，')} />
          <StepControls key={order+String(swapped)+JSON.stringify(submitted)} playback step={activeIndex} length={frames.length}
            onChange={move} nextDisabled={awaiting} lastReachable={checkpoint >= 0 && answer === null ? checkpoint : undefined} />
        </div>
      </div>
      </div>
    </div>
  )
}
